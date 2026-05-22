import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "node:http";
import { storage, hashPassword, isSyntheticDoctorEmail } from "./storage";
import { db } from "./db";
import { sql as drizzleSql, eq, desc, and, inArray } from "drizzle-orm";
import { users, assessmentSubmissions, caseReports, adminPackages, adminPackagePhases, adminPhaseSessionTypes, patientReferrals, expertPrivatePatients, homeworkAssignments, homeworkSubmissions, prescriptions, patientDocuments, doctors as doctorsTable } from "@shared/schema";
import { createHash, createHmac, randomBytes } from "crypto";
import {
  enqueueEvent,
  getSyncStats,
  getRecentEvents,
  retryFailedEvents,
  retryEvent,
} from "./sync/dispatcher";
import * as fs from "fs";
import * as path from "path";
import multer from "multer";
import {
  uploadPublicFile,
  uploadPrivateFile,
  uploadPublicSubdirFile,
  resolveDownloadUrl,
  streamPrivateObject,
  deleteObject,
  isCloudEnabled,
  probeStorageHealth,
  listStorageStats,
  listAllStorageObjects,
  urlToStorageKey,
  deleteObjectChecked,
  captureStorageSnapshot,
  getStorageHistory,
} from "./lib/objectStorage";
import { runBackup, listBackups, getBackupPresignedUrl, runRestore, BACKUP_RETENTION_DAYS, BACKUP_INTERVAL_HOURS } from "./lib/dbBackup";
import { runOrphanPurge, getLastOrphanCleanupTimestamp, getCleanupHistory, appendCleanupHistoryEntry, getOrphanCleanupSchedule, setOrphanCleanupSchedule, OrphanCleanupSchedule } from "./jobs/orphanCleanup";
import { rescheduleOrphanCleanup } from "./email/cron";
import { getResecureStats } from "./jobs/resecureMedicalRecords";
import { previewMigration, runMigration, getMigrationHistory, runPreflightCheck } from "./lib/migrationRunner";
import { tryCreateMeetLink, buildGoogleOAuthUrl, exchangeGoogleAuthCode, hasGoogleCredentials } from "./lib/googleMeet";
import {
  notifyWelcome,
  notifyWelcomeExpert,
  notifyBookingCreated,
  notifyBookingRescheduled,
  notifyWalletRecharge,
  notifyPortalToolRefund,
  notifyPasswordReset,
  notifyExpertPatientWelcome,
  notifyPrescriptionSubmitted,
  notifyPrescriptionUpdated,
} from "./email/notifications";
import { sendMail, getAppBaseUrl, ADMIN_BCC, fireAndForget } from "./email/mailer";
import { createDmMessageAndNotify } from "./dm/service";
import { buildDnsHealth, type DnsHealth } from "./email/dnsHealth";
import {
  welcomePatient,
  welcomeAdminNotice,
  welcomeExpert,
  bookingPatient,
  bookingExpert,
  bookingAdmin,
  walletRechargePatient,
  walletRechargeAdmin,
  reminderPatient,
  reminderExpert,
  passwordReset,
  prescriptionShare,
  type BookingPayload,
} from "./email/templates";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    cb(null, allowed.includes(file.mimetype));
  },
});

const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("[FATAL] SESSION_SECRET environment variable must be set in production.");
  }
  console.warn("[WARN] SESSION_SECRET is not set — using insecure dev-only default. Set it before going live.");
}
const _SESSION_SECRET = SESSION_SECRET || "dev-only-secret-do-not-use-in-prod";

const PORTAL_BASE_URL = process.env.PORTAL_BASE_URL || "https://portal.imperfectly.co";
const PORTAL_BRIDGE_SECRET = process.env.PORTAL_BRIDGE_SECRET;
if (!PORTAL_BRIDGE_SECRET) {
  console.warn("[WARN] PORTAL_BRIDGE_SECRET is not set — portal SSO bridge calls will be skipped.");
}

function generatePortalSsoJwt(payload: object): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body   = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig    = createHmac("sha256", PORTAL_BRIDGE_SECRET || "")
    .update(`${header}.${body}`)
    .digest("base64url");
  return `${header}.${body}.${sig}`;
}

/** Parse "yyyy-MM-dd" + "h:mm AM/PM" into a Unix-ms timestamp, or null on failure. */
function parseAppointmentDateTime(date: string, time: string): number | null {
  try {
    const [timePart, ampm] = time.trim().split(" ");
    const [h, m] = timePart.split(":").map(Number);
    if (isNaN(h) || isNaN(m)) return null;
    const h24 = ampm?.toUpperCase() === "PM" ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
    const [year, month, day] = date.split("-").map(Number);
    if (isNaN(year) || isNaN(month) || isNaN(day)) return null;
    return new Date(year, month - 1, day, h24, m, 0, 0).getTime();
  } catch {
    return null;
  }
}

function isOnlineMode(mode: string | null | undefined): boolean {
  if (!mode) return false;
  const m = mode.toLowerCase();
  return m.includes("online") || /video|audio|chat|phone/.test(m);
}

function validateExpiryDate(raw: unknown): { value: string | null } | { error: string } {
  if (!raw) return { value: null };
  const s = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return { error: "expiryDate must be in YYYY-MM-DD format (e.g. 2026-12-31)" };
  }
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return { error: "expiryDate is not a valid calendar date" };
  }
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  if (dt < todayUtc) {
    return { error: "expiryDate must be today or a future date" };
  }
  return { value: s };
}

function generateToken(data: string): string {
  return createHash("sha256").update(data + _SESSION_SECRET + Date.now()).digest("hex");
}

// Admin tokens are HMAC-signed payloads so they survive server restarts.
// Format: base64url(JSON{u,exp}) + "." + hmac_hex
const ADMIN_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function generateAdminToken(username: string): string {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + ADMIN_TOKEN_TTL_MS })).toString("base64url");
  const sig = createHmac("sha256", _SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function verifyAdminToken(token: string): boolean {
  try {
    const lastDot = token.lastIndexOf(".");
    if (lastDot < 1) return false;
    const payload = token.slice(0, lastDot);
    const sig = token.slice(lastDot + 1);
    const expected = createHmac("sha256", _SESSION_SECRET).update(payload).digest("hex");
    if (sig !== expected) return false;
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof exp === "number" && Date.now() < exp;
  } catch {
    return false;
  }
}

function generateUserToken(userId: string): string {
  const ts  = Date.now().toString(36);
  const sig  = createHmac("sha256", _SESSION_SECRET).update(`${userId}:${ts}`).digest("hex");
  return Buffer.from(`${userId}:${ts}:${sig}`).toString("base64url");
}

const TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function verifyUserToken(token: string): string | null {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts   = decoded.split(":");
    if (parts.length !== 3) return null;
    const [userId, ts, sig] = parts;
    if (!userId || userId === "e") return null;
    const expected = createHmac("sha256", _SESSION_SECRET).update(`${userId}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > TOKEN_MAX_AGE_MS) return null;
    return userId;
  } catch {
    return null;
  }
}

function userAuth(req: Request, res: Response, next: NextFunction): void {
  const bearer = req.headers.authorization;
  if (!bearer?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const userId = verifyUserToken(bearer.slice(7));
  if (!userId) {
    res.status(401).json({ error: "Invalid or expired token" });
    return;
  }
  (req as any).userId = userId;
  next();
}

function generateExpertToken(doctorId: number): string {
  const ts  = Date.now().toString(36);
  const payload = `e:${doctorId}`;
  const sig  = createHmac("sha256", _SESSION_SECRET).update(`${payload}:${ts}`).digest("hex");
  return Buffer.from(`${payload}:${ts}:${sig}`).toString("base64url");
}

function verifyExpertToken(token: string): number | null {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts   = decoded.split(":");
    if (parts.length !== 4) return null;
    const [prefix, doctorIdStr, ts, sig] = parts;
    if (prefix !== "e") return null;
    const expected = createHmac("sha256", _SESSION_SECRET).update(`${prefix}:${doctorIdStr}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > TOKEN_MAX_AGE_MS) return null;
    const id = parseInt(doctorIdStr, 10);
    return Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

function expertAuth(req: Request, res: Response, next: NextFunction): void {
  const bearer = req.headers.authorization;
  if (!bearer?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Expert authentication required" });
    return;
  }
  const doctorId = verifyExpertToken(bearer.slice(7));
  if (!doctorId) {
    res.status(401).json({ error: "Invalid or expired expert token" });
    return;
  }
  (req as any).doctorId = doctorId;
  next();
}

// Helpers used by the login endpoints to look up the "other half" of a
// paired account and return both an auth token and a sanitised account
// object. They return an empty object for solo accounts so the response
// shape stays backwards compatible with old client builds (which simply
// ignore the new fields).
async function buildPairedExpertSlot(userId: string): Promise<Record<string, any>> {
  const doc = await storage.getDoctorByUserId(userId);
  if (!doc) return {};
  const { password: _, ...safeDoc } = doc as any;
  return {
    expertToken: generateExpertToken(doc.id),
    expert: safeDoc,
  };
}

async function buildPairedUserSlot(doctorUserId: string | null | undefined): Promise<Record<string, any>> {
  if (!doctorUserId) return {};
  const user = await storage.getUserById(doctorUserId);
  if (!user) return {};
  const { password: _, ...safeUser } = user as any;
  return {
    userToken: generateUserToken(String(user.id)),
    user: safeUser,
  };
}

const adminTokens = new Set<string>();

const appSettings: { bookingWhatsApp: string } = {
  bookingWhatsApp: "918448073838",
};

type BuiltinOverride = { title: string | null; questions: string[] | null; description: string | null; scoringRules: any[] | null };
const builtinAssessmentOverrides: Record<string, BuiltinOverride> = {
  "partner-compatibility": { title: null, questions: null, description: null, scoringRules: null },
  "ocd-severity": { title: null, questions: null, description: null, scoringRules: null },
};
// backward-compat alias
const builtinAssessmentOverride = builtinAssessmentOverrides["partner-compatibility"];

function getWellnessOverallMeta(pct: number): { emoji: string; advice: string[] } {
  if (pct >= 80) return {
    emoji: "🌟",
    advice: ["Continue current habits and routines", "Consider leadership or mentoring roles", "Focus on growth, creativity, and innovation"],
  };
  if (pct >= 60) return {
    emoji: "👍",
    advice: ["Improve stress management (breaks, boundaries)", "Work on emotional awareness and communication", "Introduce structured self-care routines"],
  };
  if (pct >= 40) return {
    emoji: "⚠️",
    advice: ["Recommend guided counseling sessions", "Introduce workload restructuring or support", "Practice emotional regulation techniques", "Encourage regular check-ins with HR/wellness teams"],
  };
  return {
    emoji: "🚨",
    advice: ["Strong recommendation for professional psychological support", "Immediate workload reassessment", "Introduce burnout recovery plan", "Frequent monitoring (weekly check-ins)"],
  };
}

function buildWellnessEmailContent(params: {
  name: string;
  overallPct: number;
  overallLabel: string;
  overallEmoji: string;
  advice: string[];
  categoryResults: Array<{ emoji: string; name: string; score: number; maxScore: number; band: string; bandColor: string; percentage: number }>;
}): { subject: string; html: string; text: string } {
  const { name, overallPct, overallLabel, overallEmoji, advice, categoryResults } = params;

  const catRows = categoryResults.map((cr) => `
    <tr>
      <td style="padding:12px 16px;border-bottom:1px solid #f0f0f0;">
        <span style="font-size:18px;">${cr.emoji}</span>
        <strong style="margin-left:8px;color:#1a1a1a;">${cr.name}</strong>
      </td>
      <td style="padding:12px 16px;border-bottom:1px solid #f0f0f0;text-align:center;">
        <span style="color:${cr.bandColor};font-weight:700;">${cr.score}/${cr.maxScore}</span>
        <br/><small style="color:#6b6b6b;">${cr.band}</small>
      </td>
      <td style="padding:12px 16px;border-bottom:1px solid #f0f0f0;text-align:center;">
        <div style="background:#f5f5f5;border-radius:8px;height:8px;width:100px;margin:0 auto;">
          <div style="background:${cr.bandColor};border-radius:8px;height:8px;width:${cr.percentage}%;"></div>
        </div>
        <small style="color:#6b6b6b;">${cr.percentage}%</small>
      </td>
    </tr>`).join("");

  const adviceRows = advice.map((a) =>
    `<li style="margin-bottom:8px;color:#374151;line-height:1.6;">${a}</li>`
  ).join("");

  let statusBg = "#43A047";
  if (overallPct < 40) statusBg = "#E53935";
  else if (overallPct < 60) statusBg = "#FB8C00";
  else if (overallPct < 80) statusBg = "#66BB6A";

  const html = `<!DOCTYPE html><html>
<head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<div style="max-width:600px;margin:32px auto;background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
  <div style="background:linear-gradient(135deg,#FF6B2C,#FFA366);padding:36px 32px;text-align:center;">
    <div style="font-size:40px;margin-bottom:8px;">🧘</div>
    <h1 style="margin:0;color:#fff;font-size:24px;font-weight:700;">Wellness Assessment Report</h1>
    <p style="margin:8px 0 0;color:rgba(255,255,255,0.85);font-size:15px;">Imperfectly Corporate Employee Wellness</p>
  </div>
  <div style="padding:32px;">
    <p style="color:#6b6b6b;font-size:15px;margin-top:0;">Hi <strong style="color:#1a1a1a;">${name}</strong>,</p>
    <p style="color:#6b6b6b;font-size:14px;line-height:1.6;">Here are your results from the Corporate Employee Wellness Assessment.</p>
    <div style="background:#f9fafb;border-radius:16px;padding:24px;text-align:center;margin:24px 0;border:3px solid ${statusBg};">
      <div style="font-size:40px;margin-bottom:8px;">${overallEmoji}</div>
      <div style="font-size:52px;font-weight:800;color:${statusBg};line-height:1;">${overallPct}%</div>
      <div style="font-size:20px;font-weight:700;color:${statusBg};margin-top:6px;">${overallLabel}</div>
      <div style="font-size:13px;color:#6b6b6b;margin-top:6px;">Overall Wellness Score</div>
    </div>
    <h2 style="font-size:17px;font-weight:700;color:#1a1a1a;margin-bottom:16px;">Category Breakdown</h2>
    <table style="width:100%;border-collapse:collapse;border-radius:12px;overflow:hidden;border:1px solid #f0f0f0;">
      <thead>
        <tr style="background:#f9fafb;">
          <th style="padding:12px 16px;text-align:left;font-size:12px;color:#6b6b6b;text-transform:uppercase;letter-spacing:0.5px;">Category</th>
          <th style="padding:12px 16px;text-align:center;font-size:12px;color:#6b6b6b;text-transform:uppercase;letter-spacing:0.5px;">Score</th>
          <th style="padding:12px 16px;text-align:center;font-size:12px;color:#6b6b6b;text-transform:uppercase;letter-spacing:0.5px;">Level</th>
        </tr>
      </thead>
      <tbody>${catRows}</tbody>
    </table>
    <div style="margin-top:28px;background:#fff8f5;border-left:4px solid ${statusBg};border-radius:8px;padding:20px;">
      <h3 style="margin:0 0 14px;font-size:16px;font-weight:700;color:#1a1a1a;">Recommended Actions</h3>
      <ul style="margin:0;padding-left:20px;">${adviceRows}</ul>
    </div>
    <div style="margin-top:28px;background:#f9fafb;border-radius:12px;padding:16px;text-align:center;">
      <p style="margin:0;font-size:13px;color:#6b6b6b;line-height:1.6;">
        This is a self-screening tool, not a clinical diagnosis.<br/>
        Please consult a mental health professional for a thorough evaluation.
      </p>
    </div>
  </div>
  <div style="background:#f9fafb;padding:20px 32px;text-align:center;border-top:1px solid #f0f0f0;">
    <p style="margin:0;font-size:13px;color:#9ca3af;">Sent by <strong style="color:#FF6B2C;">Imperfectly</strong> · Your mental wellness companion</p>
  </div>
</div>
</body></html>`;

  const text = `Wellness Assessment Report for ${name}\n\nOverall Score: ${overallPct}% — ${overallLabel}\n\nCategory Results:\n${categoryResults.map((cr) => `• ${cr.emoji} ${cr.name}: ${cr.score}/${cr.maxScore} (${cr.band})`).join("\n")}\n\nRecommended Actions:\n${advice.map((a) => `• ${a}`).join("\n")}\n\nThis is a self-screening tool, not a clinical diagnosis.`;

  return { subject: `Your Wellness Report — ${overallEmoji} ${overallLabel} (${overallPct}%)`, html, text };
}

// Module-level cache so any route handler can bust it immediately.
let _doctorsCache: { data: any[]; ts: number } | null = null;
const DOCTORS_CACHE_TTL = 60_000;

export async function registerRoutes(app: Express): Promise<Server> {
  await storage.ensureDefaultAdmin();
  await storage.seedMusicTracks();
  // Back-fill a synthetic placeholder email for any pre-existing expert
  // row missing one BEFORE we touch the experts table further. The schema
  // marks doctors.email as NOT NULL, so this guarantees subsequent inserts
  // and a future `db:push` won't trip over legacy NULL rows. Idempotent.
  await storage.backfillDoctorEmails();
  await storage.seedDoctors();
  // Assign the public IMP… display code to any expert that doesn't have
  // one yet (existing/seeded rows). Idempotent on subsequent boots.
  await storage.backfillDoctorDisplayCodes();
  // Pair every expert with a patient profile so a single login can switch
  // between Expert Mode and Patient Mode. Runs after the email back-fill so
  // synthetic placeholder rows are skipped automatically.
  await storage.pairExpertsWithPatientProfiles();
  await storage.seedDoctorServicesAndPackages();
  await storage.seedServiceCatalogueIfEmpty();

  // Smart "open in app" redirect used by transactional emails ("View in App",
  // "Open Wallet", etc.). Tries the imperfectly:// custom scheme first so the
  // mobile app opens directly when installed, then falls back to the web
  // version after a short timeout. Works in any email client because the
  // email itself only links to a plain https:// URL.
  app.get("/open", (req: Request, res: Response) => {
    const rawTo = typeof req.query.to === "string" ? req.query.to : "/";
    // Whitelist: must be an in-app path, not an absolute URL.
    const safePath = rawTo.startsWith("/") && !rawTo.startsWith("//") ? rawTo : "/";
    const baseUrl = (process.env.APP_BASE_URL
      || (process.env.REPLIT_DOMAINS?.split(",")[0]?.trim() && `https://${process.env.REPLIT_DOMAINS!.split(",")[0].trim()}`)
      || (process.env.REPLIT_DEV_DOMAIN && `https://${process.env.REPLIT_DEV_DOMAIN}`)
      || "https://imperfectly.co").replace(/\/$/, "");
    const deepLink = `imperfectly://${safePath.replace(/^\//, "")}`;
    const webFallback = `${baseUrl}${safePath}`;
    res.set("Cache-Control", "no-store");
    res.send(`<!doctype html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Opening Imperfectly…</title>
<style>
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#FBF7F4;color:#2A2522;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;text-align:center}
  .card{max-width:380px;background:#fff;border-radius:16px;padding:28px 24px;box-shadow:0 4px 24px rgba(0,0,0,.06)}
  h1{font-size:18px;margin:0 0 8px}
  p{font-size:14px;color:#7A716C;margin:0 0 16px;line-height:1.5}
  a{display:inline-block;background:#FF6B35;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;margin-top:8px}
  .alt{display:block;margin-top:14px;color:#7A716C;font-size:13px;text-decoration:underline}
</style>
</head><body>
<div class="card">
  <h1>Opening Imperfectly…</h1>
  <p id="msg">If the app doesn't open automatically, use the buttons below.</p>
  <a id="openApp" href="${deepLink}">Open in App</a>
  <a class="alt" id="openWeb" href="${webFallback}">Continue to web version</a>
</div>
<script>
(function(){
  var deep = ${JSON.stringify(deepLink)};
  var web  = ${JSON.stringify(webFallback)};
  var ua = navigator.userAgent || "";
  var isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  if (!isMobile) { window.location.replace(web); return; }
  var fallbackTimer = setTimeout(function(){ window.location.replace(web); }, 1800);
  var stopFallback = function(){ clearTimeout(fallbackTimer); };
  document.addEventListener("visibilitychange", function(){
    if (document.hidden) stopFallback();
  });
  window.addEventListener("pagehide", stopFallback);
  window.addEventListener("blur", stopFallback);
  setTimeout(function(){ window.location.href = deep; }, 50);
})();
</script>
</body></html>`);
  });

  app.post("/api/auth/register", async (req: Request, res: Response) => {
    try {
      const { fullName, email, phone, age, city, zipCode, bio, password } = req.body;
      if (!fullName || !email || !phone || !age || !city || !zipCode || !password) {
        return res.status(400).json({ error: "All fields except bio are required" });
      }
      const existing = await storage.getUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: "Email already registered" });
      }
      // Atomically create the user AND enqueue the outbox event in one DB
      // transaction so both succeed or both fail (transactional outbox pattern).
      const user = await db.transaction(async (tx) => {
        const hashed = hashPassword(password);
        const [u] = await tx.insert(users).values({
          fullName, email, phone, age, city, zipCode, bio: bio ?? null, password: hashed,
        }).returning();
        await enqueueEvent("user.created", "user", String(u.id), {
          id: u.id, fullName: u.fullName, email: u.email,
          phone: u.phone ?? null, age: u.age ?? null, city: u.city ?? null,
          zipCode: u.zipCode ?? null, bio: u.bio ?? null,
          profileImage: u.profileImage ?? null,
          createdAt: (u.createdAt as Date | null)?.toISOString?.() ?? null,
        }, tx);
        return u;
      });
      const { password: _, ...safeUser } = user;
      const token = generateUserToken(String(safeUser.id));
      // Welcome bonus: credit ₹100 (10000 paise) to the new user's wallet.
      // Non-blocking — registration must succeed even if the wallet write fails
      // (the user can be credited later by an admin if needed).
      try {
        await db.transaction(async (tx) => {
          const wt = await storage.addToWallet(String(user.id), 10000, "Welcome bonus — ₹100 added on signup", {}, tx);
          await enqueueEvent("wallet.transaction", "wallet_transaction", String(wt?.id ?? `welcome-${user.id}`), {
            userId: String(user.id), type: "topup", amount: 10000,
            description: "Welcome bonus — ₹100 added on signup",
            status: "completed", balanceAfter: wt.newBalance,
          }, tx);
        });
      } catch (e: any) {
        console.error("[register] welcome bonus failed for user", user.id, e?.message || e);
      }
      // Auto-link any expert private patient records that share this email
      // (fire-and-forget — registration succeeds even if this fails).
      storage.linkPrivatePatientsByEmail(String(user.id), user.email).catch((e: any) =>
        console.error("[register] auto-link private patients failed:", e?.message ?? e)
      );

      // Fire-and-forget welcome + admin notice
      notifyWelcome({
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        city: user.city || undefined,
      });
      res.status(201).json({ ...safeUser, token });

      // Fire-and-forget: push newly self-registered patient into the portal so
      // they appear there immediately (no expert assigned yet — the portal
      // creates an unassigned patient record). Suppressed when bridge secret
      // is not configured (dev / environments without a portal).
      if (PORTAL_BRIDGE_SECRET) {
        void (async () => {
          try {
            const resp = await fetch(`${PORTAL_BASE_URL}/api/bridge/create-patient`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Bridge-Secret": PORTAL_BRIDGE_SECRET!,
              },
              body: JSON.stringify({
                name:  user.fullName,
                email: user.email,
                phone: user.phone  ?? undefined,
                age:   user.age    ?? undefined,
                // expertEmail intentionally omitted — self-registration
              }),
            });
            console.log(`[portal-bridge] self-register create-patient → HTTP ${resp.status}`);
          } catch (e: any) {
            console.error("[portal-bridge] self-register create-patient failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message || "Registration failed" });
    }
  });

  app.post("/api/auth/login", async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;
      const user = await storage.validateUser(email, password);
      if (!user) {
        return res.status(401).json({ error: "Invalid email or password" });
      }
      const { password: _, ...safeUser } = user;
      const token = generateUserToken(String(safeUser.id));
      // If this user is paired with an expert profile, hand back the expert
      // token + sanitised expert object too so the client can switch modes
      // without a second login round-trip. Solo patient accounts get the
      // legacy single-token shape unchanged.
      const pair = await buildPairedExpertSlot(String(safeUser.id));
      res.json({ ...safeUser, token, ...pair });
    } catch (error: any) {
      res.status(500).json({ error: error.message || "Login failed" });
    }
  });

  // Unified login: a single endpoint that works for both patients and
  // experts so the mobile app can show one login form. Tries the patients
  // table first (the common case), then falls back to the experts table.
  // Returns a uniform `{ ...account, token, role }` shape so the client can
  // route to the right dashboard. The two legacy endpoints
  // (`/api/auth/login`, `/api/auth/expert/login`) are kept intact above for
  // backwards compatibility (e.g. older app versions in the wild).
  app.post("/api/auth/login-unified", async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body || {};
      if (!email || !password || typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({ error: "Email and password are required" });
      }
      const normalized = email.trim().toLowerCase();

      const user = await storage.validateUser(normalized, password);
      if (user) {
        // DUAL-ROLE PREFERENCE: if this user is paired to an expert row,
        // land them in EXPERT MODE by default. Experts are far more likely
        // to use the expert side first (manage clients, appointments,
        // availability); the patient side is one tap away via the role
        // badge. Without this preference, the user-table-first lookup
        // would always default paired accounts to Patient Mode.
        const pairedDoc = await storage.getDoctorByUserId(String(user.id));
        if (pairedDoc) {
          const { password: _dpw, ...safeDoc } = pairedDoc as any;
          const { password: _upw, ...safeUser } = user as any;
          const expertToken = generateExpertToken(pairedDoc.id);
          const userToken = generateUserToken(String(user.id));
          return res.json({
            ...safeDoc,
            token: expertToken,
            role: "expert",
            userToken,
            user: safeUser,
          });
        }
        const { password: _, ...safeUser } = user;
        const token = generateUserToken(String(safeUser.id));
        return res.json({ ...safeUser, token, role: "user" });
      }

      const doc = await storage.validateDoctor(normalized, password);
      if (doc) {
        const { password: _, ...safeDoc } = doc;
        const token = generateExpertToken(doc.id);
        // Paired patient (if any) — adds `userToken` + `user`.
        const pair = await buildPairedUserSlot(doc.userId);
        return res.json({ ...safeDoc, token, role: "expert", ...pair });
      }

      // Single generic 401 — never leak which table the email exists in.
      return res.status(401).json({ error: "Invalid email or password" });
    } catch (error: any) {
      res.status(500).json({ error: error.message || "Login failed" });
    }
  });

  // ============== Expert (Doctor) auth & dashboard ==============
  app.post("/api/auth/expert/login", async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;
      if (!email || !password) return res.status(400).json({ error: "Email and password required" });
      const doc = await storage.validateDoctor(String(email).trim().toLowerCase(), password);
      if (!doc) return res.status(401).json({ error: "Invalid email or password" });
      const { password: _, ...safeDoc } = doc;
      const token = generateExpertToken(doc.id);
      // Paired patient profile, if one exists. Empty for solo experts so
      // the response stays backwards compatible.
      const pair = await buildPairedUserSlot(doc.userId);
      res.json({ ...safeDoc, token, ...pair });
    } catch (error: any) {
      res.status(500).json({ error: error.message || "Login failed" });
    }
  });

  app.get("/api/expert/me", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc) return res.status(404).json({ error: "Expert not found" });
      const { password: _, ...safeDoc } = doc as any;
      res.json(safeDoc);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/appointments", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const list = await storage.getAppointmentsByDoctor(doctorId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/expert/appointments/:id", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment id" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.doctorId !== doctorId) return res.status(403).json({ error: "Forbidden" });
      const { status, notes, meetingLink, appointmentDate, appointmentTime, mode } = req.body;
      const updates: Record<string, any> = {};
      if (status) updates.status = status;
      if (notes !== undefined) updates.notes = notes;
      if (meetingLink !== undefined) updates.meetingLink = meetingLink;
      if (appointmentDate) updates.appointmentDate = appointmentDate;
      if (appointmentTime) updates.appointmentTime = appointmentTime;
      if (mode) updates.mode = mode;
      const updated = await db.transaction(async (tx) => {
        const u = await storage.updateAppointment(id, updates, tx);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id, status: updates.status ?? u?.status,
          appointmentDate: updates.appointmentDate ?? u?.appointmentDate,
          appointmentTime: updates.appointmentTime ?? u?.appointmentTime,
          notes: updates.notes ?? null,
        }, tx);
        return u;
      });
      res.json(updated);

      // Fire-and-forget: push status change to the portal if this appointment
      // originated from (or was synced to) the portal.
      if (status && PORTAL_BRIDGE_SECRET && existing.portalAppointmentId) {
        const portalApptId = existing.portalAppointmentId;
        void (async () => {
          try {
            const resp = await fetch(
              `${PORTAL_BASE_URL}/api/bridge/appointment/${portalApptId}`,
              {
                method: "PATCH",
                headers: {
                  "Content-Type": "application/json",
                  "X-Bridge-Secret": PORTAL_BRIDGE_SECRET!,
                },
                body: JSON.stringify({ status }),
              },
            );
            console.log(`[portal-bridge] PATCH appointment/${portalApptId} → HTTP ${resp.status}`);
          } catch (e: any) {
            console.error("[portal-bridge] PATCH appointment failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/expert/appointments/:id/complete — mark a confirmed appt as Completed
  // and deduct the ₹50 session fee from the expert's wallet atomically.
  app.post("/api/expert/appointments/:id/complete", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment id" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.doctorId !== doctorId) return res.status(403).json({ error: "Forbidden" });
      if (existing.status !== "Confirmed") return res.status(400).json({ error: "Only confirmed appointments can be completed" });
      const doc = await storage.getDoctorById(doctorId);
      if (!doc?.userId) return res.status(400).json({ error: "Expert account not linked to a wallet" });

      const patient = await storage.getUserById(existing.userId);
      const patientLabel = patient?.fullName ? `: ${patient.fullName}` : "";

      const SESSION_FEE_PAISE = 5000; // ₹50
      const result = await db.transaction(async (tx) => {
        const walletTx = await storage.deductFromWallet(
          doc.userId!, SESSION_FEE_PAISE,
          `Session fee${patientLabel}`,
          id, tx
        );
        const appt = await storage.updateAppointment(id, { status: "Completed" }, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(walletTx.id), {
          userId: doc.userId, type: "payment", amount: SESSION_FEE_PAISE,
          description: `Session fee${patientLabel}`,
          newBalance: walletTx.newBalance,
        }, tx);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id, status: "Completed",
          appointmentDate: existing.appointmentDate,
          appointmentTime: existing.appointmentTime,
        }, tx);
        return { appointment: appt, walletBalance: walletTx.newBalance, transaction: walletTx };
      });
      res.json(result);

      if (PORTAL_BRIDGE_SECRET && existing.portalAppointmentId) {
        const portalApptId = existing.portalAppointmentId;
        void (async () => {
          try {
            await fetch(`${PORTAL_BASE_URL}/api/bridge/appointment/${portalApptId}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json", "X-Bridge-Secret": PORTAL_BRIDGE_SECRET! },
              body: JSON.stringify({ status: "Completed" }),
            });
          } catch (e: any) {
            console.error("[portal-bridge] PATCH complete failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error: any) {
      if ((error.message ?? "").includes("Insufficient wallet balance")) {
        return res.status(402).json({ error: "Insufficient wallet balance. Please top up your wallet to complete this session." });
      }
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/expert/appointments/:id/notes — fetch session notes (expert-only)
  app.get("/api/expert/appointments/:id/notes", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment id" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.doctorId !== doctorId) return res.status(403).json({ error: "Forbidden" });
      const note = await storage.getAppointmentNote(id);
      res.json(note ?? null);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // POST /api/expert/appointments/:id/notes — create or update session notes (expert-only)
  app.post("/api/expert/appointments/:id/notes", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment id" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.doctorId !== doctorId) return res.status(403).json({ error: "Forbidden" });
      const {
        sessionDate, sessionTime,
        concernTargeted, subjectiveAccount, objectiveAccount,
        interventionUtilised, homework,
        nextAppointmentDate, nextAppointmentTime,
      } = req.body;
      const note = await storage.upsertAppointmentNote(id, doctorId, {
        sessionDate: sessionDate ?? null,
        sessionTime: sessionTime ?? null,
        concernTargeted: concernTargeted ?? null,
        subjectiveAccount: subjectiveAccount ?? null,
        objectiveAccount: objectiveAccount ?? null,
        interventionUtilised: interventionUtilised ?? null,
        homework: homework ?? null,
        nextAppointmentDate: nextAppointmentDate ?? null,
        nextAppointmentTime: nextAppointmentTime ?? null,
      });
      res.json(note);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.put("/api/expert/availability", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { availability } = req.body;
      if (!availability || typeof availability !== "object") {
        return res.status(400).json({ error: "availability object required" });
      }
      const updated = await db.transaction(async (tx) => {
        const u = await storage.updateDoctor(doctorId, { availability }, tx);
        await enqueueEvent("doctor.updated", "doctor", String(doctorId), {
          id: u.id, doctorId: u.doctorId, name: u.name,
          email: u.email, expertType: u.expertType,
          status: u.status ?? "active",
          photoUrl: u.photoUrl ?? null, area: u.area ?? null,
          city: u.city ?? null, pincode: u.pincode ?? null,
          experienceYears: u.experienceYears ?? 0,
          skills: u.skills ?? [], consultationModes: u.consultationModes ?? [],
          specialties: u.specialties ?? [], qualifications: u.qualifications ?? [],
          languages: u.languages ?? [], consultationFee: u.consultationFee ?? 0,
          availability: u.availability ?? {},
        }, tx);
        return u;
      });
      const { password: _, ...safe } = updated;
      // Bust the public doctors cache so patients see the new schedule instantly.
      _doctorsCache = null;
      res.json(safe);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/expert/profile", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const allowed = ["name", "photoUrl", "area", "city", "pincode", "experienceYears", "skills", "consultationModes", "specialties", "languages", "consultationFee", "expertType", "qualifications", "registrationNumber", "stampUrl"];
      const updates: Record<string, any> = {};
      for (const key of allowed) {
        if (key in req.body) updates[key] = req.body[key];
      }
      if (Object.keys(updates).length === 0) {
        const doc = await storage.getDoctorById(doctorId);
        if (!doc) return res.status(404).json({ error: "Expert not found" });
        const { password: _, ...safe } = doc;
        return res.json(safe);
      }
      const updated = await db.transaction(async (tx) => {
        const u = await storage.updateDoctor(doctorId, updates, tx);
        await enqueueEvent("doctor.updated", "doctor", String(doctorId), {
          id: u.id, doctorId: u.doctorId, name: u.name,
          email: u.email, expertType: u.expertType,
          status: u.status ?? "active",
          photoUrl: u.photoUrl ?? null, area: u.area ?? null,
          city: u.city ?? null, pincode: u.pincode ?? null,
          experienceYears: u.experienceYears ?? 0,
          skills: u.skills ?? [], consultationModes: u.consultationModes ?? [],
          specialties: u.specialties ?? [], qualifications: u.qualifications ?? [],
          languages: u.languages ?? [], consultationFee: u.consultationFee ?? 0,
          availability: u.availability ?? {},
        }, tx);
        return u;
      });
      const { password: _, ...safe } = updated;
      _doctorsCache = null;
      res.json(safe);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/expert/password", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { currentPassword, newPassword } = req.body || {};
      if (typeof currentPassword !== "string" || !currentPassword) {
        return res.status(400).json({ error: "Current password is required" });
      }
      if (typeof newPassword !== "string" || newPassword.length < 6) {
        return res.status(400).json({ error: "New password must be at least 6 characters" });
      }
      // Verify the current password against the stored hash before letting
      // the expert rotate it. Without this check, anyone with a valid expert
      // token (e.g. a stolen device or shared session) could silently change
      // the password and lock out the real expert.
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.password) {
        return res.status(404).json({ error: "Expert not found" });
      }
      if (doc.password !== hashPassword(currentPassword)) {
        return res.status(400).json({ error: "Current password is incorrect" });
      }
      if (currentPassword === newPassword) {
        return res.status(400).json({ error: "New password must be different from the current password" });
      }
      await db.transaction(async (tx) => {
        const newHash = await storage.updateDoctorPassword(doctorId, newPassword, tx);
        // passwordHash is SHA-256(SESSION_SECRET + ":" + plaintext) — this is the
        // hashing scheme used throughout this codebase (not bcrypt). The portal
        // must accept and store this value as-is; it must not re-hash it.
        await enqueueEvent("doctor.password_changed", "doctor", String(doctorId), {
          id: doctorId, passwordHash: newHash, changedAt: new Date().toISOString(), method: "self-service",
          hashAlgorithm: "sha256-salted",
        }, tx);
      });
      res.json({ message: "Password updated" });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Self-service email update for the signed-in expert. Mirrors the admin
  // edit endpoint's validation (format + lowercase normalization + uniqueness)
  // so the synthetic-placeholder badge in the admin UI clears the moment the
  // expert sets a real address. We deliberately keep this on a separate route
  // from `/api/expert/profile` so the email path can require its own checks
  // (and so the existing profile editor can't accidentally alter the login
  // identity by including `email` in its payload).
  app.patch("/api/expert/me", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const raw = req.body?.email;
      if (typeof raw !== "string") {
        return res.status(400).json({ error: "Email is required" });
      }
      const email = raw.trim().toLowerCase();
      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
      }
      // Block the synthetic placeholder domain explicitly — accepting it
      // would let an expert "change" their email back to the unreachable
      // placeholder and silently re-disable password-reset delivery.
      if (isSyntheticDoctorEmail(email)) {
        return res.status(400).json({ error: "Please use a real email address" });
      }
      const existing = await storage.getDoctorById(doctorId);
      if (!existing) return res.status(404).json({ error: "Expert not found" });

      // Uniqueness pre-check (the DB unique constraint is the ultimate
      // source of truth — we still catch and translate that below — but
      // checking here lets us return a friendlier message before hitting
      // the constraint).
      if (email !== (existing.email || "").toLowerCase()) {
        const clash = await storage.getDoctorByEmail(email);
        if (clash && clash.id !== doctorId) {
          return res.status(409).json({ error: "Another expert is already using this email" });
        }
      }

      const updated = await db.transaction(async (tx) => {
        const u = await storage.updateDoctor(doctorId, { email }, tx);
        await enqueueEvent("doctor.updated", "doctor", String(doctorId), {
          id: u.id, doctorId: u.doctorId, name: u.name,
          email: u.email, expertType: u.expertType,
          status: u.status ?? "active",
          photoUrl: u.photoUrl ?? null, area: u.area ?? null,
          city: u.city ?? null, pincode: u.pincode ?? null,
          experienceYears: u.experienceYears ?? 0,
          skills: u.skills ?? [], consultationModes: u.consultationModes ?? [],
          specialties: u.specialties ?? [], qualifications: u.qualifications ?? [],
          languages: u.languages ?? [], consultationFee: u.consultationFee ?? 0,
          availability: u.availability ?? {},
        }, tx);
        return u;
      });
      const { password: _, ...safe } = updated;
      res.json(safe);
    } catch (error: any) {
      // Narrow detection for the email-uniqueness violation. We match on the
      // constraint name (`doctors_email_unique`), the qualified column
      // (`doctors.email`), or Postgres's standard `Key (email)=...` form —
      // but NOT the bare token "email", which would misclassify any unrelated
      // error message that happens to mention email as a 409 conflict.
      const msg = String(error?.message || "");
      if (/doctors_email_unique|doctors\.email|\(email\)=/i.test(msg)) {
        return res.status(409).json({ error: "Another expert is already using this email" });
      }
      res.status(500).json({ error: error.message });
    }
  });

  // ── Portal SSO Bridge ─────────────────────────────────────────────────────
  // Generates a short-lived (5 min), single-use signed token that the portal
  // can verify via POST /api/portal/sso-token/consume. Accepts both patient
  // and expert Bearer tokens so both app contexts work through one endpoint.
  // ── GET /api/portal/activation ─────────────────────────────────────────────
  // Returns { activated: boolean } for the authenticated patient.
  app.get("/api/portal/activation", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const user = await storage.getUserById(userId);
      res.json({ activated: user?.portalActivated ?? false });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/portal/sso-token", async (req: Request, res: Response) => {
    try {
      const bearer = req.headers.authorization;
      if (!bearer?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Authentication required" });
      }
      const rawToken = bearer.slice(7);

      // Try patient token first
      let userId: string | null = null;
      let role: "client" | "expert" = "client";
      let email: string | null = null;
      let name: string | null = null;

      const patientUserId = verifyUserToken(rawToken);
      // dbUserId is stored in portal_sso_tokens.user_id (FK → users.id, nullable)
      let dbUserId: string | null = null;
      let payloadUserId: string   = "";

      if (patientUserId) {
        const user = await storage.getUserById(patientUserId);
        if (!user) return res.status(401).json({ error: "User not found" });
        userId    = patientUserId;
        dbUserId  = patientUserId;     // valid FK
        role      = "client";
        email     = user.email;
        name      = user.fullName;
        payloadUserId = patientUserId;
      } else {
        // Try expert token
        const doctorId = verifyExpertToken(rawToken);
        if (doctorId) {
          const doctor = await storage.getDoctorById(doctorId);
          if (doctor) {
            userId        = String(doctor.id);
            dbUserId      = doctor.userId ?? null; // may be null — column is nullable
            role          = "expert";
            email         = doctor.email;
            name          = doctor.name;
            payloadUserId = String(doctor.id);     // numeric doctor PK for portal lookup
          }
        }
      }

      if (!userId || !email) {
        return res.status(401).json({ error: "Invalid or expired token" });
      }

      if (!PORTAL_BRIDGE_SECRET) {
        // Bridge not configured — return null token so client falls back to direct URL
        return res.json({ token: null });
      }

      const jti = randomBytes(16).toString("hex");
      const exp = Math.floor(Date.now() / 1000) + 5 * 60; // 5 minutes
      const payload = { jti, userId: payloadUserId, role, email, name, exp };
      const ssoToken = generatePortalSsoJwt(payload);

      await storage.createPortalSsoToken(jti, dbUserId, new Date(exp * 1000));

      // Opportunistically clean up stale tokens (non-blocking)
      void storage.cleanupExpiredPortalSsoTokens().catch(e =>
        console.error("[portal-sso] cleanup failed:", e?.message ?? e)
      );

      return res.json({ token: ssoToken });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // ── Portal appointment webhook (portal → app) ──────────────────────────────
  //
  // Called by the portal backend whenever an appointment is created, updated,
  // or cancelled. Authenticated via X-Bridge-Secret. Idempotent on
  // portalAppointmentId so webhook retries never produce duplicates.
  //
  // Request body:
  //   event            : 'created' | 'updated' | 'cancelled'
  //   portalAppointmentId : string (portal's UUID for the appointment)
  //   patientEmail     : string
  //   expertEmail      : string
  //   date             : string  (YYYY-MM-DD)
  //   time             : string  (e.g. "10:30 AM")
  //   mode             : string
  //   notes?           : string
  //   status?          : string  (for 'updated' events)
  //
  // Returns 200 { ok, appAppointmentId } on success.
  // Returns 4xx on bad secret or missing fields.
  // Returns 5xx on DB error (portal should retry on 5xx).
  app.post("/api/portal/appointment-webhook", async (req: Request, res: Response) => {
    try {
      const secret = req.headers["x-bridge-secret"];
      if (!PORTAL_BRIDGE_SECRET || secret !== PORTAL_BRIDGE_SECRET) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { event, portalAppointmentId, patientEmail, expertEmail, date, time, mode, notes, status } = req.body || {};

      if (!event || !portalAppointmentId) {
        return res.status(400).json({ error: "event and portalAppointmentId are required" });
      }

      if (event === "created") {
        // Idempotent check — if we already have this appointment, return its id
        const existing = await storage.getAppointmentByPortalId(String(portalAppointmentId));
        if (existing) {
          return res.json({ ok: true, appAppointmentId: existing.id, duplicate: true });
        }

        if (!patientEmail || !expertEmail || !date || !time || !mode) {
          return res.status(400).json({ error: "patientEmail, expertEmail, date, time, and mode are required for created events" });
        }

        // Look up patient user by email (normalize to avoid case-mismatch 422s)
        const normalizedPatientEmail = String(patientEmail).trim().toLowerCase();
        const normalizedExpertEmail  = String(expertEmail).trim().toLowerCase();
        const patientUser = await storage.getUserByEmail(normalizedPatientEmail);
        if (!patientUser) {
          return res.status(422).json({ error: `No app user found for patient email ${normalizedPatientEmail}` });
        }

        // Look up expert (doctor) by email
        const expert = await storage.getDoctorByEmail(normalizedExpertEmail);
        if (!expert) {
          return res.status(422).json({ error: `No expert found for email ${normalizedExpertEmail}` });
        }

        let appt;
        try {
          appt = await storage.createAppointment({
            userId: patientUser.id,
            doctorId: expert.id,
            appointmentDate: String(date),
            appointmentTime: String(time),
            mode: String(mode),
            notes: notes ? String(notes) : null,
            status: "Confirmed",
            paymentStatus: "Paid",
            portalAppointmentId: String(portalAppointmentId),
          });
        } catch (insertErr: any) {
          // Handle unique-constraint race: a concurrent duplicate webhook fired
          // between our check-then-insert. Treat the collision as idempotent success.
          if (insertErr?.code === "23505") {
            const race = await storage.getAppointmentByPortalId(String(portalAppointmentId));
            if (race) return res.json({ ok: true, appAppointmentId: race.id, duplicate: true });
          }
          throw insertErr;
        }

        // Generate Google Meet link for online appointments (fire-and-forget update)
        if (/online|video|audio|chat|phone/i.test(String(mode))) {
          tryCreateMeetLink(String(date), String(time)).then(link => {
            if (link) storage.updateAppointment(appt.id, { meetingLink: link }).catch(() => {});
          }).catch(() => {});
        }

        return res.json({ ok: true, appAppointmentId: appt.id });

      } else if (event === "updated" || event === "cancelled") {
        const existing = await storage.getAppointmentByPortalId(String(portalAppointmentId));
        if (!existing) {
          // Not in the app yet — nothing to update; respond 200 so portal doesn't retry
          return res.json({ ok: true, appAppointmentId: null, skipped: true });
        }
        const updates: Record<string, any> = {};
        if (event === "cancelled") {
          updates.status = "Cancelled";
        } else if (status) {
          updates.status = String(status);
        }
        if (date)  updates.appointmentDate = String(date);
        if (time)  updates.appointmentTime = String(time);
        if (mode)  updates.mode = String(mode);
        if (notes !== undefined) updates.notes = notes ? String(notes) : null;

        const updated = await storage.updateAppointment(existing.id, updates);
        return res.json({ ok: true, appAppointmentId: updated.id });

      } else {
        return res.status(400).json({ error: `Unknown event: ${event}` });
      }
    } catch (error: any) {
      console.error("[portal-webhook] appointment-webhook error:", error?.message ?? error);
      return res.status(500).json({ error: error.message });
    }
  });

  // Called by the portal backend to validate and consume an SSO token.
  // The portal verifies the JWT signature itself (using PORTAL_BRIDGE_SECRET),
  // then calls this endpoint with just the jti to enforce single-use in the DB.
  // Separating verification from consumption keeps the consume path simple and
  // ensures the DB write is the definitive single-use gate.
  app.post("/api/portal/sso-token/consume", async (req: Request, res: Response) => {
    try {
      const secret = req.headers["x-bridge-secret"];
      if (!PORTAL_BRIDGE_SECRET || secret !== PORTAL_BRIDGE_SECRET) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const { jti } = req.body || {};
      if (!jti || typeof jti !== "string") {
        return res.status(400).json({ error: "jti is required" });
      }

      const result = await storage.consumePortalSsoToken(jti);
      // Contract: 404 = token not found OR expired (caller can't do anything
      // useful with an expired token, same as not-found); 409 = token exists
      // but was already consumed (replay attempt). 200 = consumed successfully.
      if (result === "not_found" || result === "expired")
        return res.status(404).json({ error: "Token not found or expired" });
      if (result === "already_used")
        return res.status(409).json({ error: "Token already used" });

      return res.json({ ok: true });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/private-patients", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patients = await storage.getExpertPrivatePatients(doctorId);
      res.json(patients);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/expert/private-patients", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { name, phone, email, age, gender, notes } = req.body || {};
      if (!name  || typeof name  !== "string" || !name.trim())  return res.status(400).json({ error: "Full name is required" });
      if (!phone || typeof phone !== "string" || !phone.trim()) return res.status(400).json({ error: "Mobile number is required" });
      if (!email || typeof email !== "string" || !email.trim()) return res.status(400).json({ error: "Email ID is required" });
      if (!age)                                                  return res.status(400).json({ error: "Age is required" });
      if (!gender || typeof gender !== "string" || !gender.trim()) return res.status(400).json({ error: "Gender is required" });

      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert not linked to a user account" });

      const isPsychiatristOrPhysician = doc.expertType === "Psychiatrist" || doc.expertType === "Physician";
      const PATIENT_COST_PAISE = isPsychiatristOrPhysician ? 5000 : 10000; // ₹50 for Psychiatrist/Physician, ₹100 for all others
      const patientCostRupees = PATIENT_COST_PAISE / 100;

      const wallet = await storage.getOrCreateWallet(doc.userId);
      if (wallet.balance < PATIENT_COST_PAISE) {
        return res.status(402).json({
          error: `Insufficient wallet balance. Adding a patient costs ₹${patientCostRupees}. Your current balance is ₹${Math.floor(wallet.balance / 100)}.`,
          balance: wallet.balance,
          cost: PATIENT_COST_PAISE,
        });
      }

      const patient = await storage.createExpertPrivatePatient(doctorId, {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        age: age ? parseInt(String(age), 10) : undefined,
        gender: gender.trim(),
        notes: notes?.trim() || undefined,
        registeredBy: doc.name || "Expert",
      });

      await storage.deductFromWallet(doc.userId, PATIENT_COST_PAISE, `Patient added: ${patient.name}`);

      res.status(201).json(patient);

      // Fire-and-forget: auto-register patient in users table (for Admin Dashboard)
      // and send welcome email with credentials. If account already exists, skip
      // creation but still activate portal.
      void (async () => {
        try {
          const normalizedEmail = patient.email.trim().toLowerCase();
          let existingUser = await storage.getUserByEmail(normalizedEmail);

          if (!existingUser) {
            // Generate a readable random password: Imp + 6 alphanumeric chars
            const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
            const rawPassword = "Imp" + Array.from({ length: 6 }, () =>
              charset[Math.floor(Math.random() * charset.length)]
            ).join("");

            const newUser = await storage.createUser({
              fullName: patient.name,
              email:    normalizedEmail,
              phone:    patient.phone  ?? "",
              password: rawPassword,
              age:      patient.age    ?? undefined,
              portalActivated: true,
            });

            // Link the private patient record to this new user for durable authz
            await db.execute(drizzleSql`
              UPDATE expert_private_patients
              SET linked_user_id = ${newUser.id}
              WHERE id = ${patient.id} AND linked_user_id IS NULL
            `);
            // Real-time: tell the newly linked patient their team is ready
            import("./dm-emitter").then(({ dmEmitToRoom }) =>
              dmEmitToRoom(`patient:${newUser.id}`, "team_updated", {})
            ).catch(() => {});

            // Resolve expert name for the email
            const docForEmail = await storage.getDoctorById(doctorId);

            notifyExpertPatientWelcome({
              fullName:   patient.name,
              email:      normalizedEmail,
              phone:      patient.phone ?? undefined,
              password:   rawPassword,
              expertName: docForEmail?.name ?? undefined,
            });
          } else {
            // Account already exists — just activate portal.
            // We do NOT auto-link linked_user_id here because the pre-existing account's
            // email ownership has not been independently verified (the user may have
            // self-registered with this email before the expert added this patient).
            // Linkage must go through the expert-creates-user path only.
            await storage.updateUser(existingUser.id, { portalActivated: true });
          }
        } catch (err: any) {
          console.error("[expert/private-patients] user auto-create failed:", err?.message ?? err);
        }
      })();

      // Fire-and-forget: push new patient into the portal so the expert can
      // find them there immediately. We suppress the call when no bridge secret
      // is configured or the expert has only a synthetic placeholder email.
      if (PORTAL_BRIDGE_SECRET) {
        void (async () => {
          try {
            const doctor = await storage.getDoctorById(doctorId);
            const expertEmail = doctor?.email ?? null;
            if (!expertEmail || isSyntheticDoctorEmail(expertEmail)) return;
            const resp = await fetch(`${PORTAL_BASE_URL}/api/bridge/create-patient`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Bridge-Secret": PORTAL_BRIDGE_SECRET!,
              },
              body: JSON.stringify({
                name:   patient.name,
                email:  patient.email  ?? undefined,
                phone:  patient.phone  ?? undefined,
                age:    patient.age    ?? undefined,
                gender: patient.gender ?? undefined,
                expertEmail,
              }),
            });
            console.log(`[portal-bridge] create-patient → HTTP ${resp.status}`);
          } catch (e: any) {
            console.error("[portal-bridge] create-patient failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Expert books an appointment on behalf of one of their private patients.
  // Uses the doctor's own linked userId as the appointment's user (the expert
  // is the one initiating the session). The patient's name is prepended to
  // the notes field so it's always visible in the appointment list.
  app.post("/api/expert/book-for-patient", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { privatePatientId, appointmentDate, appointmentTime, mode, notes } = req.body || {};
      if (!privatePatientId || !appointmentDate || !appointmentTime || !mode) {
        return res.status(400).json({ error: "privatePatientId, appointmentDate, appointmentTime, and mode are required" });
      }
      // Confirm private patient belongs to this doctor
      const patient = await storage.getExpertPrivatePatientById(parseInt(privatePatientId), doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      // Resolve the doctor's linked userId (set at boot by pairExpertsWithPatientProfiles)
      const doctor = await storage.getDoctorById(doctorId);
      if (!doctor?.userId) {
        return res.status(400).json({ error: "Your expert account is not linked to a user profile. Please contact support." });
      }
      const combinedNotes = notes?.trim()
        ? `[For: ${patient.name}] ${notes.trim()}`
        : `[For: ${patient.name}]`;
      const meetLinkExpert = isOnlineMode(mode)
        ? await tryCreateMeetLink(appointmentDate, appointmentTime)
        : null;

      const appt = await db.transaction(async (tx) => {
        const a = await storage.createAppointment({
          userId: doctor.userId,
          doctorId,
          appointmentDate,
          appointmentTime,
          mode,
          notes: combinedNotes,
          status: "Confirmed",
          paymentStatus: "Paid",
          ...(meetLinkExpert ? { meetingLink: meetLinkExpert } : {}),
        }, tx);
        await enqueueEvent("appointment.created", "appointment", String(a.id), {
          id: a.id, userId: a.userId, doctorId: a.doctorId ?? null,
          appointmentDate: a.appointmentDate, appointmentTime: a.appointmentTime,
          mode: a.mode, status: "Confirmed", paymentStatus: "Paid",
          notes: a.notes ?? null,
          createdAt: (a.createdAt as Date | null)?.toISOString?.() ?? null,
        }, tx);
        return a;
      });

      res.status(201).json({ appointment: appt });

      // Fire-and-forget: push new appointment into the portal so the expert
      // sees it there immediately. Requires PORTAL_BRIDGE_SECRET configured and
      // a real (non-synthetic) email on the expert account.
      if (PORTAL_BRIDGE_SECRET) {
        void (async () => {
          try {
            const expertEmail = doctor.email ?? null;
            if (!expertEmail || isSyntheticDoctorEmail(expertEmail)) return;
            const patientEmail = patient.email ?? null;
            if (!patientEmail) return;
            const resp = await fetch(`${PORTAL_BASE_URL}/api/bridge/appointment`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Bridge-Secret": PORTAL_BRIDGE_SECRET!,
              },
              body: JSON.stringify({
                appAppointmentId: String(appt.id),
                patientEmail,
                expertEmail,
                date: appointmentDate,
                time: appointmentTime,
                mode,
                notes: notes?.trim() || undefined,
              }),
            });
            if (resp.ok) {
              const body = await resp.json();
              const portalId = body?.portalAppointmentId ?? body?.id ?? null;
              if (portalId) {
                await storage.updateAppointment(appt.id, { portalAppointmentId: String(portalId) });
              }
            }
            console.log(`[portal-bridge] create appointment → HTTP ${resp.status}`);
          } catch (e: any) {
            console.error("[portal-bridge] create appointment failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/expert/private-patients/:id", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const { name, phone, email, age, gender, notes, address, chiefComplaint, emergencyContactName, emergencyContactPhone, emergencyContactRelation } = req.body || {};
      if (name   !== undefined && (!name   || !name.trim()))   return res.status(400).json({ error: "Full name is required" });
      if (phone  !== undefined && (!phone  || !phone.trim()))  return res.status(400).json({ error: "Mobile number is required" });
      if (email  !== undefined && (!email  || !email.trim()))  return res.status(400).json({ error: "Email ID is required" });
      if (age    !== undefined && !age)                        return res.status(400).json({ error: "Age is required" });
      if (gender !== undefined && (!gender || !gender.trim())) return res.status(400).json({ error: "Gender is required" });
      const updates: Record<string, any> = {};
      if (name   !== undefined) updates.name   = name.trim();
      if (phone  !== undefined) updates.phone  = phone.trim();
      if (email  !== undefined) updates.email  = email.trim();
      if (age    !== undefined) updates.age    = age ? parseInt(String(age), 10) : null;
      if (gender !== undefined) updates.gender = gender.trim();
      if (notes  !== undefined) updates.notes  = notes?.trim() || null;
      if (address !== undefined) updates.address = address?.trim() || null;
      if (chiefComplaint !== undefined) updates.chiefComplaint = chiefComplaint?.trim() || null;
      if (req.body.historyOfIllness !== undefined) updates.historyOfIllness = req.body.historyOfIllness?.trim() || null;
      if (req.body.treatmentPlan !== undefined) updates.treatmentPlan = req.body.treatmentPlan?.trim() || null;
      if (req.body.currentDiagnosis !== undefined) updates.currentDiagnosis = req.body.currentDiagnosis?.trim() || null;
      if (req.body.pastPsychiatricHistory !== undefined) updates.pastPsychiatricHistory = req.body.pastPsychiatricHistory?.trim() || null;
      if (req.body.medicalConditions !== undefined) updates.medicalConditions = req.body.medicalConditions?.trim() || null;
      if (req.body.allergies !== undefined) updates.allergies = req.body.allergies?.trim() || null;
      if (req.body.currentMedications !== undefined) updates.currentMedications = req.body.currentMedications?.trim() || null;
      if (req.body.familyHistory !== undefined) updates.familyHistory = req.body.familyHistory?.trim() || null;
      if (req.body.substanceUseHistory !== undefined) updates.substanceUseHistory = req.body.substanceUseHistory?.trim() || null;
      if (req.body.previousHospitalizations !== undefined) updates.previousHospitalizations = req.body.previousHospitalizations?.trim() || null;
      if (req.body.traumaHistory !== undefined) updates.traumaHistory = req.body.traumaHistory?.trim() || null;
      if (req.body.sleepPatterns !== undefined) updates.sleepPatterns = req.body.sleepPatterns?.trim() || null;
      if (req.body.appetiteChanges !== undefined) updates.appetiteChanges = req.body.appetiteChanges?.trim() || null;
      if (req.body.substanceAbuseHistory !== undefined) updates.substanceAbuseHistory = req.body.substanceAbuseHistory?.trim() || null;
      if (req.body.copingMechanisms !== undefined) updates.copingMechanisms = req.body.copingMechanisms?.trim() || null;
      if (req.body.supportSystem !== undefined) updates.supportSystem = req.body.supportSystem?.trim() || null;
      if (req.body.currentStressors !== undefined) updates.currentStressors = req.body.currentStressors?.trim() || null;
      if (req.body.treatmentGoals !== undefined) updates.treatmentGoals = req.body.treatmentGoals?.trim() || null;
      if (req.body.suicidalIdeation !== undefined) updates.suicidalIdeation = req.body.suicidalIdeation?.trim() || null;
      if (req.body.selfHarmHistory !== undefined) updates.selfHarmHistory = req.body.selfHarmHistory?.trim() || null;
      if (emergencyContactName !== undefined) updates.emergencyContactName = emergencyContactName?.trim() || null;
      if (emergencyContactPhone !== undefined) updates.emergencyContactPhone = emergencyContactPhone?.trim() || null;
      if (emergencyContactRelation !== undefined) updates.emergencyContactRelation = emergencyContactRelation?.trim() || null;
      if (req.body.city !== undefined) updates.city = req.body.city?.trim() || null;
      if (req.body.country !== undefined) updates.country = req.body.country?.trim() || null;
      if (req.body.pinCode !== undefined) updates.pinCode = req.body.pinCode?.trim() || null;
      if (req.body.maritalStatus !== undefined) updates.maritalStatus = req.body.maritalStatus?.trim() || null;
      if (req.body.occupation !== undefined) updates.occupation = req.body.occupation?.trim() || null;
      if (req.body.profilePhoto !== undefined) updates.profilePhoto = req.body.profilePhoto?.trim() || null;
      if (req.body.preferredLanguage !== undefined) updates.preferredLanguage = req.body.preferredLanguage?.trim() || null;
      const updated = await storage.updateExpertPrivatePatient(id, doctorId, updates);
      if (!updated) return res.status(404).json({ error: "Patient not found" });
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Upload profile photo for a private patient
  app.post("/api/expert/private-patients/:id/photo", expertAuth, upload.single("photo"), async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const ext = req.file.mimetype === "image/png" ? "png" : req.file.mimetype === "image/webp" ? "webp" : "jpg";
      const filename = `patient_photo_${id}_${Date.now()}.${ext}`;
      const photoUrl = await uploadPublicFile(filename, req.file.buffer, req.file.mimetype);
      const updated = await storage.updateExpertPrivatePatient(id, doctorId, { profilePhoto: photoUrl });
      if (!updated) return res.status(404).json({ error: "Patient not found" });
      res.json({ url: photoUrl, patient: updated });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/expert/stamp", expertAuth, upload.single("stamp"), async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const ext = req.file.mimetype === "image/png" ? "png" : req.file.mimetype === "image/webp" ? "webp" : "jpg";
      const filename = `expert_stamp_${doctorId}_${Date.now()}.${ext}`;
      const stampUrl = await uploadPublicFile(filename, req.file.buffer, req.file.mimetype);
      await storage.updateDoctor(doctorId, { stampUrl });
      res.json({ url: stampUrl });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/expert/private-patients/:id/unlock-feature", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      const { feature } = req.body;
      if (isNaN(id) || feature !== "caseReports") return res.status(400).json({ error: "Invalid request" });

      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert not linked to a user account" });

      const patient = await storage.getExpertPrivatePatientById(id, doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      const updated = await storage.updateExpertPrivatePatient(id, doctorId, { caseReportsUnlocked: 1 });
      res.json({ success: true, patient: updated });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/expert/private-patients/:id", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      await storage.deleteExpertPrivatePatient(id, doctorId);
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Patient profile (linked private patient record) ───────────────────────
  app.get("/api/patient/profile", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const profile = await storage.getPatientProfileByUserId(userId);
      res.json(profile ?? null);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Patient case reports (non-draft) ─────────────────────────────────────
  app.get("/api/patient/case-reports", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const reports = await storage.getPatientCaseReportsByUserId(userId);
      res.json(reports);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Patient documents (uploaded by expert) ────────────────────────────────
  app.get("/api/patient/documents", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const docs = await storage.getPatientDocumentsByUserId(userId);
      res.json(docs);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/patient/documents/:id/download", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const docId = parseInt(req.params.id, 10);
      if (isNaN(docId)) return res.status(400).json({ error: "Invalid id" });
      const doc = await storage.getPatientDocumentByIdForUser(docId, userId);
      if (!doc) return res.status(404).json({ error: "Document not found" });
      if (!doc.fileUrl) return res.status(409).json({ error: "Document has no file path — migration may be incomplete" });

      res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(doc.fileName)}"`);
      res.setHeader("Content-Type", doc.fileType);
      const { stream: docStream, contentType: docCT } = await streamPrivateObject(doc.fileUrl);
      if (docCT && !doc.fileType) res.setHeader("Content-Type", docCT);
      docStream.on("error", (streamErr: Error) => {
        console.error("[patient-documents] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      docStream.pipe(res);
    } catch (err: any) {
      const msg: string = err?.message ?? String(err);
      const code: string = err?.code ?? err?.name ?? "";
      const isNotFound = code === "ENOENT" || code === "NoSuchKey" || msg.includes("not found") || msg.includes("NoSuchKey");
      res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : msg });
    }
  });

  // ── Case Reports ─────────────────────────────────────────────────────────────
  // ── Prescriptions ─────────────────────────────────────────────────────────
  app.get("/api/prescriptions", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const rxList = await storage.getPatientPrescriptionsByUserId(userId);
      res.json(rxList);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/patient/prescriptions", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const rxList = await storage.getPatientPrescriptionsByUserId(userId);
      if (rxList.length === 0) return res.json([]);
      const ids = rxList.map((r) => r.id);
      const notifs = await storage.getPrescriptionNotificationsByIds(ids);
      const notifMap: Record<number, { sentAt: Date; sentToEmail: string }[]> = {};
      for (const n of notifs) {
        if (!notifMap[n.prescriptionId]) notifMap[n.prescriptionId] = [];
        notifMap[n.prescriptionId].push({ sentAt: n.sentAt, sentToEmail: n.sentToEmail });
      }
      res.json(rxList.map((rx) => ({ ...rx, notificationHistory: notifMap[rx.id] ?? [] })));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/patient/prescriptions/:id/share-email", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const prescriptionId = parseInt(req.params.id, 10);
      if (isNaN(prescriptionId)) return res.status(400).json({ error: "Invalid prescription id" });

      const { recipientEmail } = req.body;
      if (!recipientEmail || typeof recipientEmail !== "string") {
        return res.status(400).json({ error: "recipientEmail is required" });
      }
      const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRe.test(recipientEmail.trim())) {
        return res.status(400).json({ error: "Invalid email address" });
      }

      const rx = await storage.getPatientPrescriptionByIdForUser(prescriptionId, userId);
      if (!rx) return res.status(404).json({ error: "Prescription not found" });

      // Build PDF in-memory
      const { buildPrescriptionPdf } = await import("./lib/prescriptionPdf");
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        const { PassThrough } = require("stream");
        const stream = new PassThrough();
        stream.on("data", (chunk: Buffer) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        stream.on("end", resolve);
        stream.on("error", reject);
        buildPrescriptionPdf(rx, stream);
      });
      const pdfBuffer = Buffer.concat(chunks);

      const rxYear = new Date(rx.createdAt).getFullYear();
      const rxNo = `IMP-${rxYear}-${String(rx.id).padStart(4, "0")}`;
      const rxDate = new Date(rx.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

      const tpl = prescriptionShare({
        recipientEmail: recipientEmail.trim(),
        patientName: rx.patientName || "Patient",
        expertName: rx.doctorName || "Expert",
        prescriptionId: rx.id,
        date: rxDate,
        consultationType: rx.consultationType,
        nextFollowUp: rx.nextFollowUp,
      });

      // suppressAdminBcc=true: prescriptions contain PHI (patient health data).
      // Admin BCC must never receive copies of patient-shared medical records.
      const result = await sendMail({
        to: recipientEmail.trim(),
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        suppressAdminBcc: true,
        attachments: [{ filename: `prescription-${rxNo}.pdf`, content: pdfBuffer, contentType: "application/pdf" }],
      });

      if (result.skipped) {
        // SMTP not configured — don't log as sent and surface a clear error
        // so the patient knows the email was not delivered.
        return res.status(503).json({ error: "Email service is not configured on this server." });
      }
      if (!result.ok) {
        return res.status(500).json({ error: "Failed to send email" });
      }

      await storage.logPrescriptionNotification(rx.id, recipientEmail.trim());
      res.json({ ok: true, message: "Prescription sent successfully" });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ── Expert: patient documents ─────────────────────────────────────────────
  app.get("/api/expert/private-patients/:id/documents", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const docs = await storage.getPatientDocumentsByPrivatePatient(privatePatientId, doctorId);
      res.json(docs);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.post("/api/expert/private-patients/:id/documents", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const owned = await storage.isPrivatePatientOwnedByDoctor(privatePatientId, doctorId);
      if (!owned) return res.status(403).json({ error: "Patient not found" });
      const { title, fileName, fileType, fileData } = req.body;
      if (!title || !fileName || !fileType || !fileData) {
        return res.status(400).json({ error: "title, fileName, fileType, fileData required" });
      }
      if (fileData.length > 15 * 1024 * 1024) {
        return res.status(400).json({ error: "File too large (max ~11 MB)" });
      }
      const allowed = ["application/pdf", "image/png", "image/jpeg", "image/jpg"];
      if (!allowed.includes(fileType)) {
        return res.status(400).json({ error: "Only PDF, PNG and JPEG are allowed" });
      }
      const ext = fileName.split(".").pop() ?? "bin";
      const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 10);
      const diskName = `doc_${doctorId}_${privatePatientId}_${Date.now()}.${safeExt}`;
      const rawBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
      const fileBuffer = Buffer.from(rawBase64, "base64");
      const fileUrl = await uploadPrivateFile(diskName, fileBuffer, fileType);
      const doc = await storage.createPatientDocument({ privatePatientId, doctorId, title, fileName, fileType, fileUrl });
      res.status(201).json({
        id: doc.id, title: doc.title, fileName: doc.fileName, fileType: doc.fileType, createdAt: doc.createdAt,
      });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/expert/private-patients/:id/worksheet-shares", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid patient id" });
      const rows = await storage.getWorksheetSharesByPrivatePatient(privatePatientId, doctorId);
      res.json(rows);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/expert/private-patients/:id/documents/:docId/download", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const privatePatientId = parseInt(req.params.id, 10);
      const docId = parseInt(req.params.docId, 10);
      if (isNaN(privatePatientId) || isNaN(docId)) return res.status(400).json({ error: "Invalid id" });
      const owned = await storage.isPrivatePatientOwnedByDoctor(privatePatientId, doctorId);
      if (!owned) return res.status(403).json({ error: "Patient not found" });
      const doc = await storage.getPatientDocumentByIdForDoctor(docId, privatePatientId, doctorId);
      if (!doc) return res.status(404).json({ error: "Document not found" });
      if (!doc.fileUrl) return res.status(409).json({ error: "Document has no file path — migration may be incomplete" });

      res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(doc.fileName)}"`);
      res.setHeader("Content-Type", doc.fileType);
      const { stream: docStream2, contentType: docCT2 } = await streamPrivateObject(doc.fileUrl);
      if (docCT2 && !doc.fileType) res.setHeader("Content-Type", docCT2);
      docStream2.on("error", (streamErr: Error) => {
        console.error("[expert-patient-documents] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      docStream2.pipe(res);
    } catch (err: any) {
      const msg: string = err?.message ?? String(err);
      const code: string = err?.code ?? err?.name ?? "";
      const isNotFound = code === "ENOENT" || code === "NoSuchKey" || msg.includes("not found") || msg.includes("NoSuchKey");
      res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : msg });
    }
  });

  app.delete("/api/expert/private-patients/:id/documents/:docId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const privatePatientId = parseInt(req.params.id, 10);
      const docId = parseInt(req.params.docId, 10);
      if (isNaN(privatePatientId) || isNaN(docId)) return res.status(400).json({ error: "Invalid id" });
      const owned = await storage.isPrivatePatientOwnedByDoctor(privatePatientId, doctorId);
      if (!owned) return res.status(403).json({ error: "Patient not found" });
      const doc = await storage.getPatientDocumentByIdForDoctor(docId, privatePatientId, doctorId);
      await storage.deletePatientDocument(docId, doctorId);
      if (doc?.fileUrl) {
        try {
          if (doc.fileUrl.startsWith("s3:")) {
            const { deleteObject } = await import("./lib/objectStorage");
            await deleteObject(doc.fileUrl.slice(3));
          } else {
            const privateRoot = path.join(process.cwd(), "private-docs") + path.sep;
            const diskPath = path.resolve(process.cwd(), doc.fileUrl.replace(/^\//, ""));
            if (diskPath.startsWith(privateRoot) && fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
          }
        } catch { }
      }
      res.status(204).send();
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // ── Manual Session Notes ─────────────────────────────────────────────────────
  // GET  /api/expert/private-patients/:id/session-notes  — list all notes
  // POST /api/expert/private-patients/:id/session-notes  — create + deduct ₹50
  // PATCH /api/expert/private-patients/:id/session-notes/:noteId — edit (no charge)
  // DELETE /api/expert/private-patients/:id/session-notes/:noteId — remove

  const SESSION_NOTE_FEE_PAISE = 5000; // ₹50
  const CASE_REPORT_FEE_PAISE  = 5000; // ₹50

  app.get("/api/expert/private-patients/:id/session-notes", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid patient id" });
      const notes = await storage.getManualSessionNotes(id, doctorId);
      res.json(notes);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.post("/api/expert/private-patients/:id/session-notes", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const expertPrivatePatientId = parseInt(req.params.id, 10);
      if (isNaN(expertPrivatePatientId)) return res.status(400).json({ error: "Invalid patient id" });
      const doc = await storage.getDoctorById(doctorId);
      if (!doc?.userId) return res.status(400).json({ error: "Expert account not linked to a wallet" });
      const epp = await storage.getExpertPrivatePatientById(expertPrivatePatientId, doctorId);
      if (!epp) return res.status(403).json({ error: "Forbidden" });
      const wallet = await storage.getOrCreateWallet(doc.userId);
      if (wallet.balance < SESSION_NOTE_FEE_PAISE) {
        return res.status(402).json({
          error: `Insufficient wallet balance. Adding a session note costs ₹50. Your current balance is ₹${Math.floor(wallet.balance / 100)}.`,
          balance: wallet.balance,
        });
      }
      const { sessionDate, sessionTime, concernTargeted, subjectiveAccount, objectiveAccount, interventionUtilised, homework, nextAppointmentDate, nextAppointmentTime } = req.body ?? {};
      const note = await db.transaction(async (tx) => {
        const walletTx = await storage.deductFromWallet(doc.userId!, SESSION_NOTE_FEE_PAISE, `Session note fee`, undefined, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(walletTx.id), {
          userId: doc.userId, type: "payment", amount: SESSION_NOTE_FEE_PAISE,
          description: "Session note fee", newBalance: walletTx.newBalance,
        }, tx);
        return storage.createManualSessionNote(expertPrivatePatientId, doctorId, {
          sessionDate: sessionDate ?? null, sessionTime: sessionTime ?? null,
          concernTargeted: concernTargeted ?? null, subjectiveAccount: subjectiveAccount ?? null,
          objectiveAccount: objectiveAccount ?? null, interventionUtilised: interventionUtilised ?? null,
          homework: homework ?? null, nextAppointmentDate: nextAppointmentDate ?? null,
          nextAppointmentTime: nextAppointmentTime ?? null,
        }, tx);
      });
      res.status(201).json(note);
    } catch (error: any) {
      if ((error.message ?? "").includes("Insufficient wallet balance")) {
        return res.status(402).json({ error: "Insufficient wallet balance. Please top up your wallet." });
      }
      res.status(500).json({ error: error.message });
    }
  });

  app.patch("/api/expert/private-patients/:id/session-notes/:noteId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const noteId = parseInt(req.params.noteId, 10);
      if (isNaN(noteId)) return res.status(400).json({ error: "Invalid note id" });
      const allowed = ["sessionDate","sessionTime","concernTargeted","subjectiveAccount","objectiveAccount","interventionUtilised","homework","nextAppointmentDate","nextAppointmentTime"];
      const data: Record<string, any> = {};
      for (const key of allowed) { if (key in req.body) data[key] = req.body[key]; }
      const updated = await storage.updateManualSessionNote(noteId, doctorId, data);
      res.json(updated);
    } catch (error: any) {
      if ((error.message ?? "").includes("not found")) return res.status(404).json({ error: error.message });
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/expert/private-patients/:id/session-notes/:noteId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const noteId = parseInt(req.params.noteId, 10);
      if (isNaN(noteId)) return res.status(400).json({ error: "Invalid note id" });
      await storage.deleteManualSessionNote(noteId, doctorId);
      res.status(204).send();
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/expert/private-patients/:id/prescriptions", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const list = await storage.getPrescriptions(id, doctorId);
      if (list.length === 0) return res.json([]);
      const ids = list.map((r) => r.id);
      const notifs = await storage.getPrescriptionNotificationsByIds(ids);
      const notifMap: Record<number, { sentAt: Date; sentToEmail: string }[]> = {};
      for (const n of notifs) {
        if (!notifMap[n.prescriptionId]) notifMap[n.prescriptionId] = [];
        notifMap[n.prescriptionId].push({ sentAt: n.sentAt, sentToEmail: n.sentToEmail });
      }
      res.json(list.map((rx) => ({ ...rx, notificationHistory: notifMap[rx.id] ?? [] })));
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/expert/private-patients/:id/prescriptions", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });

      const doc = await storage.getDoctorById(doctorId);
      if (!doc?.userId) return res.status(400).json({ error: "Expert account not linked to a wallet" });
      const { status, consultationType, vitals, chiefComplaint, comorbidities, pastTreatmentHistory,
        provisionalDiagnosis, medications, investigationsAdvised, therapyAdvised, nextFollowUp, expiryDate } = req.body;
      const expiryDateResult = validateExpiryDate(expiryDate);
      if ("error" in expiryDateResult) return res.status(400).json({ error: expiryDateResult.error });
      const patient = await storage.getExpertPrivatePatientById(privatePatientId, doctorId);
      const rx = await storage.createPrescription({
        privatePatientId, doctorId, status: status || "draft",
        consultationType: consultationType || null, vitals: vitals || null,
        chiefComplaint: chiefComplaint || null, comorbidities: comorbidities || null,
        pastTreatmentHistory: pastTreatmentHistory || null, provisionalDiagnosis: provisionalDiagnosis || null,
        medications: medications || null, investigationsAdvised: investigationsAdvised || null,
        therapyAdvised: therapyAdvised || null, nextFollowUp: nextFollowUp || null,
        expiryDate: expiryDateResult.value,
      });
      if ((status || "draft") === "submitted") {
        notifyPrescriptionSubmitted({
          prescriptionId: rx.id,
          privatePatientId,
          doctorId,
          consultationType: rx.consultationType,
          medications: rx.medications,
          nextFollowUp: rx.nextFollowUp,
          createdAt: rx.createdAt,
        });
      }
      res.status(201).json(rx);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/expert/prescriptions/:rxId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.rxId, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const rx = await storage.getPrescription(id, doctorId);
      if (!rx) return res.status(404).json({ error: "Not found" });
      res.json(rx);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.patch("/api/expert/prescriptions/:rxId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.rxId, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const { status, consultationType, vitals, chiefComplaint, comorbidities, pastTreatmentHistory,
        provisionalDiagnosis, medications, investigationsAdvised, therapyAdvised, nextFollowUp, expiryDate } = req.body;
      if (expiryDate !== undefined) {
        const expiryDateResult = validateExpiryDate(expiryDate);
        if ("error" in expiryDateResult) return res.status(400).json({ error: expiryDateResult.error });
      }

      const updated = await storage.updatePrescription(id, doctorId, {
        ...(status !== undefined && { status }),
        ...(consultationType !== undefined && { consultationType }),
        ...(vitals !== undefined && { vitals }),
        ...(chiefComplaint !== undefined && { chiefComplaint }),
        ...(comorbidities !== undefined && { comorbidities }),
        ...(pastTreatmentHistory !== undefined && { pastTreatmentHistory }),
        ...(provisionalDiagnosis !== undefined && { provisionalDiagnosis }),
        ...(medications !== undefined && { medications }),
        ...(investigationsAdvised !== undefined && { investigationsAdvised }),
        ...(therapyAdvised !== undefined && { therapyAdvised }),
        ...(nextFollowUp !== undefined && { nextFollowUp }),
        ...(expiryDate !== undefined && { expiryDate: expiryDate ? String(expiryDate).trim() : null }),
      });
      if (!updated) return res.status(404).json({ error: "Not found" });
      res.json(updated);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.delete("/api/expert/prescriptions/:rxId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.rxId, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const deleted = await storage.deletePrescription(id, doctorId);
      if (!deleted) return res.status(404).json({ error: "Draft prescription not found" });
      res.json({ success: true });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/expert/private-patients/:id/case-reports", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const reports = await storage.getCaseReports(id, doctorId);
      res.json(reports);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/expert/private-patients/:id/case-reports", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const { _reportId, title, reportDate, status, chiefComplaint, diagnosis, treatmentPlan, observations, followUpDate, assessmentScores, behavioralObservations, riskScreening, clinicalImpression, psychotherapyPlan } = req.body;

      // If _reportId is provided, this is an update of an existing draft — no charge
      if (_reportId) {
        const reportId = parseInt(_reportId, 10);
        if (isNaN(reportId)) return res.status(400).json({ error: "Invalid _reportId" });
        const report = await storage.updateCaseReport(reportId, doctorId, {
          ...(title !== undefined && { title: (title || "").trim() || "Report" }),
          ...(reportDate !== undefined && { reportDate: reportDate.trim() }),
          ...(status !== undefined && { status }),
          ...(assessmentScores !== undefined && { assessmentScores }),
          ...(behavioralObservations !== undefined && { behavioralObservations }),
          ...(riskScreening !== undefined && { riskScreening }),
          ...(clinicalImpression !== undefined && { clinicalImpression }),
          ...(psychotherapyPlan !== undefined && { psychotherapyPlan }),
        });
        if (!report) return res.status(404).json({ error: "Not found" });
        return res.json(report);
      }

      // New report — charge ₹50 from expert's wallet
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert not linked to a user account" });
      const wallet = await storage.getOrCreateWallet(doc.userId);
      if (wallet.balance < CASE_REPORT_FEE_PAISE) {
        return res.status(402).json({
          error: `Insufficient wallet balance. Creating a case report costs ₹50. Your current balance is ₹${Math.floor(wallet.balance / 100)}.`,
          balance: wallet.balance,
        });
      }

      if (!reportDate?.trim()) return res.status(400).json({ error: "Report date is required" });
      const report = await db.transaction(async (tx) => {
        const walletTx = await storage.deductFromWallet(doc.userId!, CASE_REPORT_FEE_PAISE, `Case report fee: ${title?.trim() || reportDate?.trim() || "New report"}`, undefined, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(walletTx.id), {
          userId: doc.userId, type: "payment", amount: CASE_REPORT_FEE_PAISE,
          description: "Case report fee", newBalance: walletTx.newBalance,
        }, tx);
        return storage.createCaseReport({
          privatePatientId, doctorId,
          status: status || "draft",
          title: (title || "").trim() || reportDate?.trim() || "Report",
          reportDate: reportDate.trim(),
          chiefComplaint: chiefComplaint?.trim() || null,
          diagnosis: diagnosis?.trim() || null,
          treatmentPlan: treatmentPlan?.trim() || null,
          observations: observations?.trim() || null,
          followUpDate: followUpDate?.trim() || null,
          assessmentScores: assessmentScores || null,
          behavioralObservations: behavioralObservations || null,
          riskScreening: riskScreening || null,
          clinicalImpression: clinicalImpression || null,
          psychotherapyPlan: psychotherapyPlan || null,
        }, tx);
      });
      res.status(201).json(report);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.patch("/api/expert/private-patients/:patientId/case-reports/:reportId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const reportId = parseInt(req.params.reportId, 10);
      if (isNaN(reportId)) return res.status(400).json({ error: "Invalid id" });
      const { title, reportDate, status, assessmentScores, behavioralObservations, riskScreening, clinicalImpression, psychotherapyPlan } = req.body;
      const report = await storage.updateCaseReport(reportId, doctorId, {
        ...(title !== undefined && { title: title.trim() || "Report" }),
        ...(reportDate !== undefined && { reportDate: reportDate.trim() }),
        ...(status !== undefined && { status }),
        ...(assessmentScores !== undefined && { assessmentScores }),
        ...(behavioralObservations !== undefined && { behavioralObservations }),
        ...(riskScreening !== undefined && { riskScreening }),
        ...(clinicalImpression !== undefined && { clinicalImpression }),
        ...(psychotherapyPlan !== undefined && { psychotherapyPlan }),
      });
      if (!report) return res.status(404).json({ error: "Not found" });
      res.json(report);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.patch("/api/expert/case-reports/:reportId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const reportId = parseInt(req.params.reportId, 10);
      if (isNaN(reportId)) return res.status(400).json({ error: "Invalid id" });
      const { title, reportDate, status, assessmentScores, behavioralObservations, riskScreening, clinicalImpression, psychotherapyPlan } = req.body;
      const report = await storage.updateCaseReport(reportId, doctorId, {
        ...(title !== undefined && { title: title.trim() || "Report" }),
        ...(reportDate !== undefined && { reportDate: reportDate.trim() }),
        ...(status !== undefined && { status }),
        ...(assessmentScores !== undefined && { assessmentScores }),
        ...(behavioralObservations !== undefined && { behavioralObservations }),
        ...(riskScreening !== undefined && { riskScreening }),
        ...(clinicalImpression !== undefined && { clinicalImpression }),
        ...(psychotherapyPlan !== undefined && { psychotherapyPlan }),
      });
      if (!report) return res.status(404).json({ error: "Not found" });
      res.json(report);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Expert: Patient Mood & Journal (read-only, linked via email) ─────────────
  app.get("/api/expert/private-patients/:id/mood", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const patient = await storage.getExpertPrivatePatientById(id, doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      if (!patient.email) return res.json([]);
      const user = await storage.getUserByEmail(patient.email.toLowerCase().trim());
      if (!user) return res.json([]);
      const entries = await storage.getMoodEntries(user.id);
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/private-patients/:id/journal", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const patient = await storage.getExpertPrivatePatientById(id, doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      if (!patient.email) return res.json([]);
      const user = await storage.getUserByEmail(patient.email.toLowerCase().trim());
      if (!user) return res.json([]);
      const entries = await storage.getJournalEntries(user.id);
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Expert Referred Patients ─────────────────────────────────────────────────
  app.get("/api/expert/referred-patients", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patients = await storage.getDoctorReferredPatients(doctorId);
      res.json(patients);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/referred-patients/:userId/mood", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const entries = await storage.getMoodEntries(userId);
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/referred-patients/:userId/journal", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const entries = await storage.getJournalEntries(userId);
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/referred-patients/:userId/assessments", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const entries = await db.select().from(assessmentSubmissions)
        .where(eq(assessmentSubmissions.userId, userId))
        .orderBy(desc(assessmentSubmissions.createdAt));
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Referred-patient read-only data endpoints ────────────────────────────────
  // Returns MH History + Medical History fields from the primary expert's private-patient record
  app.get("/api/expert/referred-patients/:userId/profile", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const profile = await storage.getPatientProfileByUserId(userId);
      if (!profile) return res.json(null);
      const { chiefComplaint, historyOfIllness, treatmentPlan, currentDiagnosis,
        previousHospitalizations, traumaHistory, sleepPatterns, appetiteChanges,
        substanceAbuseHistory, copingMechanisms, supportSystem, currentStressors,
        treatmentGoals, suicidalIdeation, selfHarmHistory,
        pastPsychiatricHistory, medicalConditions, allergies, currentMedications,
        familyHistory, substanceUseHistory } = profile;
      res.json({ chiefComplaint, historyOfIllness, treatmentPlan, currentDiagnosis,
        previousHospitalizations, traumaHistory, sleepPatterns, appetiteChanges,
        substanceAbuseHistory, copingMechanisms, supportSystem, currentStressors,
        treatmentGoals, suicidalIdeation, selfHarmHistory,
        pastPsychiatricHistory, medicalConditions, allergies, currentMedications,
        familyHistory, substanceUseHistory });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Returns all homework assignments for the referred patient (linked by userId)
  app.get("/api/expert/referred-patients/:userId/homework", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const rows = await storage.getHomeworkByUser(userId);
      res.json(rows);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Returns all prescriptions for the referred patient (reads across all private-patient records for this user)
  app.get("/api/expert/referred-patients/:userId/prescriptions", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatients = await db.select({ id: expertPrivatePatients.id })
        .from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
      if (!privatePatients.length) return res.json([]);
      const ids = privatePatients.map((p) => p.id);
      const rxList = await db.select().from(prescriptions)
        .where(drizzleSql`${prescriptions.privatePatientId} = ANY(ARRAY[${drizzleSql.join(ids.map((id) => drizzleSql`${id}`), drizzleSql`, `)}]::int[])`)
        .orderBy(desc(prescriptions.createdAt));
      res.json(rxList);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Returns all documents for the referred patient (reads across all private-patient records for this user)
  app.get("/api/expert/referred-patients/:userId/documents", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatients = await db.select({ id: expertPrivatePatients.id })
        .from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
      if (!privatePatients.length) return res.json([]);
      const ids = privatePatients.map((p) => p.id);
      const docs = await db.select({
        id: patientDocuments.id, privatePatientId: patientDocuments.privatePatientId,
        doctorId: patientDocuments.doctorId, title: patientDocuments.title,
        fileName: patientDocuments.fileName, fileType: patientDocuments.fileType,
        createdAt: patientDocuments.createdAt,
      }).from(patientDocuments)
        .where(drizzleSql`${patientDocuments.privatePatientId} = ANY(ARRAY[${drizzleSql.join(ids.map((id) => drizzleSql`${id}`), drizzleSql`, `)}]::int[])`)
        .orderBy(desc(patientDocuments.createdAt));
      res.json(docs);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Create a prescription for a referred patient (referring expert's own prescription)
  app.post("/api/expert/referred-patients/:userId/prescriptions", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatient = await storage.getPatientProfileByUserId(userId);
      if (!privatePatient) return res.status(404).json({ error: "Private patient record not found for this user" });

      const doc2 = await storage.getDoctorById(doctorId);
      if (!doc2?.userId) return res.status(400).json({ error: "Expert account not linked to a wallet" });
      const { status, consultationType, vitals, chiefComplaint, comorbidities, pastTreatmentHistory,
        provisionalDiagnosis, medications, investigationsAdvised, therapyAdvised, nextFollowUp, expiryDate } = req.body;
      const expiryDateResult2 = validateExpiryDate(expiryDate);
      if ("error" in expiryDateResult2) return res.status(400).json({ error: expiryDateResult2.error });
      const rx = await storage.createPrescription({
        privatePatientId: privatePatient.id, doctorId, status: status || "draft",
        consultationType: consultationType || null, vitals: vitals || null,
        chiefComplaint: chiefComplaint || null, comorbidities: comorbidities || null,
        pastTreatmentHistory: pastTreatmentHistory || null, provisionalDiagnosis: provisionalDiagnosis || null,
        medications: medications || null, investigationsAdvised: investigationsAdvised || null,
        therapyAdvised: therapyAdvised || null, nextFollowUp: nextFollowUp || null,
        expiryDate: expiryDateResult2.value,
      });
      res.status(201).json(rx);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Upload a document for a referred patient (referred expert's own upload)
  app.post("/api/expert/referred-patients/:userId/documents", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatient = await storage.getPatientProfileByUserId(userId);
      if (!privatePatient) return res.status(404).json({ error: "Private patient record not found for this user" });
      const { title, fileName, fileType, fileData } = req.body;
      if (!title || !fileName || !fileType || !fileData) {
        return res.status(400).json({ error: "title, fileName, fileType, fileData required" });
      }
      if (fileData.length > 15 * 1024 * 1024) return res.status(400).json({ error: "File too large (max ~11 MB)" });
      const allowed = ["application/pdf", "image/png", "image/jpeg", "image/jpg"];
      if (!allowed.includes(fileType)) return res.status(400).json({ error: "Only PDF, PNG and JPEG are allowed" });
      const ext = fileName.split(".").pop() ?? "bin";
      const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 10);
      const diskName = `doc_ref_${doctorId}_${privatePatient.id}_${Date.now()}.${safeExt}`;
      const rawBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
      const fileBuffer = Buffer.from(rawBase64, "base64");
      const fileUrl = await uploadPrivateFile(diskName, fileBuffer, fileType);
      const doc = await storage.createPatientDocument({ privatePatientId: privatePatient.id, doctorId, title, fileName, fileType, fileUrl });
      res.status(201).json({ id: doc.id, title: doc.title, fileName: doc.fileName, fileType: doc.fileType, createdAt: doc.createdAt });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Returns all case reports for the referred patient:
  //   - the requesting expert's own reports (all statuses)
  //   - approved reports from other doctors
  app.get("/api/expert/referred-patients/:userId/case-reports", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      // All approved reports (any doctor) + expert's own reports (any status)
      const allApproved = await storage.getPatientCaseReportsByUserId(userId);
      const privatePatient = await storage.getPatientProfileByUserId(userId);
      const ownReports = privatePatient ? await storage.getCaseReports(privatePatient.id, doctorId) : [];
      // Merge: ownReports take precedence; add approved from other doctors
      const ownIds = new Set(ownReports.map((r: any) => r.id));
      const othersApproved = allApproved.filter((r: any) => !ownIds.has(r.id));
      const merged = [
        ...ownReports,
        ...othersApproved,
      ].sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      res.json(merged);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Create a case report for a referred patient (no fee gate)
  app.post("/api/expert/referred-patients/:userId/case-reports", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatient = await storage.getPatientProfileByUserId(userId);
      if (!privatePatient) return res.status(404).json({ error: "Private patient record not found for this user" });
      const { title, reportDate, status, chiefComplaint, diagnosis, treatmentPlan,
        observations, followUpDate, behavioralObservations, riskScreening,
        clinicalImpression, psychotherapyPlan, assessmentScores } = req.body;
      if (!reportDate?.trim()) return res.status(400).json({ error: "Report date is required" });
      const report = await storage.createCaseReport({
        privatePatientId: privatePatient.id, doctorId,
        status: status || "draft",
        title: (title || "").trim() || reportDate.trim(),
        reportDate: reportDate.trim(),
        chiefComplaint: chiefComplaint?.trim() || null,
        diagnosis: diagnosis?.trim() || null,
        treatmentPlan: treatmentPlan?.trim() || null,
        observations: observations?.trim() || null,
        followUpDate: followUpDate?.trim() || null,
        assessmentScores: assessmentScores || null,
        behavioralObservations: behavioralObservations || null,
        riskScreening: riskScreening || null,
        clinicalImpression: clinicalImpression || null,
        psychotherapyPlan: psychotherapyPlan || null,
      });
      res.status(201).json(report);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Update (edit draft) a case report for a referred patient
  app.patch("/api/expert/referred-patients/:userId/case-reports/:reportId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const reportId = parseInt(req.params.reportId, 10);
      if (isNaN(reportId)) return res.status(400).json({ error: "Invalid reportId" });
      const { title, reportDate, status, chiefComplaint, diagnosis, treatmentPlan,
        observations, followUpDate, behavioralObservations, riskScreening,
        clinicalImpression, psychotherapyPlan, assessmentScores } = req.body;
      const report = await storage.updateCaseReport(reportId, doctorId, {
        ...(title !== undefined && { title: (title || "").trim() || "Report" }),
        ...(reportDate !== undefined && { reportDate: reportDate.trim() }),
        ...(status !== undefined && { status }),
        ...(chiefComplaint !== undefined && { chiefComplaint: chiefComplaint?.trim() || null }),
        ...(diagnosis !== undefined && { diagnosis: diagnosis?.trim() || null }),
        ...(treatmentPlan !== undefined && { treatmentPlan: treatmentPlan?.trim() || null }),
        ...(observations !== undefined && { observations: observations?.trim() || null }),
        ...(followUpDate !== undefined && { followUpDate: followUpDate?.trim() || null }),
        ...(assessmentScores !== undefined && { assessmentScores }),
        ...(behavioralObservations !== undefined && { behavioralObservations }),
        ...(riskScreening !== undefined && { riskScreening }),
        ...(clinicalImpression !== undefined && { clinicalImpression }),
        ...(psychotherapyPlan !== undefined && { psychotherapyPlan }),
      });
      if (!report) return res.status(404).json({ error: "Report not found" });
      res.json(report);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Returns all package assignments for the referred patient
  app.get("/api/expert/referred-patients/:userId/packages", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals)
        .where(and(eq(patientReferrals.patientUserId, userId), eq(patientReferrals.doctorId, doctorId), eq(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatients = await db.select({ id: expertPrivatePatients.id })
        .from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
      if (!privatePatients.length) return res.json([]);
      const ids = privatePatients.map((p) => p.id);
      const assignments = await db.execute(drizzleSql`
        SELECT ppa.id, ppa.package_id, ppa.created_at, ap.name, ap.description, ap.is_active
        FROM patient_package_assignments ppa
        JOIN admin_packages ap ON ap.id = ppa.package_id
        WHERE ppa.patient_id = ANY(ARRAY[${drizzleSql.join(ids.map((id) => drizzleSql`${id}`), drizzleSql`, `)}]::int[])
        ORDER BY ppa.created_at DESC
      `);
      const result = await Promise.all(assignments.rows.map(async (a: any) => {
        const phases = await db.execute(drizzleSql`
          SELECT ph.id, ph.name, ph.description, ph.price, ph.is_active, ph.sort_order,
                 COALESCE(ps.is_active, true) as patient_is_active, COALESCE(ps.is_locked, false) as patient_is_locked
          FROM admin_package_phases ph
          LEFT JOIN patient_package_phase_settings ps ON ps.phase_id = ph.id AND ps.assignment_id = ${a.id}
          WHERE ph.package_id = ${a.package_id}
          ORDER BY ph.sort_order
        `);
        const phasesWithSessions = await Promise.all(phases.rows.map(async (ph: any) => {
          const sessions = await db.execute(drizzleSql`
            SELECT st.session_type, st.session_count,
                   COALESCE(sp.completed_count, 0) AS completed_count
            FROM admin_phase_session_types st
            LEFT JOIN patient_session_progress sp
              ON sp.assignment_id = ${a.id} AND sp.phase_id = ${ph.id} AND sp.session_type = st.session_type
            WHERE st.phase_id = ${ph.id}
          `);
          return { ...ph, sessions: sessions.rows };
        }));
        return { id: a.id, packageId: a.package_id, packageName: a.name, packageDescription: a.description, packageIsActive: a.is_active, createdAt: a.created_at, phases: phasesWithSessions };
      }));
      res.json(result);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // ── Expert Wallet ────────────────────────────────────────────────────────────
  app.get("/api/expert/wallet", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const wallet = await storage.getOrCreateWallet(doc.userId);
      const transactions = await storage.getTransactions(doc.userId);
      res.json({ balance: wallet.balance, transactions });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/expert/payment/create-order", expertAuth, async (req: Request, res: Response) => {
    try {
      const { amount } = req.body;
      if (!amount || amount <= 0) return res.status(400).json({ error: "Invalid amount" });
      const rzpKey = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      if (rzpKey && rzpSecret) {
        const auth = Buffer.from(`${rzpKey}:${rzpSecret}`).toString("base64");
        const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: { "Authorization": `Basic ${auth}`, "Content-Type": "application/json" },
          body: JSON.stringify({ amount, currency: "INR", receipt: "rcpt_exp_" + Date.now() }),
        });
        const order = await rzpRes.json() as any;
        if (!order.id) return res.status(502).json({ error: order?.error?.description || "Razorpay order creation failed" });
        return res.json({ orderId: order.id, amount, currency: "INR", keyId: rzpKey, mock: false });
      }
      res.json({ orderId: "mock_order_" + Date.now().toString(36), amount, currency: "INR", keyId: null, mock: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/expert/wallet/topup", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const userId = doc.userId;
      const { orderId, paymentId, signature, amount: clientAmount } = req.body;
      if (!clientAmount || clientAmount < 1) return res.status(400).json({ error: "Invalid amount" });
      const rzpKeyId  = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      let verifiedAmount: number = clientAmount;
      if (rzpSecret && rzpKeyId) {
        if (!orderId || !paymentId || !signature) return res.status(400).json({ error: "Missing Razorpay credentials" });
        const { createHmac: _hmac } = await import("crypto");
        const expected = _hmac("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
        if (expected !== signature) return res.status(400).json({ error: "Razorpay signature verification failed" });
        const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
        const rzpPayment = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
          headers: { Authorization: `Basic ${auth}` },
        });
        const payData = await rzpPayment.json() as any;
        if (!payData.id || payData.status !== "captured") return res.status(400).json({ error: "Payment not captured by Razorpay" });
        if (payData.order_id !== orderId) return res.status(400).json({ error: "Payment does not belong to this order" });
        verifiedAmount = payData.amount;
      } else {
        if (orderId && !String(orderId).startsWith("mock_order_")) return res.status(400).json({ error: "Invalid order ID for demo mode" });
      }
      if (paymentId) {
        const existing = await storage.getWalletTransactionByPaymentId(paymentId);
        if (existing) {
          const wallet = await storage.getOrCreateWallet(userId);
          return res.json({ success: true, balance: wallet.balance, transaction: existing, verifiedAmount, replay: true });
        }
      }
      const walletTx = await db.transaction(async (tx) => {
        const t = await storage.addToWallet(userId, verifiedAmount, "Wallet top-up", { razorpayOrderId: orderId, razorpayPaymentId: paymentId }, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `expert-topup-${Date.now()}`), {
          userId, type: "topup", amount: verifiedAmount, description: "Wallet top-up",
          status: "completed", balanceAfter: t.newBalance,
        }, tx);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, balance: wallet.balance, transaction: walletTx, verifiedAmount });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/invoices", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const invoiceList = await storage.getInvoicesByUser(doc.userId);
      res.json(invoiceList);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/expert/forgot-password", async (req: Request, res: Response) => {
    try {
      const { email } = req.body || {};
      if (!email || typeof email !== "string") {
        return res.status(400).json({ error: "Email is required" });
      }

      const normalized = email.trim().toLowerCase();
      const doc = await storage.getDoctorByEmail(normalized);

      // Generic anti-enumeration response: same shape regardless of whether
      // an expert account actually exists for this email.
      const genericResponse = {
        message:
          "If an expert account exists for that email, a password reset link has been sent.",
      };

      // Skip experts whose email is on the synthetic `.local` domain (those
      // were back-filled by `backfillDoctorEmails` because the row had no
      // real address). Sending to them would bounce at SMTP, clog the bounce
      // queue, and produce noisy `[auth] expert password reset email failed`
      // logs every time someone hits the form. We still return the generic
      // anti-enumeration response so the endpoint can't be used to detect
      // which accounts are placeholder-only.
      if (!doc || !doc.email || isSyntheticDoctorEmail(doc.email)) {
        return res.json(genericResponse);
      }

      // 32 random bytes → 256 bits of entropy, base64url so it's safe in URLs.
      const rawToken = randomBytes(32).toString("base64url");
      const hashedToken = createHash("sha256").update(rawToken).digest("hex");
      const expiry = new Date(
        Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
      );

      await storage.storeDoctorPasswordResetToken(doc.email, hashedToken, expiry);

      // The `type=expert` query param tells the reset-password screen which
      // API to hit and which login to redirect back to after success. This
      // https:// URL is also claimed by the native app via Apple Universal
      // Links / Android App Links (see `app.json` and `/.well-known/*`),
      // so tapping it on a phone with the app installed opens the in-app
      // reset screen directly; web is the fallback when the app is absent.
      const resetUrl = `${getAppBaseUrl()}/reset-password?token=${rawToken}&type=expert`;

      const result = await notifyPasswordReset({
        to: doc.email,
        fullName: doc.name,
        resetUrl,
        expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
      });

      if (!result.ok && !result.skipped) {
        // SMTP failed. We log it server-side, but we DO NOT change the response
        // to the client — leaking "send failed" only for real accounts would
        // turn this endpoint into an account-enumeration oracle during a mail
        // outage. The expert will simply not get the email and can re-request.
        console.error(
          `[auth] expert password reset email failed for ${doc.email}: ${result.error}`,
        );
      }

      res.json(genericResponse);
    } catch (error: any) {
      console.error("[auth] expert forgot-password error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to send reset email" });
    }
  });

  app.post("/api/expert/reset-password", async (req: Request, res: Response) => {
    try {
      const { token, newPassword } = req.body || {};

      if (!newPassword || typeof newPassword !== "string") {
        return res.status(400).json({ error: "New password is required" });
      }
      if (newPassword.length < 6) {
        return res
          .status(400)
          .json({ error: "Password must be at least 6 characters" });
      }
      if (!token || typeof token !== "string") {
        return res.status(400).json({ error: "A reset token is required" });
      }

      const hashedToken = createHash("sha256").update(token).digest("hex");
      const owner = await storage.getDoctorByPasswordResetToken(hashedToken);

      if (
        !owner ||
        !owner.passwordResetExpiry ||
        new Date() > owner.passwordResetExpiry
      ) {
        return res
          .status(400)
          .json({ error: "This reset link is invalid or has expired" });
      }

      // Atomic single-use: matches on hashed token in the WHERE clause and
      // clears it in the same UPDATE, so a second concurrent request loses.
      const updated = await db.transaction(async (tx) => {
        const result = await storage.resetDoctorPasswordByToken(hashedToken, newPassword, tx);
        if (result) {
          // passwordHash is SHA-256(SESSION_SECRET + ":" + plaintext) — this codebase's
          // intentional hashing scheme. The portal must store this value verbatim.
          await enqueueEvent("doctor.password_changed", "doctor", String(result.id), {
            id: result.id, passwordHash: result._newHash,
            changedAt: new Date().toISOString(), method: "password-reset",
            hashAlgorithm: "sha256-salted",
          }, tx);
        }
        return result;
      });
      if (!updated) {
        return res
          .status(400)
          .json({ error: "This reset link is invalid or has expired" });
      }
      return res.json({ message: "Password reset successfully" });
    } catch (error: any) {
      console.error("[auth] expert reset-password error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to reset password" });
    }
  });
  // ==============================================================

  // How long a password-reset link stays valid. 30 minutes is long enough for
  // a user to switch tabs / open their email on another device, short enough
  // that a leaked link goes stale quickly.
  const PASSWORD_RESET_TTL_MINUTES = 30;

  app.post("/api/auth/forgot-password", async (req: Request, res: Response) => {
    try {
      const { email } = req.body || {};
      if (!email || typeof email !== "string") {
        return res.status(400).json({ error: "Email is required" });
      }

      const normalized = email.trim().toLowerCase();

      // Always respond with the same success shape — never confirm or deny
      // whether an account exists. This blocks the endpoint from being used
      // as an account-enumeration oracle.
      const genericResponse = {
        message:
          "If an account exists for that email, a password reset link has been sent.",
      };

      // Try the patients table first. This endpoint is now the single
      // forgot-password entry point used by the unified login screen, so
      // when the email doesn't match a patient we fall through to the
      // experts table. The legacy `/api/expert/forgot-password` endpoint
      // is kept around for older clients but new clients only call this.
      const user = await storage.getUserByEmail(normalized);
      if (user) {
        const rawToken = randomBytes(32).toString("base64url");
        const hashedToken = createHash("sha256").update(rawToken).digest("hex");
        const expiry = new Date(
          Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
        );

        await storage.storePasswordResetToken(user.email, hashedToken, expiry);

        // This https:// URL is also claimed by the native app via Apple
        // Universal Links / Android App Links (see `app.json` and the
        // `/.well-known/*` endpoints), so on a phone with the app installed
        // tapping it opens the in-app reset screen directly; the browser is
        // the fallback when the app isn't installed.
        const resetUrl = `${getAppBaseUrl()}/reset-password?token=${rawToken}`;

        const result = await notifyPasswordReset({
          to: user.email,
          fullName: user.fullName,
          resetUrl,
          expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
        });

        if (!result.ok && !result.skipped) {
          // SMTP failed. We log it server-side, but we DO NOT change the response
          // to the client — leaking "send failed" only for real accounts would
          // turn this endpoint into an account-enumeration oracle during a mail
          // outage. The user will simply not get the email and can re-request.
          console.error(
            `[auth] password reset email failed for ${user.email}: ${result.error}`,
          );
        }
        return res.json(genericResponse);
      }

      // No patient with this email — try the experts table. We deliberately
      // skip experts whose email is on the synthetic `.local` domain (those
      // were back-filled because the row had no real address) so we don't
      // attempt to send password reset mail into the void.
      const doc = await storage.getDoctorByEmail(normalized);
      if (doc && doc.email && !isSyntheticDoctorEmail(doc.email)) {
        const rawToken = randomBytes(32).toString("base64url");
        const hashedToken = createHash("sha256").update(rawToken).digest("hex");
        const expiry = new Date(
          Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
        );

        await storage.storeDoctorPasswordResetToken(doc.email, hashedToken, expiry);

        // The `&type=expert` flag tells the reset-password screen which API
        // endpoint to POST to and which login to redirect back to after
        // success — the patient and expert reset routes are separate.
        const resetUrl = `${getAppBaseUrl()}/reset-password?token=${rawToken}&type=expert`;

        const result = await notifyPasswordReset({
          to: doc.email,
          fullName: doc.name,
          resetUrl,
          expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
        });

        if (!result.ok && !result.skipped) {
          console.error(
            `[auth] expert password reset email failed for ${doc.email}: ${result.error}`,
          );
        }
        return res.json(genericResponse);
      }

      // Neither table matched — return the same generic response so an
      // attacker can't tell which (if any) table the email exists in.
      return res.json(genericResponse);
    } catch (error: any) {
      console.error("[auth] forgot-password error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to send reset email" });
    }
  });

  app.post("/api/auth/reset-password", async (req: Request, res: Response) => {
    try {
      const { token, newPassword, email, code } = req.body || {};

      if (!newPassword || typeof newPassword !== "string") {
        return res.status(400).json({ error: "New password is required" });
      }
      if (newPassword.length < 6) {
        return res
          .status(400)
          .json({ error: "Password must be at least 6 characters" });
      }

      // New flow: { token, newPassword } — token came from the email link.
      if (token && typeof token === "string") {
        const hashedToken = createHash("sha256").update(token).digest("hex");
        const owner = await storage.getUserByPasswordResetToken(hashedToken);

        if (
          !owner ||
          !owner.passwordResetExpiry ||
          new Date() > owner.passwordResetExpiry
        ) {
          return res
            .status(400)
            .json({ error: "This reset link is invalid or has expired" });
        }

        // Atomic single-use: matches on hashed token in the WHERE clause and
        // clears it in the same UPDATE, so a second concurrent request loses.
        // Use result.password — the hash actually stored by storage, not a
        // precomputed value, so the portal receives the correct stored hash.
        const updated = await db.transaction(async (tx) => {
          const result = await storage.resetPasswordByToken(hashedToken, newPassword, tx);
          if (result) {
            // passwordHash is SHA-256(SESSION_SECRET + ":" + plaintext) — this codebase's
            // intentional hashing scheme. The portal must store this value verbatim.
            await enqueueEvent("user.password_changed", "user", String(result.id), {
              id: result.id, passwordHash: result.password,
              changedAt: new Date().toISOString(), method: "password-reset",
              hashAlgorithm: "sha256-salted",
            }, tx);
          }
          return result;
        });
        if (!updated) {
          return res
            .status(400)
            .json({ error: "This reset link is invalid or has expired" });
        }
        return res.json({ message: "Password reset successfully" });
      }

      // Legacy flow: { email, code, newPassword } — kept for older clients.
      if (email && code) {
        const hashedCode = createHash("sha256").update(String(code)).digest("hex");
        const valid = await storage.validatePasswordResetToken(
          String(email).trim().toLowerCase(),
          hashedCode,
        );
        if (!valid) {
          return res
            .status(400)
            .json({ error: "Invalid or expired reset code" });
        }
        await db.transaction(async (tx) => {
          // resetPassword now returns { id, hash } — the hash actually stored,
          // ensuring the portal receives the same value as the DB row.
          const resetResult = await storage.resetPassword(String(email).trim().toLowerCase(), newPassword, tx);
          if (resetResult) {
            // passwordHash is SHA-256(SESSION_SECRET + ":" + plaintext) — this codebase's
            // intentional hashing scheme. The portal must store this value verbatim.
            await enqueueEvent("user.password_changed", "user", String(resetResult.id), {
              id: resetResult.id, passwordHash: resetResult.hash,
              changedAt: new Date().toISOString(), method: "password-reset-legacy",
              hashAlgorithm: "sha256-salted",
            }, tx);
          }
        });
        return res.json({ message: "Password reset successfully" });
      }

      return res
        .status(400)
        .json({ error: "A reset token (or email + code) is required" });
    } catch (error: any) {
      console.error("[auth] reset-password error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to reset password" });
    }
  });

  // Both /api/users/:id endpoints require a valid bearer token AND the
  // requester must own the record. Without this the AuthContext bootstrap
  // (which probes /api/users/:id to validate the cached session) would
  // silently accept missing / expired tokens, leaving the user in a "ghost
  // logged-in" state where every auth-protected call (wallet, payment)
  // returns 401. This was the root cause of the "Pay via Razorpay returns
  // 401 Authentication required" report after publish.
  app.get("/api/users/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const requesterId = (req as any).userId as string;
      if (requesterId !== req.params.id) {
        return res.status(403).json({ error: "Forbidden: you can only access your own profile" });
      }
      const user = await storage.getUserById(req.params.id);
      if (!user) return res.status(404).json({ error: "User not found" });
      const { password: _, ...safeUser } = user;
      res.json(safeUser);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/users/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const requesterId = (req as any).userId as string;
      if (requesterId !== req.params.id) {
        return res.status(403).json({ error: "Forbidden: you can only update your own profile" });
      }
      // Defensive: never let the client overwrite immutable / privileged
      // fields by stuffing them into the request body.
      const { id: _id, password: _pw, passwordResetToken: _t, passwordResetExpiry: _e, ...safeUpdates } = req.body || {};
      const user = await db.transaction(async (tx) => {
        const u = await storage.updateUser(req.params.id, safeUpdates, tx);
        await enqueueEvent("user.updated", "user", String(u.id), {
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          phone: u.phone ?? null,
          age: u.age ?? null,
          city: u.city ?? null,
          zipCode: u.zipCode ?? null,
          bio: u.bio ?? null,
          profileImage: u.profileImage ?? null,
        }, tx);
        return u;
      });
      const { password: _, ...safeUser } = user;
      res.json(safeUser);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Register / refresh an Expo push token for the authenticated user. The
  // device calls this once after sign-in (and again on token rotation). We
  // upsert by token so the same physical device always maps to one row,
  // re-bound to the most recent userId — preventing notifications from
  // following a previously-logged-in account on a shared device.
  app.post("/api/users/me/push-token", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const { token, platform } = req.body || {};
      if (typeof token !== "string" || token.length < 5) {
        return res.status(400).json({ error: "Invalid push token" });
      }
      // Loose validation matching what Expo's push API will accept. We let
      // garbage in/out at the network layer raise a real error rather than
      // pre-rejecting too aggressively.
      if (!/^Expo(nent)?PushToken\[[^\]]+\]$/.test(token)) {
        return res.status(400).json({ error: "Token does not look like an Expo push token" });
      }
      const platformVal =
        typeof platform === "string" && platform.length <= 32 ? platform : null;
      await storage.upsertUserPushToken(userId, token, platformVal);
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Logout / opt-out path. Removes a single token rather than every token
  // for the user — the user may be signed in on more than one device and
  // we only want to stop notifying the one they're logging out of.
  //
  // SECURITY: scoped delete only — the WHERE clause requires both the
  // bearer-authenticated userId AND the token to match. An authenticated
  // user who somehow learned another user's Expo token cannot use this
  // endpoint to revoke that user's notifications. The unscoped helper
  // (used by the push send path when Expo reports DeviceNotRegistered)
  // is deliberately not reachable from any request handler.
  app.delete("/api/users/me/push-token", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const tokenFromBody = (req.body || {}).token;
      const tokenFromQuery = req.query?.token;
      const token =
        typeof tokenFromBody === "string"
          ? tokenFromBody
          : typeof tokenFromQuery === "string"
            ? tokenFromQuery
            : "";
      if (!token) return res.status(400).json({ error: "Token is required" });
      const deleted = await storage.deleteUserPushTokenForUser(userId, token);
      if (!deleted) {
        // No row matched (userId, token). This means either the token was
        // already evicted or it belongs to a different user. We deliberately
        // return 204 in both cases so we don't leak token-ownership info,
        // but log the latter so unusual access patterns surface in ops.
        console.log(
          `[push] DELETE token: no row deleted for user ${userId} — token unknown or owned by another user`,
        );
      }
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Expert push-token registration — mirrors the patient path but uses
  // expertAuth and stores the token under doctors.userId so the DM push
  // lookup (which keys on userId) finds it.
  app.post("/api/expert/me/push-token", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { token, platform } = req.body || {};
      if (typeof token !== "string" || token.length < 5) {
        return res.status(400).json({ error: "Invalid push token" });
      }
      if (!/^Expo(nent)?PushToken\[[^\]]+\]$/.test(token)) {
        return res.status(400).json({ error: "Token does not look like an Expo push token" });
      }
      const doctor = await storage.getDoctorById(doctorId);
      if (!doctor?.userId) {
        // Expert not yet paired with a user account — push cannot be delivered.
        return res.status(422).json({ error: "Expert account not linked to a user profile; push not available" });
      }
      const platformVal = typeof platform === "string" && platform.length <= 32 ? platform : null;
      await storage.upsertUserPushToken(doctor.userId, token, platformVal);
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/expert/me/push-token", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const tokenFromBody = (req.body || {}).token;
      const tokenFromQuery = req.query?.token;
      const token =
        typeof tokenFromBody === "string"
          ? tokenFromBody
          : typeof tokenFromQuery === "string"
            ? tokenFromQuery
            : "";
      if (!token) return res.status(400).json({ error: "Token is required" });
      const doctor = await storage.getDoctorById(doctorId);
      if (doctor?.userId) {
        await storage.deleteUserPushTokenForUser(doctor.userId, token);
      }
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // All mood/journal endpoints below require a patient bearer token. The
  // record's userId is always taken from the verified token (never trusted
  // from the URL or body) so an expert token — or one patient's token used
  // against another patient's data — gets a 401/403 instead of a 200.
  app.post("/api/mood", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const entry = await storage.createMoodEntry({ ...req.body, userId });
      res.status(201).json(entry);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/mood/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const { startDate, endDate } = req.query;
      const entries = await storage.getMoodEntries(
        tokenUserId,
        startDate ? new Date(startDate as string) : undefined,
        endDate ? new Date(endDate as string) : undefined
      );
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/mood/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      const moodId = parseInt(req.params.id);
      const owner = await storage.getMoodEntryOwner(moodId);
      if (!owner) return res.status(404).json({ error: "Not found" });
      if (owner !== tokenUserId) return res.status(403).json({ error: "Forbidden" });
      const { userId: _ignored, ...safeBody } = req.body || {};
      const entry = await storage.updateMoodEntry(moodId, safeBody);
      res.json(entry);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/mood/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      const moodId = parseInt(req.params.id);
      const owner = await storage.getMoodEntryOwner(moodId);
      if (!owner) return res.status(404).json({ error: "Not found" });
      if (owner !== tokenUserId) return res.status(403).json({ error: "Forbidden" });
      await storage.deleteMoodEntry(moodId);
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/journal", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const entry = await storage.createJournalEntry({ ...req.body, userId });
      res.status(201).json(entry);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/journal/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const entries = await storage.getJournalEntries(tokenUserId);
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/journal/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      const journalId = parseInt(req.params.id);
      const owner = await storage.getJournalEntryOwner(journalId);
      if (!owner) return res.status(404).json({ error: "Not found" });
      if (owner !== tokenUserId) return res.status(403).json({ error: "Forbidden" });
      const { userId: _ignored, ...safeBody } = req.body || {};
      const entry = await storage.updateJournalEntry(journalId, safeBody);
      res.json(entry);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/journal/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      const journalId = parseInt(req.params.id);
      const owner = await storage.getJournalEntryOwner(journalId);
      if (!owner) return res.status(404).json({ error: "Not found" });
      if (owner !== tokenUserId) return res.status(403).json({ error: "Forbidden" });
      await storage.deleteJournalEntry(journalId);
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/music", async (req: Request, res: Response) => {
    try {
      const { category } = req.query;
      const tracks = await storage.getMusicTracks(category as string);
      res.json(tracks);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/music/:id/play", async (req: Request, res: Response) => {
    try {
      await storage.incrementPlayCount(parseInt(req.params.id));
      res.status(200).json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/favorites/toggle", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const { trackId } = req.body;
      const isFav = await storage.toggleFavorite(userId, trackId);
      res.json({ isFavorite: isFav });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/favorites/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const favIds = await storage.getFavorites(tokenUserId);
      res.json(favIds);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/assessments", async (_req: Request, res: Response) => {
    try {
      const templates = await storage.getActiveAssessmentTemplates();
      const parsed = templates.map(t => ({
        id: t.id,
        name: t.name,
        description: t.description,
        questions: JSON.parse(t.questions),
        scoringRules: JSON.parse(t.scoringRules),
      }));
      res.json(parsed);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/assessment", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const sub = await storage.createAssessment({ ...req.body, userId });
      res.status(201).json(sub);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/assessment/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const subs = await storage.getAssessments(tokenUserId);
      res.json(subs);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/assessment/wellness-email", userAuth, async (req: Request, res: Response) => {
    try {
      const { to, name, overallPct, overallLabel, overallEmoji, advice, categoryResults } = req.body;
      if (!to) return res.status(400).json({ error: "Email address required" });
      const content = buildWellnessEmailContent({ name, overallPct, overallLabel, overallEmoji, advice, categoryResults });
      await sendMail({ to, subject: content.subject, html: content.html, text: content.text, suppressAdminBcc: false });
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/login", async (req: Request, res: Response) => {
    try {
      const { username, password } = req.body;
      const valid = await storage.validateAdmin(username, password);
      if (!valid) return res.status(401).json({ error: "Invalid credentials" });
      const token = generateAdminToken(username);
      adminTokens.add(token);
      res.json({ token });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ============== Admin password reset ==========================
  // Mirrors the patient (`/api/auth/*`) and expert (`/api/expert/*`) flows:
  // generic anti-enumeration response, 30-min TTL, single-use token, hashed
  // at rest. Reset link points back to the admin panel (`/admin?reset_token=`)
  // since admins only sign in there — no native deep link is needed.

  app.post(
    "/api/admin/forgot-password",
    async (req: Request, res: Response) => {
      try {
        const { email } = req.body || {};
        if (!email || typeof email !== "string") {
          return res.status(400).json({ error: "Email is required" });
        }

        const normalized = email.trim().toLowerCase();
        const admin = await storage.getAdminUserByEmail(normalized);

        // Always respond with the same success shape — never confirm or deny
        // whether an admin account exists. This blocks the endpoint from being
        // used as an account-enumeration oracle.
        const genericResponse = {
          message:
            "If an admin account exists for that email, a password reset link has been sent.",
        };

        if (!admin || !admin.email) {
          return res.json(genericResponse);
        }

        // 32 random bytes → 256 bits of entropy, base64url so it's safe in URLs.
        const rawToken = randomBytes(32).toString("base64url");
        const hashedToken = createHash("sha256")
          .update(rawToken)
          .digest("hex");
        const expiry = new Date(
          Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
        );

        await storage.storeAdminPasswordResetToken(
          admin.email,
          hashedToken,
          expiry,
        );

        // Admin panel is web-only — link straight to /admin with the token in
        // the query string. The page detects `reset_token` and shows the
        // set-new-password card instead of the login card.
        const resetUrl = `${getAppBaseUrl()}/admin?reset_token=${rawToken}`;

        const result = await notifyPasswordReset({
          to: admin.email,
          fullName: admin.username,
          resetUrl,
          expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
        });

        if (!result.ok && !result.skipped) {
          // SMTP failed. We log it server-side, but we DO NOT change the response
          // to the client — leaking "send failed" only for real accounts would
          // turn this endpoint into an account-enumeration oracle during a mail
          // outage. The admin will simply not get the email and can re-request.
          console.error(
            `[auth] admin password reset email failed for ${admin.email}: ${result.error}`,
          );
        }

        res.json(genericResponse);
      } catch (error: any) {
        console.error("[auth] admin forgot-password error:", error);
        res
          .status(500)
          .json({ error: error.message || "Failed to send reset email" });
      }
    },
  );

  app.post(
    "/api/admin/reset-password",
    async (req: Request, res: Response) => {
      try {
        const { token, newPassword } = req.body || {};

        if (!newPassword || typeof newPassword !== "string") {
          return res.status(400).json({ error: "New password is required" });
        }
        if (newPassword.length < 6) {
          return res
            .status(400)
            .json({ error: "Password must be at least 6 characters" });
        }
        if (!token || typeof token !== "string") {
          return res.status(400).json({ error: "A reset token is required" });
        }

        const hashedToken = createHash("sha256").update(token).digest("hex");
        const owner = await storage.getAdminByPasswordResetToken(hashedToken);

        if (
          !owner ||
          !owner.passwordResetExpiry ||
          new Date() > owner.passwordResetExpiry
        ) {
          return res
            .status(400)
            .json({ error: "This reset link is invalid or has expired" });
        }

        // Atomic single-use: matches on hashed token in the WHERE clause and
        // clears it in the same UPDATE, so a second concurrent request loses.
        const updated = await storage.resetAdminPasswordByToken(
          hashedToken,
          newPassword,
        );
        if (!updated) {
          return res
            .status(400)
            .json({ error: "This reset link is invalid or has expired" });
        }

        // Invalidate ALL active admin sessions after a successful reset.
        // Admin tokens are opaque hashes (no username embedded) and live in
        // an in-memory Set, so we can't filter by user — but in practice the
        // app only ships with one admin account, so blanket invalidation is
        // both safe and cheap (the resetting admin just signs in again with
        // their new password).
        adminTokens.clear();

        return res.json({ message: "Password reset successfully" });
      } catch (error: any) {
        console.error("[auth] admin reset-password error:", error);
        res
          .status(500)
          .json({ error: error.message || "Failed to reset password" });
      }
    },
  );
  // ==============================================================

  const adminAuth = (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.replace("Bearer ", "") || (req.query.token as string | undefined);
    if (!token || (!adminTokens.has(token) && !verifyAdminToken(token))) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    next();
  };

  // ── Google Meet OAuth one-time setup ──────────────────────────────────────
  // Step 1: admin visits this URL in a browser — it redirects to Google consent
  // Debug: shows the exact redirect URI this server will send to Google
  app.get("/api/admin/google-meet-setup/redirect-uri", (_req: Request, res: Response) => {
    const proto       = (_req.headers["x-forwarded-proto"] as string) || _req.protocol;
    const host        = _req.get("host") || "";
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI
      || `${proto}://${host}/api/admin/google-meet-setup/callback`;
    return res.send(`<!DOCTYPE html><html><head><title>Redirect URI</title>
      <style>body{font-family:sans-serif;max-width:640px;margin:60px auto;padding:0 20px}
      code{background:#f5f5f5;padding:8px 14px;border-radius:6px;font-size:15px;display:block;word-break:break-all;margin:16px 0;border:1px solid #ddd}
      button{padding:8px 18px;background:#1a73e8;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px}</style></head>
      <body><h2>Google OAuth — Redirect URI</h2>
      <p>Add <strong>exactly</strong> this URI to your Google Cloud Console OAuth client under <em>Authorised redirect URIs</em>:</p>
      <code id="u">${redirectUri}</code>
      <button onclick="navigator.clipboard.writeText(document.getElementById('u').innerText).then(()=>this.innerText='Copied!')">Copy</button>
      </body></html>`);
  });

  app.get("/api/admin/google-meet-setup", (req: Request, res: Response) => {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    if (!clientId) {
      return res.status(400).send(`
        <h2 style="font-family:sans-serif">Missing GOOGLE_OAUTH_CLIENT_ID</h2>
        <p style="font-family:sans-serif">Please add <strong>GOOGLE_OAUTH_CLIENT_ID</strong> and
        <strong>GOOGLE_OAUTH_CLIENT_SECRET</strong> as Replit Secrets first, then revisit this page.</p>
      `);
    }
    const proto       = (req.headers["x-forwarded-proto"] as string) || req.protocol;
    const host        = req.get("host") || "";
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI
      || `${proto}://${host}/api/admin/google-meet-setup/callback`;

    // If ?go=1 is present, start the actual OAuth redirect
    if (req.query.go === "1") {
      const state = Date.now().toString(36);
      try {
        const authUrl = buildGoogleOAuthUrl(redirectUri, state);
        return res.redirect(authUrl);
      } catch (err: any) {
        return res.status(500).send(`<p style="font-family:sans-serif">Error: ${err.message}</p>`);
      }
    }

    // Otherwise show a pre-check page with the exact redirect URI
    return res.send(`<!DOCTYPE html><html><head><title>Google Meet Setup</title>
      <style>
        body{font-family:sans-serif;max-width:640px;margin:60px auto;padding:0 20px;color:#222}
        h2{margin-bottom:4px}
        .step{margin:24px 0}
        .step h3{margin:0 0 8px;font-size:15px;color:#555}
        .uri-box{background:#f0f7ff;border:2px solid #1a73e8;border-radius:8px;padding:14px 18px;font-size:15px;font-family:monospace;word-break:break-all;margin:8px 0}
        .copy-btn{margin-top:8px;padding:7px 16px;background:#1a73e8;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px}
        .go-btn{display:inline-block;margin-top:24px;padding:13px 28px;background:#34a853;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:16px;font-weight:bold;text-decoration:none}
        .warn{background:#fff8e1;border:1px solid #f9a825;border-radius:8px;padding:12px 16px;font-size:13px;margin-top:16px}
      </style></head><body>
      <h2>Google Meet — One-Time Setup</h2>
      <p style="color:#666">Before authorising, make sure this exact URI is saved in your Google Cloud Console OAuth client.</p>

      <div class="step">
        <h3>Step 1 — Add this URI to Google Cloud Console</h3>
        <p style="font-size:13px;color:#555">Go to <a href="https://console.cloud.google.com/apis/credentials" target="_blank">console.cloud.google.com/apis/credentials</a> → click your OAuth 2.0 client → <b>Authorised redirect URIs</b> → Add URI → paste this exactly:</p>
        <div class="uri-box" id="uri">${redirectUri}</div>
        <button class="copy-btn" onclick="navigator.clipboard.writeText('${redirectUri}').then(()=>this.innerText='Copied ✓')">Copy URI</button>
        <div class="warn">⚠️ After saving in Google Cloud Console, wait <b>2–5 minutes</b> before clicking the button below.</div>
      </div>

      <div class="step">
        <h3>Step 2 — Authorise</h3>
        <p style="font-size:13px;color:#555">Once the URI is saved and the wait is done, click below:</p>
        <a class="go-btn" href="/api/admin/google-meet-setup?go=1">Authorise with Google →</a>
      </div>
      </body></html>`);
  });

  // Step 2: Google redirects here with ?code= — we exchange it for a refresh token
  app.get("/api/admin/google-meet-setup/callback", async (req: Request, res: Response) => {
    const { code, error } = req.query as Record<string, string>;
    if (error) {
      return res.status(400).send(`
        <h2 style="font-family:sans-serif;color:#c0392b">Google authorisation denied</h2>
        <p style="font-family:sans-serif">Error: ${error}</p>
      `);
    }
    if (!code) {
      return res.status(400).send(`<p style="font-family:sans-serif">No code received from Google.</p>`);
    }
    try {
      const proto       = (req.headers["x-forwarded-proto"] as string) || req.protocol;
      const host        = req.get("host") || "";
      const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI
        || `${proto}://${host}/api/admin/google-meet-setup/callback`;
      const tokens = await exchangeGoogleAuthCode(code, redirectUri);
      const alreadyConfigured = hasGoogleCredentials();
      return res.send(`
        <!DOCTYPE html><html><head><title>Google Meet Setup</title>
        <style>
          body{font-family:sans-serif;max-width:700px;margin:40px auto;padding:0 20px;color:#222}
          h2{color:#1a7340}code{background:#f5f5f5;padding:4px 8px;border-radius:4px;font-size:13px;word-break:break-all}
          .box{background:#f0faf4;border:1px solid #a3d9b1;border-radius:8px;padding:20px;margin:20px 0}
          .step{margin:12px 0;font-size:15px}b{color:#1a7340}
        </style></head><body>
        <h2>✅ Google authorisation successful!</h2>
        <p>Copy the refresh token below and save it as a Replit Secret:</p>
        <div class="box">
          <div class="step">1. Go to your <b>Replit project → Secrets</b></div>
          <div class="step">2. Add a new secret:<br>
            &nbsp;&nbsp;• Name: <code>GOOGLE_OAUTH_REFRESH_TOKEN</code><br>
            &nbsp;&nbsp;• Value: <code>${tokens.refresh_token}</code>
          </div>
          <div class="step">3. Restart the backend server</div>
          <div class="step">4. Google Meet links will now be generated for every online appointment ✅</div>
        </div>
        ${alreadyConfigured ? `<p style="color:#888;font-size:13px">Note: Google credentials are already configured — this will update them.</p>` : ""}
        </body></html>
      `);
    } catch (err: any) {
      return res.status(500).send(`
        <h2 style="font-family:sans-serif;color:#c0392b">Token exchange failed</h2>
        <pre style="background:#fef;padding:16px;border-radius:6px">${err.message}</pre>
        <p style="font-family:sans-serif">Make sure you added the redirect URI
        <code>${(req.headers["x-forwarded-proto"] || req.protocol)}://${req.get("host")}/api/admin/google-meet-setup/callback</code>
        to your OAuth client's Authorised redirect URIs in Google Cloud Console.</p>
      `);
    }
  });
  // ── Admin: regenerate Google Meet link for an appointment ────────────────
  app.post("/api/admin/appointments/:id/regenerate-meet-link", adminAuth, async (req: Request, res: Response) => {
    const apptId = parseInt(req.params.id, 10);
    if (isNaN(apptId)) return res.status(400).json({ error: "Invalid id" });
    const appt = await storage.getAppointmentById(apptId);
    if (!appt) return res.status(404).json({ error: "Appointment not found" });
    try {
      const link = await tryCreateMeetLink(appt.appointmentDate, appt.appointmentTime);
      await storage.updateAppointment(apptId, { meetingLink: link ?? undefined });
      return res.json({ meetingLink: link });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message ?? "Failed to generate meet link" });
    }
  });
  // ─────────────────────────────────────────────────────────────────────────

  app.get("/api/settings", (_req: Request, res: Response) => {
    res.json(appSettings);
  });

  app.get("/api/builtin-assessment", (_req: Request, res: Response) => {
    res.json(builtinAssessmentOverride);
  });

  app.get("/api/builtin-assessment/:id", (req: Request, res: Response) => {
    const override = builtinAssessmentOverrides[req.params.id];
    if (!override) return res.status(404).json({ error: "Not found" });
    res.json(override);
  });

  app.put("/api/admin/builtin-assessment", adminAuth, (req: Request, res: Response) => {
    const { title, questions, description, scoringRules } = req.body;
    if (typeof title === "string") builtinAssessmentOverride.title = title;
    if (Array.isArray(questions)) builtinAssessmentOverride.questions = questions;
    if (typeof description === "string") builtinAssessmentOverride.description = description;
    if (Array.isArray(scoringRules)) builtinAssessmentOverride.scoringRules = scoringRules;
    res.json(builtinAssessmentOverride);
  });

  app.put("/api/admin/builtin-assessment/:id", adminAuth, (req: Request, res: Response) => {
    const override = builtinAssessmentOverrides[req.params.id];
    if (!override) return res.status(404).json({ error: "Not found" });
    const { title, questions, description, scoringRules } = req.body;
    if (typeof title === "string") override.title = title;
    if (Array.isArray(questions)) override.questions = questions;
    if (typeof description === "string") override.description = description;
    if (Array.isArray(scoringRules)) override.scoringRules = scoringRules;
    res.json(override);
  });

  app.put("/api/admin/settings", adminAuth, (req: Request, res: Response) => {
    const { bookingWhatsApp } = req.body;
    if (bookingWhatsApp) {
      appSettings.bookingWhatsApp = String(bookingWhatsApp).replace(/\D/g, "");
    }
    res.json(appSettings);
  });

  app.post("/api/admin/upload", adminAuth, upload.single("file"), (req: Request, res: Response) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const base64 = req.file.buffer.toString("base64");
    const url = `data:${req.file.mimetype};base64,${base64}`;
    res.json({ url });
  });

  // Send a test email using one of the templates with sample data.
  // Body: { to: string, template: "welcome"|"welcome-admin"|"booking-patient"|"booking-expert"|"booking-admin"|"wallet-patient"|"wallet-admin"|"reminder-patient"|"reminder-expert"|"password-reset" }
  app.post("/api/admin/email/test", adminAuth, async (req: Request, res: Response) => {
    try {
      const { to, template } = req.body || {};
      if (!to || !template) return res.status(400).json({ error: "to and template are required" });
      // Single recipient, simple RFC-ish email shape — keeps the test endpoint
      // from being a generic outbound-mail relay if an admin token leaks.
      if (typeof to !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 254) {
        return res.status(400).json({ error: "to must be a single valid email address" });
      }

      const samplePatient = "Aanya Sharma";
      const sampleExpert = "Dr. Sarah Patel";
      const baseBooking: BookingPayload = {
        kind: "expert",
        bookingId: 9999,
        patientName: samplePatient,
        patientEmail: to,
        patientPhone: "+91 98765 43210",
        expertName: sampleExpert,
        expertEmail: "expert@example.com",
        itemName: "Psychiatrist Consultation",
        appointmentDate: new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10),
        appointmentTime: "10:00 AM",
        mode: "Video Call",
        notes: "Sample notes from the patient.",
        paymentMethod: "wallet",
        amount: 2000,
        discount: 200,
        finalAmount: 1800,
        transactionId: "test_tx_123",
      };

      let rendered: { subject: string; html: string; text: string };
      switch (template) {
        case "welcome":
          rendered = welcomePatient({ fullName: samplePatient, email: to });
          break;
        case "welcome-admin":
          rendered = welcomeAdminNotice({ fullName: samplePatient, email: to, phone: "+91 98765 43210", city: "Mumbai" });
          break;
        case "booking-patient":
          rendered = bookingPatient(baseBooking);
          break;
        case "booking-expert":
          rendered = bookingExpert(baseBooking);
          break;
        case "booking-admin":
          rendered = bookingAdmin(baseBooking);
          break;
        case "wallet-patient":
          rendered = walletRechargePatient({
            patientName: samplePatient, patientEmail: to,
            amount: 1000, newBalance: 2500, transactionId: "pay_test123",
            orderId: "order_test123", paymentMethod: "razorpay",
          });
          break;
        case "wallet-admin":
          rendered = walletRechargeAdmin({
            patientName: samplePatient, patientEmail: to,
            amount: 1000, newBalance: 2500, transactionId: "pay_test123",
            orderId: "order_test123", paymentMethod: "razorpay",
          });
          break;
        case "reminder-patient":
          rendered = reminderPatient(baseBooking);
          break;
        case "reminder-expert":
          rendered = reminderExpert(baseBooking);
          break;
        case "password-reset":
          rendered = passwordReset({
            fullName: samplePatient,
            resetUrl: `${getAppBaseUrl()}/reset-password?token=preview_token_for_admin_test_only_do_not_use`,
            expiresInMinutes: 30,
          });
          break;
        case "welcome-expert":
          rendered = welcomeExpert({ name: "Dr. Sarah Patel", email: to, password: "Test@1234" });
          break;
        default:
          return res.status(400).json({ error: `Unknown template "${template}"` });
      }

      const result = await sendMail({ to, subject: `[TEST] ${rendered.subject}`, html: rendered.html, text: rendered.text, attachments: (rendered as any).attachments });
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ---------------------------------------------------------------------------
  // Email DNS health check
  // ---------------------------------------------------------------------------
  // The records that make transactional email actually deliver (MX, SPF, DKIM,
  // DMARC) live in the domain registrar's DNS panel — not in this codebase.
  // If someone edits or removes one by mistake, mail starts silently landing
  // in spam. This endpoint resolves each record live and reports pass/fail so
  // an admin can spot drift at a glance.
  //
  // Results are cached for ~5 minutes so refreshing the admin page (or several
  // admins viewing it) doesn't hammer the resolver. The check logic itself
  // lives in `server/email/dnsHealth.ts` so it can be reused by the daily
  // alert cron in `server/email/cron.ts`.
  let dnsHealthCache: { at: number; data: DnsHealth } | null = null;
  const DNS_HEALTH_TTL_MS = 5 * 60 * 1000;

  app.get("/api/admin/email/dns-health", adminAuth, async (req: Request, res: Response) => {
    try {
      // ?refresh=1 lets an admin bypass the cache after fixing a record.
      const force = String(req.query.refresh || "") === "1";
      const now = Date.now();
      const smtpConfigured = !!(
        process.env.SMTP_HOST &&
        process.env.SMTP_PORT &&
        process.env.SMTP_USER &&
        process.env.SMTP_PASS
      );
      const isProduction = process.env.NODE_ENV === "production";
      if (!force && dnsHealthCache && now - dnsHealthCache.at < DNS_HEALTH_TTL_MS) {
        return res.json({ ...dnsHealthCache.data, smtpConfigured, isProduction, cached: true });
      }
      const data = await buildDnsHealth();
      dnsHealthCache = { at: now, data };
      res.json({ ...data, smtpConfigured, isProduction, cached: false });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ---------------------------------------------------------------------------
  // Storage configuration & health check
  // ---------------------------------------------------------------------------
  // GET /mode  – returns the current storage mode (local vs cloud) without
  //              touching the bucket, so the admin panel can render instantly.
  // POST /health – does a live probe write/delete and reports success/failure.

  app.get("/api/admin/storage/mode", adminAuth, (_req: Request, res: Response) => {
    const isProduction = process.env.NODE_ENV === "production";
    if (isCloudEnabled) {
      res.json({
        enabled: true,
        mode: "cloud",
        bucket: process.env.STORAGE_BUCKET ?? "",
        endpoint: process.env.STORAGE_ENDPOINT ?? "",
        isProduction,
      });
    } else {
      res.json({ enabled: false, mode: "local", isProduction });
    }
  });

  app.post("/api/admin/storage/health", adminAuth, async (_req: Request, res: Response) => {
    try {
      const result = await probeStorageHealth();
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/storage/stats", adminAuth, async (_req: Request, res: Response) => {
    try {
      const stats = await listStorageStats();
      res.json(stats);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/admin/storage/history
  // Returns up to 90 daily storage snapshots (oldest first) for trend charts.
  // Also accepts ?capture=1 to force-capture today's snapshot immediately.
  app.get("/api/admin/storage/history", adminAuth, async (req: Request, res: Response) => {
    try {
      if (req.query.capture === "1") {
        await captureStorageSnapshot();
      }
      const history = await getStorageHistory(90);
      res.json({ history });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/admin/storage/purge-orphans
  // Cross-references all file URLs in the DB against objects in storage and
  // deletes (or previews, when dryRun=true) any files not referenced anywhere.
  app.post("/api/admin/storage/purge-orphans", adminAuth, async (req: Request, res: Response) => {
    try {
      const dryRun = req.body?.dryRun !== false; // default to dry-run for safety

      if (dryRun) {
        // Dry-run: collect orphan list without deleting.
        // MAINTENANCE: keep this query in sync with runOrphanPurge() in
        // server/jobs/orphanCleanup.ts — both must cover the same set of
        // file-URL columns so the preview and the actual delete agree.
        const dbResult = await db.execute<{ url: string | null }>(drizzleSql`
          SELECT profile_image    AS url FROM users                   WHERE profile_image    IS NOT NULL
          UNION ALL
          SELECT photo_url        AS url FROM doctors                  WHERE photo_url        IS NOT NULL
          UNION ALL
          SELECT stamp_url        AS url FROM doctors                  WHERE stamp_url        IS NOT NULL
          UNION ALL
          SELECT profile_photo    AS url FROM expert_private_patients  WHERE profile_photo    IS NOT NULL
          UNION ALL
          SELECT file_url         AS url FROM medical_records          WHERE file_url         IS NOT NULL
          UNION ALL
          SELECT file_url         AS url FROM patient_documents        WHERE file_url         IS NOT NULL
          UNION ALL
          SELECT file_url         AS url FROM worksheets               WHERE file_url         IS NOT NULL
          UNION ALL
          SELECT content_url      AS url FROM portal_tools             WHERE content_url      IS NOT NULL
          UNION ALL
          SELECT cover_url        AS url FROM music_tracks             WHERE cover_url        IS NOT NULL
          UNION ALL
          SELECT audio_url        AS url FROM music_tracks             WHERE audio_url        IS NOT NULL
          UNION ALL
          SELECT patient_file_url AS url FROM homework_assignments     WHERE patient_file_url IS NOT NULL
          UNION ALL
          SELECT file_url         AS url FROM homework_submissions     WHERE file_url         IS NOT NULL
          UNION ALL
          SELECT file_url         AS url FROM dm_messages              WHERE file_url         IS NOT NULL
        `);

        const referencedKeys = new Set<string>();
        for (const row of dbResult.rows) {
          const key = urlToStorageKey(row.url);
          if (key) referencedKeys.add(key);
        }
        const allObjects = await listAllStorageObjects();
        const orphans = allObjects.filter(obj => !referencedKeys.has(obj.key));
        const totalBytes = orphans.reduce((sum, o) => sum + o.size, 0);
        return res.json({
          dryRun: true,
          orphanCount: orphans.length,
          totalBytes,
          orphans: orphans.map(o => ({ key: o.key, size: o.size })),
        });
      }

      // Real delete — delegate to the shared helper (also used by the weekly cron).
      const result = await runOrphanPurge();

      // Record in rolling history so admins can audit past manual runs too.
      await appendCleanupHistoryEntry({
        ranAt: result.ranAt,
        deletedCount: result.deletedCount,
        deletedBytes: result.deletedBytes,
        errorCount: result.errors.length,
        source: "manual",
      });

      res.json({
        dryRun: false,
        deletedCount: result.deletedCount,
        deletedBytes: result.deletedBytes,
        errors: result.errors,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // GET /api/admin/storage/last-cleanup
  // Returns the ISO timestamp of the most recent automatic (scheduled) orphan
  // purge, plus a rolling history of the last 10 runs (scheduled + manual).
  app.get("/api/admin/storage/last-cleanup", adminAuth, async (_req: Request, res: Response) => {
    try {
      const [ranAt, history] = await Promise.all([
        getLastOrphanCleanupTimestamp(),
        getCleanupHistory(),
      ]);
      res.json({ ranAt, history });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // GET /api/admin/storage/cleanup-schedule
  // Returns the currently persisted orphan cleanup schedule.
  app.get("/api/admin/storage/cleanup-schedule", adminAuth, async (_req: Request, res: Response) => {
    try {
      const schedule = await getOrphanCleanupSchedule();
      res.json({ schedule });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // POST /api/admin/storage/cleanup-schedule
  // Persists the new schedule and immediately reschedules the cron job.
  // Body: { schedule: "daily" | "weekly" | "monthly" | "disabled" }
  app.post("/api/admin/storage/cleanup-schedule", adminAuth, async (req: Request, res: Response) => {
    try {
      const { schedule } = req.body as { schedule?: string };
      const valid: OrphanCleanupSchedule[] = ["daily", "weekly", "monthly", "disabled"];
      if (!schedule || !valid.includes(schedule as OrphanCleanupSchedule)) {
        return res.status(400).json({ error: `schedule must be one of: ${valid.join(", ")}` });
      }
      await setOrphanCleanupSchedule(schedule as OrphanCleanupSchedule);
      rescheduleOrphanCleanup(schedule as OrphanCleanupSchedule);
      res.json({ ok: true, schedule });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // GET /api/admin/storage/resecure-stats
  // Returns the stats from the most recent medical-records re-secure sweep,
  // or null when no sweep has completed yet.
  app.get("/api/admin/storage/resecure-stats", adminAuth, async (_req: Request, res: Response) => {
    try {
      const stats = await getResecureStats();
      res.json(stats ?? null);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // GET /api/admin/storage/preflight
  // Scans all candidate DB rows and checks whether their local files exist on
  // disk. Returns a JSON summary grouped by table. No S3 credentials required,
  // no DB writes — safe to call any time.
  app.get("/api/admin/storage/preflight", adminAuth, async (_req: Request, res: Response) => {
    try {
      const result = await runPreflightCheck();
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // POST /api/admin/storage/migrate-preview
  // Scans the DB for rows with local file paths and returns counts per table.
  // No S3 credentials required and no writes are made — safe to call any time.
  app.post("/api/admin/storage/migrate-preview", adminAuth, async (_req: Request, res: Response) => {
    try {
      const result = await previewMigration();
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // POST /api/admin/storage/migrate-run
  // Uploads local files to S3 and rewrites DB URLs. Streams progress via
  // Server-Sent Events so the admin panel can display live updates.
  // S3 credentials MUST be configured before calling this endpoint.
  // Optional body param `table` (string): when set, only that table/column label
  // is migrated (e.g. "patient_documents.file_url"). Omit to migrate all tables.
  app.post("/api/admin/storage/migrate-run", adminAuth, async (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const send = (data: object) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    const tableFilter: string | undefined =
      typeof req.body?.table === "string" && req.body.table.trim()
        ? req.body.table.trim()
        : undefined;

    try {
      await runMigration((progress) => send(progress), tableFilter);
      send({ type: "done" });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      send({ type: "error", message: msg });
    } finally {
      res.end();
    }
  });

  // GET /api/admin/storage/migrate-history
  // Returns the last 10 migration run log entries, newest first.
  app.get("/api/admin/storage/migrate-history", adminAuth, async (_req: Request, res: Response) => {
    try {
      const history = await getMigrationHistory(10);
      res.json({ history });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });

  // ── Backup admin endpoints ──────────────────────────────────────────────────

  // GET /api/admin/backups
  // Returns backup configuration, the last backup metadata, and a list of
  // the 50 most recent backup objects stored in S3.
  app.get("/api/admin/backups", adminAuth, async (_req: Request, res: Response) => {
    try {
      if (!isCloudEnabled) {
        return res.json({
          configured: false,
          retentionDays: BACKUP_RETENTION_DAYS,
          intervalHours: BACKUP_INTERVAL_HOURS,
          backups: [],
          lastBackup: null,
        });
      }
      const backups = await listBackups(50);
      const lastBackup = backups.length > 0 ? backups[0] : null;
      return res.json({
        configured: true,
        bucket: process.env.STORAGE_BUCKET ?? "",
        retentionDays: BACKUP_RETENTION_DAYS,
        intervalHours: BACKUP_INTERVAL_HOURS,
        backups: backups.map((b) => ({
          key: b.key,
          filename: b.filename,
          size: b.size,
          lastModified: b.lastModified.toISOString(),
        })),
        lastBackup: lastBackup
          ? {
              key: lastBackup.key,
              filename: lastBackup.filename,
              size: lastBackup.size,
              lastModified: lastBackup.lastModified.toISOString(),
            }
          : null,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/admin/backups/run
  // Triggers an immediate backup. Returns the new backup metadata.
  app.post("/api/admin/backups/run", adminAuth, async (_req: Request, res: Response) => {
    try {
      if (!isCloudEnabled) {
        return res.status(400).json({ error: "Cloud storage is not configured — backup requires S3 credentials" });
      }
      const result = await runBackup();
      return res.json(result);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // GET /api/admin/backups/download?key=backups/YYYY-MM-DD/HH-MM-SS.sql.gz
  // Accepts the full S3 object key so day collisions (same HH-MM-SS across days)
  // are impossible. Returns JSON { url } so the browser can navigate directly to
  // the presigned URL — avoids cross-origin fetch/blob constraints on private
  // S3/R2 buckets that don't expose permissive CORS headers.
  app.get("/api/admin/backups/download", adminAuth, async (req: Request, res: Response) => {
    try {
      if (!isCloudEnabled) {
        return res.status(400).json({ error: "Cloud storage is not configured" });
      }
      const key = typeof req.query.key === "string" ? req.query.key : "";
      // Validate: must look like backups/<date>/<time>.sql.gz with no path traversal
      if (!key || !/^backups\/[\d-]+\/[\w.\-]+\.sql\.gz$/.test(key)) {
        return res.status(400).json({ error: "Invalid backup key" });
      }
      const url = await getBackupPresignedUrl(key);
      return res.json({ url });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // POST /api/admin/backups/restore/:filename
  // Downloads the backup identified by :filename from S3, decompresses it, and
  // restores via psql. The request body must include { key } — the full S3 object
  // key (e.g. "backups/2025-01-01/00-00-00.sql.gz") so day-collisions are impossible.
  // :filename in the URL is validated to match the basename of the supplied key.
  app.post("/api/admin/backups/restore/:filename", adminAuth, async (req: Request, res: Response) => {
    try {
      if (!isCloudEnabled) {
        return res.status(400).json({ error: "Cloud storage is not configured — restore requires S3 credentials" });
      }
      const filename = req.params.filename ?? "";
      const key = typeof req.body?.key === "string" ? req.body.key : "";
      // Validate: key must look like backups/<date>/<time>.sql.gz with no path traversal
      if (!key || !/^backups\/[\d-]+\/[\w.\-]+\.sql\.gz$/.test(key)) {
        return res.status(400).json({ error: "Invalid backup key" });
      }
      // Filename in the URL must match the basename of the key
      if (filename !== path.basename(key)) {
        return res.status(400).json({ error: "Filename mismatch" });
      }
      const result = await runRestore(key);
      return res.json(result);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────

  app.get("/api/admin/dashboard", adminAuth, async (_req: Request, res: Response) => {
    try {
      const stats = await storage.getDashboardStats();
      res.json(stats);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── GET /api/admin/dm/conversations — all DM conversations for admin view ──
  app.get("/api/admin/dm/conversations", adminAuth, async (_req: Request, res: Response) => {
    try {
      const rows = await db.execute(drizzleSql`
        SELECT
          c.id,
          c.patient_user_id  AS "patientUserId",
          c.doctor_id        AS "doctorId",
          c.last_message_at  AS "lastMessageAt",
          u.full_name        AS "patientName",
          u.email            AS "patientEmail",
          d.name             AS "doctorName",
          d.expert_type      AS "doctorExpertType",
          (SELECT COUNT(*) FROM dm_messages m WHERE m.conversation_id = c.id) AS "messageCount",
          (SELECT m2.content FROM dm_messages m2 WHERE m2.conversation_id = c.id ORDER BY m2.created_at DESC LIMIT 1) AS "lastContent",
          (SELECT m2.sender_role FROM dm_messages m2 WHERE m2.conversation_id = c.id ORDER BY m2.created_at DESC LIMIT 1) AS "lastSenderRole"
        FROM dm_conversations c
        LEFT JOIN users u ON u.id = c.patient_user_id
        LEFT JOIN doctors d ON d.id = c.doctor_id
        ORDER BY c.last_message_at DESC NULLS LAST
      `);
      res.json(rows.rows ?? rows);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── GET /api/admin/dm/conversations/:id/messages — message history ─────────
  app.get("/api/admin/dm/conversations/:id/messages", adminAuth, async (req: Request, res: Response) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid id" });
      const messages = await storage.getDmMessages(convId, 100);
      res.json(messages);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/admin/users", adminAuth, async (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : undefined;
      const allUsers = await storage.getAllUsers(limit != null ? { limit, offset } : undefined);
      const safeUsers = allUsers.map(({ password, ...u }) => u);
      const pushSet = await storage.getUserIdsWithPushTokens();
      res.json(safeUsers.map(u => ({ ...u, hasPushToken: pushSet.has(u.id) })));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/users/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const targetId = req.params.id;
      const existing = await storage.getUserById(targetId).catch(() => null);

      // 1. Collect storage file URLs to clean up after the DB deletion succeeds.
      //    We must do this before the transaction because cascade/set-null rules
      //    will wipe or null-out the linking columns when the user row is removed.
      const fileUrlsToDelete: string[] = [];

      // Patient documents — linked via expert_private_patients.linked_user_id (set null on delete)
      const linkedPrivatePatients = await db
        .select({ id: expertPrivatePatients.id })
        .from(expertPrivatePatients)
        .where(eq(expertPrivatePatients.linkedUserId, targetId));
      if (linkedPrivatePatients.length > 0) {
        const privatePatientIds = linkedPrivatePatients.map((p) => p.id);
        const docs = await db
          .select({ fileUrl: patientDocuments.fileUrl })
          .from(patientDocuments)
          .where(inArray(patientDocuments.privatePatientId, privatePatientIds));
        for (const doc of docs) {
          if (doc.fileUrl) fileUrlsToDelete.push(doc.fileUrl);
        }
      }

      // Homework submission files — cascade-deleted when the user row is removed
      const hwSubs = await db
        .select({ fileUrl: homeworkSubmissions.fileUrl })
        .from(homeworkSubmissions)
        .where(eq(homeworkSubmissions.userId, targetId));
      for (const sub of hwSubs) {
        if (sub.fileUrl) fileUrlsToDelete.push(sub.fileUrl);
      }

      // Homework assignment files — patientFileUrl on the assignment itself,
      // linked via homeworkAssignments.linkedUserId (set null on delete)
      const hwAssignments = await db
        .select({ patientFileUrl: homeworkAssignments.patientFileUrl })
        .from(homeworkAssignments)
        .where(eq(homeworkAssignments.linkedUserId, targetId));
      for (const assignment of hwAssignments) {
        if (assignment.patientFileUrl) fileUrlsToDelete.push(assignment.patientFileUrl);
      }

      // 2. Best-effort storage cleanup BEFORE the DB transaction so files are
      //    removed before cascade-delete wipes the referencing rows.
      //    deleteObjectChecked handles both cloud (S3/R2) and local disk.
      for (const fileUrl of fileUrlsToDelete) {
        const key = urlToStorageKey(fileUrl);
        if (key) {
          const result = await deleteObjectChecked(key);
          if (!result.ok) {
            console.error("[deleteUser] Could not delete file:", fileUrl, result.error);
          }
        }
      }

      // 3. Atomically enqueue the event AND perform the delete in one transaction.
      // If either fails the whole thing rolls back: the portal mirror stays consistent.
      await db.transaction(async (tx) => {
        await enqueueEvent("user.deleted", "user", targetId, {
          id: targetId,
          email: (existing as any)?.email ?? null,
          deletedAt: new Date().toISOString(),
        }, tx);
        await storage.deleteUser(targetId, tx);
      });

      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/moods", adminAuth, async (_req: Request, res: Response) => {
    try {
      const entries = await storage.getAllMoodEntries();
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/journals", adminAuth, async (_req: Request, res: Response) => {
    try {
      const entries = await storage.getAllJournalEntries();
      res.json(entries);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/music", adminAuth, async (_req: Request, res: Response) => {
    try {
      const tracks = await storage.getMusicTracks();
      res.json(tracks);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/music", adminAuth, async (req: Request, res: Response) => {
    try {
      const track = await storage.createMusicTrack(req.body);
      res.status(201).json(track);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/admin/music/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const track = await storage.updateMusicTrack(parseInt(req.params.id), req.body);
      res.json(track);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/music/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await storage.deleteMusicTrack(parseInt(req.params.id));
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/assessments", adminAuth, async (_req: Request, res: Response) => {
    try {
      const subs = await storage.getAllAssessments();
      res.json(subs);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/assessment-templates", adminAuth, async (_req: Request, res: Response) => {
    try {
      const templates = await storage.getAllAssessmentTemplates();
      res.json(templates);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/assessment-templates", adminAuth, async (req: Request, res: Response) => {
    try {
      const { name, description, questions, scoringRules } = req.body;
      if (!name || !description || !questions || !scoringRules) {
        return res.status(400).json({ error: "Name, description, questions, and scoring rules are required" });
      }
      const template = await storage.createAssessmentTemplate({
        name,
        description: description || "",
        questions: typeof questions === "string" ? questions : JSON.stringify(questions),
        scoringRules: typeof scoringRules === "string" ? scoringRules : JSON.stringify(scoringRules),
      });
      res.status(201).json(template);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/admin/assessment-templates/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      const { name, description, questions, scoringRules, isActive } = req.body;
      const updateData: any = {};
      if (name !== undefined) updateData.name = name;
      if (description !== undefined) updateData.description = description;
      if (questions !== undefined) updateData.questions = typeof questions === "string" ? questions : JSON.stringify(questions);
      if (scoringRules !== undefined) updateData.scoringRules = typeof scoringRules === "string" ? scoringRules : JSON.stringify(scoringRules);
      if (isActive !== undefined) updateData.isActive = isActive;
      const template = await storage.updateAssessmentTemplate(id, updateData);
      res.json(template);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/assessment-templates/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await storage.deleteAssessmentTemplate(parseInt(req.params.id));
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // In-memory cache for the public doctors list — refreshed every 60 s.
  // Busted immediately when any expert updates their availability or profile.
  app.get("/api/doctors", async (req: Request, res: Response) => {
    try {
      res.set("Cache-Control", "no-cache");
      const now = Date.now();
      if (!_doctorsCache || now - _doctorsCache.ts > DOCTORS_CACHE_TTL) {
        _doctorsCache = { data: await storage.getActiveDoctors(), ts: now };
      }
      let allDoctors = _doctorsCache.data;
      const { expertType, city, consultationMode, skill, specialty } = req.query;
      if (expertType) {
        allDoctors = allDoctors.filter(d => d.expertType === String(expertType));
      }
      if (city) {
        allDoctors = allDoctors.filter(d => d.city && d.city.toLowerCase().includes(String(city).toLowerCase()));
      }
      if (consultationMode) {
        allDoctors = allDoctors.filter(d => {
          const modes = Array.isArray(d.consultationModes) ? d.consultationModes : [];
          return modes.includes(String(consultationMode));
        });
      }
      if (skill) {
        allDoctors = allDoctors.filter(d => {
          const s = Array.isArray(d.skills) ? d.skills : [];
          return s.some((sk: string) => sk.toLowerCase().includes(String(skill).toLowerCase()));
        });
      }
      if (specialty) {
        allDoctors = allDoctors.filter(d => {
          const sp = Array.isArray(d.specialties) ? d.specialties : [];
          return sp.some((s: string) => s.toLowerCase().includes(String(specialty).toLowerCase()));
        });
      }
      res.json(allDoctors);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/doctors/:id", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const doc = await storage.getDoctorById(id);
      if (!doc || doc.status !== "active") return res.status(404).json({ error: "Doctor not found" });
      res.json(doc);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/doctors", adminAuth, async (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : undefined;
      const docs = await storage.getAllDoctors(limit != null ? { limit, offset } : undefined);
      res.json(docs);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/doctors", adminAuth, async (req: Request, res: Response) => {
    try {
      const { name, doctorId, expertType } = req.body;
      // Normalize to lowercase: the forgot-password / login / reset lookups
      // all lowercase the input before comparing, so storing the canonical
      // form here keeps every code path in agreement.
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!name || !doctorId || !expertType) {
        return res.status(400).json({ error: "Name, Doctor ID, and Expert Type are required" });
      }
      // Email is required so the expert can recover their account via the
      // password-reset flow. Without it the reset endpoint silently no-ops.
      if (!email) {
        return res.status(400).json({ error: "Email is required so the expert can receive password-reset links" });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
      }
      // Password is required on create so the expert can sign in immediately
      // without going through the forgot-password flow first. We hash with the
      // same `hashPassword` helper used by patient auth & validateDoctor so
      // the existing login path validates this row out of the box.
      const rawPassword = typeof req.body?.password === "string" ? req.body.password : "";
      if (!rawPassword) {
        return res.status(400).json({ error: "Password is required so the expert can sign in" });
      }
      if (rawPassword.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters" });
      }
      const data: any = { ...req.body, email, password: hashPassword(rawPassword) };
      if (typeof data.availability === "string") try { data.availability = JSON.parse(data.availability); } catch { data.availability = {}; }
      if (typeof data.skills === "string") try { data.skills = JSON.parse(data.skills); } catch { data.skills = []; }
      if (typeof data.consultationModes === "string") try { data.consultationModes = JSON.parse(data.consultationModes); } catch { data.consultationModes = []; }
      if (typeof data.specialties === "string") try { data.specialties = JSON.parse(data.specialties); } catch { data.specialties = []; }
      if (typeof data.languages === "string") try { data.languages = JSON.parse(data.languages); } catch { data.languages = []; }
      if (typeof data.qualifications === "string") try { data.qualifications = JSON.parse(data.qualifications); } catch { data.qualifications = []; }
      // Normalize plan to a known value and persist it on the doctor row.
      // Unknown/missing values default to Starter so older API callers keep
      // consistent behaviour and the plan column is never left as null.
      const VALID_PLANS = ["Demo", "Starter", "Pro"] as const;
      type Plan = typeof VALID_PLANS[number];
      const rawPlan = typeof data.plan === "string" ? data.plan : "";
      const plan: Plan = (VALID_PLANS as readonly string[]).includes(rawPlan) ? (rawPlan as Plan) : "Starter";
      data.plan = plan;
      const planCredits: Record<Plan, number> = { Demo: 10000, Starter: 100000, Pro: 150000 };
      const planAmounts: Record<Plan, string> = { Demo: "₹100", Starter: "₹1,000", Pro: "₹1,500" };
      const doc = await db.transaction(async (tx) => {
        const d = await storage.createDoctor(data, tx);
        await enqueueEvent("doctor.created", "doctor", String(d.id), {
          id: d.id, doctorId: d.doctorId, name: d.name,
          email: d.email, expertType: d.expertType,
          status: d.status ?? "active",
          photoUrl: d.photoUrl ?? null, area: d.area ?? null,
          city: d.city ?? null, pincode: d.pincode ?? null,
          experienceYears: d.experienceYears ?? 0,
          skills: d.skills ?? [], consultationModes: d.consultationModes ?? [],
          specialties: d.specialties ?? [], qualifications: d.qualifications ?? [],
          languages: d.languages ?? [], consultationFee: d.consultationFee ?? 0,
          availability: d.availability ?? {},
          createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : null,
        }, tx);
        // Credit welcome bonus based on plan (Demo=₹100, Starter=₹1,000, Pro=₹1,500)
        if (d.userId) {
          await storage.addToWallet(String(d.userId), planCredits[plan], `Welcome bonus — ${planAmounts[plan]} added on registration (${plan} plan)`, {}, tx);
        }
        return d;
      });
      res.status(201).json(doc);
      // Fire-and-forget welcome email with login credentials
      if (doc.email) {
        notifyWelcomeExpert({ name: doc.name, email: doc.email, password: rawPassword });
      }
    } catch (error: any) {
      // Differentiate the two unique constraints so the admin gets an
      // actionable message instead of a generic "Doctor ID already exists"
      // when the real problem is a duplicate email.
      const msg = String(error?.message || "");
      if (/doctors_email_unique|doctors\.email|"email"/i.test(msg)) {
        return res.status(409).json({ error: "Another expert is already using this email" });
      }
      if (msg.toLowerCase().includes("unique")) {
        return res.status(409).json({ error: "Doctor ID already exists" });
      }
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/admin/doctors/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });
      const data: any = { ...req.body };
      delete data.id;
      delete data.createdAt;
      // Password on edit is OPTIONAL — admins should be able to update other
      // fields without resetting the password. Validate the plaintext here
      // (length / type) and then HAND IT TO storage.updateDoctor AS-IS:
      // storage is the single place that hashes the password AND mirrors the
      // new hash to the paired user row (dual-role sync). Hashing here too
      // would cause a double-hash and silently break login.
      if (typeof data.password === "string") {
        const trimmed = data.password;
        if (trimmed.length === 0) {
          // Blank field on the admin form -> leave the existing hash alone.
          delete data.password;
        } else if (trimmed.length < 6) {
          return res.status(400).json({ error: "Password must be at least 6 characters" });
        }
        // else: pass the plaintext through; storage.updateDoctor hashes + syncs.
      } else if (data.password !== undefined) {
        // Reject any non-string password value outright (e.g. null, number,
        // object) — silently dropping it would mask a buggy admin-panel
        // payload, and accepting it could null out the column. A clear 400
        // is the safest signal to the caller.
        return res.status(400).json({ error: "Password must be a string" });
      }
      // If the admin is editing the email, enforce a non-empty, valid value.
      // (Leaving the field absent keeps the existing email untouched.)
      if (data.email !== undefined) {
        // Same lowercase normalization as the create endpoint so the value
        // we persist matches what the forgot-password lookup expects.
        const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
        if (!email) {
          return res.status(400).json({ error: "Email is required so the expert can receive password-reset links" });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return res.status(400).json({ error: "Please enter a valid email address" });
        }
        data.email = email;
      }
      if (typeof data.availability === "string") try { data.availability = JSON.parse(data.availability); } catch { data.availability = {}; }
      if (typeof data.skills === "string") try { data.skills = JSON.parse(data.skills); } catch { data.skills = []; }
      if (typeof data.consultationModes === "string") try { data.consultationModes = JSON.parse(data.consultationModes); } catch { data.consultationModes = []; }
      if (typeof data.specialties === "string") try { data.specialties = JSON.parse(data.specialties); } catch { data.specialties = []; }
      if (typeof data.languages === "string") try { data.languages = JSON.parse(data.languages); } catch { data.languages = []; }
      if (typeof data.qualifications === "string") try { data.qualifications = JSON.parse(data.qualifications); } catch { data.qualifications = []; }
      // Plan upgrade: validate the new plan, reject downgrades, and compute
      // the wallet top-up amount (difference between new and old plan credit).
      const VALID_PLANS_EDIT = ["Demo", "Starter", "Pro"] as const;
      type PlanEdit = typeof VALID_PLANS_EDIT[number];
      const planCreditsEdit: Record<PlanEdit, number> = { Demo: 10000, Starter: 100000, Pro: 150000 };
      const planAmountsEdit: Record<PlanEdit, string> = { Demo: "₹100", Starter: "₹1,000", Pro: "₹1,500" };
      let planWalletTopUp: { userId: string; amount: number; description: string } | null = null;
      if (typeof data.plan === "string" && data.plan !== "") {
        if (!(VALID_PLANS_EDIT as readonly string[]).includes(data.plan)) {
          return res.status(400).json({ error: "Invalid plan. Must be Demo, Starter, or Pro." });
        }
        const newPlan = data.plan as PlanEdit;
        const oldPlan = (existing.plan ?? "") as string;
        const oldIdx = VALID_PLANS_EDIT.indexOf(oldPlan as PlanEdit);
        const newIdx = VALID_PLANS_EDIT.indexOf(newPlan);
        if (oldPlan && oldIdx >= 0 && newIdx < oldIdx) {
          return res.status(400).json({ error: "Plan can only be upgraded, not downgraded." });
        }
        // Credit the difference only when it's a genuine upgrade to a new tier.
        if (oldPlan !== newPlan && existing.userId && oldIdx >= 0 && newIdx > oldIdx) {
          const diff = planCreditsEdit[newPlan] - planCreditsEdit[oldPlan as PlanEdit];
          planWalletTopUp = {
            userId: String(existing.userId),
            amount: diff,
            description: `Plan upgrade: ${oldPlan} → ${newPlan} — ${planAmountsEdit[newPlan]} (${planAmountsEdit[newPlan]} − ${planAmountsEdit[oldPlan as PlanEdit]} difference added)`,
          };
        } else if (!oldPlan && existing.userId) {
          // Expert registered before plan tracking — treat as fresh credit for new plan
          planWalletTopUp = {
            userId: String(existing.userId),
            amount: planCreditsEdit[newPlan],
            description: `Plan assigned: ${newPlan} — ${planAmountsEdit[newPlan]} added`,
          };
        }
      } else {
        // No plan field in request — strip it so updateDoctor doesn't null it out
        delete data.plan;
      }
      const doc = await db.transaction(async (tx) => {
        const d = await storage.updateDoctor(id, data, tx);
        if (planWalletTopUp) {
          await storage.addToWallet(planWalletTopUp.userId, planWalletTopUp.amount, planWalletTopUp.description, {}, tx);
        }
        await enqueueEvent("doctor.updated", "doctor", String(id), {
          id: d.id, doctorId: d.doctorId, name: d.name,
          email: d.email, expertType: d.expertType,
          status: d.status ?? "active",
          photoUrl: d.photoUrl ?? null, area: d.area ?? null,
          city: d.city ?? null, pincode: d.pincode ?? null,
          experienceYears: d.experienceYears ?? 0,
          skills: d.skills ?? [], consultationModes: d.consultationModes ?? [],
          specialties: d.specialties ?? [], qualifications: d.qualifications ?? [],
          languages: d.languages ?? [], consultationFee: d.consultationFee ?? 0,
          availability: d.availability ?? {},
        }, tx);
        return d;
      });
      // Best-effort cleanup of old photo/stamp files that were replaced.
      const oldPhotoUrl = existing.photoUrl;
      const oldStampUrl = existing.stampUrl;
      if (oldPhotoUrl && doc.photoUrl && oldPhotoUrl !== doc.photoUrl) {
        try {
          const key = urlToStorageKey(oldPhotoUrl);
          if (key) await deleteObjectChecked(key);
        } catch (e) { console.warn("[cleanup] Failed to delete old doctor photo:", e); }
      }
      if (oldStampUrl && doc.stampUrl && oldStampUrl !== doc.stampUrl) {
        try {
          const key = urlToStorageKey(oldStampUrl);
          if (key) await deleteObjectChecked(key);
        } catch (e) { console.warn("[cleanup] Failed to delete old doctor stamp:", e); }
      }
      res.json(doc);
    } catch (error: any) {
      const msg = String(error?.message || "");
      if (/doctors_email_unique|doctors\.email|"email"/i.test(msg)) {
        return res.status(409).json({ error: "Another expert is already using this email" });
      }
      if (msg.toLowerCase().includes("unique")) {
        return res.status(409).json({ error: "Doctor ID already exists" });
      }
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/doctors/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });

      // Best-effort cleanup of stored files before the DB delete.
      const fileUrlsToClean = [existing.photoUrl, existing.stampUrl].filter(Boolean) as string[];
      for (const fileUrl of fileUrlsToClean) {
        const key = urlToStorageKey(fileUrl);
        if (key) {
          const result = await deleteObjectChecked(key);
          if (!result.ok) {
            console.error("[deleteDoctor] Could not delete file:", fileUrl, result.error);
          }
        }
      }

      await db.transaction(async (tx) => {
        await storage.deleteDoctor(id, tx);
        await enqueueEvent("doctor.deleted", "doctor", String(id), {
          id,
          doctorId: existing.doctorId,
          name: existing.name,
          email: existing.email ?? null,
          deletedAt: new Date().toISOString(),
        }, tx);
      });
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Toggle the public visibility of an expert. "inactive" hides them from the
  // /api/doctors and /api/search endpoints (those filter on status === active)
  // without removing the row, so all historical appointments stay intact.
  app.patch("/api/admin/doctors/:id/status", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const status = req.body?.status;
      if (status !== "active" && status !== "inactive") {
        return res.status(400).json({ error: "Status must be 'active' or 'inactive'" });
      }
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });
      const doc = await db.transaction(async (tx) => {
        const d = await storage.setDoctorStatus(id, status, tx);
        await enqueueEvent("doctor.status_changed", "doctor", String(id), {
          id,
          status,
        }, tx);
        return d;
      });
      res.json(doc);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Clone an expert. The new row gets a unique doctorId (-COPY suffix), a
  // unique +copy email, and "(Copy)" appended to the name so it's obvious in
  // the admin list and easy to find.
  app.post("/api/admin/doctors/:id/duplicate", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });
      const copy = await db.transaction(async (tx) => {
        const d = await storage.duplicateDoctor(id, tx);
        await enqueueEvent("doctor.created", "doctor", String(d.id), {
          id: d.id, doctorId: d.doctorId, name: d.name,
          email: d.email, expertType: d.expertType,
          status: d.status ?? "active",
          photoUrl: d.photoUrl ?? null, area: d.area ?? null,
          city: d.city ?? null, pincode: d.pincode ?? null,
          experienceYears: d.experienceYears ?? 0,
          skills: d.skills ?? [], consultationModes: d.consultationModes ?? [],
          specialties: d.specialties ?? [], qualifications: d.qualifications ?? [],
          languages: d.languages ?? [], consultationFee: d.consultationFee ?? 0,
          availability: d.availability ?? {},
          createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : null,
        }, tx);
        return d;
      });
      res.status(201).json(copy);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  function normalizeServicePayload(body: any) {
    const out: any = {};
    if (body.doctorId !== undefined) out.doctorId = parseInt(body.doctorId);
    if (body.name !== undefined) out.name = String(body.name).trim();
    if (body.description !== undefined) out.description = body.description ? String(body.description) : null;
    if (body.category !== undefined) out.category = body.category ? String(body.category) : null;
    if (body.durationMins !== undefined) out.durationMins = parseInt(body.durationMins) || 60;
    if (body.fee !== undefined) out.fee = parseInt(body.fee) || 0;
    if (body.consultationMode !== undefined) out.consultationMode = body.consultationMode ? String(body.consultationMode) : null;
    if (body.isActive !== undefined) out.isActive = !!body.isActive;
    return out;
  }

  app.get("/api/admin/services", adminAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getAllServices());
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/services", adminAuth, async (req: Request, res: Response) => {
    try {
      const data = normalizeServicePayload(req.body);
      if (!data.doctorId || !data.name) return res.status(400).json({ error: "doctorId and name are required" });
      const row = await storage.createService(data);
      res.status(201).json(row);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/admin/services/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid service ID" });
      const data = normalizeServicePayload(req.body);
      delete data.id;
      delete data.createdAt;
      const row = await storage.updateService(id, data);
      if (!row) return res.status(404).json({ error: "Service not found" });
      res.json(row);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/services/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await storage.deleteService(parseInt(req.params.id));
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  function normalizePackagePayload(body: any) {
    const out: any = {};
    if (body.doctorId !== undefined) out.doctorId = parseInt(body.doctorId);
    if (body.name !== undefined) out.name = String(body.name).trim();
    if (body.description !== undefined) out.description = body.description ? String(body.description) : null;
    if (body.sessions !== undefined) out.sessions = parseInt(body.sessions) || 4;
    if (body.validityDays !== undefined) out.validityDays = parseInt(body.validityDays) || 30;
    if (body.fee !== undefined) out.fee = parseInt(body.fee) || 0;
    if (body.originalFee !== undefined) {
      if (body.originalFee === null || body.originalFee === "") out.originalFee = null;
      else { const n = parseInt(body.originalFee); out.originalFee = isNaN(n) ? null : n; }
    }
    if (body.isActive !== undefined) out.isActive = !!body.isActive;
    return out;
  }

  app.get("/api/admin/packages", adminAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getAllPackages());
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/packages", adminAuth, async (req: Request, res: Response) => {
    try {
      const data = normalizePackagePayload(req.body);
      if (!data.doctorId || !data.name) return res.status(400).json({ error: "doctorId and name are required" });
      const row = await storage.createPackage(data);
      res.status(201).json(row);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/admin/packages/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid package ID" });
      const data = normalizePackagePayload(req.body);
      delete data.id;
      delete data.createdAt;
      const row = await storage.updatePackage(id, data);
      if (!row) return res.status(404).json({ error: "Package not found" });
      res.json(row);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/packages/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await storage.deletePackage(parseInt(req.params.id));
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ===== Admin Package Management (multi-phase) =====

  async function getAdminPackagesWithPhases() {
    const pkgs = await db.select().from(adminPackages).orderBy(desc(adminPackages.createdAt));
    return Promise.all(pkgs.map(async (pkg) => {
      const phases = await db.select().from(adminPackagePhases)
        .where(eq(adminPackagePhases.packageId, pkg.id))
        .orderBy(adminPackagePhases.sortOrder);
      const phasesWithSessions = await Promise.all(phases.map(async (phase) => {
        const sessions = await db.select().from(adminPhaseSessionTypes)
          .where(eq(adminPhaseSessionTypes.phaseId, phase.id));
        return { ...phase, sessions };
      }));
      const assignedExperts = await db.execute(drizzleSql`
        SELECT apea.doctor_id, d.name, d.expert_type
        FROM admin_package_expert_assignments apea
        JOIN doctors d ON d.id = apea.doctor_id
        WHERE apea.package_id = ${pkg.id}
      `);
      return { ...pkg, phases: phasesWithSessions, assignedExperts: assignedExperts.rows };
    }));
  }

  app.get("/api/admin/admin-packages", adminAuth, async (_req: Request, res: Response) => {
    try { res.json(await getAdminPackagesWithPhases()); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Public endpoint — active admin packages visible to patients
  app.get("/api/admin-packages", async (_req: Request, res: Response) => {
    try {
      const all = await getAdminPackagesWithPhases();
      res.json(all.filter((p: any) => p.isActive !== false));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/admin/admin-packages", adminAuth, async (req: Request, res: Response) => {
    try {
      const { name, description, visibility, expertIds } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Package name is required" });
      const vis = visibility === "specific" ? "specific" : "all";
      const [pkg] = await db.insert(adminPackages)
        .values({ name: name.trim(), description: description?.trim() || null, visibility: vis })
        .returning();
      if (vis === "specific" && Array.isArray(expertIds) && expertIds.length) {
        for (const did of expertIds) {
          await db.execute(drizzleSql`
            INSERT INTO admin_package_expert_assignments(package_id, doctor_id) VALUES(${pkg.id}, ${did})
            ON CONFLICT DO NOTHING
          `);
        }
      }
      res.status(201).json({ ...pkg, phases: [], assignedExperts: [] });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.put("/api/admin/admin-packages/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      const { name, description, isActive, visibility, expertIds } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Package name is required" });
      const vis = visibility === "specific" ? "specific" : "all";
      const [pkg] = await db.update(adminPackages)
        .set({ name: name.trim(), description: description?.trim() || null, isActive: isActive !== false, visibility: vis, updatedAt: new Date() })
        .where(eq(adminPackages.id, id)).returning();
      if (!pkg) return res.status(404).json({ error: "Package not found" });
      // Replace expert assignments atomically
      await db.execute(drizzleSql`DELETE FROM admin_package_expert_assignments WHERE package_id = ${id}`);
      if (vis === "specific" && Array.isArray(expertIds) && expertIds.length) {
        for (const did of expertIds) {
          await db.execute(drizzleSql`
            INSERT INTO admin_package_expert_assignments(package_id, doctor_id) VALUES(${id}, ${did})
            ON CONFLICT DO NOTHING
          `);
        }
      }
      res.json(pkg);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/admin/admin-packages/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await db.delete(adminPackages).where(eq(adminPackages.id, parseInt(req.params.id)));
      res.status(204).send();
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Phase routes — must come before /:id to avoid conflict
  app.put("/api/admin/admin-packages/phases/:phaseId", adminAuth, async (req: Request, res: Response) => {
    try {
      const phaseId = parseInt(req.params.phaseId);
      const { name, description, price, isActive, sortOrder, sessions } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Phase name is required" });
      const [phase] = await db.update(adminPackagePhases)
        .set({ name: name.trim(), description: description?.trim() || null, price: parseInt(price) || 0, isActive: isActive !== false, sortOrder: parseInt(sortOrder) || 0 })
        .where(eq(adminPackagePhases.id, phaseId)).returning();
      if (!phase) return res.status(404).json({ error: "Phase not found" });
      await db.delete(adminPhaseSessionTypes).where(eq(adminPhaseSessionTypes.phaseId, phaseId));
      if (sessions?.length) {
        await db.insert(adminPhaseSessionTypes).values(
          sessions.map((s: any) => ({ phaseId, sessionType: s.sessionType, sessionCount: parseInt(s.sessionCount) || 1 }))
        );
      }
      const sessionRows = await db.select().from(adminPhaseSessionTypes).where(eq(adminPhaseSessionTypes.phaseId, phaseId));
      res.json({ ...phase, sessions: sessionRows });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/admin/admin-packages/phases/:phaseId", adminAuth, async (req: Request, res: Response) => {
    try {
      await db.delete(adminPackagePhases).where(eq(adminPackagePhases.id, parseInt(req.params.phaseId)));
      res.status(204).send();
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.patch("/api/admin/admin-packages/phases/:phaseId/toggle", adminAuth, async (req: Request, res: Response) => {
    try {
      const phaseId = parseInt(req.params.phaseId);
      const [current] = await db.select().from(adminPackagePhases).where(eq(adminPackagePhases.id, phaseId));
      if (!current) return res.status(404).json({ error: "Phase not found" });
      const [updated] = await db.update(adminPackagePhases)
        .set({ isActive: !current.isActive }).where(eq(adminPackagePhases.id, phaseId)).returning();
      res.json(updated);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/admin/admin-packages/:pkgId/phases", adminAuth, async (req: Request, res: Response) => {
    try {
      const pkgId = parseInt(req.params.pkgId);
      const { name, description, price, isActive, sortOrder, sessions } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Phase name is required" });
      const [phase] = await db.insert(adminPackagePhases)
        .values({ packageId: pkgId, name: name.trim(), description: description?.trim() || null, price: parseInt(price) || 0, isActive: isActive !== false, sortOrder: parseInt(sortOrder) || 0 })
        .returning();
      if (sessions?.length) {
        await db.insert(adminPhaseSessionTypes).values(
          sessions.map((s: any) => ({ phaseId: phase.id, sessionType: s.sessionType, sessionCount: parseInt(s.sessionCount) || 1 }))
        );
      }
      const sessionRows = await db.select().from(adminPhaseSessionTypes).where(eq(adminPhaseSessionTypes.phaseId, phase.id));
      res.status(201).json({ ...phase, sessions: sessionRows });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ===== Admin Service Catalogue (Categories & Subcategories) =====

  app.get("/api/admin/service-categories", adminAuth, async (_req: Request, res: Response) => {
    try {
      const cats = await storage.getServiceCategories(true);
      const withCounts = await Promise.all(cats.map(async (c: any) => {
        const subs = await storage.getSubcategoriesForCategory(c.id, true);
        return { ...c, subcategoryCount: subs.length };
      }));
      res.json(withCounts);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.post("/api/admin/service-categories", adminAuth, async (req: Request, res: Response) => {
    try {
      const { name, description, icon, sortOrder, isActive } = req.body;
      if (!name || !String(name).trim()) return res.status(400).json({ error: "Category name is required" });
      const row = await storage.createServiceCategory({
        name: String(name).trim(),
        description: description ? String(description) : null,
        icon: icon ? String(icon) : null,
        sortOrder: sortOrder !== undefined ? parseInt(sortOrder) || 0 : 0,
        isActive: isActive === undefined ? true : !!isActive,
      });
      res.status(201).json(row);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.put("/api/admin/service-categories/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid category id" });
      const { name, description, icon, sortOrder, isActive } = req.body;
      const updates: Record<string, any> = {};
      if (name !== undefined) updates.name = String(name).trim();
      if (description !== undefined) updates.description = description ? String(description) : null;
      if (icon !== undefined) updates.icon = icon ? String(icon) : null;
      if (sortOrder !== undefined) updates.sortOrder = parseInt(sortOrder) || 0;
      if (isActive !== undefined) updates.isActive = !!isActive;
      const row = await storage.updateServiceCategory(id, updates);
      if (!row) return res.status(404).json({ error: "Category not found" });
      res.json(row);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.delete("/api/admin/service-categories/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid category id" });
      const result = await storage.deleteServiceCategory(id);
      if (!result.ok) return res.status(409).json({ error: result.reason || "Cannot delete" });
      res.status(204).send();
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/admin/service-categories/:id/subcategories", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid category id" });
      const subs = await storage.getSubcategoriesForCategory(id, true);
      res.json(subs);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  const ALLOWED_CONSULTATION_MODES = ["Online", "Video Call", "Audio Call", "Chat", "In Clinic", "At Home"];

  app.get("/api/admin/service-subcategories/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid subcategory id" });
      const row = await storage.getServiceSubcategoryWithCategory(id);
      if (!row) return res.status(404).json({ error: "Subcategory not found" });
      res.json(row);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.post("/api/admin/service-subcategories", adminAuth, async (req: Request, res: Response) => {
    try {
      const { categoryId, name, description, fee, durationMins, consultationMode, sortOrder, isActive } = req.body;
      if (!categoryId) return res.status(400).json({ error: "categoryId is required" });
      if (!name || !String(name).trim()) return res.status(400).json({ error: "Subcategory name is required" });
      if (consultationMode !== undefined && consultationMode !== null && !ALLOWED_CONSULTATION_MODES.includes(consultationMode)) {
        return res.status(400).json({ error: `consultationMode must be one of ${ALLOWED_CONSULTATION_MODES.join(", ")}` });
      }
      const row = await storage.createServiceSubcategory({
        categoryId: parseInt(categoryId),
        name: String(name).trim(),
        description: description ? String(description) : null,
        fee: fee !== undefined ? parseInt(fee) || 0 : 0,
        durationMins: durationMins !== undefined ? parseInt(durationMins) || 60 : 60,
        consultationMode: consultationMode ? String(consultationMode) : "Online",
        sortOrder: sortOrder !== undefined ? parseInt(sortOrder) || 0 : 0,
        isActive: isActive === undefined ? true : !!isActive,
      });
      res.status(201).json(row);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.put("/api/admin/service-subcategories/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid subcategory id" });
      const { categoryId, name, description, fee, durationMins, consultationMode, sortOrder, isActive } = req.body;
      if (consultationMode !== undefined && consultationMode !== null && !ALLOWED_CONSULTATION_MODES.includes(consultationMode)) {
        return res.status(400).json({ error: `consultationMode must be one of ${ALLOWED_CONSULTATION_MODES.join(", ")}` });
      }
      const updates: Record<string, any> = {};
      if (categoryId !== undefined) updates.categoryId = parseInt(categoryId);
      if (name !== undefined) updates.name = String(name).trim();
      if (description !== undefined) updates.description = description ? String(description) : null;
      if (fee !== undefined) updates.fee = parseInt(fee) || 0;
      if (durationMins !== undefined) updates.durationMins = parseInt(durationMins) || 60;
      if (consultationMode !== undefined) updates.consultationMode = consultationMode ? String(consultationMode) : "Online";
      if (sortOrder !== undefined) updates.sortOrder = parseInt(sortOrder) || 0;
      if (isActive !== undefined) updates.isActive = !!isActive;
      const row = await storage.updateServiceSubcategory(id, updates);
      if (!row) return res.status(404).json({ error: "Subcategory not found" });
      res.json(row);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.delete("/api/admin/service-subcategories/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid subcategory id" });
      const result = await storage.deleteServiceSubcategory(id);
      res.json({ ok: true, soft: result.soft, message: result.reason });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Free-booking only. Any paid booking must go through /api/appointments/book-and-pay (wallet).
  app.post("/api/appointments", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const { doctorId, serviceId, packageId, subcategoryId, appointmentDate, appointmentTime, mode, notes } = req.body;
      if (!appointmentDate || !appointmentTime || !mode) {
        return res.status(400).json({ error: "appointmentDate, appointmentTime, and mode are required" });
      }
      if (!doctorId && !serviceId && !packageId && !subcategoryId) {
        return res.status(400).json({ error: "One of doctorId, serviceId, packageId, or subcategoryId is required" });
      }
      // Reject slots that are already in the past or fewer than 30 minutes away.
      {
        const slotMs = parseAppointmentDateTime(appointmentDate, appointmentTime);
        if (slotMs !== null && slotMs - Date.now() < 30 * 60 * 1000) {
          return res.status(400).json({ error: "Appointments must be booked at least 30 minutes before the slot time." });
        }
      }

      // Enforce wallet-only payment: reject if the target has a non-zero fee.
      let fee = 0;
      if (doctorId) {
        const doc = await storage.getDoctorById(parseInt(doctorId));
        fee = doc?.consultationFee ?? 0;
      } else if (serviceId) {
        const svc = await storage.getServiceById(parseInt(serviceId));
        fee = svc?.fee ?? 0;
      } else if (packageId) {
        const pk = await storage.getPackageById(parseInt(packageId));
        fee = pk?.fee ?? 0;
      } else if (subcategoryId) {
        const sc = await storage.getServiceSubcategoryById(parseInt(subcategoryId));
        if (!sc || !sc.isActive) {
          return res.status(404).json({ error: "Subcategory not found or inactive" });
        }
        fee = sc.fee ?? 0;
      }
      if (fee > 0) {
        return res.status(400).json({ error: "Paid bookings must be paid from your wallet. Please use the wallet checkout flow." });
      }

      // Resolve doctorId from service/package so the appointment always appears on the expert's dashboard
      let resolvedDoctorId: number | null = doctorId ? parseInt(doctorId) : null;
      if (!resolvedDoctorId && serviceId) {
        const svc = await storage.getServiceById(parseInt(serviceId));
        if (svc?.doctorId) resolvedDoctorId = svc.doctorId;
      }
      if (!resolvedDoctorId && packageId) {
        const pk = await storage.getPackageById(parseInt(packageId));
        if (pk?.doctorId) resolvedDoctorId = (pk as any).doctorId;
      }

      const meetLinkFree = isOnlineMode(mode)
        ? await tryCreateMeetLink(appointmentDate, appointmentTime)
        : null;

      const appt = await db.transaction(async (tx) => {
        const a = await storage.createAppointment({
          userId,
          doctorId: resolvedDoctorId,
          serviceId: serviceId ? parseInt(serviceId) : null,
          packageId: packageId ? parseInt(packageId) : null,
          subcategoryId: subcategoryId ? parseInt(subcategoryId) : null,
          appointmentDate,
          appointmentTime,
          mode,
          notes: notes || null,
          status: "Pending",
          paymentStatus: "Paid", // free booking — nothing to collect
          ...(meetLinkFree ? { meetingLink: meetLinkFree } : {}),
        }, tx);
        await enqueueEvent("appointment.created", "appointment", String(a.id), {
          id: a.id, userId: a.userId, doctorId: a.doctorId ?? null,
          appointmentDate: a.appointmentDate, appointmentTime: a.appointmentTime,
          mode: a.mode, status: a.status, paymentStatus: a.paymentStatus,
          notes: a.notes ?? null, createdAt: (a.createdAt as Date | null)?.toISOString?.() ?? null,
        }, tx);
        return a;
      });

      notifyBookingCreated({ appointmentId: appt.id, paymentMethod: "free" });
      res.status(201).json({ appointment: appt, bookingWhatsApp: appSettings.bookingWhatsApp });
      // Fire-and-forget: activate portal for this patient on first booking
      void storage.updateUser(userId, { portalActivated: true }).catch(() => {});
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/appointments/book-and-pay", userAuth, async (req: Request, res: Response) => {
    // Hoisted to function scope so the outer catch can also release a held
    // reservation. Captured via closure inside the try block — `couponId`
    // and `userId` are mutated there once known.
    let resolvedUserId: string | undefined;
    let resolvedCouponId: number | undefined;
    let couponFinalized = false;
    const releaseCouponIfReserved = async () => {
      if (resolvedUserId && resolvedCouponId && !couponFinalized) {
        try { await storage.releaseCouponReservation(resolvedUserId, resolvedCouponId); } catch {}
      }
    };
    try {
      const userId = (req as any).userId as string;
      resolvedUserId = userId;
      const { doctorId, serviceId, packageId, subcategoryId, appointmentDate, appointmentTime, mode, notes,
              paymentMethod, orderId, paymentId, signature, couponCode } = req.body;
      // NOTE: client-supplied `amount` and `walletAmount` are intentionally
      // ignored. The server is the source of truth for what is owed and how
      // much the wallet covers — otherwise a tampered client could underpay.
      //
      // `useWallet` is a *user preference* (a boolean), not a money amount,
      // so we honor it as-is. Defaults to true to preserve the long-standing
      // wallet-first behavior for older clients that don't send this field.
      // When false, the wallet is skipped entirely and the full bill goes
      // through Razorpay. The actual amount deducted is still computed from
      // the live wallet balance, never from the client.
      const useWallet: boolean = req.body.useWallet !== false;
      if (!appointmentDate || !appointmentTime || !mode || !paymentMethod) {
        return res.status(400).json({ error: "Missing required booking or payment fields" });
      }
      // Reject slots that are already in the past or fewer than 30 minutes away.
      {
        const slotMs = parseAppointmentDateTime(appointmentDate, appointmentTime);
        if (slotMs !== null && slotMs - Date.now() < 30 * 60 * 1000) {
          return res.status(400).json({ error: "Appointments must be booked at least 30 minutes before the slot time." });
        }
      }
      if (!doctorId && !serviceId && !packageId && !subcategoryId) {
        return res.status(400).json({ error: "One of doctorId, serviceId, packageId, or subcategoryId is required" });
      }
      if (paymentMethod !== "wallet" && paymentMethod !== "razorpay") {
        return res.status(400).json({ error: "Invalid payment method. Use 'wallet' or 'razorpay'." });
      }

      // 1. Resolve canonical fee from the booked item (server-authoritative)
      let baseFeeRupees = 0;
      if (doctorId) {
        const d = await storage.getDoctorById(parseInt(doctorId));
        if (!d) return res.status(404).json({ error: "Doctor not found" });
        baseFeeRupees = d.consultationFee ?? 0;
      } else if (subcategoryId) {
        const sc = await storage.getServiceSubcategoryById(parseInt(subcategoryId));
        if (!sc || !sc.isActive) return res.status(404).json({ error: "Subcategory not found or inactive" });
        baseFeeRupees = sc.fee ?? 0;
      } else if (serviceId) {
        const s = await storage.getServiceById(parseInt(serviceId));
        if (!s) return res.status(404).json({ error: "Service not found" });
        baseFeeRupees = s.fee ?? 0;
      } else if (packageId) {
        const p = await storage.getPackageById(parseInt(packageId));
        if (!p) return res.status(404).json({ error: "Package not found" });
        baseFeeRupees = p.fee ?? 0;
      }
      const amount = baseFeeRupees * 100; // canonical paise

      // 2. Apply coupon server-side. Enforces three rules:
      //    - global state (active, not expired, not over maxUses cap)
      //    - per-user one-time-use, race-safe via reserveCouponRedemption
      //      (INSERT ... ON CONFLICT DO NOTHING on the unique index). This
      //      replaces the earlier "pre-check then insert later" pattern,
      //      which allowed two concurrent requests from the same user to
      //      both pass the check and double-spend the coupon.
      //    - max-discount cap (in paise): discount = min(amount * pct / 100,
      //      maxDiscountAmount). Allows "50% off, max ₹700" style coupons.
      // The reservation row stays unfinalized (invoiceId NULL) until step 6
      // attaches the invoice. If anything below fails before then, we
      // release the reservation so the user can retry.
      let discount = 0;
      let finalAmount = amount;
      let couponId: number | undefined;
      if (couponCode) {
        const coupon = await storage.getCouponByCode(couponCode);
        if (coupon && coupon.isActive) {
          const notExpired = !coupon.expiryDate || coupon.expiryDate > new Date();
          const hasUses    = !coupon.maxUses    || (coupon.usedCount ?? 0) < coupon.maxUses;
          if (notExpired && hasUses) {
            const reserved = await storage.reserveCouponRedemption(userId, coupon.id);
            if (!reserved) {
              return res.status(409).json({ error: "You've already used this coupon" });
            }
            const pctDiscount = Math.floor(amount * coupon.discountPercent / 100);
            const cap = coupon.maxDiscountAmount ?? null;
            discount    = cap != null ? Math.min(pctDiscount, cap) : pctDiscount;
            finalAmount = amount - discount;
            couponId    = coupon.id;
          }
        }
      }
      // Mirror couponId into the function-scoped `resolvedCouponId` so the
      // outer catch's releaseCouponIfReserved helper can see it. The flag
      // `couponFinalized` (also function-scoped) is set after invoice
      // attach; release becomes a no-op once true.
      resolvedCouponId = couponId;

      // 3. Wallet-first (when opted-in): server applies the wallet to the
      //    bill if the user hasn't disabled it for this booking.
      //    `walletDeduction` covers as much of `finalAmount` as the live
      //    balance allows; Razorpay handles only what's left. When the user
      //    disables wallet (`useWallet === false`), the wallet is skipped
      //    entirely and Razorpay charges the full bill.
      const wlt = await storage.getOrCreateWallet(userId);
      const liveBalance = wlt.balance ?? 0;
      const walletDeduction = useWallet ? Math.min(liveBalance, finalAmount) : 0;
      const expectedRzpAmount = finalAmount - walletDeduction;

      if (paymentMethod === "wallet" && expectedRzpAmount > 0) {
        // User chose "wallet" but balance can't cover the bill.
        await releaseCouponIfReserved();
        return res.status(400).json({ error: "Insufficient wallet balance" });
      }

      // 4. Razorpay verification — only when there's a remainder to charge.
      if (expectedRzpAmount > 0) {
        const rzpKeyId  = process.env.RAZORPAY_KEY_ID;
        const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
        if (rzpKeyId && rzpSecret) {
          if (!orderId || !paymentId || !signature) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Missing Razorpay payment fields (orderId, paymentId, signature)" });
          }
          const expected = createHmac("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
          if (expected !== signature) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Razorpay signature verification failed" });
          }
          const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
          const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
            headers: { Authorization: `Basic ${auth}` },
          });
          const payData = await rzpRes.json() as any;
          if (!payData.id || payData.status !== "captured") {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Payment not captured by Razorpay" });
          }
          if (payData.order_id !== orderId) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Payment does not belong to this order" });
          }
          if (payData.amount < expectedRzpAmount) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Payment amount insufficient" });
          }
        } else {
          // Demo mode: only allow mock orders. Combined coverage is trusted
          // because no real money is moving.
          if (orderId && !String(orderId).startsWith("mock_order_")) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Invalid order ID for demo mode" });
          }
        }
      }

      // 5. Resolve doctorId from service/package when not directly provided
      let resolvedDoctorIdPay: number | null = doctorId ? parseInt(doctorId) : null;
      if (!resolvedDoctorIdPay && serviceId) {
        const svc = await storage.getServiceById(parseInt(serviceId));
        if (svc?.doctorId) resolvedDoctorIdPay = svc.doctorId;
      }
      if (!resolvedDoctorIdPay && packageId) {
        const pk = await storage.getPackageById(parseInt(packageId));
        if (pk?.doctorId) resolvedDoctorIdPay = (pk as any).doctorId;
      }

      const invoicePaymentMethod =
        walletDeduction > 0 && expectedRzpAmount > 0 ? "wallet+razorpay"
        : expectedRzpAmount > 0                      ? "razorpay"
        :                                              "wallet";

      // 6. Pre-generate Meet link (external API call) before the DB transaction
      //    so the link is included atomically in the initial appointment insert.
      const meetLinkPay = isOnlineMode(mode)
        ? await tryCreateMeetLink(appointmentDate, appointmentTime)
        : null;

      // 7. Single atomic transaction: appointment + wallet deduction + invoice +
      //    coupon finalization + paymentStatus + outbox events. All succeed or
      //    all roll back, so there is no window where business writes exist
      //    without a matching outbox event (or vice-versa).
      try {
        const { appt, invoice, newWalletBalance } = await db.transaction(async (tx) => {
          const newAppt = await storage.createAppointment({
            userId,
            doctorId: resolvedDoctorIdPay,
            serviceId: serviceId ? parseInt(serviceId) : null,
            packageId: packageId ? parseInt(packageId) : null,
            subcategoryId: subcategoryId ? parseInt(subcategoryId) : null,
            appointmentDate, appointmentTime,
            mode, notes: notes || null, status: "Pending", paymentStatus: "Pending",
            ...(meetLinkPay ? { meetingLink: meetLinkPay } : {}),
          }, tx);

          let walletTxRow: { id?: number; newBalance: number } | null = null;
          if (walletDeduction > 0) {
            const desc = expectedRzpAmount > 0
              ? `Wallet portion for appointment #${newAppt.id}`
              : `Appointment #${newAppt.id}`;
            walletTxRow = await storage.deductFromWallet(userId, walletDeduction, desc, newAppt.id, tx);
          }

          const inv = await storage.createInvoice({
            userId, appointmentId: newAppt.id, amount, discount, finalAmount,
            couponCode: couponCode || undefined, paymentMethod: invoicePaymentMethod,
          }, tx);

          if (couponId) {
            await storage.incrementCouponUse(couponId, tx);
            // Finalize the reservation made in step 2 by attaching the invoice.
            // After this point the coupon cannot be re-released (invoiceId IS NOT NULL).
            if (inv?.id) {
              await storage.attachInvoiceToCouponRedemption(userId, couponId, inv.id, tx);
            }
          }

          await storage.updateAppointment(newAppt.id, { paymentStatus: "Paid" }, tx);

          await enqueueEvent("appointment.created", "appointment", String(newAppt.id), {
            id: newAppt.id, userId: newAppt.userId, doctorId: newAppt.doctorId ?? null,
            appointmentDate: newAppt.appointmentDate, appointmentTime: newAppt.appointmentTime,
            mode: newAppt.mode, status: "Pending", paymentStatus: "Paid",
            notes: newAppt.notes ?? null, createdAt: (newAppt.createdAt as Date | null)?.toISOString?.() ?? null,
          }, tx);

          if (walletDeduction > 0 && walletTxRow) {
            await enqueueEvent("wallet.transaction", "wallet_transaction",
              String(walletTxRow.id ?? `appt-deduction-${newAppt.id}`), {
              userId, type: "payment", amount: walletDeduction,
              description: `Appointment #${newAppt.id}`,
              appointmentId: newAppt.id, status: "completed",
              balanceAfter: walletTxRow.newBalance,
            }, tx);
          }

          if (inv?.id) {
            await enqueueEvent("invoice.created", "invoice", String(inv.id), {
              id: inv.id, userId: inv.userId,
              appointmentId: inv.appointmentId ?? null,
              invoiceNumber: inv.invoiceNumber ?? null,
              amount: inv.amount, discount: inv.discount ?? 0,
              finalAmount: inv.finalAmount,
              paymentMethod: inv.paymentMethod,
              couponCode: inv.couponCode ?? null,
              status: inv.status ?? "paid",
              createdAt: inv.createdAt instanceof Date ? inv.createdAt.toISOString() : null,
            }, tx);
          }

          return {
            appt: { ...newAppt, paymentStatus: "Paid" },
            invoice: inv,
            newWalletBalance: walletTxRow?.newBalance ?? null,
          };
        });

        // Coupon was finalized atomically inside the transaction above.
        if (couponId) couponFinalized = true;

        notifyBookingCreated({
          appointmentId: appt.id,
          paymentMethod: (expectedRzpAmount > 0 ? "razorpay" : "wallet") as "wallet" | "razorpay",
          amount, discount, finalAmount,
          transactionId: expectedRzpAmount > 0 ? paymentId : `wallet-tx-${appt.id}`,
        });
        res.status(201).json({
          success: true, appointment: appt, invoice, finalAmount, discount,
          amount, walletDeduction, razorpayAmount: expectedRzpAmount,
          walletBalance: newWalletBalance,
          bookingWhatsApp: appSettings.bookingWhatsApp,
        });
        // Fire-and-forget: activate portal for this patient on first booking
        void storage.updateUser(userId, { portalActivated: true }).catch(() => {});
      } catch (payErr: any) {
        // Entire transaction rolled back — release any held coupon reservation
        // so the user can retry. couponFinalized guards against double-release
        // (it would only be true if the tx succeeded, which it didn't here).
        await releaseCouponIfReserved();
        res.status(500).json({ error: "Booking failed; no charge applied. " + payErr.message });
      }
    } catch (error: any) {
      // Catch-all for errors before the transaction (validation, Razorpay fetch,
      // doctorId resolution). Release any held coupon reservation.
      try { await releaseCouponIfReserved(); } catch {}
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/appointments/user/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      const { userId } = req.params;
      if (userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden: you can only view your own appointments" });
      }
      const appts = await storage.getAppointmentsByUser(tokenUserId);
      res.json(appts);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/appointments/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment ID" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      const { status, notes, appointmentDate, appointmentTime } = req.body;
      if (existing.userId?.toString() !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden: you can only update your own appointments" });
      }
      const updates: Record<string, any> = {};
      if (status)          updates.status = status;
      if (notes !== undefined) updates.notes = notes;
      if (appointmentDate) updates.appointmentDate = appointmentDate;
      if (appointmentTime) updates.appointmentTime = appointmentTime;
      // Snapshot the previous slot BEFORE the write so the rescheduled email
      // can show "Previously: <old> → Now: <new>" and the .ics gets a fresh
      // SEQUENCE for the same UID.
      const prevDate = existing.appointmentDate;
      const prevTime = existing.appointmentTime;
      const updated = await db.transaction(async (tx) => {
        const u = await storage.updateAppointment(id, updates, tx);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id, status: updates.status ?? u?.status,
          appointmentDate: updates.appointmentDate ?? u?.appointmentDate,
          appointmentTime: updates.appointmentTime ?? u?.appointmentTime,
          notes: updates.notes ?? null,
        }, tx);
        return u;
      });
      // Fire only when the slot actually moved. The notify helper double-checks
      // this too, but skipping the call entirely keeps the log quieter.
      if (
        (appointmentDate && appointmentDate !== prevDate) ||
        (appointmentTime && appointmentTime !== prevTime)
      ) {
        notifyBookingRescheduled({
          appointmentId: id,
          previousAppointmentDate: prevDate,
          previousAppointmentTime: prevTime,
        });
      }
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/appointments/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const tokenUserId = (req as any).userId as string;
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment ID" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.userId?.toString() !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden: you can only cancel your own appointments" });
      }
      // Read invoice data BEFORE entering the transaction (read outside tx is fine here
      // since no concurrent writer can change these invoice rows during this request).
      const invoices = (existing.paymentStatus === "Paid" && existing.userId)
        ? await storage.getInvoicesByUser(existing.userId)
        : [];
      const apptInvoice = invoices.find((inv: any) => inv.appointmentId === id);
      const refundAmt = (apptInvoice && apptInvoice.finalAmount > 0) ? apptInvoice.finalAmount : 0;

      // Atomically: cancel + (optional) refund + outbox events.
      await db.transaction(async (tx) => {
        await storage.updateAppointment(id, { status: "Cancelled" }, tx);
        if (existing.paymentStatus === "Paid" && existing.userId && refundAmt > 0) {
          const refundTx = await storage.refundToWallet(
            existing.userId, refundAmt, `Refund for cancelled appointment #${id}`, id, tx,
          );
          await storage.updateAppointment(id, { paymentStatus: "Refunded" }, tx);
          await enqueueEvent("wallet.transaction", "wallet_transaction",
            String(refundTx?.id ?? `cancel-refund-${id}`), {
            userId: existing.userId, type: "refund", amount: refundAmt,
            description: `Refund for cancelled appointment #${id}`,
            appointmentId: id, status: "completed", balanceAfter: refundTx.newBalance,
          }, tx);
        }
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id, status: "Cancelled",
          paymentStatus: existing.paymentStatus === "Paid" ? "Refunded" : existing.paymentStatus,
        }, tx);
      });
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/appointments", adminAuth, async (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : undefined;
      const appts = await storage.getAllAppointments(limit != null ? { limit, offset } : undefined);
      res.json(appts);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/admin/appointments/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment ID" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      // Same snapshot-then-notify pattern as the user-facing PUT — when an
      // admin reschedules a booking we want the patient + expert to receive
      // the updated calendar invite (.ics with bumped SEQUENCE) too.
      const prevDate = existing.appointmentDate;
      const prevTime = existing.appointmentTime;
      const updates = req.body as Record<string, any>;
      const updated = await db.transaction(async (tx) => {
        const u = await storage.updateAppointment(id, updates, tx);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id, status: updates.status ?? u?.status,
          appointmentDate: updates.appointmentDate ?? u?.appointmentDate,
          appointmentTime: updates.appointmentTime ?? u?.appointmentTime,
          notes: updates.notes ?? null,
        }, tx);
        return u;
      });
      const newDate = (updates.appointmentDate) as string | undefined;
      const newTime = (updates.appointmentTime) as string | undefined;
      if (
        (typeof newDate === "string" && newDate !== prevDate) ||
        (typeof newTime === "string" && newTime !== prevTime)
      ) {
        notifyBookingRescheduled({
          appointmentId: id,
          previousAppointmentDate: prevDate,
          previousAppointmentTime: prevTime,
        });
      }
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/appointments/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await storage.deleteAppointment(parseInt(req.params.id));
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/appointments", adminAuth, async (req: Request, res: Response) => {
    try {
      const { userId, doctorId, appointmentDate, appointmentTime, mode, notes, status, durationMins, isPackagePhase } = req.body;
      if (!userId || !appointmentDate || !appointmentTime || !mode) {
        return res.status(400).json({ error: "userId, appointmentDate, appointmentTime, and mode are required" });
      }
      const appt = await db.transaction(async (tx) => {
        const a = await storage.createAppointment({
          userId: String(userId),
          doctorId: doctorId ? parseInt(doctorId) : null,
          appointmentDate: String(appointmentDate),
          appointmentTime: String(appointmentTime),
          mode: String(mode),
          notes: notes ? String(notes) : null,
          status: status || "Confirmed",
          paymentStatus: "Paid",
          durationMins: durationMins ? parseInt(durationMins) : null,
          isPackagePhase: isPackagePhase === true || isPackagePhase === "true",
        }, tx);
        await enqueueEvent("appointment.created", "appointment", String(a.id), {
          id: a.id, userId: a.userId, doctorId: a.doctorId ?? null,
          appointmentDate: a.appointmentDate, appointmentTime: a.appointmentTime,
          mode: a.mode, status: a.status, paymentStatus: a.paymentStatus,
          notes: a.notes ?? null, createdAt: (a.createdAt as Date | null)?.toISOString?.() ?? null,
        }, tx);
        return a;
      });

      // Generate Google Meet link for online appointments (fire-and-forget)
      if (/online|video|audio|chat|phone/i.test(String(mode))) {
        tryCreateMeetLink(String(appointmentDate), String(appointmentTime)).then(link => {
          if (link) storage.updateAppointment(appt.id, { meetingLink: link }).catch(() => {});
        }).catch(() => {});
      }

      res.status(201).json(appt);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/private-patients", adminAuth, async (_req: Request, res: Response) => {
    try {
      const expertPatients = await storage.getAllExpertPrivatePatients();
      const selfUsers      = await storage.getAllUsers();

      const selfUserIds  = new Set(selfUsers.map((u: any) => u.id));
      const selfEmails   = new Set(selfUsers.map((u: any) => (u.email || "").toLowerCase()).filter(Boolean));

      // Determine which patients were registered by an expert (registeredBy is a
      // real name, not a platform placeholder). These take precedence over any
      // matching self-registered account so they always show as expert-registered
      // in the admin panel.
      const isExpertName = (v: any) =>
        v && v !== "self" && v !== "Self" && v !== "Imperfectly";

      const expertRegisteredUserIds = new Set(
        expertPatients
          .filter((p: any) => isExpertName(p.registeredBy) && p.linkedUserId)
          .map((p: any) => p.linkedUserId as string)
      );
      const expertRegisteredEmails = new Set(
        expertPatients
          .filter((p: any) => isExpertName(p.registeredBy))
          .map((p: any) => (p.email || "").toLowerCase())
          .filter(Boolean)
      );

      // Exclude any user who was actually registered by an expert from the
      // self/Imperfectly list so they appear only once (in expertRows).
      const selfRows = selfUsers
        .filter((u: any) =>
          !expertRegisteredUserIds.has(u.id) &&
          !expertRegisteredEmails.has((u.email || "").toLowerCase())
        )
        .map((u: any) => ({
          id:           u.id,
          source:       "self" as const,
          name:         u.fullName,
          email:        u.email,
          phone:        u.phone || null,
          age:          u.age   || null,
          gender:       null,
          notes:        null,
          createdAt:    u.createdAt,
          registeredBy: "Imperfectly",
        }));

      const expertRows = expertPatients
        .filter((p: any) => {
          const expertNamed = isExpertName(p.registeredBy);
          // Always include expert-named patients (even if they have a user account)
          if (expertNamed) return true;
          // Skip Imperfectly/self patients already represented in selfRows
          if (p.linkedUserId && selfUserIds.has(p.linkedUserId)) return false;
          const email = (p.email || "").toLowerCase();
          if (email && selfEmails.has(email)) return false;
          return true;
        })
        .map((p: any) => ({
          id:           p.id,
          source:       "expert" as const,
          name:         p.name,
          email:        p.email || null,
          phone:        p.phone || null,
          age:          p.age   || null,
          gender:       p.gender || null,
          notes:        p.notes || null,
          createdAt:    p.createdAt,
          registeredBy: isExpertName(p.registeredBy)
            ? p.registeredBy
            : (p.doctorName || "Unknown Expert"),
        }));

      const combined = [...selfRows, ...expertRows]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      // Attach active referral info — build userId→doctorNames map in one query
      const activeReferrals = await db.execute(
        drizzleSql`SELECT pr.patient_user_id, d.name as doctor_name
          FROM patient_referrals pr
          JOIN doctors d ON d.id = pr.doctor_id
          WHERE pr.status = 'active'`
      );
      const referralMap = new Map<string, string[]>();
      for (const row of (activeReferrals as any).rows ?? []) {
        const uid = row.patient_user_id as string;
        if (!referralMap.has(uid)) referralMap.set(uid, []);
        referralMap.get(uid)!.push(row.doctor_name as string);
      }

      // Attach referredTo[] to each patient
      // For self-registered: id IS the userId; for expert: use linkedUserId
      const withReferrals = combined.map((p: any) => {
        const uid = p.source === "self" ? p.id : (p.linkedUserId ?? null);
        return { ...p, referredTo: uid ? (referralMap.get(uid) ?? []) : [] };
      });

      res.json(withReferrals);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/register-patient", adminAuth, async (req: Request, res: Response) => {
    try {
      const { firstName, lastName, email, phone, age, gender, doctorId } = req.body;
      if (!firstName?.trim()) return res.status(400).json({ error: "First name is required" });
      if (!lastName?.trim())  return res.status(400).json({ error: "Last name is required" });
      if (!email?.trim())     return res.status(400).json({ error: "Email is required" });
      if (!phone?.trim())     return res.status(400).json({ error: "Phone number is required" });

      const normalizedEmail = email.trim().toLowerCase();
      const fullName = `${firstName.trim()} ${lastName.trim()}`;

      const existing = await storage.getUserByEmail(normalizedEmail);
      if (existing) return res.status(409).json({ error: "A patient with this email already exists" });

      const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
      const rawPassword = "Imp" + Array.from({ length: 6 }, () =>
        charset[Math.floor(Math.random() * charset.length)]
      ).join("");

      const newUser = await storage.createUser({
        fullName,
        email:    normalizedEmail,
        phone:    phone.trim(),
        password: rawPassword,
        age:      age ? parseInt(String(age), 10) : undefined,
        portalActivated: true,
      });

      // If an expert is specified, also create an expert_private_patient record
      let privatePatient: any = null;
      if (doctorId) {
        const docId = parseInt(String(doctorId), 10);
        privatePatient = await storage.createExpertPrivatePatient(docId, {
          name:   fullName,
          phone:  phone.trim(),
          email:  normalizedEmail,
          age:    age ? parseInt(String(age), 10) : undefined,
          gender: gender?.trim() || undefined,
          registeredBy: "Imperfectly",
        });
        // Link the private patient to the new user
        await db.execute(drizzleSql`
          UPDATE expert_private_patients
          SET linked_user_id = ${newUser.id}
          WHERE id = ${privatePatient.id} AND linked_user_id IS NULL
        `);
        // Real-time: tell the newly linked patient their team is ready
        import("./dm-emitter").then(({ dmEmitToRoom }) =>
          dmEmitToRoom(`patient:${newUser.id}`, "team_updated", {})
        ).catch(() => {});
      }

      // Send welcome email with credentials
      const doc = doctorId ? await storage.getDoctorById(parseInt(String(doctorId), 10)) : null;
      notifyExpertPatientWelcome({
        fullName,
        email:      normalizedEmail,
        phone:      phone.trim(),
        password:   rawPassword,
        expertName: doc?.name ?? undefined,
      });

      res.status(201).json({ user: newUser, privatePatient });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Admin: full patient data viewer
  // id = userId (source=self) OR private patient id (source=expert)
  app.get("/api/admin/patients/:id/data", adminAuth, async (req: Request, res: Response) => {
    try {
      const { source = "self" } = req.query as { source?: string };
      const rawId = req.params.id;
      let userId: string | null = null;
      let privatePatientId: number | null = null;
      let profile: any = null;

      if (source === "expert") {
        privatePatientId = parseInt(rawId, 10);
        if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid patient id" });
        const ppResult = await db.execute(
          drizzleSql`SELECT epp.*, d.name as doctor_name FROM expert_private_patients epp
            LEFT JOIN doctors d ON d.id = epp.doctor_id
            WHERE epp.id = ${privatePatientId} LIMIT 1`
        );
        const row = (ppResult as any).rows?.[0] ?? null;
        if (!row) return res.status(404).json({ error: "Patient not found" });
        userId = row.linked_user_id ?? null;
        // If the EPP row has no linked_user_id but does have an email, fall back to
        // looking up the user by email. This covers the case where a patient was
        // registered by an expert AND also self-registered (or vice versa) without
        // the two records being explicitly linked — their app data (assessments, moods,
        // journals, etc.) should still be visible in the admin panel.
        if (!userId && row.email) {
          const emailLookup = await db.execute(
            drizzleSql`SELECT id FROM users WHERE LOWER(email) = LOWER(${row.email}) LIMIT 1`
          );
          const emailRow = (emailLookup as any).rows?.[0];
          if (emailRow?.id) userId = emailRow.id as string;
        }
        profile = {
          id: row.id, source: "expert",
          name: row.name, email: row.email, phone: row.phone,
          age: row.age, gender: row.gender, notes: row.notes,
          doctorName: row.doctor_name, createdAt: row.created_at,
          linkedUserId: userId,
          registeredBy: row.registered_by || row.doctor_name || "Unknown Expert",
          address: row.address, city: row.city, country: row.country, pinCode: row.pin_code,
          maritalStatus: row.marital_status, occupation: row.occupation,
          preferredLanguage: row.preferred_language,
          emergencyContactName: row.emergency_contact_name,
          emergencyContactPhone: row.emergency_contact_phone,
          emergencyContactRelation: row.emergency_contact_relation,
          chiefComplaint: row.chief_complaint,
          historyOfIllness: row.history_of_illness,
          currentDiagnosis: row.current_diagnosis,
          treatmentPlan: row.treatment_plan,
          pastPsychiatricHistory: row.past_psychiatric_history,
          medicalConditions: row.medical_conditions,
          allergies: row.allergies,
          currentMedications: row.current_medications,
          familyHistory: row.family_history,
          substanceUseHistory: row.substance_use_history,
          previousHospitalizations: row.previous_hospitalizations,
          traumaHistory: row.trauma_history,
          sleepPatterns: row.sleep_patterns,
          appetiteChanges: row.appetite_changes,
          substanceAbuseHistory: row.substance_abuse_history,
          copingMechanisms: row.coping_mechanisms,
          supportSystem: row.support_system,
          currentStressors: row.current_stressors,
          treatmentGoals: row.treatment_goals,
          suicidalIdeation: row.suicidal_ideation,
          selfHarmHistory: row.self_harm_history,
        };
      } else {
        userId = rawId;
        const user = await storage.getUserById(userId);
        if (!user) return res.status(404).json({ error: "Patient not found" });
        const { password: _, ...safeUser } = user as any;
        profile = { ...safeUser, source: "self" };
        // Look up a linked expert_private_patients record so package assignment works for self-registered patients
        // and so clinical fields (mental health / medical history) are available
        const eppRes = await db.execute(
          drizzleSql`SELECT epp.*, d.name as doctor_name FROM expert_private_patients epp
            LEFT JOIN doctors d ON d.id = epp.doctor_id
            WHERE epp.linked_user_id = ${userId} LIMIT 1`
        );
        const eppRow = (eppRes as any).rows?.[0];
        if (eppRow) {
          privatePatientId = eppRow.id;
          profile.privatePatientId = eppRow.id;
          if (!profile.doctorName) profile.doctorName = eppRow.doctor_name;
          profile.address = eppRow.address;
          profile.maritalStatus = eppRow.marital_status;
          profile.occupation = eppRow.occupation;
          profile.preferredLanguage = eppRow.preferred_language;
          profile.emergencyContactName = eppRow.emergency_contact_name;
          profile.emergencyContactPhone = eppRow.emergency_contact_phone;
          profile.emergencyContactRelation = eppRow.emergency_contact_relation;
          profile.city = eppRow.city;
          profile.country = eppRow.country;
          profile.pinCode = eppRow.pin_code;
          profile.chiefComplaint = eppRow.chief_complaint;
          profile.historyOfIllness = eppRow.history_of_illness;
          profile.currentDiagnosis = eppRow.current_diagnosis;
          profile.treatmentPlan = eppRow.treatment_plan;
          profile.pastPsychiatricHistory = eppRow.past_psychiatric_history;
          profile.medicalConditions = eppRow.medical_conditions;
          profile.allergies = eppRow.allergies;
          profile.currentMedications = eppRow.current_medications;
          profile.familyHistory = eppRow.family_history;
          profile.substanceUseHistory = eppRow.substance_use_history;
          profile.previousHospitalizations = eppRow.previous_hospitalizations;
          profile.traumaHistory = eppRow.trauma_history;
          profile.sleepPatterns = eppRow.sleep_patterns;
          profile.appetiteChanges = eppRow.appetite_changes;
          profile.substanceAbuseHistory = eppRow.substance_abuse_history;
          profile.copingMechanisms = eppRow.coping_mechanisms;
          profile.supportSystem = eppRow.support_system;
          profile.currentStressors = eppRow.current_stressors;
          profile.treatmentGoals = eppRow.treatment_goals;
          profile.suicidalIdeation = eppRow.suicidal_ideation;
          profile.selfHarmHistory = eppRow.self_harm_history;
        }
      }

      const [moods, journals, assessments, appointments, homework, caseReportRows] = await Promise.all([
        userId ? storage.getMoodEntries(userId) : Promise.resolve([]),
        userId ? storage.getJournalEntries(userId) : Promise.resolve([]),
        userId ? db.select().from(assessmentSubmissions)
            .where(eq(assessmentSubmissions.userId, userId))
            .orderBy(desc(assessmentSubmissions.createdAt)) : Promise.resolve([]),
        userId ? storage.getAppointmentsByUser(userId) : Promise.resolve([]),
        userId ? storage.getHomeworkByUser(userId) : Promise.resolve([]),
        // Case reports — linked via expert_private_patients (by privatePatientId or via userId)
        privatePatientId
          ? db.execute(drizzleSql`SELECT cr.*, d.name as doctor_name FROM case_reports cr
              LEFT JOIN doctors d ON d.id = cr.doctor_id
              WHERE cr.private_patient_id = ${privatePatientId}
              ORDER BY cr.created_at DESC`)
              .then((r: any) => r.rows ?? [])
          : userId
            ? db.execute(drizzleSql`SELECT cr.*, d.name as doctor_name FROM case_reports cr
                JOIN expert_private_patients epp ON epp.id = cr.private_patient_id
                LEFT JOIN doctors d ON d.id = cr.doctor_id
                WHERE epp.linked_user_id = ${userId}
                ORDER BY cr.created_at DESC`)
                .then((r: any) => r.rows ?? [])
            : Promise.resolve([]),
      ]);

      // Prescriptions — linked via expert_private_patients
      let prescriptionRows: any[] = [];
      if (privatePatientId) {
        const rxResult = await db.execute(
          drizzleSql`SELECT p.*, d.name as doctor_name FROM prescriptions p
            LEFT JOIN doctors d ON d.id = p.doctor_id
            WHERE p.private_patient_id = ${privatePatientId}
            ORDER BY p.created_at DESC`
        );
        prescriptionRows = (rxResult as any).rows ?? [];
      } else if (userId) {
        const rxResult = await db.execute(
          drizzleSql`SELECT p.*, d.name as doctor_name FROM prescriptions p
            JOIN expert_private_patients epp ON epp.id = p.private_patient_id
            LEFT JOIN doctors d ON d.id = p.doctor_id
            WHERE epp.linked_user_id = ${userId}
            ORDER BY p.created_at DESC`
        );
        prescriptionRows = (rxResult as any).rows ?? [];
      }

      // Documents — aggregate ALL documents for this patient across every expert.
      // When a linked userId is available, query via the join so documents from all
      // expert_private_patients rows (multiple experts/referrals) are included.
      // Only fall back to the direct privatePatientId lookup for unlinked expert-only patients.
      let documentRows: any[] = [];
      const mapDoc = (r: any) => ({
        id: r.id, title: r.title, fileName: r.file_name, fileType: r.file_type,
        fileUrl: r.file_url, createdAt: r.created_at, doctorName: r.doctor_name,
      });
      if (userId) {
        const docResult = await db.execute(
          drizzleSql`SELECT pd.id, pd.title, pd.file_name, pd.file_type, pd.file_url, pd.created_at,
            d.name as doctor_name FROM patient_documents pd
            JOIN expert_private_patients epp ON epp.id = pd.private_patient_id
            LEFT JOIN doctors d ON d.id = pd.doctor_id
            WHERE epp.linked_user_id = ${userId}
            ORDER BY pd.created_at DESC`
        );
        documentRows = ((docResult as any).rows ?? []).map(mapDoc);
      } else if (privatePatientId) {
        // Unlinked expert-only patient — no linked_user_id, use direct privatePatientId
        const docResult = await db.execute(
          drizzleSql`SELECT pd.id, pd.title, pd.file_name, pd.file_type, pd.file_url, pd.created_at,
            d.name as doctor_name FROM patient_documents pd
            LEFT JOIN doctors d ON d.id = pd.doctor_id
            WHERE pd.private_patient_id = ${privatePatientId}
            ORDER BY pd.created_at DESC`
        );
        documentRows = ((docResult as any).rows ?? []).map(mapDoc);
      }

      // Load referral data for any patient that has a linked userId
      let referrals: any[] = [];
      let allDoctors: any[] = [];
      if (userId) {
        [referrals, allDoctors] = await Promise.all([
          storage.getPatientReferrals(userId),
          storage.getAllDoctors(),
        ]);
        // Exclude synthetic-email placeholder accounts from the referral dropdown
        // so admins never accidentally refer to a duplicate/test doctor record.
        const SYNTHETIC_DOMAIN = "no-email.imperfectly.local";
        allDoctors = allDoctors.filter(
          (d: any) => !d.email?.toLowerCase().endsWith("@" + SYNTHETIC_DOMAIN)
        );
      }

      // Always expose privatePatientId in profile so the admin panel can use it for package ops
      if (privatePatientId) (profile as any).privatePatientId = privatePatientId;

      res.json({ profile, moods, journals, assessments, caseReports: caseReportRows, appointments, homework, prescriptions: prescriptionRows, documents: documentRows, referrals, allDoctors });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Case-report viewer (returns full HTML page) ───────────────────────────────
  app.get("/api/admin/case-reports/:reportId/view", adminAuth, async (req: Request, res: Response) => {
    try {
      const reportId = parseInt(req.params.reportId, 10);
      if (isNaN(reportId)) return res.status(400).send("Invalid report ID");

      const cr = await db.execute(drizzleSql`
        SELECT cr.*, d.name as doctor_name, d.expert_type as doctor_specialty,
          d.qualifications as doctor_qualifications, d.registration_number as doctor_reg_no,
          d.stamp_url as doctor_stamp,
          epp.name as patient_name, epp.age as patient_age, epp.gender as patient_gender
        FROM case_reports cr
        JOIN expert_private_patients epp ON epp.id = cr.private_patient_id
        LEFT JOIN doctors d ON d.id = cr.doctor_id
        WHERE cr.id = ${reportId}
        LIMIT 1`);
      const row = (cr as any).rows?.[0];
      if (!row) return res.status(404).send("Case report not found");

      const safe = (v: any) => String(v || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

      // Logo as base64
      let logoSrc = "";
      try {
        const logoPath = path.join(process.cwd(), "assets", "imperfectly-logo.jpg");
        const logoBuf = fs.readFileSync(logoPath);
        logoSrc = `data:image/jpeg;base64,${logoBuf.toString("base64")}`;
      } catch { /* omit */ }

      // Stamp as base64 (served from local /uploads or cloud)
      let stampSrc = "";
      if (row.doctor_stamp) {
        try {
          const stampPath = row.doctor_stamp as string;
          if (stampPath.startsWith("/uploads/")) {
            const localFile = path.join(process.cwd(), stampPath.slice(1));
            if (fs.existsSync(localFile)) {
              const mime = localFile.endsWith(".png") ? "image/png" : "image/jpeg";
              stampSrc = `data:${mime};base64,${fs.readFileSync(localFile).toString("base64")}`;
            }
          }
        } catch { /* omit */ }
      }

      const crYear = new Date(row.created_at).getFullYear();
      const crNo = `CR-${crYear}-${String(reportId).padStart(4, "0")}`;
      const crDate = new Date(row.created_at);
      const pad = (n: number) => String(n).padStart(2, "0");
      const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
      const crDateStr = `${pad(crDate.getDate())} ${months[crDate.getMonth()]} ${crDate.getFullYear()}`;
      const h = crDate.getHours(); const m = crDate.getMinutes();
      const crTimeStr = `${pad(h > 12 ? h - 12 : h || 12)}:${pad(m)} ${h >= 12 ? "PM" : "AM"}`;

      const doctorName = row.doctor_name || "—";
      const specialty = row.doctor_specialty || "Consultant";
      let quals = "";
      try { const q = JSON.parse(row.doctor_qualifications || "[]"); quals = Array.isArray(q) ? q.join(", ") : ""; } catch { quals = row.doctor_qualifications || ""; }
      const regNo = row.doctor_reg_no || "";

      const renderRiskScreening = (raw: string | null) => {
        if (!raw) return "";
        try {
          const rs = JSON.parse(raw);
          const rows2: string[] = [];
          if (rs.suicidalIdeation) rows2.push(`<span class="sec-lbl">Suicidal Ideation:</span> ${safe(rs.suicidalIdeation)}`);
          if (rs.selfHarmRisk) rows2.push(`<span class="sec-lbl">Self-Harm Risk:</span> ${safe(rs.selfHarmRisk)}`);
          if (rs.immediateConcerns) rows2.push(`<span class="sec-lbl">Immediate Concerns:</span> ${safe(rs.immediateConcerns)}`);
          return rows2.join("<br/>");
        } catch { return safe(raw); }
      };
      const renderClinicalImpression = (raw: string | null) => {
        if (!raw) return "";
        try {
          const ci = JSON.parse(raw);
          const lines: string[] = [];
          if (ci.ciSeverity || ci.ciDuration || ci.ciFunctioningArea)
            lines.push(`The patient presents with <strong>${safe(ci.ciSeverity)}</strong> severity of symptoms${ci.ciDuration ? `, <strong>${safe(ci.ciDuration)}</strong> in duration` : ""}${ci.ciFunctioningArea ? `. Primary area of functioning affected: <strong>${safe(ci.ciFunctioningArea)}</strong>` : ""}.`);
          if (ci.ciDiagnosis) lines.push(`Clinical impression: <strong>${safe(ci.ciDiagnosis)}</strong>.`);
          return lines.join(" ");
        } catch { return safe(raw); }
      };
      const TOOL_NAMES: Record<string, string> = { hama: "Hamilton Anxiety Rating Scale (HAM-A)", bdiii: "Beck Depression Inventory – II (BDI-II)", ybocs: "Yale–Brown Obsessive–Compulsive Scale (Y-BOCS)", cybocs: "Children's Y-BOCS (CY-BOCS)" };
      const renderAssessmentScores = (raw: string | null) => {
        if (!raw) return "";
        try {
          const scores = JSON.parse(raw);
          if (typeof scores !== "object" || Array.isArray(scores)) return safe(raw);
          return Object.entries(scores).filter(([,v]) => v !== null && v !== undefined && v !== "").map(([k,v]) => `<span class="sec-lbl">${safe(TOOL_NAMES[k] || k)}:</span> ${safe(String(v))}`).join("<br/>");
        } catch { return safe(raw); }
      };
      const renderRecommendations = (raw: string | null) => {
        if (!raw) return [];
        try {
          const pp = JSON.parse(raw);
          const items: Array<{title:string;body:string}> = [];
          if (pp.include === "Yes") items.push({ title: "Psychotherapy Plan", body: `Based on the clinical interview and initial screening, the client appears to be experiencing concerns that are currently affecting their emotional well-being and day-to-day functioning. It is recommended that the client begin regular psychotherapy. An initial plan of <strong>${safe(pp.sessionPlan || "10–12 Sessions")}</strong> (approximately one session every 5–7 days) is suggested.` });
          if (pp.furtherEvaluation === "Yes") items.push({ title: "Further Evaluation", body: "Based on the current screening, a more detailed psychological assessment may be helpful to better understand the client's concerns and guide intervention more specifically." });
          if (pp.psychiatricConsult === "Yes") items.push({ title: "Psychiatric Consultation", body: `A psychiatric consultation ${safe(pp.psychiatricOption || "is recommended")} to assess the need for medication as part of the overall treatment plan.` });
          if (pp.familyInvolvement === "Yes") items.push({ title: "Family Involvement", body: "Where appropriate, involving family members or significant others in the process may be helpful in providing additional support and improving understanding of the client's needs." });
          if (pp.riskSupport === "Yes") items.push({ title: "Risk &amp; Support", body: "If at any point the client experiences a significant increase in distress, troubling thoughts, or difficulty coping, it is important to seek immediate professional support or reach out to a trusted support system." });
          if (pp.progressReview === "Yes") items.push({ title: "Progress Review", body: "Progress should be reviewed periodically, and the plan can be adjusted to ensure that the support remains relevant and helpful to the client's needs." });
          return items;
        } catch { return []; }
      };

      const sec = (title: string, body: string) =>
        body.trim() ? `<div class="sec-hdr"><div class="sec-title">${title}</div><div class="sec-line"></div></div><div class="sec-body">${body}</div>` : "";

      const sigFooter = `<div class="footer"><div class="sig-box">
        ${stampSrc ? `<img src="${stampSrc}" class="sig-img" alt="Stamp"/>` : `<div style="height:64px;"></div>`}
        <div class="sig-underline">
          <div class="sig-name">${safe(doctorName)}</div>
          ${quals ? `<div class="sig-qual">${safe(quals)}</div>` : ""}
          <div class="sig-qual">${safe(specialty)}</div>
          ${regNo ? `<div class="sig-reg">Reg. No.: ${safe(regNo)}</div>` : ""}
        </div></div></div>`;

      const rfItems = renderRecommendations(row.psychotherapy_plan);
      const rfPageHtml = rfItems.length > 0 ? `<div class="rf-page">
        <div class="top-bar"></div>
        <div class="hdr">${logoSrc ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>` : `<div class="logo-fallback">IMPERFECTLY</div>`}</div>
        <div class="hdr-divider"></div>
        <div class="rf-body">
          <div class="rf-sec-bar"><div class="rf-sec-accent"></div><div class="rf-sec-title">Recommendations &amp; Follow-up</div></div>
          <div class="rf-list">${rfItems.map((item, i) => `<div class="rf-item"><div class="rf-item-num">${i+1}.</div><div class="rf-item-content"><div class="rf-item-title">${item.title}</div><div class="rf-item-body">${item.body}</div></div></div>`).join("")}</div>
        </div>${sigFooter}
        <div style="padding:0 36px 16px;border-top:1px solid #ddd;margin-top:0;">
          <div style="font-size:8px;font-weight:bold;color:#1a1a1a;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;margin-top:12px;">Disclaimer</div>
          <div style="font-size:8px;color:#888;line-height:1.75;font-style:italic;">These recommendations are based on a brief screening and may be refined as more information emerges during the course of therapy.</div>
        </div></div>` : "";

      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>Case Report ${safe(crNo)}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;color-adjust:exact!important;}
body{font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;font-size:10px;color:#1a1a1a;background:#525659;}
#doc-wrap{width:794px;transform-origin:top left;margin:0 auto;}
.pt{width:100%;border-collapse:collapse;table-layout:fixed;background:#fff;box-shadow:0 6px 32px rgba(0,0,0,.45);border-radius:2px;}
.pt-h{padding:0;vertical-align:top;}.pt-b{padding:0;vertical-align:top;}
.top-bar{height:3px;background-color:#1a1a1a!important;width:100%;}
.hdr{display:flex;justify-content:center;align-items:center;padding:16px 36px 12px;}
.logo-img{width:72px;height:auto;display:block;}.logo-fallback{font-size:16px;font-weight:bold;color:#1a1a1a;letter-spacing:1px;}
.hdr-divider{height:1px;background-color:#ccc!important;margin:0 36px;}
.patient-strip{background-color:#f5f5f5!important;padding:12px 36px;border-top:1.5px solid #1a1a1a!important;border-bottom:1.5px solid #1a1a1a!important;}
.strip-inner{display:flex;justify-content:space-between;align-items:flex-start;}
.strip-section-lbl{font-size:8px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a1a1a!important;margin-bottom:8px;}
.patient-cols{display:flex;gap:36px;}
.pr{display:flex;margin-bottom:4px;}.pk{width:90px;font-size:9.5px;color:#666;flex-shrink:0;}.pv{font-size:9.5px;font-weight:700;color:#1a1a1a;}
.cr-badge-wrap{text-align:right;flex-shrink:0;}
.cr-num{font-size:14px;font-weight:bold;color:#1a1a1a!important;line-height:1.2;}
.cr-date-line{font-size:9.5px;color:#444;margin-top:4px;font-weight:600;}.cr-time-line{font-size:8.5px;color:#777;margin-top:2px;}
.body{padding:18px 36px 8px;}
.sec-hdr{display:flex;align-items:center;gap:10px;margin:24px 0 10px;}
.sec-title{font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#1a1a1a!important;white-space:nowrap;}
.sec-line{flex:1;height:1px;background-color:#ccc!important;}
.sec-body{font-size:10px;line-height:1.85;color:#333;margin-bottom:6px;}
.sec-lbl{font-weight:700;color:#1a1a1a;}
.disclaimer{padding:12px 36px;border-top:1px solid #ddd!important;margin-top:20px;}
.disc-title{font-size:8px;font-weight:bold;color:#1a1a1a!important;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;}
.disc-body{font-size:8px;color:#888;line-height:1.75;}
.co-foot{text-align:center;padding:8px 36px 16px;border-top:1px solid #ddd!important;}
.co-name{font-size:10px;font-weight:bold;color:#1a1a1a!important;}.co-sub{font-size:8px;color:#aaa;margin-top:3px;}
.footer{padding:14px 36px 10px;display:flex;justify-content:flex-end;border-top:2px solid #1a1a1a!important;}
.sig-box{text-align:center;min-width:185px;}
.sig-img{max-width:155px;height:68px;object-fit:contain;display:block;margin:0 auto 6px;}
.sig-underline{border-top:1.5px solid #1a1a1a!important;padding-top:6px;margin-top:2px;}
.sig-name{font-size:11.5px;font-weight:bold;color:#1a1a1a;}.sig-qual{font-size:8.5px;color:#555;margin-top:3px;line-height:1.6;}.sig-reg{font-size:8px;color:#888;margin-top:3px;}
.rf-page{margin-top:24px;width:100%;background:#fff;box-shadow:0 6px 32px rgba(0,0,0,.45);border-radius:2px;}
.rf-body{padding:20px 36px 4px;}
.rf-sec-bar{display:flex;align-items:center;gap:10px;margin:0 0 22px;padding-bottom:10px;border-bottom:1px solid #eee!important;}
.rf-sec-accent{width:4px;height:20px;background-color:#FF6B22!important;border-radius:2px;flex-shrink:0;}
.rf-sec-title{font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#1a1a1a!important;}
.rf-list{display:flex;flex-direction:column;gap:18px;}
.rf-item{display:flex;gap:10px;align-items:flex-start;}
.rf-item-num{font-size:10.5px;font-weight:700;color:#1a1a1a;min-width:16px;padding-top:1px;flex-shrink:0;}
.rf-item-title{font-size:10.5px;font-weight:700;color:#1a1a1a;margin-bottom:5px;}.rf-item-body{font-size:10px;line-height:1.75;color:#444;}
.rf-disclaimer{margin-top:28px;font-size:9px;font-style:italic;color:#888;line-height:1.65;border-top:1px solid #ddd!important;padding-top:12px;}
@media print{html,body{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;background:#fff!important;}
@page{margin:0;size:A4 portrait;}
#doc-wrap{width:100%!important;transform:none!important;margin:0!important;}
.pt{box-shadow:none!important;}.rf-page{box-shadow:none!important;margin-top:0!important;page-break-inside:avoid;}
thead{display:table-header-group;}tfoot{display:table-footer-group;}tbody{display:table-row-group;}
.top-bar{margin-top:14mm;}.sec-hdr{page-break-after:avoid;}.sec-body{page-break-before:avoid;page-break-inside:avoid;}.patient-strip{page-break-inside:avoid;}.rf-item{page-break-inside:avoid;}.disclaimer{page-break-inside:avoid;}.co-foot{page-break-inside:avoid;}}
</style>
<script>(function(){function fit(){var w=document.getElementById('doc-wrap');if(!w)return;var vw=window.innerWidth;var s=Math.min(1,(vw-32)/794);w.style.transform='scale('+s+')';w.style.marginLeft=Math.round((vw-794*s)/2)+'px';var actualH=w.getBoundingClientRect().height;document.body.style.minHeight=(actualH+40)+'px';w.style.marginTop='20px';w.style.marginBottom='20px';}window.addEventListener('DOMContentLoaded',fit);window.addEventListener('load',fit);window.addEventListener('resize',fit);})();</script>
</head><body>
<div id="doc-wrap">
<div class="top-bar"></div>
<table class="pt">
  <thead><tr><td class="pt-h">
    <div class="hdr">${logoSrc ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>` : `<div class="logo-fallback">IMPERFECTLY</div>`}</div>
    <div class="hdr-divider"></div>
    <div class="patient-strip"><div class="strip-inner">
      <div>
        <div class="strip-section-lbl">Patient &amp; Clinician Details</div>
        <div class="patient-cols">
          <div class="patient-col">
            <div class="pr"><span class="pk">Patient Name</span><span class="pv">${safe(row.patient_name)}</span></div>
            <div class="pr"><span class="pk">Age</span><span class="pv">${row.patient_age ? row.patient_age + " yrs" : "—"}</span></div>
            <div class="pr"><span class="pk">Gender</span><span class="pv">${safe(row.patient_gender) || "—"}</span></div>
          </div>
          <div class="patient-col">
            <div class="pr"><span class="pk">Clinician</span><span class="pv">${safe(doctorName)}</span></div>
            <div class="pr"><span class="pk">Speciality</span><span class="pv">${safe(specialty)}</span></div>
            <div class="pr"><span class="pk">Report Date</span><span class="pv">${safe(row.report_date) || crDateStr}</span></div>
          </div>
        </div>
      </div>
      <div class="cr-badge-wrap">
        <div class="cr-num">${crNo}</div>
        <div class="cr-date-line">${crDateStr}</div>
        <div class="cr-time-line">${crTimeStr}</div>
      </div>
    </div></div>
  </td></tr></thead>
  <tfoot><tr><td></td></tr></tfoot>
  <tbody><tr><td class="pt-b"><div class="body">
    ${row.title && row.title !== row.report_date ? sec("Brief Case History", safe(row.title)) : ""}
    ${row.chief_complaint ? sec("Chief Complaint", safe(row.chief_complaint)) : ""}
    ${row.diagnosis ? sec("Diagnosis", safe(row.diagnosis)) : ""}
    ${row.clinical_impression ? sec("Clinical Impression", renderClinicalImpression(row.clinical_impression)) : ""}
    ${row.assessment_scores ? sec("Assessment Scores", renderAssessmentScores(row.assessment_scores)) : ""}
    ${row.behavioral_observations ? sec("Behavioral Observations", safe(row.behavioral_observations)) : ""}
    ${row.risk_screening ? sec("Risk Screening", renderRiskScreening(row.risk_screening)) : ""}
    ${row.treatment_plan ? sec("Treatment Plan", safe(row.treatment_plan)) : ""}
    ${row.observations ? sec("Additional Observations", safe(row.observations)) : ""}
    ${row.follow_up_date ? sec("Follow-Up", `Next follow-up: <strong>${safe(row.follow_up_date)}</strong>`) : ""}
  </div>
  ${rfItems.length === 0 ? sigFooter : ""}
  <div class="disclaimer">
    <div class="disc-title">Confidential Clinical Document</div>
    <div class="disc-body">This case report is a confidential clinical document prepared by the treating clinician. It is intended solely for use by authorised healthcare professionals and the patient. Unauthorised disclosure, copying, or distribution is strictly prohibited. This document does not constitute a medico-legal certificate and has not been prepared for use in legal proceedings. The information herein reflects the clinical assessment at the time of consultation and may be subject to revision.</div>
  </div>
  <div class="co-foot">
    <div class="co-name">Imperfectly Tech Pvt. Ltd.</div>
    <div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div>
  </div>
  </td></tr></tbody>
</table>
${rfPageHtml}
</div>
</body></html>`;

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(html);
    } catch (error: any) {
      res.status(500).send("Error generating case report: " + error.message);
    }
  });

  // ── Dedicated packages tab endpoint (fast, lazy-loaded) ──────────────────────
  app.get("/api/admin/patients/:id/packages-tab", adminAuth, async (req: Request, res: Response) => {
    try {
      const rawId = req.params.id;
      const source = (req.query.source as string) || "expert";
      let privatePatientId: number | null = null;
      let userId: string | null = null;

      if (source === "expert") {
        privatePatientId = parseInt(rawId, 10);
        if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
        const r = await db.execute(drizzleSql`SELECT linked_user_id, doctor_id FROM expert_private_patients WHERE id = ${privatePatientId} LIMIT 1`);
        const row = (r as any).rows?.[0];
        userId = row?.linked_user_id ?? null;
      } else {
        userId = rawId;
        const r = await db.execute(drizzleSql`SELECT id FROM expert_private_patients WHERE linked_user_id = ${userId} LIMIT 1`);
        const row = (r as any).rows?.[0];
        if (row) privatePatientId = row.id;
      }

      const [avRes] = await Promise.all([
        db.execute(drizzleSql`SELECT id, name FROM admin_packages WHERE is_active = true OR is_active IS NULL ORDER BY name`),
      ]);
      const availablePackages = (avRes as any).rows ?? [];

      let packageAssignments: any[] = [];
      if (privatePatientId) {
        const pkgRes = await db.execute(drizzleSql`
          SELECT ppa.id, ppa.package_id, ppa.created_at, ap.name, ap.description,
            COALESCE(
              json_agg(json_build_object(
                'id', aph.id, 'name', aph.name, 'description', aph.description,
                'sort_order', aph.sort_order,
                'is_active', COALESCE(ps.is_active, true),
                'is_locked', COALESCE(ps.is_locked, false),
                'sessions', (
                  SELECT COALESCE(
                    json_agg(json_build_object(
                      'sessionType', st.session_type,
                      'sessionCount', st.session_count,
                      'completedCount', COALESCE(sp.completed_count, 0)
                    ) ORDER BY st.id),
                    '[]'::json
                  )
                  FROM admin_phase_session_types st
                  LEFT JOIN patient_session_progress sp
                    ON sp.assignment_id = ppa.id AND sp.phase_id = aph.id AND sp.session_type = st.session_type
                  WHERE st.phase_id = aph.id
                )
              ) ORDER BY aph.sort_order) FILTER (WHERE aph.id IS NOT NULL),
              '[]'::json
            ) as phases
          FROM patient_package_assignments ppa
          JOIN admin_packages ap ON ap.id = ppa.package_id
          LEFT JOIN admin_package_phases aph ON aph.package_id = ppa.package_id
          LEFT JOIN patient_package_phase_settings ps ON ps.phase_id = aph.id AND ps.assignment_id = ppa.id
          WHERE ppa.patient_id = ${privatePatientId}
          GROUP BY ppa.id, ppa.package_id, ppa.created_at, ap.name, ap.description
          ORDER BY ppa.created_at DESC
        `);
        packageAssignments = (pkgRes as any).rows ?? [];
      }

      // Assigned team
      let assignedTeam: any[] = [];
      if (privatePatientId) {
        const teamRes = await db.execute(drizzleSql`
          SELECT d.id, d.name, d.expert_type as specialization, d.photo_url, 'primary' as role, NULL::integer as referral_id
          FROM expert_private_patients epp JOIN doctors d ON d.id = epp.doctor_id
          WHERE epp.id = ${privatePatientId} AND epp.doctor_id IS NOT NULL
          UNION ALL
          SELECT d.id, d.name, d.expert_type as specialization, d.photo_url, 'referred' as role, pr.id as referral_id
          FROM patient_referrals pr JOIN doctors d ON d.id = pr.doctor_id
          WHERE pr.patient_user_id = ${userId || ''} AND pr.status = 'active'
        `);
        assignedTeam = (teamRes as any).rows ?? [];
      } else if (userId) {
        const teamRes = await db.execute(drizzleSql`
          SELECT d.id, d.name, d.expert_type as specialization, d.photo_url, 'referred' as role, pr.id as referral_id
          FROM patient_referrals pr JOIN doctors d ON d.id = pr.doctor_id
          WHERE pr.patient_user_id = ${userId} AND pr.status = 'active'
        `);
        assignedTeam = (teamRes as any).rows ?? [];
      }

      // All active doctors for the assign-team dropdown
      const allDoctorsRes = await db.execute(drizzleSql`SELECT id, name, expert_type FROM doctors WHERE status = 'active' OR status IS NULL ORDER BY name`);
      const allDoctors = (allDoctorsRes as any).rows ?? [];

      res.json({ packageAssignments, availablePackages, assignedTeam, privatePatientId, patientUserId: userId, allDoctors });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Set / clear primary doctor for a patient ──────────────────────────────────
  app.post("/api/admin/patients/:id/primary-doctor", adminAuth, async (req: Request, res: Response) => {
    try {
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const { doctorId } = req.body || {};
      if (!doctorId) return res.status(400).json({ error: "doctorId is required" });
      await db.execute(drizzleSql`UPDATE expert_private_patients SET doctor_id = ${doctorId} WHERE id = ${privatePatientId}`);
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/patients/:id/primary-doctor/clear", adminAuth, async (req: Request, res: Response) => {
    try {
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      await db.execute(drizzleSql`UPDATE expert_private_patients SET doctor_id = NULL WHERE id = ${privatePatientId}`);
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Admin Patient Package Assignments ────────────────────────────────────────
  app.post("/api/admin/patients/:id/packages", adminAuth, async (req: Request, res: Response) => {
    try {
      const { packageId, source, userId } = req.body || {};
      if (!packageId) return res.status(400).json({ error: "packageId is required" });

      // Resolve the expert_private_patients.id to use as patient_id
      let privatePatientId = parseInt(req.params.id, 10);

      // For self-registered patients (source=self), look up or create their private patient record
      if (source === "self" && userId) {
        const existing = await db.execute(drizzleSql`SELECT id FROM expert_private_patients WHERE linked_user_id = ${userId} LIMIT 1`);
        const existingRow = (existing as any).rows?.[0];
        if (existingRow) {
          privatePatientId = existingRow.id;
        } else {
          // Create a minimal admin-linked private patient record (doctor_id is now nullable)
          const userRow = await db.execute(drizzleSql`SELECT full_name, email, phone, age, gender FROM users WHERE id = ${userId} LIMIT 1`);
          const user = (userRow as any).rows?.[0];
          if (!user) return res.status(404).json({ error: "User not found" });
          const created = await db.execute(drizzleSql`
            INSERT INTO expert_private_patients (name, email, phone, age, gender, linked_user_id, registered_by)
            VALUES (${user.full_name || user.email}, ${user.email}, ${user.phone || null}, ${user.age || null}, ${user.gender || null}, ${userId}, 'admin')
            RETURNING id
          `);
          privatePatientId = (created as any).rows?.[0]?.id;
          if (!privatePatientId) return res.status(500).json({ error: "Failed to create patient record" });
        }
      }

      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid patient ID" });

      const existing = await db.execute(drizzleSql`SELECT id FROM patient_package_assignments WHERE patient_id = ${privatePatientId} AND package_id = ${packageId}`);
      if ((existing as any).rows?.length) return res.status(409).json({ error: "Package already assigned to this patient" });
      const inserted = await db.execute(drizzleSql`INSERT INTO patient_package_assignments (patient_id, package_id) VALUES (${privatePatientId}, ${packageId}) RETURNING id`);
      const assignId = (inserted as any).rows?.[0]?.id;
      if (assignId) {
        const phases = await db.execute(drizzleSql`SELECT id FROM admin_package_phases WHERE package_id = ${packageId} ORDER BY sort_order`);
        for (const ph of ((phases as any).rows ?? [])) {
          await db.execute(drizzleSql`INSERT INTO patient_package_phase_settings (assignment_id, phase_id, is_active, is_locked) VALUES (${assignId}, ${ph.id}, true, false) ON CONFLICT DO NOTHING`);
        }
      }
      res.json({ id: assignId });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/patients/:id/packages/:assignmentId", adminAuth, async (req: Request, res: Response) => {
    try {
      const assignmentId = parseInt(req.params.assignmentId, 10);
      if (isNaN(assignmentId)) return res.status(400).json({ error: "Invalid assignment id" });
      await db.execute(drizzleSql`DELETE FROM patient_package_assignments WHERE id = ${assignmentId}`);
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Toggle phase active/inactive for a patient's package assignment
  app.post("/api/admin/patients/:id/packages/:assignmentId/phases/:phaseId/toggle", adminAuth, async (req: Request, res: Response) => {
    try {
      const assignmentId = parseInt(req.params.assignmentId, 10);
      const phaseId = parseInt(req.params.phaseId, 10);
      const { is_active } = req.body || {};
      if (isNaN(assignmentId) || isNaN(phaseId)) return res.status(400).json({ error: "Invalid id" });
      await db.execute(drizzleSql`
        INSERT INTO patient_package_phase_settings (assignment_id, phase_id, is_active, is_locked)
        VALUES (${assignmentId}, ${phaseId}, ${!!is_active}, false)
        ON CONFLICT (assignment_id, phase_id)
        DO UPDATE SET is_active = ${!!is_active}
      `);
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Update completed session count for a patient's phase session type
  app.patch("/api/admin/patients/:patientId/packages/:assignmentId/phases/:phaseId/sessions", adminAuth, async (req: Request, res: Response) => {
    try {
      const assignmentId = parseInt(req.params.assignmentId, 10);
      const phaseId = parseInt(req.params.phaseId, 10);
      const { sessionType, completedCount } = req.body || {};
      if (isNaN(assignmentId) || isNaN(phaseId) || !sessionType || completedCount === undefined) {
        return res.status(400).json({ error: "assignmentId, phaseId, sessionType and completedCount are required" });
      }
      const cnt = Math.max(0, parseInt(completedCount, 10) || 0);
      await db.execute(drizzleSql`
        INSERT INTO patient_session_progress (assignment_id, phase_id, session_type, completed_count)
        VALUES (${assignmentId}, ${phaseId}, ${sessionType}, ${cnt})
        ON CONFLICT (assignment_id, phase_id, session_type)
        DO UPDATE SET completed_count = ${cnt}, updated_at = CURRENT_TIMESTAMP
      `);
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Admin Patient Referrals ───────────────────────────────────────────────────
  app.post("/api/admin/patient-referrals", adminAuth, async (req: Request, res: Response) => {
    try {
      const { patientUserId, doctorId } = req.body || {};
      if (!patientUserId || !doctorId) return res.status(400).json({ error: "patientUserId and doctorId are required" });
      const adminId = (req as any).adminId as number | undefined;
      const referral = await storage.createPatientReferral(patientUserId, doctorId, adminId);
      res.json(referral);
      // Real-time: push team change to the patient instantly
      import("./dm-emitter").then(({ dmEmitToRoom }) =>
        dmEmitToRoom(`patient:${patientUserId}`, "team_updated", {})
      ).catch(() => {});
    } catch (error: any) {
      res.status(error.message?.includes("already referred") ? 409 : 500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/patient-referrals/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid referral id" });
      const revoked = await storage.revokePatientReferral(id);
      res.status(204).send();
      // Real-time: push team change to the patient instantly
      if (revoked?.patientUserId) {
        import("./dm-emitter").then(({ dmEmitToRoom }) =>
          dmEmitToRoom(`patient:${revoked.patientUserId}`, "team_updated", {})
        ).catch(() => {});
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/wallet/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      if ((req as any).userId !== userId) return res.status(403).json({ error: "Forbidden" });
      const wallet = await storage.getOrCreateWallet(userId);
      const transactions = await storage.getTransactions(userId);
      res.json({ balance: wallet.balance, transactions });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/payment/create-order", userAuth, async (req: Request, res: Response) => {
    try {
      const { amount } = req.body;
      if (!amount || amount <= 0) return res.status(400).json({ error: "Invalid amount" });
      const rzpKey = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      if (rzpKey && rzpSecret) {
        const auth = Buffer.from(`${rzpKey}:${rzpSecret}`).toString("base64");
        const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: { "Authorization": `Basic ${auth}`, "Content-Type": "application/json" },
          body: JSON.stringify({ amount, currency: "INR", receipt: "rcpt_" + Date.now() }),
        });
        const order = await rzpRes.json() as any;
        if (!order.id) {
          return res.status(502).json({ error: order?.error?.description || "Razorpay order creation failed" });
        }
        return res.json({ orderId: order.id, amount, currency: "INR", keyId: rzpKey, mock: false });
      }
      const mockOrderId = "mock_order_" + Date.now().toString(36);
      res.json({ orderId: mockOrderId, amount, currency: "INR", keyId: null, mock: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/payment/verify", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const { orderId, paymentId, signature, amount: clientAmount } = req.body;
      if (!clientAmount || clientAmount <= 0) return res.status(400).json({ error: "Missing amount" });
      const rzpKeyId  = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      let verifiedAmount: number = clientAmount;

      if (rzpSecret && rzpKeyId) {
        if (!orderId || !paymentId || !signature) {
          return res.status(400).json({ error: "Missing Razorpay credentials" });
        }
        // Step 1: Verify HMAC signature
        const { createHmac: _hmac } = await import("crypto");
        const expected = _hmac("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
        if (expected !== signature) return res.status(400).json({ error: "Payment signature verification failed" });
        // Step 2: Fetch actual paid amount from Razorpay — do NOT trust client
        const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
        const rzpPayment = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
          headers: { Authorization: `Basic ${auth}` },
        });
        const payData = await rzpPayment.json() as any;
        if (!payData.id || payData.status !== "captured") {
          return res.status(400).json({ error: "Payment not captured by Razorpay" });
        }
        verifiedAmount = payData.amount; // authoritative amount in paise from Razorpay
      } else {
        // Demo mode — mock orderId required, amount trusted as-is (no real money)
        if (orderId && !String(orderId).startsWith("mock_order_")) {
          return res.status(400).json({ error: "Invalid order ID for demo mode" });
        }
      }

      const walletTx = await db.transaction(async (tx) => {
        const t = await storage.addToWallet(userId, verifiedAmount, "Wallet top-up", { razorpayOrderId: orderId, razorpayPaymentId: paymentId }, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `topup-${Date.now()}`), {
          userId, type: "topup", amount: verifiedAmount, description: "Wallet top-up",
          status: "completed", balanceAfter: t.newBalance,
        }, tx);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, balance: wallet.balance, transaction: walletTx, verifiedAmount });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Removed: direct Razorpay-for-booking payment is no longer supported.
  // Bookings are paid exclusively from the wallet via /api/appointments/book-and-pay.
  // Razorpay is used only to top up the wallet (/api/wallet/topup).
  app.post("/api/payment/appointment-pay", (_req: Request, res: Response) => {
    res.status(410).json({
      error: "This payment method has been removed. Please pay for bookings from your wallet. Add money to your wallet via Razorpay if needed.",
    });
  });

  app.post("/api/wallet/pay", userAuth, async (req: Request, res: Response) => {
    // See /api/appointments/book-and-pay for the full rationale on the
    // reserve / release / attach pattern. Hoisted to function scope so the
    // outer catch can also release a held reservation.
    let resolvedUserId: string | undefined;
    let resolvedCouponId: number | undefined;
    let couponFinalized = false;
    const releaseCouponIfReserved = async () => {
      if (resolvedUserId && resolvedCouponId && !couponFinalized) {
        try { await storage.releaseCouponReservation(resolvedUserId, resolvedCouponId); } catch {}
      }
    };
    try {
      const userId = (req as any).userId as string;
      resolvedUserId = userId;
      const { amount, description, appointmentId, couponCode } = req.body;
      if (!amount) return res.status(400).json({ error: "Missing fields" });
      // Ownership check — verify appointment belongs to authenticated user
      if (appointmentId) {
        const appt = await storage.getAppointmentById(Number(appointmentId));
        if (!appt) return res.status(404).json({ error: "Appointment not found" });
        if (String(appt.userId) !== String(userId)) return res.status(403).json({ error: "Forbidden" });
      }
      let discount = 0;
      let finalAmount = amount;
      let couponId: number | undefined;
      if (couponCode) {
        const coupon = await storage.getCouponByCode(couponCode);
        if (coupon && coupon.isActive) {
          const now = new Date();
          const notExpired = !coupon.expiryDate || coupon.expiryDate > now;
          const hasUses = !coupon.maxUses || (coupon.usedCount ?? 0) < coupon.maxUses;
          if (notExpired && hasUses) {
            const reserved = await storage.reserveCouponRedemption(userId, coupon.id);
            if (!reserved) {
              return res.status(409).json({ error: "You've already used this coupon" });
            }
            const pctDiscount = Math.floor(amount * coupon.discountPercent / 100);
            const cap = coupon.maxDiscountAmount ?? null;
            discount = cap != null ? Math.min(pctDiscount, cap) : pctDiscount;
            finalAmount = amount - discount;
            couponId = coupon.id;
            resolvedCouponId = coupon.id;
          }
        }
      }
      try {
        // Single atomic transaction: deduct + invoice + coupon + paymentStatus + outbox events.
        // No window between committed business writes and their outbox entries.
        const { walletTx, invoice, newBalance } = await db.transaction(async (tx) => {
          const t = await storage.deductFromWallet(userId, finalAmount, description || "Appointment payment", appointmentId, tx);
          const inv = await storage.createInvoice({
            userId, appointmentId, amount, discount, finalAmount,
            couponCode: couponCode || undefined, paymentMethod: "wallet",
          }, tx);
          if (couponId) {
            await storage.incrementCouponUse(couponId, tx);
            if (inv?.id) {
              await storage.attachInvoiceToCouponRedemption(userId, couponId, inv.id, tx);
            }
          }
          if (appointmentId) await storage.updateAppointment(appointmentId, { paymentStatus: "Paid" }, tx);
          await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `wallet-pay-${Date.now()}`), {
            userId, type: "payment", amount: finalAmount, description: description || "Appointment payment",
            appointmentId: appointmentId ?? null, status: "completed", balanceAfter: t.newBalance,
          }, tx);
          if (appointmentId) {
            await enqueueEvent("appointment.updated", "appointment", String(appointmentId), {
              id: appointmentId, paymentStatus: "Paid",
            }, tx);
          }
          if (inv?.id) {
            await enqueueEvent("invoice.created", "invoice", String(inv.id), {
              id: inv.id, userId: inv.userId,
              appointmentId: inv.appointmentId ?? null,
              invoiceNumber: inv.invoiceNumber ?? null,
              amount: inv.amount, discount: inv.discount ?? 0,
              finalAmount: inv.finalAmount,
              paymentMethod: inv.paymentMethod,
              couponCode: inv.couponCode ?? null,
              status: inv.status ?? "paid",
              createdAt: inv.createdAt instanceof Date ? inv.createdAt.toISOString() : null,
            }, tx);
          }
          return { walletTx: t, invoice: inv, newBalance: t.newBalance };
        });
        if (couponId) couponFinalized = true;
        res.json({ success: true, balance: newBalance, invoice, discount, finalAmount, transaction: walletTx });
      } catch (innerErr) {
        await releaseCouponIfReserved();
        throw innerErr;
      }
    } catch (error: any) {
      // Belt-and-suspenders: the inner catch already released, but if an
      // exception was raised before the inner try (e.g., during ownership
      // check or the coupon block itself after reservation), the inner
      // catch never ran. Releasing here covers that gap.
      try { await releaseCouponIfReserved(); } catch {}
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/wallet/refund", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const { appointmentId } = req.body;
      if (!appointmentId) return res.status(400).json({ error: "appointmentId is required" });
      const appt = await storage.getAppointmentById(Number(appointmentId));
      if (!appt) return res.status(404).json({ error: "Appointment not found" });
      if (String(appt.userId) !== String(userId)) return res.status(403).json({ error: "Forbidden" });
      if (appt.paymentStatus !== "Paid") return res.status(400).json({ error: "Appointment is not paid" });
      if (appt.status !== "Cancelled") return res.status(400).json({ error: "Appointment must be cancelled first" });
      const invoices = await storage.getInvoicesByUser(userId);
      const invoice  = invoices.find((inv: any) => String(inv.appointmentId) === String(appointmentId));
      const refundAmt = invoice?.finalAmount ?? 0;
      if (refundAmt <= 0) return res.status(400).json({ error: "No refundable amount found" });
      const refundTx = await db.transaction(async (tx) => {
        const t = await storage.refundToWallet(userId, refundAmt, "Refund for cancelled appointment", Number(appointmentId), tx);
        await storage.updateAppointment(Number(appointmentId), { paymentStatus: "Refunded" }, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `refund-${Date.now()}`), {
          userId, type: "refund", amount: refundAmt,
          description: "Refund for cancelled appointment",
          appointmentId: Number(appointmentId), status: "completed", balanceAfter: t.newBalance,
        }, tx);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, refundAmount: refundAmt, walletBalance: wallet.balance });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/wallet/topup — verifies Razorpay payment and credits wallet
  // (Order creation uses POST /api/payment/create-order before checkout)
  app.post("/api/wallet/topup", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const { orderId, paymentId, signature, amount: clientAmount } = req.body;
      if (!clientAmount || clientAmount < 1) return res.status(400).json({ error: "Invalid amount" });
      const rzpKeyId  = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      let verifiedAmount: number = clientAmount;

      if (rzpSecret && rzpKeyId) {
        if (!orderId || !paymentId || !signature) {
          return res.status(400).json({ error: "Missing Razorpay credentials (orderId, paymentId, signature)" });
        }
        // Verify HMAC signature
        const { createHmac: _hmac } = await import("crypto");
        const expected = _hmac("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
        if (expected !== signature) return res.status(400).json({ error: "Razorpay signature verification failed" });
        // Fetch actual paid amount from Razorpay — do NOT trust client amount
        const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
        const rzpPayment = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
          headers: { Authorization: `Basic ${auth}` },
        });
        const payData = await rzpPayment.json() as any;
        if (!payData.id || payData.status !== "captured") {
          return res.status(400).json({ error: "Payment not captured by Razorpay" });
        }
        // Bind paymentId to the same order the client claims, blocking cross-order replay
        if (payData.order_id !== orderId) {
          return res.status(400).json({ error: "Payment does not belong to this order" });
        }
        verifiedAmount = payData.amount; // authoritative paise amount from Razorpay
      } else {
        // Demo mode — orderId must be mock_order_*; client amount is trusted
        if (orderId && !String(orderId).startsWith("mock_order_")) {
          return res.status(400).json({ error: "Invalid order ID for demo mode" });
        }
      }

      // Idempotency: reject if this Razorpay paymentId has already credited any wallet
      if (paymentId) {
        const existing = await storage.getWalletTransactionByPaymentId(paymentId);
        if (existing) {
          const wallet = await storage.getOrCreateWallet(userId);
          return res.json({ success: true, balance: wallet.balance, transaction: existing, verifiedAmount, replay: true });
        }
      }
      const walletTx = await db.transaction(async (tx) => {
        const t = await storage.addToWallet(userId, verifiedAmount, "Wallet top-up", { razorpayOrderId: orderId, razorpayPaymentId: paymentId }, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `topup-${Date.now()}`), {
          userId, type: "topup", amount: verifiedAmount, description: "Wallet top-up",
          status: "completed", balanceAfter: t.newBalance,
        }, tx);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      notifyWalletRecharge({
        userId,
        amount: verifiedAmount,
        newBalance: wallet.balance,
        transactionId: paymentId,
        orderId,
        paymentMethod: paymentId ? "razorpay" : "wallet",
      });
      res.json({ success: true, balance: wallet.balance, transaction: walletTx, verifiedAmount });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/coupons/validate/:code", async (req: Request, res: Response) => {
    try {
      const coupon = await storage.getCouponByCode(req.params.code);
      if (!coupon) return res.status(404).json({ valid: false, error: "Coupon not found" });
      if (!coupon.isActive) return res.json({ valid: false, error: "Coupon is inactive" });
      if (coupon.expiryDate && new Date(coupon.expiryDate) < new Date()) return res.json({ valid: false, error: "Coupon has expired" });
      if (coupon.maxUses && (coupon.usedCount ?? 0) >= coupon.maxUses) return res.json({ valid: false, error: "Coupon usage limit reached" });
      // Per-user one-time-use rule. Optional `userId` query param lets the
      // booking screen show the "already used" error in the preview before
      // the user reaches the pay step. The booking/wallet apply paths still
      // re-check authoritatively (and the unique index on
      // coupon_redemptions makes the rule race-safe).
      const userId = typeof req.query.userId === "string" ? req.query.userId : null;
      if (userId) {
        const alreadyUsed = await storage.hasUserRedeemedCoupon(userId, coupon.id);
        if (alreadyUsed) {
          return res.json({ valid: false, error: "You've already used this coupon" });
        }
      }
      res.json({
        valid: true,
        code: coupon.code,
        discountPercent: coupon.discountPercent,
        // PAISE; null = no cap. Client uses this to mirror the server's
        // discount calculation in the booking preview.
        maxDiscountAmount: coupon.maxDiscountAmount ?? null,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/invoices/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      if ((req as any).userId !== userId) return res.status(403).json({ error: "Forbidden" });
      const invoiceList = await storage.getInvoicesByUser(userId);
      res.json(invoiceList);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Streams an A4 PDF invoice for the given invoice id.
  // Authenticated either via Authorization: Bearer (regular fetch) OR via
  // ?token= in the query string — the latter is required because
  // window.open() / Linking.openURL() can't attach a custom Authorization
  // header. Either way the request is rejected unless the resolved user
  // is the invoice owner.
  app.get("/api/invoices/:invoiceId/download", async (req: Request, res: Response) => {
    try {
      const invoiceId = parseInt(String(req.params.invoiceId), 10);
      if (!Number.isFinite(invoiceId) || invoiceId <= 0) {
        return res.status(400).json({ error: "Invalid invoice id" });
      }

      // Resolve userId from header OR query token
      let userId: string | null = null;
      const bearer = req.headers.authorization;
      if (bearer?.startsWith("Bearer ")) {
        userId = verifyUserToken(bearer.slice(7));
      }
      if (!userId && typeof req.query.token === "string" && req.query.token) {
        userId = verifyUserToken(req.query.token);
      }
      if (!userId) {
        return res.status(401).json({ error: "Authentication required" });
      }

      const inv = await storage.getInvoiceWithDetails(invoiceId);
      if (!inv) return res.status(404).json({ error: "Invoice not found" });
      if (inv.userId !== userId) return res.status(403).json({ error: "Forbidden" });

      // Compute the wallet/razorpay split for the breakdown table.
      const finalAmount = inv.finalAmount ?? 0;
      const method = (inv.paymentMethod || "").toLowerCase();
      let walletPaise = 0;
      let razorpayPaise = 0;
      if (method === "wallet") {
        walletPaise = finalAmount;
      } else if (method === "razorpay") {
        razorpayPaise = finalAmount;
      } else if (method === "wallet+razorpay") {
        // We don't store the exact split on the invoice, so derive the
        // wallet portion from the wallet transaction tied to this
        // appointment. storage.deductFromWallet writes a positive-amount
        // row with type "payment" linked to the appointmentId.
        try {
          if (inv.appointmentId) {
            const txns = await storage.getTransactions(userId);
            const walletDebit = txns.find((t: any) =>
              t.appointmentId === inv.appointmentId && t.type === "payment",
            );
            if (walletDebit && (walletDebit.amount ?? 0) > 0) {
              walletPaise = Math.min(walletDebit.amount, finalAmount);
              razorpayPaise = Math.max(0, finalAmount - walletPaise);
            } else {
              // Fall back: assume Razorpay covered everything.
              walletPaise = 0;
              razorpayPaise = finalAmount;
            }
          } else {
            walletPaise = 0;
            razorpayPaise = finalAmount;
          }
        } catch {
          walletPaise = 0;
          razorpayPaise = finalAmount;
        }
      }

      // Derive the service title and subtitle from whichever target the
      // appointment was for. Falls back gracefully when joins return null.
      let title = "Consultation";
      let subtitle: string | null = null;
      if (inv.serviceName) {
        title = inv.serviceName;
        subtitle = "Doctor service";
      } else if (inv.packageName) {
        title = inv.packageName;
        subtitle = "Package booking";
      } else if (inv.subcategoryName) {
        title = inv.subcategoryName;
        subtitle = inv.subcategoryCategoryName || null;
      } else if (inv.doctorName) {
        title = "Consultation";
        subtitle = inv.doctorType || null;
      }

      const filename = `Imperfectly-Invoice-${inv.invoiceNumber}.pdf`;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("Cache-Control", "private, no-store");

      const { buildInvoicePdf, resolveBrandLogoPath } = await import("./lib/invoicePdf");

      buildInvoicePdf({
        invoiceNumber: inv.invoiceNumber,
        bookingId: inv.appointmentId ?? null,
        issueDate: inv.createdAt instanceof Date ? inv.createdAt : new Date(inv.createdAt as any),
        paymentMethod: inv.paymentMethod || "",
        patient: {
          name: inv.userFullName || "Customer",
          email: inv.userEmail,
          phone: inv.userPhone,
        },
        service: {
          title,
          subtitle,
          expertName: inv.doctorDisplayCode || inv.doctorName || null,
          expertType: inv.doctorType || null,
          appointmentDate: inv.appointmentDate || null,
          appointmentTime: inv.appointmentTime || null,
          mode: inv.appointmentMode || null,
        },
        amounts: {
          base: inv.amount ?? 0,
          discount: inv.discount ?? 0,
          finalAmount,
          walletPaise,
          razorpayPaise,
          couponCode: inv.couponCode || null,
        },
        brand: {
          name: "Imperfectly",
          address: "C-1401, Sector 2, Palam Vihar, Gurugram, Haryana 122017, India",
          email: "admin@imperfectly.co",
          phone: "+91 8448073838",
          logoPath: resolveBrandLogoPath(),
        },
      }, res);
    } catch (error: any) {
      // If the stream has not started, send JSON; otherwise the connection
      // will simply close with a partial PDF — better than throwing.
      if (!res.headersSent) {
        res.status(500).json({ error: error.message });
      } else {
        try { res.end(); } catch {}
      }
    }
  });

  app.get("/api/wallet/:userId/portal-purchases", userAuth, async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      const authedUserId = (req as any).userId as string;
      if (userId !== authedUserId) return res.status(403).json({ error: "Forbidden" });
      const purchases = await storage.getPortalToolPurchases(userId);
      res.json(purchases);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/expert/wallet/portal-purchases", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const purchases = await storage.getPortalToolPurchases(doc.userId);
      res.json(purchases);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/wallet/portal-purchases", adminAuth, async (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : undefined;
      const purchases = await storage.getAllPortalToolPurchases(limit != null ? { limit, offset } : undefined);
      res.json(purchases);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/wallet/transactions", adminAuth, async (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : undefined;
      const txns = await storage.getAllTransactions(limit != null ? { limit, offset } : undefined);
      res.json(txns);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/wallet/invoices", adminAuth, async (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string) : undefined;
      const invs = await storage.getAllInvoices(limit != null ? { limit, offset } : undefined);
      res.json(invs);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/wallet/refund", adminAuth, async (req: Request, res: Response) => {
    try {
      const { userId, amount, description, appointmentId } = req.body;
      if (!userId || !amount) return res.status(400).json({ error: "Missing fields" });
      const walletTx = await db.transaction(async (tx) => {
        const t = await storage.refundToWallet(userId, amount, description || "Admin manual refund", appointmentId, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `admin-refund-${Date.now()}`), {
          userId, type: "refund", amount,
          description: description || "Admin manual refund",
          appointmentId: appointmentId ?? null, status: "completed", balanceAfter: t.newBalance,
        }, tx);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, balance: wallet.balance, transaction: walletTx });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/wallet/expert-recharge", adminAuth, async (req: Request, res: Response) => {
    try {
      const { doctorId, amount, note } = req.body;
      if (!doctorId || !amount || typeof amount !== "number" || amount <= 0) {
        return res.status(400).json({ error: "doctorId and a positive amount (in paise) are required" });
      }
      const doctor = await storage.getDoctorById(doctorId);
      if (!doctor) return res.status(404).json({ error: "Expert not found" });
      if (!doctor.userId) return res.status(400).json({ error: "This expert has no linked user account" });
      const desc = note?.trim() ? `Admin top-up: ${note.trim()}` : "Admin wallet top-up";
      const walletTx = await db.transaction(async (tx) => {
        const t = await storage.addToWallet(String(doctor.userId), amount, desc, {}, tx);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `admin-expert-topup-${Date.now()}`), {
          userId: String(doctor.userId), type: "topup", amount,
          description: desc, appointmentId: null, status: "completed", balanceAfter: t.newBalance,
        }, tx);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(String(doctor.userId));
      res.json({ success: true, balance: wallet.balance, transaction: walletTx, expertName: doctor.name });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/wallet/expert-balance/:doctorId", adminAuth, async (req: Request, res: Response) => {
    try {
      const doctor = await storage.getDoctorById(Number(req.params.doctorId));
      if (!doctor) return res.status(404).json({ error: "Expert not found" });
      if (!doctor.userId) return res.json({ balance: null });
      const wallet = await storage.getOrCreateWallet(String(doctor.userId));
      res.json({ balance: wallet.balance, expertName: doctor.name });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/corporate/validate-code", userAuth, async (req: Request, res: Response) => {
    try {
      const { code } = req.body || {};
      if (!code || !code.trim()) return res.status(400).json({ error: "Code is required" });
      const company = await storage.getCorporateCompanyByCode(code.trim());
      if (!company) return res.status(404).json({ error: "Invalid code. Please check with your HR team and try again." });
      res.json({ id: company.id, name: company.name });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/corporate/wellness-result", userAuth, async (req: Request, res: Response) => {
    try {
      const { companyId, userName, userEmail, overallPct, overallLabel, categoryResults } = req.body || {};
      if (!companyId || !userName || overallPct === undefined || !overallLabel || !categoryResults) {
        return res.status(400).json({ error: "Missing required fields" });
      }
      const userId = (req as any).userId ?? null;
      const pct = Math.round(overallPct);
      const catResultsParsed: any[] = (() => {
        try { return typeof categoryResults === "string" ? JSON.parse(categoryResults) : categoryResults; }
        catch { return []; }
      })();
      const row = await storage.createCorporateWellnessResult({
        companyId: parseInt(companyId, 10),
        userId,
        userName,
        userEmail: userEmail || null,
        overallPct: pct,
        overallLabel,
        categoryResults: typeof categoryResults === "string" ? categoryResults : JSON.stringify(categoryResults),
      });

      // Auto-send wellness report emails — no manual button needed.
      // User gets a full report; both admins are BCC'd automatically via ADMIN_BCC.
      // Admins also receive a separate direct notification with company context.
      fireAndForget((async () => {
        const meta = getWellnessOverallMeta(pct);
        const content = buildWellnessEmailContent({
          name: userName,
          overallPct: pct,
          overallLabel,
          overallEmoji: meta.emoji,
          advice: meta.advice,
          categoryResults: catResultsParsed,
        });

        const sends: Promise<any>[] = [];

        // Email to user (ADMIN_BCC auto-applied → both admins get a BCC copy)
        if (userEmail) {
          sends.push(sendMail({ to: userEmail, subject: content.subject, html: content.html, text: content.text, suppressAdminBcc: false }));
        }

        // Explicit admin notification with company context (to both admins directly)
        const companyRow = await storage.getCorporateCompanyById(parseInt(companyId, 10)).catch(() => null);
        const companyDisplay = (companyRow as any)?.name || `Company #${companyId}`;
        const adminSubject = `[Corporate Wellness] New submission — ${companyDisplay} — ${overallLabel} (${pct}%)`;
        const adminHtml = `<!DOCTYPE html><html><body style="font-family:sans-serif;background:#f5f5f5;padding:24px;">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:28px;box-shadow:0 2px 12px rgba(0,0,0,0.07);">
  <h2 style="margin:0 0 4px;color:#FF6B2C;">New Corporate Wellness Submission</h2>
  <p style="margin:0 0 20px;color:#6b6b6b;font-size:14px;">Received via Imperfectly</p>
  <table style="width:100%;border-collapse:collapse;">
    <tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;width:40%;">Company</td><td style="padding:8px 0;font-weight:600;color:#1a1a1a;">${companyDisplay}</td></tr>
    <tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;">Employee</td><td style="padding:8px 0;font-weight:600;color:#1a1a1a;">${userName}</td></tr>
    ${userEmail ? `<tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;">Email</td><td style="padding:8px 0;color:#1a1a1a;">${userEmail}</td></tr>` : ""}
    <tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;">Overall Score</td><td style="padding:8px 0;font-weight:700;font-size:18px;color:${pct >= 80 ? "#43A047" : pct >= 60 ? "#66BB6A" : pct >= 40 ? "#FB8C00" : "#E53935"};">${meta.emoji} ${pct}% — ${overallLabel}</td></tr>
  </table>
</div>
</body></html>`;
        const adminText = `New Corporate Wellness Submission\nCompany: ${companyDisplay}\nEmployee: ${userName}${userEmail ? `\nEmail: ${userEmail}` : ""}\nOverall: ${pct}% — ${overallLabel}`;
        sends.push(sendMail({ to: ADMIN_BCC, subject: adminSubject, html: adminHtml, text: adminText, suppressAdminBcc: true }));

        await Promise.all(sends);
        return { ok: true } as const;
      })(), "email:corporate-wellness");

      res.status(201).json(row);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/corporate-companies/:id/results", adminAuth, async (req: Request, res: Response) => {
    try {
      const results = await storage.getCorporateWellnessResults(parseInt(req.params.id, 10));
      res.json(results);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/corporate-companies", adminAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getCorporateCompanies());
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/corporate-companies", adminAuth, async (req: Request, res: Response) => {
    try {
      const { name, details } = req.body || {};
      if (!name || !name.trim()) return res.status(400).json({ error: "Company name is required" });
      const company = await storage.createCorporateCompany({ name: name.trim(), details: details?.trim() || null });
      res.status(201).json(company);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/corporate-companies/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await storage.deleteCorporateCompany(parseInt(req.params.id, 10));
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/admin/coupons", adminAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getAllCoupons());
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/coupons", adminAuth, async (req: Request, res: Response) => {
    try {
      const c = await storage.createCoupon(req.body);
      res.json(c);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/admin/coupons/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const c = await storage.updateCoupon(parseInt(req.params.id), req.body);
      res.json(c);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/coupons/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      await storage.deleteCoupon(parseInt(req.params.id));
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Admin: Portal Sync monitoring ─────────────────────────────────────────

  app.get("/api/admin/sync/stats", adminAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await getSyncStats());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/admin/sync/events", adminAuth, async (req: Request, res: Response) => {
    try {
      const limit = Math.min(parseInt(String(req.query.limit ?? "100")), 500);
      res.json(await getRecentEvents(limit));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/admin/sync/retry-all", adminAuth, async (_req: Request, res: Response) => {
    try {
      const count = await retryFailedEvents();
      res.json({ queued: count });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/admin/sync/retry/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ok = await retryEvent(id);
      if (!ok) return res.status(404).json({ error: "Event not found" });
      res.json({ queued: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Worksheets (admin CRUD + public download) ─────────────────────────────
  // All admin routes use /api/admin/ prefix so they are never shadowed by
  // the Expo web-build static-file middleware (which only intercepts non-/api paths).
  app.get("/api/admin/worksheets", adminAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getWorksheets());
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Public alias — used by the mobile apps (no auth required).
  app.get("/api/worksheets", async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getWorksheets());
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // ── Prescription (eRx) viewer — returns full HTML page ───────────────────────
  app.get("/api/admin/prescriptions/:id/view", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).send("Invalid ID");

      const result = await db.execute(drizzleSql`
        SELECT p.*, d.name as doctor_name, d.expert_type as doctor_specialty,
          d.qualifications as doctor_qualifications, d.registration_number as doctor_reg_no,
          d.stamp_url as doctor_stamp,
          epp.name as patient_name, epp.age as patient_age, epp.gender as patient_gender
        FROM prescriptions p
        JOIN expert_private_patients epp ON epp.id = p.private_patient_id
        LEFT JOIN doctors d ON d.id = p.doctor_id
        WHERE p.id = ${id} LIMIT 1`);
      const row = (result as any).rows?.[0];
      if (!row) return res.status(404).send("Prescription not found");

      const safe = (v: any) => String(v || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const parseJson = (v: any) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };

      // Logo
      let logoSrc = "";
      try { const b = fs.readFileSync(path.join(process.cwd(), "assets", "imperfectly-logo.jpg")); logoSrc = `data:image/jpeg;base64,${b.toString("base64")}`; } catch { /**/ }

      // Stamp
      let stampSrc = "";
      if (row.doctor_stamp) {
        try {
          const sp = row.doctor_stamp as string;
          if (sp.startsWith("/uploads/")) {
            const lf = path.join(process.cwd(), sp.slice(1));
            if (fs.existsSync(lf)) { const mime = lf.endsWith(".png") ? "image/png" : "image/jpeg"; stampSrc = `data:${mime};base64,${fs.readFileSync(lf).toString("base64")}`; }
          }
        } catch { /**/ }
      }

      const rxYear = new Date(row.created_at).getFullYear();
      const rxNo = `IMP-${rxYear}-${String(id).padStart(4, "0")}`;
      const rxDate = new Date(row.created_at);
      const pad = (n: number) => String(n).padStart(2, "0");
      const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
      const rxDateStr = `${pad(rxDate.getDate())} ${months[rxDate.getMonth()]} ${rxDate.getFullYear()}`;
      const h = rxDate.getHours(), m = rxDate.getMinutes();
      const rxTimeStr = `${pad(h > 12 ? h - 12 : h || 12)}:${pad(m)} ${h >= 12 ? "PM" : "AM"}`;

      const doctorName = safe(row.doctor_name || "—");
      const specialty = safe(row.doctor_specialty || "Consultant");
      let quals = "";
      try { const q = JSON.parse(row.doctor_qualifications || "[]"); quals = Array.isArray(q) ? q.join(", ") : ""; } catch { quals = row.doctor_qualifications || ""; }
      const regNo = safe(row.doctor_reg_no || "");
      const consultShort = safe(row.consultation_type || "Tele-Consultation");

      const vitals = parseJson(row.vitals);
      const comorbData = parseJson(row.comorbidities);
      const medsData: any[] = parseJson(row.medications) ?? [];
      const invData = parseJson(row.investigations_advised);
      const therapyData = parseJson(row.therapy_advised);

      const vitalsLabels: Record<string,string> = { height:"Height", weight:"Weight", temperature:"Temp.", pulse:"Pulse", spo2:"SpO2", bp:"B.P." };
      const vitalsHtml = vitals ? ["height","weight","temperature","pulse","spo2","bp"].filter(k => vitals[k]).map(k => `<div class="vital-chip"><span class="vk">${vitalsLabels[k]}</span><span class="vv">${safe(vitals[k])}</span></div>`).join("") : "";

      const medsRows = medsData.length > 0
        ? medsData.map((med: any, i: number) => `<tr class="${i%2===1?"alt":""}"><td class="med-name">${safe(med.name||"—")}</td><td>${safe(med.strength||"—")}</td><td>${safe(med.dose||"—")}</td><td>${safe(med.frequency||"—")}</td><td>${safe(med.duration||"—")}</td><td>${safe(med.instructions||"—")}</td></tr>`).join("")
        : `<tr><td colspan="6" class="no-data">No medications recorded</td></tr>`;

      const joinList = (d: any) => d ? [...(d.selected||[]).filter((s:string)=>s!=="Other"), d.other].filter(Boolean).join(", ") || "—" : null;

      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>Prescription ${rxNo}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;color-adjust:exact!important;}
body{font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;font-size:10px;color:#1a1a1a;background:#525659;}
#doc-wrap{width:794px;transform-origin:top left;margin:0 auto;}
.page{width:794px;background:#fff;box-shadow:0 6px 32px rgba(0,0,0,.45);border-radius:2px;}
.top-bar{height:3px;background-color:#1a1a1a!important;width:100%;}
.hdr{display:flex;justify-content:center;align-items:center;padding:20px 36px 16px;}
.logo-img{width:80px;height:auto;display:block;}.logo-fallback{font-size:17px;font-weight:bold;color:#1a1a1a;letter-spacing:1px;line-height:1.2;}
.hdr-divider{height:1px;background-color:#ccc!important;margin:0 36px;}
.patient-strip{background-color:#f5f5f5!important;padding:14px 36px;border-top:1.5px solid #1a1a1a!important;border-bottom:1.5px solid #1a1a1a!important;}
.strip-inner{display:flex;justify-content:space-between;align-items:flex-start;}
.strip-section-lbl{font-size:7px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a1a1a!important;margin-bottom:8px;}
.patient-cols{display:flex;gap:36px;}.pr{display:flex;margin-bottom:4px;}.pk{width:86px;font-size:9px;color:#666;flex-shrink:0;}.pv{font-size:9px;font-weight:700;color:#1a1a1a;}
.rx-badge-wrap{text-align:right;flex-shrink:0;}.rx-num{font-size:14px;font-weight:bold;color:#1a1a1a!important;line-height:1.2;}
.rx-date-line{font-size:9.5px;color:#444;margin-top:4px;font-weight:600;}.rx-time-line{font-size:8.5px;color:#777;margin-top:2px;}
.body{padding:14px 36px 4px;}
.sec-hdr{display:flex;align-items:center;gap:8px;margin:16px 0 8px;}
.sec-title{font-size:7.5px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a1a1a!important;white-space:nowrap;}
.sec-line{flex:1;height:1px;background-color:#ccc!important;}.sec-body{font-size:10px;line-height:1.7;color:#333;margin-bottom:4px;}.sec-lbl{font-weight:700;color:#1a1a1a;}
.vitals-grid{display:flex;flex-wrap:wrap;gap:6px 16px;}
.vital-chip{display:flex;align-items:center;gap:6px;border:1px solid #bbb!important;border-radius:5px;padding:4px 10px;background-color:#fff!important;}
.vk{font-size:8.5px;color:#777;min-width:46px;}.vv{font-size:9.5px;font-weight:700;color:#1a1a1a;}
.two-col{display:flex;gap:28px;}.col{flex:1;}
.rx-sym{font-size:28px;font-style:italic;font-family:Georgia,serif;color:#1a1a1a!important;line-height:1;margin:16px 0 8px;}
table.mt{width:100%;border-collapse:collapse;font-size:9px;margin-top:0;border:1px solid #ccc!important;}
table.mt thead tr{background-color:#1a1a1a!important;}
table.mt th{font-size:8px;font-weight:bold;text-transform:uppercase;letter-spacing:.6px;padding:8px 9px;color:#fff!important;text-align:left;background-color:#1a1a1a!important;}
table.mt td{padding:7px 9px;border-bottom:1px solid #eee!important;vertical-align:top;}
table.mt tr.alt td{background-color:#f9f9f9!important;}.med-name{font-weight:700;color:#1a1a1a;}.no-data{text-align:center;color:#bbb;padding:16px 0!important;}
.footer-bar{height:3px;background-color:#1a1a1a!important;margin-top:22px;}
.footer{padding:16px 36px 10px;display:flex;justify-content:flex-end;}
.sig-box{text-align:center;min-width:185px;}
.sig-img{max-width:155px;height:68px;object-fit:contain;display:block;margin:0 auto 6px;}
.sig-underline{border-top:1.5px solid #1a1a1a!important;padding-top:6px;margin-top:2px;}
.sig-name{font-size:11.5px;font-weight:bold;color:#1a1a1a;}.sig-qual{font-size:8.5px;color:#555;margin-top:3px;line-height:1.6;}.sig-reg{font-size:8px;color:#888;margin-top:3px;}
.disclaimer{padding:10px 36px;border-top:1px solid #ddd!important;}
.disc-title{font-size:7.5px;font-weight:bold;color:#1a1a1a!important;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;}
.disc-body{font-size:7.5px;color:#888;line-height:1.75;}
.co-foot{text-align:center;padding:8px 36px 16px;border-top:1px solid #ddd!important;}
.co-name{font-size:10px;font-weight:bold;color:#1a1a1a!important;}.co-sub{font-size:8px;color:#aaa;margin-top:3px;}
@media print{html,body{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;background:#fff!important;}
@page{margin:10mm;size:A4;}
#doc-wrap{width:100%!important;transform:none!important;margin:0!important;}
.page{box-shadow:none!important;}}
</style>
<script>(function(){function fit(){var w=document.getElementById('doc-wrap');if(!w)return;var vw=window.innerWidth;var s=Math.min(1,(vw-32)/794);w.style.transform='scale('+s+')';w.style.marginLeft=Math.round((vw-794*s)/2)+'px';document.body.style.minHeight=Math.round(794*(w.scrollHeight/794)*s+40)+'px';w.style.marginTop='20px';w.style.marginBottom='20px';}window.addEventListener('DOMContentLoaded',fit);window.addEventListener('load',fit);window.addEventListener('resize',fit);})();</script>
</head><body>
<div id="doc-wrap"><div class="page">
<div class="top-bar"></div>
<div class="hdr">${logoSrc?`<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>`:`<div class="logo-fallback">IMPERFECTLY</div>`}</div>
<div class="hdr-divider"></div>
<div class="patient-strip"><div class="strip-inner">
  <div>
    <div class="strip-section-lbl">Patient &amp; Consultation Details</div>
    <div class="patient-cols">
      <div class="patient-col">
        <div class="pr"><span class="pk">Patient Name</span><span class="pv">${safe(row.patient_name||"—")}</span></div>
        <div class="pr"><span class="pk">Age</span><span class="pv">${row.patient_age?row.patient_age+" yrs":"—"}</span></div>
        <div class="pr"><span class="pk">Gender</span><span class="pv">${safe(row.patient_gender||"—")}</span></div>
      </div>
      <div class="patient-col">
        <div class="pr"><span class="pk">Prescriber</span><span class="pv">${doctorName}</span></div>
        <div class="pr"><span class="pk">Speciality</span><span class="pv">${specialty}</span></div>
        <div class="pr"><span class="pk">Consultation</span><span class="pv">${consultShort}</span></div>
      </div>
    </div>
  </div>
  <div class="rx-badge-wrap"><div class="rx-num">${rxNo}</div><div class="rx-date-line">${rxDateStr}</div><div class="rx-time-line">${rxTimeStr}</div></div>
</div></div>
<div class="body">
  ${vitalsHtml?`<div class="sec-hdr"><div class="sec-title">Vitals</div><div class="sec-line"></div></div><div class="vitals-grid">${vitalsHtml}</div>`:""}
  ${row.chief_complaint?`<div class="sec-hdr"><div class="sec-title">Chief Complaint</div><div class="sec-line"></div></div><div class="sec-body">${safe(row.chief_complaint)}</div>`:""}
  ${(comorbData||row.past_treatment_history||row.provisional_diagnosis)?`
  <div class="sec-hdr"><div class="sec-title">Clinical Assessment</div><div class="sec-line"></div></div>
  <div class="two-col">
    <div class="col">
      ${comorbData?`<div class="sec-body"><span class="sec-lbl">Physical Comorbidities:</span> ${joinList(comorbData)||"—"}</div>`:""}
      ${row.past_treatment_history?`<div class="sec-body" style="margin-top:5px"><span class="sec-lbl">Past Treatment History:</span> ${safe(row.past_treatment_history)}</div>`:""}
    </div>
    <div class="col">${row.provisional_diagnosis?`<div class="sec-body"><span class="sec-lbl">Provisional Diagnosis:</span> ${safe(row.provisional_diagnosis)}</div>`:""}</div>
  </div>`:""}
  <div class="rx-sym">&#x211E;</div>
  <table class="mt"><thead><tr><th>Medicine</th><th>Strength</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${medsRows}</tbody></table>
  ${(invData||therapyData)?`
  <div class="sec-hdr" style="margin-top:16px"><div class="sec-title">Advice &amp; Investigations</div><div class="sec-line"></div></div>
  <div class="two-col">
    ${invData?`<div class="col"><div class="sec-body"><span class="sec-lbl">Investigations Advised:</span> ${joinList(invData)}</div></div>`:"<div class='col'></div>"}
    ${therapyData?`<div class="col"><div class="sec-body"><span class="sec-lbl">Therapy Advised:</span> ${joinList(therapyData)}</div></div>`:"<div class='col'></div>"}
  </div>`:""}
  ${row.next_follow_up?`<div class="sec-hdr" style="margin-top:16px"><div class="sec-title">Follow-Up</div><div class="sec-line"></div></div><div class="sec-body">Next follow-up: <strong>${safe(row.next_follow_up)}</strong></div>`:""}
</div>
<div class="footer-bar"></div>
<div class="footer"><div class="sig-box">
  ${stampSrc?`<img src="${stampSrc}" class="sig-img" alt="Signature"/>`:`<div style="height:64px;"></div>`}
  <div class="sig-underline">
    <div class="sig-name">${doctorName}</div>
    ${quals?`<div class="sig-qual">${safe(quals)}</div>`:""}
    <div class="sig-qual">${specialty}</div>
    ${regNo?`<div class="sig-reg">Reg. No.: ${regNo}</div>`:""}
  </div>
</div></div>
<div class="disclaimer">
  <div class="disc-title">Important Notice — Not Valid for Medico-Legal Cases (Identity Not Verified)</div>
  <div class="disc-body">Psycho education has been provided regarding the nature of the illness and its outcome. The patient has been counselled on possible side effects of medicines and necessary precautions. Attendants are advised to closely observe the patient at all times and not leave them alone due to the risk of self-harm or aggression. Medicines are prescribed only for the mentioned period or until the next visit, whichever is earlier, and should be kept away from the patient and given under proper supervision. In case of any side effects, deterioration or adverse reactions, the patient should be taken to the nearest hospital immediately. Kindly inform your doctor if pregnant, breastfeeding or having any known illness or allergies. Do not drive or operate heavy machinery.</div>
</div>
<div class="co-foot">
  <div class="co-name">Imperfectly Tech Pvt. Ltd.</div>
  <div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div>
</div>
</div></div>
</body></html>`;

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(html);
    } catch (error: any) {
      res.status(500).send("Error generating prescription: " + error.message);
    }
  });

  // Inline viewer — streams file through the server so private cloud objects are accessible.
  app.get("/api/worksheets/:id/view", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ws = await storage.getWorksheetById(id);
      if (!ws) return res.status(404).json({ error: "Worksheet not found" });
      res.set("Content-Type", ws.fileType || "application/octet-stream");
      res.set("Content-Disposition", `inline; filename="${ws.fileName}"`);
      const { stream: wsStream, contentType: wsCT } = await streamPrivateObject(ws.fileUrl);
      if (wsCT && !ws.fileType) res.set("Content-Type", wsCT);
      wsStream.on("error", (streamErr: Error) => {
        console.error("[worksheets] view stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      wsStream.pipe(res);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/worksheets/:id/download", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ws = await storage.getWorksheetById(id);
      if (!ws) return res.status(404).json({ error: "Worksheet not found" });
      res.set("Content-Type", ws.fileType);
      res.set("Content-Disposition", `attachment; filename="${ws.fileName}"`);
      const { stream: wsStream, contentType: wsCT } = await streamPrivateObject(ws.fileUrl);
      if (wsCT && !ws.fileType) res.set("Content-Type", wsCT);
      wsStream.on("error", (streamErr: Error) => {
        console.error("[worksheets] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      wsStream.pipe(res);
    } catch (error: any) {
      const msg: string = error?.message ?? String(error);
      const code: string = error?.code ?? error?.name ?? "";
      const isNotFound = code === "ENOENT" || code === "NoSuchKey" || msg.includes("not found") || msg.includes("NoSuchKey");
      res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : msg });
    }
  });

  app.post("/api/admin/worksheets", adminAuth, async (req: Request, res: Response) => {
    try {
      const { title, description, fileName, fileType, fileData } = req.body;
      if (!title || !fileName || !fileType || !fileData) {
        return res.status(400).json({ error: "title, fileName, fileType, fileData are required" });
      }
      const rawBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
      const fileBuffer = Buffer.from(rawBase64, "base64");
      if (fileBuffer.length > 25 * 1024 * 1024) {
        return res.status(400).json({ error: "File too large (max 25 MB)" });
      }
      const allowed = ["application/pdf", "image/png", "image/jpeg", "image/jpg", "image/x-png"];
      if (!allowed.includes(fileType)) {
        return res.status(400).json({ error: "Only PDF, PNG and JPEG are allowed" });
      }
      const normalizedType = fileType === "image/x-png" ? "image/png" : fileType;
      const extMap: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/x-png": "png" };
      const ext = extMap[fileType] ?? "bin";
      const diskName = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const fileUrl = await uploadPublicSubdirFile("worksheets", diskName, fileBuffer, normalizedType);
      const ws = await storage.createWorksheet({ title, description: description || "", fileName, fileType: normalizedType, fileUrl });
      res.status(201).json({ id: ws.id, title: ws.title, description: ws.description, fileName: ws.fileName, fileType: ws.fileType, fileUrl: ws.fileUrl, createdAt: ws.createdAt });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.delete("/api/admin/worksheets/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ws = await storage.getWorksheetById(id);
      if (ws) {
        try {
          if (ws.fileUrl.startsWith("s3:")) {
            await deleteObject(ws.fileUrl.slice(3));
          } else if (ws.fileUrl.startsWith("http://") || ws.fileUrl.startsWith("https://")) {
            // Public cloud URL — extract the S3 key by finding uploads/worksheets/ segment
            const match = ws.fileUrl.match(/uploads\/worksheets\/[^?#]+/);
            if (match) await deleteObject(match[0]);
          } else {
            const resolved = await resolveDownloadUrl(ws.fileUrl);
            if (resolved.kind === "local" && fs.existsSync(resolved.diskPath)) {
              fs.unlinkSync(resolved.diskPath);
            }
          }
        } catch { /* best-effort */ }
      }
      await storage.deleteWorksheet(id);
      res.status(204).send();
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Expert: share a worksheet with one or more of their private patients
  app.post("/api/expert/worksheets/:id/share", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const worksheetId = parseInt(req.params.id, 10);
      if (isNaN(worksheetId)) return res.status(400).json({ error: "Invalid worksheet id" });
      const { privatePatientIds } = req.body as { privatePatientIds?: number[] };
      if (!Array.isArray(privatePatientIds) || privatePatientIds.length === 0) {
        return res.status(400).json({ error: "privatePatientIds must be a non-empty array" });
      }
      const result = await storage.shareWorksheet(worksheetId, doctorId, privatePatientIds);
      res.json({ shared: result.sharedCount, message: `Shared with ${result.sharedCount} patient(s)` });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Patient: get worksheets shared with the logged-in patient
  app.get("/api/patient/worksheets", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const rows = await storage.getSharedWorksheetsByUserId(userId);
      res.json(rows);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // ── Admin: Portal Tools CRUD ──────────────────────────────────────────────
  app.get("/api/admin/portal-tools", adminAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await storage.getAllPortalTools());
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/portal-tools", adminAuth, async (req: Request, res: Response) => {
    try {
      const { name, description, price, currency, audience, category } = req.body || {};
      if (!name  || typeof name !== "string" || !name.trim())  return res.status(400).json({ error: "name is required" });
      if (price === undefined || price === null || isNaN(Number(price))) return res.status(400).json({ error: "price (integer paise) is required" });
      const validAudiences = ["patients", "experts", "both"];
      const aud = audience || "both";
      if (!validAudiences.includes(aud)) return res.status(400).json({ error: `audience must be one of: ${validAudiences.join(", ")}` });
      const rawContentUrl = req.body.contentUrl?.trim() || null;
      if (rawContentUrl) {
        try { const u = new URL(rawContentUrl); if (!["http:", "https:"].includes(u.protocol)) throw new Error(); }
        catch { return res.status(400).json({ error: "contentUrl must be a valid http or https URL" }); }
      }
      const tool = await storage.createPortalTool({
        name: name.trim(),
        description: (description || "").trim(),
        price: Math.round(Number(price)),
        currency: (currency || "INR").trim().toUpperCase(),
        audience: aud,
        category: category?.trim() || null,
        contentUrl: rawContentUrl,
      });
      res.status(201).json(tool);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.patch("/api/admin/portal-tools/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const { name, description, price, currency, audience, category, isActive } = req.body || {};
      const updates: Record<string, any> = {};
      if (name       !== undefined) updates.name        = String(name).trim();
      if (description!== undefined) updates.description = String(description).trim();
      if (price      !== undefined) {
        const parsedPrice = Math.round(Number(price));
        if (isNaN(parsedPrice)) return res.status(400).json({ error: "price must be a valid integer (paise)" });
        updates.price = parsedPrice;
      }
      if (currency   !== undefined) updates.currency    = String(currency).trim().toUpperCase();
      if (audience   !== undefined) {
        const validAudiences = ["patients", "experts", "both"];
        const aud = String(audience);
        if (!validAudiences.includes(aud)) return res.status(400).json({ error: `audience must be one of: ${validAudiences.join(", ")}` });
        updates.audience = aud;
      }
      if (category   !== undefined) updates.category    = category ? String(category).trim() : null;
      if (isActive   !== undefined) updates.isActive    = Boolean(isActive);
      if ("contentUrl" in req.body) {
        const rawCU = req.body.contentUrl ? String(req.body.contentUrl).trim() : null;
        if (rawCU) {
          try { const u = new URL(rawCU); if (!["http:", "https:"].includes(u.protocol)) throw new Error(); }
          catch { return res.status(400).json({ error: "contentUrl must be a valid http or https URL" }); }
        }
        updates.contentUrl = rawCU;
      }
      const tool = await storage.updatePortalTool(id, updates);
      if (!tool) return res.status(404).json({ error: "Tool not found" });
      res.json(tool);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/admin/portal-tools/:id", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      await storage.deletePortalTool(id);
      res.status(204).send();
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // ── Admin: Portal Tool Purchases (list + refund) ──────────────────────────
  app.get("/api/admin/portal-tools/purchases", adminAuth, async (req: Request, res: Response) => {
    try {
      const rawLimit = parseInt(String(req.query.limit ?? "200"));
      const rawOffset = parseInt(String(req.query.offset ?? "0"));
      const limit = isNaN(rawLimit) || rawLimit < 1 ? 200 : Math.min(rawLimit, 500);
      const offset = isNaN(rawOffset) || rawOffset < 0 ? 0 : rawOffset;
      const purchases = await storage.getAllPortalToolPurchases({ limit, offset });
      res.json(purchases);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/admin/portal-tools/purchases/:id/refund", adminAuth, async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid purchase id" });
      const result = await storage.refundPortalToolPurchase(id);
      notifyPortalToolRefund({
        buyerUserId: result.buyerUserId,
        toolName: result.toolName,
        amountRefunded: result.amountRefunded,
        newBalance: result.newBalance,
      });
      res.json({ success: true, newBalance: result.newBalance });
    } catch (error: any) {
      if (error.message === "Purchase not found") return res.status(404).json({ error: error.message });
      if (error.message === "Purchase has already been refunded") return res.status(409).json({ error: error.message });
      res.status(500).json({ error: error.message });
    }
  });

  // ── Bridge: wallet balance (portal → app) ─────────────────────────────────
  //
  // Called by the portal to show the user's current app wallet balance in
  // the store header / nav chip. Authenticated via X-Bridge-Secret.
  // X-User-Email identifies whose balance to return.
  app.get("/api/bridge/wallet-balance", async (req: Request, res: Response) => {
    try {
      const secret = req.headers["x-bridge-secret"];
      if (!PORTAL_BRIDGE_SECRET || secret !== PORTAL_BRIDGE_SECRET) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const userEmail = req.headers["x-user-email"];
      if (!userEmail || typeof userEmail !== "string") {
        return res.status(400).json({ error: "X-User-Email header is required" });
      }
      // Support both patients (users table) and experts (doctors table)
      const user = await storage.getUserByEmail(userEmail.trim().toLowerCase());
      const doctor = !user ? await storage.getDoctorByEmail(userEmail.trim().toLowerCase()) : null;
      let userId: string | null = null;
      if (user) {
        userId = user.id;
      } else if (doctor?.userId) {
        userId = doctor.userId;
      }
      if (!userId) {
        return res.status(404).json({ error: "User not found" });
      }
      const wallet = await storage.getOrCreateWallet(userId);
      return res.json({ balance: wallet.balance, currency: "INR" });
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // ── Bridge: list active portal tools (portal → app) ───────────────────────
  //
  // Returns tools filtered by the user's role (patient/expert/both).
  // Role is inferred from X-User-Email: expert table match → "expert",
  // user table match → "patient", dual-role → "expert" takes precedence.
  app.get("/api/bridge/portal-tools", async (req: Request, res: Response) => {
    try {
      const secret = req.headers["x-bridge-secret"];
      if (!PORTAL_BRIDGE_SECRET || secret !== PORTAL_BRIDGE_SECRET) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const userEmail = req.headers["x-user-email"];
      if (!userEmail || typeof userEmail !== "string") {
        return res.status(400).json({ error: "X-User-Email header is required" });
      }
      const normalizedEmail = userEmail.trim().toLowerCase();
      // Determine role for audience filtering
      let role: "patient" | "expert" = "patient";
      const doctor = await storage.getDoctorByEmail(normalizedEmail);
      if (doctor) role = "expert";
      const tools = await storage.getActivePortalTools(role);
      return res.json(tools);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // ── Bridge: purchase a portal tool (portal → app) ─────────────────────────
  //
  // Atomically deducts the buyer's app wallet and records the purchase.
  // Idempotent via idempotencyKey — a duplicate key returns the existing
  // purchase record without re-charging.
  //
  // Body: { userEmail, toolId, forPatientEmail?, idempotencyKey }
  // Returns: { success, newBalance, purchaseId }
  app.post("/api/bridge/portal-tools/purchase", async (req: Request, res: Response) => {
    try {
      const secret = req.headers["x-bridge-secret"];
      if (!PORTAL_BRIDGE_SECRET || secret !== PORTAL_BRIDGE_SECRET) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const { userEmail, toolId, forPatientEmail, idempotencyKey } = req.body || {};
      if (!userEmail || typeof userEmail !== "string") {
        return res.status(400).json({ error: "userEmail is required" });
      }
      if (!toolId || isNaN(Number(toolId))) {
        return res.status(400).json({ error: "toolId is required" });
      }
      if (!idempotencyKey || typeof idempotencyKey !== "string") {
        return res.status(400).json({ error: "idempotencyKey is required" });
      }

      const normalizedEmail = userEmail.trim().toLowerCase();

      // Idempotency check — return existing purchase if key already used
      const existingPurchase = await storage.getPortalToolPurchaseByIdempotencyKey(idempotencyKey);
      if (existingPurchase) {
        const wallet = await storage.getOrCreateWallet(existingPurchase.buyerUserId);
        return res.json({
          success: true,
          newBalance: wallet.balance,
          purchaseId: existingPurchase.id,
          idempotent: true,
        });
      }

      // Resolve buyer identity — look up BOTH tables independently so that experts
      // who also have a linked users row are still correctly identified as experts.
      const [user, doctor] = await Promise.all([
        storage.getUserByEmail(normalizedEmail),
        storage.getDoctorByEmail(normalizedEmail),
      ]);

      // Role: expert takes precedence when a doctors row exists for this email.
      const buyerRole: "expert" | "patient" = doctor ? "expert" : "patient";

      // Wallet deductions always go through the users.id account:
      //   experts have doctor.userId linking to their users row.
      //   patients are identified directly by users.id.
      let buyerUserId: string | null = null;
      if (doctor?.userId) {
        buyerUserId = doctor.userId;
      } else if (user) {
        buyerUserId = user.id;
      }
      if (!buyerUserId) {
        return res.status(404).json({ error: "Buyer user not found" });
      }

      // Validate tool (fetch in parallel with forPatientEmail resolution)
      const [tool, patientUserForEmail] = await Promise.all([
        storage.getPortalTool(Number(toolId)),
        forPatientEmail && typeof forPatientEmail === "string"
          ? storage.getUserByEmail(forPatientEmail.trim().toLowerCase())
          : Promise.resolve(null),
      ]);
      if (!tool) return res.status(404).json({ error: "Tool not found" });
      if (!tool.isActive) return res.status(400).json({ error: "Tool is not active" });

      // forPatientEmail is an expert-only field (experts buying on behalf of patients)
      let forPatientId: string | null = null;
      if (forPatientEmail && typeof forPatientEmail === "string") {
        if (buyerRole !== "expert") {
          return res.status(403).json({ error: "forPatientEmail is only valid for expert buyers" });
        }
        if (!patientUserForEmail) {
          return res.status(404).json({ error: "forPatientEmail user not found" });
        }
        forPatientId = patientUserForEmail.id;
      }

      // Enforce audience at purchase time (not just at listing)
      if (tool.audience === "patients" && buyerRole !== "patient") {
        return res.status(403).json({ error: "This tool is only available to patients" });
      }
      if (tool.audience === "experts" && buyerRole !== "expert") {
        return res.status(403).json({ error: "This tool is only available to experts" });
      }

      // Attempt atomic purchase (validates balance inside)
      try {
        const result = await storage.purchasePortalTool({
          buyerUserId,
          toolId: tool.id,
          toolName: tool.name,
          price: tool.price,
          forPatientId,
          idempotencyKey,
        });
        return res.json({ success: true, newBalance: result.newBalance, purchaseId: result.purchaseId });
      } catch (purchaseErr: any) {
        if (purchaseErr.message === "Insufficient wallet balance") {
          return res.status(402).json({ error: "Insufficient wallet balance — please top up in the Imperfectly app" });
        }
        // Handle unique-constraint race on idempotency_key
        if (purchaseErr.code === "23505") {
          const race = await storage.getPortalToolPurchaseByIdempotencyKey(idempotencyKey);
          if (race) {
            const wallet = await storage.getOrCreateWallet(buyerUserId);
            return res.json({ success: true, newBalance: wallet.balance, purchaseId: race.id, idempotent: true });
          }
        }
        throw purchaseErr;
      }
    } catch (error: any) {
      console.error("[portal-bridge] purchase error:", error?.message ?? error);
      return res.status(500).json({ error: error.message });
    }
  });

  // ── Bridge: list my purchases (portal → app) ──────────────────────────────
  //
  // Returns all portal tool purchases made by the authenticated user, with
  // the tool's current contentUrl so the portal can render a Download/Open
  // button for each purchased item.
  //
  // Headers: X-Bridge-Secret, X-User-Email
  // Returns: [{ id, toolId, toolName, toolDescription, amountCharged, currency, contentUrl, status, forPatientId, createdAt }]
  //   status: 'completed' | 'refunded'
  app.get("/api/bridge/my-purchases", async (req: Request, res: Response) => {
    try {
      const secret = req.headers["x-bridge-secret"];
      if (!PORTAL_BRIDGE_SECRET || secret !== PORTAL_BRIDGE_SECRET) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const userEmail = req.headers["x-user-email"];
      if (!userEmail || typeof userEmail !== "string") {
        return res.status(400).json({ error: "X-User-Email header is required" });
      }
      const normalizedEmail = userEmail.trim().toLowerCase();
      const [user, doctor] = await Promise.all([
        storage.getUserByEmail(normalizedEmail),
        storage.getDoctorByEmail(normalizedEmail),
      ]);
      let userId: string | null = null;
      if (doctor?.userId) {
        userId = doctor.userId;
      } else if (user) {
        userId = user.id;
      }
      if (!userId) {
        return res.status(404).json({ error: "User not found" });
      }
      const purchases = await storage.getPortalToolPurchases(userId);
      return res.json(purchases);
    } catch (error: any) {
      return res.status(500).json({ error: error.message });
    }
  });

  // Medical Records
  app.get("/api/medical-records/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const records = await storage.getMedicalRecords(req.params.userId);
      res.json(records);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/medical-records/:userId/:id/download", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const rec = await storage.getMedicalRecordById(parseInt(req.params.id));
      if (!rec || rec.userId !== userId) return res.status(404).json({ error: "Not found" });
      const safeFilename = rec.title.replace(/[^a-z0-9._-]/gi, "_");
      res.set("Content-Type", rec.fileType);
      res.set("Content-Disposition", `attachment; filename="${safeFilename}"`);
      const { stream, contentType } = await streamPrivateObject(rec.fileUrl);
      if (contentType && !rec.fileType) res.set("Content-Type", contentType);
      stream.on("error", (streamErr: Error) => {
        console.error("[medical-records] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      stream.pipe(res);
    } catch (error: any) {
      const msg: string = error?.message ?? String(error);
      const code: string = error?.code ?? error?.name ?? "";
      const isNotFound =
        code === "ENOENT" ||
        code === "NoSuchKey" ||
        msg.includes("not found") ||
        msg.includes("NoSuchKey") ||
        msg.includes("ENOENT");
      console.error("[medical-records] download error:", msg);
      if (!res.headersSent) res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : "Could not retrieve file" });
    }
  });

  app.post("/api/medical-records/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const { title, fileType, fileData } = req.body;
      if (!title || !fileType || !fileData) return res.status(400).json({ error: "title, fileType, fileData required" });
      const rawBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
      const fileBuffer = Buffer.from(rawBase64, "base64");
      if (fileBuffer.length > 5 * 1024 * 1024) return res.status(400).json({ error: "File too large (max 5MB)" });
      const extMap: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg" };
      const ext = extMap[fileType] ?? "bin";
      const diskName = `mr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const fileUrl = await uploadPrivateFile(diskName, fileBuffer, fileType);
      const rec = await storage.createMedicalRecord({ userId, title, fileType, fileUrl });
      res.status(201).json(rec);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.put("/api/medical-records/:userId/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const rec = await storage.getMedicalRecordById(parseInt(req.params.id));
      if (!rec || rec.userId !== userId) return res.status(404).json({ error: "Not found" });
      const { title } = req.body;
      if (!title) return res.status(400).json({ error: "title required" });
      const updated = await storage.updateMedicalRecord(parseInt(req.params.id), userId, title);
      res.json(updated);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.delete("/api/medical-records/:userId/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const rec = await storage.getMedicalRecordById(parseInt(req.params.id));
      if (!rec || rec.userId !== userId) return res.status(404).json({ error: "Not found" });
      try {
        if (rec.fileUrl.startsWith("s3:")) {
          await deleteObject(rec.fileUrl.slice(3));
        } else {
          const resolved = await resolveDownloadUrl(rec.fileUrl);
          if (resolved.kind === "local" && fs.existsSync(resolved.diskPath)) {
            fs.unlinkSync(resolved.diskPath);
          }
        }
      } catch { /* best-effort */ }
      await storage.deleteMedicalRecord(parseInt(req.params.id));
      res.status(204).send();
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Emergency Contact
  app.get("/api/emergency-contact/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const ec = await storage.getEmergencyContact(req.params.userId);
      res.json(ec || null);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.put("/api/emergency-contact/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const { name, phone, relation } = req.body;
      if (!name || !phone || !relation) return res.status(400).json({ error: "name, phone, relation required" });
      const ec = await storage.upsertEmergencyContact(userId, { name, phone, relation });
      res.json(ec);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Patient Notes
  app.get("/api/patient-notes/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const notes = await storage.getPatientNotes(req.params.userId);
      res.json(notes);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.post("/api/patient-notes/:userId", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const { content } = req.body;
      if (!content?.trim()) return res.status(400).json({ error: "content required" });
      const note = await storage.createPatientNote(userId, content.trim());
      res.status(201).json(note);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.put("/api/patient-notes/:userId/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const notes = await storage.getPatientNotes(userId);
      const noteId = parseInt(req.params.id);
      const found = notes.find(n => n.id === noteId);
      if (!found) return res.status(404).json({ error: "Not found" });
      if (found.type !== "patient") return res.status(403).json({ error: "Doctor notes are read-only" });
      const { content } = req.body;
      if (!content?.trim()) return res.status(400).json({ error: "content required" });
      const note = await storage.updatePatientNote(noteId, content.trim());
      res.json(note);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.delete("/api/patient-notes/:userId/:id", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const notes = await storage.getPatientNotes(userId);
      const noteId = parseInt(req.params.id);
      const found = notes.find(n => n.id === noteId);
      if (!found) return res.status(404).json({ error: "Not found" });
      if (found.type !== "patient") return res.status(403).json({ error: "Doctor notes are read-only" });
      await storage.deletePatientNote(noteId);
      res.status(204).send();
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // ===== Public Service Catalogue (Categories & Subcategories) =====

  app.get("/api/service-catalogue", async (_req: Request, res: Response) => {
    try {
      const data = await storage.getServiceCatalogueWithSubcategories();
      res.json(data);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/service-categories", async (_req: Request, res: Response) => {
    try {
      const data = await storage.getServiceCatalogueWithSubcategories();
      res.json(data);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/service-categories/:id/subcategories", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const cat = await storage.getServiceCategoryById(id);
      if (!cat || !cat.isActive) return res.status(404).json({ error: "Category not found" });
      const subs = await storage.getSubcategoriesForCategory(id, false);
      res.json(subs);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/service-categories/:id", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const cat = await storage.getServiceCategoryById(id);
      if (!cat || !cat.isActive) return res.status(404).json({ error: "Category not found" });
      const subs = await storage.getSubcategoriesForCategory(id, false);
      res.json({ category: cat, subcategories: subs });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/service-subcategories/:id", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const row = await storage.getServiceSubcategoryWithCategory(id);
      if (!row || !row.subcategory.isActive) return res.status(404).json({ error: "Subcategory not found" });
      res.json(row);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Service & Package Detail
  app.get("/api/services/:id", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const result = await storage.getService(id);
      if (!result) return res.status(404).json({ error: "Service not found" });
      res.json(result);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  app.get("/api/packages/:id", async (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const result = await storage.getPackage(id);
      if (!result) return res.status(404).json({ error: "Package not found" });
      res.json(result);
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // Search
  app.get("/api/search", async (req: Request, res: Response) => {
    try {
      const { q, expertType, city, language, feeMin, feeMax, rating, mode, experience, speciality, pinCode, category, date, qualification } = req.query;
      const feeMinN = feeMin ? parseInt(feeMin as string) : undefined;
      const dateStr = date as string | undefined;
      const validDate = dateStr && !isNaN(new Date(dateStr).getTime()) ? dateStr : undefined;
      const feeMaxN = feeMax ? parseInt(feeMax as string) : undefined;
      const [experts, services, packages] = await Promise.all([
        storage.searchExperts({
          q: q as string | undefined,
          expertType: expertType as string | undefined,
          city: city as string | undefined,
          language: language as string | undefined,
          feeMin: feeMinN,
          feeMax: feeMaxN,
          rating: rating ? parseFloat(rating as string) : undefined,
          mode: mode as string | undefined,
          experience: experience ? parseInt(experience as string) : undefined,
          speciality: speciality as string | undefined,
          pinCode: pinCode as string | undefined,
          date: validDate,
          qualification: qualification as string | undefined,
        }),
        storage.searchServices({ q: q as string | undefined, category: category as string | undefined, mode: mode as string | undefined, feeMin: feeMinN, feeMax: feeMaxN }),
        storage.searchPackages({ q: q as string | undefined, feeMin: feeMinN, feeMax: feeMaxN }),
      ]);
      res.json({ experts, services, packages });
    } catch (error: any) { res.status(500).json({ error: error.message }); }
  });

  // ── Homework Assignments (Expert) ──────────────────────────────────────────
  app.get("/api/expert/private-patients/:patientId/homework", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patientId = parseInt(req.params.patientId, 10);
      if (isNaN(patientId)) return res.status(400).json({ error: "Invalid patient id" });
      const owned = await storage.isPrivatePatientOwnedByDoctor(patientId, doctorId);
      if (!owned) return res.status(403).json({ error: "Access denied" });
      const rows = await storage.getHomeworkByPrivatePatient(patientId, doctorId);
      res.json(rows);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/expert/private-patients/:patientId/homework", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patientId = parseInt(req.params.patientId, 10);
      if (isNaN(patientId)) return res.status(400).json({ error: "Invalid patient id" });
      // Fetch the private patient to get linkedUserId server-side (never trust client-provided value)
      const privatePatient = await storage.getPrivatePatientById(patientId, doctorId);
      if (!privatePatient) return res.status(403).json({ error: "Access denied" });
      const { type, title, description, worksheetId, repetition, quantity, frequency } = req.body;
      if (!type || !["activity", "worksheet"].includes(type)) return res.status(400).json({ error: "type must be 'activity' or 'worksheet'" });
      if (type === "activity" && !String(title ?? "").trim()) return res.status(400).json({ error: "title is required for activity assignments" });
      const parsedWsId = worksheetId ? parseInt(worksheetId, 10) : null;
      if (type === "worksheet") {
        if (!parsedWsId || isNaN(parsedWsId)) return res.status(400).json({ error: "worksheetId is required for worksheet assignments" });
        const ws = await storage.getWorksheetById(parsedWsId);
        if (!ws) return res.status(400).json({ error: "Worksheet not found" });
      }
      const hw = await storage.createHomeworkAssignment({
        expertPrivatePatientId: patientId,
        doctorId,
        linkedUserId: privatePatient.linkedUserId ?? null,
        type,
        title: title ?? null,
        description: description ?? null,
        worksheetId: parsedWsId,
        repetition: repetition != null ? parseInt(repetition, 10) : null,
        quantity: quantity != null ? parseInt(quantity, 10) : null,
        frequency: frequency ?? null,
        allowMultipleSubmissions: req.body.allowMultipleSubmissions === true || req.body.allowMultipleSubmissions === "true",
      });
      res.status(201).json(hw);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.patch("/api/expert/homework/:id", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const hw = await storage.markHomeworkReviewed(id, doctorId);
      if (!hw) return res.status(404).json({ error: "Not found" });
      res.json(hw);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/expert/homework/:id", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });

      // Collect all file URLs to clean up before the cascade delete removes submissions
      const [assignment, submissions] = await Promise.all([
        storage.getHomeworkAssignmentByIdForDoctor(id, doctorId),
        storage.getHomeworkSubmissionsForExpert(id, doctorId),
      ]);

      await storage.deleteHomeworkAssignment(id, doctorId);

      // Best-effort cleanup of uploaded files (public homework uploads and legacy patientFileUrl)
      const fileUrls: string[] = [
        ...(assignment?.patientFileUrl ? [assignment.patientFileUrl] : []),
        ...submissions.map(s => s.fileUrl).filter(Boolean) as string[],
      ];
      for (const fileUrl of fileUrls) {
        try {
          if (fileUrl.startsWith("s3:")) {
            await deleteObject(fileUrl.slice(3));
          } else if (fileUrl.startsWith("http://") || fileUrl.startsWith("https://")) {
            const match = fileUrl.match(/uploads\/homework\/[^?#]+/);
            if (match) await deleteObject(match[0]);
          } else {
            const resolved = await resolveDownloadUrl(fileUrl);
            if (resolved.kind === "local" && fs.existsSync(resolved.diskPath)) {
              fs.unlinkSync(resolved.diskPath);
            }
          }
        } catch { /* best-effort */ }
      }

      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/expert/homework/:id/submissions", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const subs = await storage.getHomeworkSubmissionsForExpert(id, doctorId);
      res.json(subs);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Homework Assignments (Patient) ─────────────────────────────────────────
  app.get("/api/homework", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const rows = await storage.getHomeworkByUser(userId);
      res.json(rows);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  const uploadHomeworkFile = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
      if (allowed.includes(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error(`Unsupported file type: ${file.mimetype}. Allowed: JPEG, PNG, WebP, PDF.`));
      }
    },
  });

  // Trusted MIME → extension map (never derived from client-supplied filename)
  const HW_MIME_EXT: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "application/pdf": "pdf",
  };

  app.patch("/api/homework/:id/submit", userAuth, uploadHomeworkFile.single("file"), async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const response = (req.body.response ?? "").trim();
      if (!response) return res.status(400).json({ error: "response is required" });

      // Fetch existing assignment so we can clean up the old file after a successful write.
      const [existing] = await db.select({ patientFileUrl: homeworkAssignments.patientFileUrl })
        .from(homeworkAssignments)
        .where(and(eq(homeworkAssignments.id, id), eq(homeworkAssignments.linkedUserId, userId)))
        .limit(1);

      let fileUrl: string | null = null;
      let newlyUploadedKey: string | null = null;
      if (req.file) {
        const ext = HW_MIME_EXT[req.file.mimetype];
        if (!ext) return res.status(400).json({ error: "Unsupported file type" });
        const safeId = String(parseInt(String(id), 10));
        const filename = `hw_${safeId}_${Date.now()}.${ext}`;
        fileUrl = await uploadPublicSubdirFile("homework", filename, req.file.buffer, req.file.mimetype);
        newlyUploadedKey = urlToStorageKey(fileUrl);
      }

      const hw = await storage.submitHomework(id, userId, response, fileUrl);
      if (!hw) {
        // Write failed (wrong status or not found) — remove the newly uploaded file to avoid an orphan.
        if (newlyUploadedKey) {
          try { await deleteObjectChecked(newlyUploadedKey); } catch { /* best-effort */ }
        }
        return res.status(404).json({ error: "Assignment not found or not yours" });
      }

      // Write succeeded — now safe to delete the old file.
      const oldFileUrl = existing?.patientFileUrl;
      if (oldFileUrl && fileUrl) {
        try {
          const key = urlToStorageKey(oldFileUrl);
          if (key) await deleteObjectChecked(key);
        } catch { /* best-effort */ }
      }

      res.json(hw);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/homework/:id/submissions", userAuth, uploadHomeworkFile.single("file"), async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const response = (req.body.response ?? "").trim();
      if (!response) return res.status(400).json({ error: "response is required" });

      // Fetch existing assignment to check for an old assignment-level file to clean up after a successful write.
      const [existing] = await db.select({ patientFileUrl: homeworkAssignments.patientFileUrl })
        .from(homeworkAssignments)
        .where(and(eq(homeworkAssignments.id, id), eq(homeworkAssignments.linkedUserId, userId)))
        .limit(1);

      let fileUrl: string | null = null;
      let newlyUploadedKey: string | null = null;
      if (req.file) {
        const ext = HW_MIME_EXT[req.file.mimetype];
        if (!ext) return res.status(400).json({ error: "Unsupported file type" });
        const safeId = String(parseInt(String(id), 10));
        const filename = `hws_${safeId}_${Date.now()}.${ext}`;
        fileUrl = await uploadPublicSubdirFile("homework", filename, req.file.buffer, req.file.mimetype);
        newlyUploadedKey = urlToStorageKey(fileUrl);
      }

      const result = await storage.addHomeworkSubmission(id, userId, response, fileUrl);
      if (!result) {
        // Write failed (not found, not theirs, or multiple submissions not allowed) — remove newly uploaded file.
        if (newlyUploadedKey) {
          try { await deleteObjectChecked(newlyUploadedKey); } catch { /* best-effort */ }
        }
        return res.status(404).json({ error: "Assignment not found, not yours, or multiple submissions not allowed" });
      }

      // Write succeeded — clear and delete any old assignment-level file (best-effort, then clear DB reference).
      const oldFileUrl = existing?.patientFileUrl;
      if (oldFileUrl && fileUrl) {
        try {
          const key = urlToStorageKey(oldFileUrl);
          if (key) await deleteObjectChecked(key);
          // Clear the now-deleted reference so no DB row points to the deleted object.
          await db.update(homeworkAssignments)
            .set({ patientFileUrl: null })
            .where(eq(homeworkAssignments.id, id));
        } catch { /* best-effort */ }
      }

      res.status(201).json(result);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/homework/:id/submissions", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const subs = await storage.getHomeworkSubmissions(id, userId);
      res.json(subs);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── Patient Package Assignments (Expert) ─────────────────────────────────────

  // List active admin packages available for assignment
  app.get("/api/expert/available-packages", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const pkgs = await db.execute(drizzleSql`
        SELECT id, name, description, is_active, visibility FROM admin_packages
        WHERE is_active = true
          AND (
            visibility = 'all'
            OR EXISTS (
              SELECT 1 FROM admin_package_expert_assignments
              WHERE package_id = admin_packages.id AND doctor_id = ${doctorId}
            )
          )
        ORDER BY created_at DESC
      `);
      const result = await Promise.all(pkgs.rows.map(async (pkg: any) => {
        const phases = await db.execute(drizzleSql`
          SELECT id, name, description, price, is_active, sort_order FROM admin_package_phases
          WHERE package_id = ${pkg.id} ORDER BY sort_order
        `);
        const phasesWithSessions = await Promise.all(phases.rows.map(async (ph: any) => {
          const sessions = await db.execute(drizzleSql`
            SELECT st.session_type, st.session_count,
                   COALESCE(sp.completed_count, 0) AS completed_count
            FROM admin_phase_session_types st
            LEFT JOIN patient_session_progress sp
              ON sp.assignment_id = ${a.id} AND sp.phase_id = ${ph.id} AND sp.session_type = st.session_type
            WHERE st.phase_id = ${ph.id}
          `);
          return { ...ph, sessions: sessions.rows };
        }));
        return { ...pkg, phases: phasesWithSessions };
      }));
      res.json(result);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Get all package assignments for a patient (with full phase+session+settings data)
  app.get("/api/expert/private-patients/:id/packages", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patientId = parseInt(req.params.id, 10);
      if (isNaN(patientId)) return res.status(400).json({ error: "Invalid patient id" });
      const patient = await storage.getExpertPrivatePatientById(patientId, doctorId);
      if (!patient) return res.status(403).json({ error: "Access denied" });

      const assignments = await db.execute(drizzleSql`
        SELECT ppa.id, ppa.package_id, ppa.created_at,
               ap.name, ap.description, ap.is_active
        FROM patient_package_assignments ppa
        JOIN admin_packages ap ON ap.id = ppa.package_id
        WHERE ppa.patient_id = ${patientId}
        ORDER BY ppa.created_at DESC
      `);

      const result = await Promise.all(assignments.rows.map(async (a: any) => {
        const phases = await db.execute(drizzleSql`
          SELECT ph.id, ph.name, ph.description, ph.price, ph.is_active, ph.sort_order,
                 COALESCE(ps.is_active, true) as patient_is_active,
                 COALESCE(ps.is_locked, false) as patient_is_locked,
                 ps.id as setting_id
          FROM admin_package_phases ph
          LEFT JOIN patient_package_phase_settings ps ON ps.phase_id = ph.id AND ps.assignment_id = ${a.id}
          WHERE ph.package_id = ${a.package_id}
          ORDER BY ph.sort_order
        `);
        const phasesWithSessions = await Promise.all(phases.rows.map(async (ph: any) => {
          const sessions = await db.execute(drizzleSql`
            SELECT st.session_type, st.session_count,
                   COALESCE(sp.completed_count, 0) AS completed_count
            FROM admin_phase_session_types st
            LEFT JOIN patient_session_progress sp
              ON sp.assignment_id = ${a.id} AND sp.phase_id = ${ph.id} AND sp.session_type = st.session_type
            WHERE st.phase_id = ${ph.id}
          `);
          return { ...ph, sessions: sessions.rows };
        }));
        return { id: a.id, packageId: a.package_id, packageName: a.name, packageDescription: a.description, packageIsActive: a.is_active, createdAt: a.created_at, phases: phasesWithSessions };
      }));

      res.json(result);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Assign a package to a patient
  app.post("/api/expert/private-patients/:id/packages", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patientId = parseInt(req.params.id, 10);
      const { packageId } = req.body;
      if (isNaN(patientId) || !packageId) return res.status(400).json({ error: "Invalid request" });
      const patient = await storage.getExpertPrivatePatientById(patientId, doctorId);
      if (!patient) return res.status(403).json({ error: "Access denied" });

      const existing = await db.execute(drizzleSql`
        SELECT id FROM patient_package_assignments WHERE patient_id = ${patientId} AND package_id = ${packageId}
      `);
      if (existing.rows.length) return res.status(409).json({ error: "Package already assigned to this patient" });

      const assignment = await db.execute(drizzleSql`
        INSERT INTO patient_package_assignments (patient_id, package_id, assigned_by_doctor_id)
        VALUES (${patientId}, ${packageId}, ${doctorId})
        RETURNING id
      `);
      const assignmentId = assignment.rows[0].id;

      const phases = await db.execute(drizzleSql`SELECT id FROM admin_package_phases WHERE package_id = ${packageId}`);
      for (const phase of phases.rows) {
        await db.execute(drizzleSql`
          INSERT INTO patient_package_phase_settings (assignment_id, phase_id, is_active, is_locked)
          VALUES (${assignmentId}, ${phase.id}, true, false)
          ON CONFLICT (assignment_id, phase_id) DO NOTHING
        `);
      }
      res.status(201).json({ id: assignmentId });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Remove a package assignment
  app.delete("/api/expert/private-patients/:id/packages/:assignmentId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patientId = parseInt(req.params.id, 10);
      const assignmentId = parseInt(req.params.assignmentId, 10);
      const patient = await storage.getExpertPrivatePatientById(patientId, doctorId);
      if (!patient) return res.status(403).json({ error: "Access denied" });
      await db.execute(drizzleSql`
        DELETE FROM patient_package_assignments WHERE id = ${assignmentId} AND patient_id = ${patientId}
      `);
      res.status(204).send();
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Update phase active/locked settings for a patient
  app.patch("/api/expert/private-patients/:id/packages/:assignmentId/phases/:phaseId", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const patientId = parseInt(req.params.id, 10);
      const assignmentId = parseInt(req.params.assignmentId, 10);
      const phaseId = parseInt(req.params.phaseId, 10);
      const patient = await storage.getExpertPrivatePatientById(patientId, doctorId);
      if (!patient) return res.status(403).json({ error: "Access denied" });

      const { isActive, isLocked } = req.body;
      const current = await db.execute(drizzleSql`
        SELECT is_active, is_locked FROM patient_package_phase_settings
        WHERE assignment_id = ${assignmentId} AND phase_id = ${phaseId}
      `);
      const cur = current.rows[0] ?? { is_active: true, is_locked: false };
      const newActive = isActive !== undefined ? isActive : cur.is_active;
      const newLocked = isLocked !== undefined ? isLocked : cur.is_locked;

      await db.execute(drizzleSql`
        INSERT INTO patient_package_phase_settings (assignment_id, phase_id, is_active, is_locked)
        VALUES (${assignmentId}, ${phaseId}, ${newActive}, ${newLocked})
        ON CONFLICT (assignment_id, phase_id) DO UPDATE SET is_active = ${newActive}, is_locked = ${newLocked}
      `);
      const [updated] = (await db.execute(drizzleSql`
        SELECT * FROM patient_package_phase_settings WHERE assignment_id = ${assignmentId} AND phase_id = ${phaseId}
      `)).rows;
      res.json(updated);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Patient-side: list only the experts this patient is connected to (appointments, referrals, private patients)
  app.get("/api/patient/my-experts", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;

      // Collect doctor IDs from all relationship sources
      const doctorIdSet = new Set<number>();

      // 1. Appointments
      const appts = await storage.getAppointmentsByUser(userId);
      for (const a of appts) if (a.doctorId) doctorIdSet.add(a.doctorId);

      // 2. Active referrals
      const referrals = await storage.getPatientReferrals(userId);
      for (const r of referrals) if (r.status === "active" && r.doctorId) doctorIdSet.add(r.doctorId);

      // 3. Private patient records
      const privRows = await db.execute(drizzleSql`
        SELECT doctor_id FROM expert_private_patients
        WHERE linked_user_id = ${userId}
      `);
      for (const row of privRows.rows) if (row.doctor_id) doctorIdSet.add(Number(row.doctor_id));

      // 4. Existing DM conversations (expert may have initiated the chat)
      const convRows = await db.execute(drizzleSql`
        SELECT doctor_id FROM dm_conversations
        WHERE patient_user_id = ${userId}
      `);
      for (const row of convRows.rows) if (row.doctor_id) doctorIdSet.add(Number(row.doctor_id));

      if (doctorIdSet.size === 0) return res.json([]);

      const ids = Array.from(doctorIdSet);
      const experts = await db
        .select({
          id: doctorsTable.id,
          name: doctorsTable.name,
          expertType: doctorsTable.expertType,
          photoUrl: doctorsTable.photoUrl,
        })
        .from(doctorsTable)
        .where(and(inArray(doctorsTable.id, ids), eq(doctorsTable.status, "active")))
        .orderBy(doctorsTable.name);

      return res.json(experts);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Patient-side: view own assigned packages
  app.get("/api/patient/packages", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      const patientResult = await db.execute(drizzleSql`
        SELECT epp.id FROM expert_private_patients epp WHERE epp.linked_user_id = ${userId} LIMIT 1
      `);
      if (!patientResult.rows.length) return res.json({ assignments: [], assignedTeam: [] });
      const patientRow = patientResult.rows[0] as any;
      const patientId = patientRow.id;

      // Full care team: primary doctor + active referrals
      const teamRes = await db.execute(drizzleSql`
        SELECT d.id as doctor_id, d.name, d.expert_type as specialization, d.photo_url, 'primary' as role
        FROM expert_private_patients epp JOIN doctors d ON d.id = epp.doctor_id
        WHERE epp.linked_user_id = ${userId} AND epp.doctor_id IS NOT NULL
        UNION ALL
        SELECT d.id as doctor_id, d.name, d.expert_type as specialization, d.photo_url, 'referred' as role
        FROM patient_referrals pr JOIN doctors d ON d.id = pr.doctor_id
        WHERE pr.patient_user_id = ${userId} AND pr.status = 'active'
      `);
      const assignedTeam: any[] = (teamRes as any).rows ?? [];

      const assignments = await db.execute(drizzleSql`
        SELECT ppa.id, ppa.package_id, ppa.created_at,
               ap.name, ap.description, ap.is_active
        FROM patient_package_assignments ppa
        JOIN admin_packages ap ON ap.id = ppa.package_id
        WHERE ppa.patient_id = ${patientId}
        ORDER BY ppa.created_at DESC
      `);

      const result = await Promise.all(assignments.rows.map(async (a: any) => {
        const phases = await db.execute(drizzleSql`
          SELECT ph.id, ph.name, ph.description, ph.price, ph.is_active, ph.sort_order,
                 COALESCE(ps.is_active, true) as patient_is_active,
                 COALESCE(ps.is_locked, false) as patient_is_locked
          FROM admin_package_phases ph
          LEFT JOIN patient_package_phase_settings ps ON ps.phase_id = ph.id AND ps.assignment_id = ${a.id}
          WHERE ph.package_id = ${a.package_id}
          ORDER BY ph.sort_order
        `);
        const phasesWithSessions = await Promise.all(phases.rows.map(async (ph: any) => {
          const sessions = await db.execute(drizzleSql`
            SELECT st.session_type, st.session_count,
                   COALESCE(sp.completed_count, 0) AS completed_count
            FROM admin_phase_session_types st
            LEFT JOIN patient_session_progress sp
              ON sp.assignment_id = ${a.id} AND sp.phase_id = ${ph.id} AND sp.session_type = st.session_type
            WHERE st.phase_id = ${ph.id}
          `);
          return { ...ph, sessions: sessions.rows };
        }));
        return { id: a.id, packageId: a.package_id, packageName: a.name, packageDescription: a.description, packageIsActive: a.is_active, createdAt: a.created_at, phases: phasesWithSessions };
      }));

      res.json({ assignments: result, assignedTeam });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  const adminTemplatePath = path.resolve(process.cwd(), "server", "templates", "admin.html");
  if (fs.existsSync(adminTemplatePath)) {
    app.get("/admin", (_req: Request, res: Response) => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.send(fs.readFileSync(adminTemplatePath, "utf-8"));
    });
  }

  // ── Direct Messaging REST endpoints ──────────────────────────────────────────
  const { dmEmitToRoom, isDmRecipientActiveInRoom } = await import("./dm-emitter");

  // ── Helpers ────────────────────────────────────────────────────────────────

  // Middleware: accept either a patient or expert Bearer token
  function eitherAuth(req: Request, res: Response, next: NextFunction) {
    const authHeader = (req.headers["authorization"] || "") as string;
    const token = authHeader.replace(/^Bearer\s+/i, "");
    const userId = verifyUserToken(token);
    if (userId) { (req as any).userId = userId; return next(); }
    const doctorId = verifyExpertToken(token);
    if (doctorId) { (req as any).doctorId = doctorId; return next(); }
    return res.status(401).json({ error: "Unauthorized" });
  }

  // Check that a patient has a relationship with a doctor
  async function patientHasDoctorRelationship(patientUserId: string, doctorId: number): Promise<boolean> {
    const appts = await storage.getAppointmentsByUser(patientUserId);
    if (appts.some((a: any) => a.doctorId === doctorId)) return true;
    const referrals = await storage.getPatientReferrals(patientUserId);
    if (referrals.some((r: any) => r.doctorId === doctorId && r.status === "active")) return true;
    const privRows = await db.execute(drizzleSql`
      SELECT 1 FROM expert_private_patients
      WHERE doctor_id = ${doctorId} AND linked_user_id = ${patientUserId} LIMIT 1
    `);
    if (privRows.rows.length > 0) return true;
    return false;
  }

  // Check that a doctor has a relationship with a patient user
  async function expertHasPatientRelationship(doctorId: number, patientUserId: string): Promise<boolean> {
    const appts = await storage.getAppointmentsByUser(patientUserId);
    if (appts.some((a: any) => a.doctorId === doctorId)) return true;
    const referrals = await storage.getPatientReferrals(patientUserId);
    if (referrals.some((r: any) => r.doctorId === doctorId && r.status === "active")) return true;
    const privRows = await db.execute(drizzleSql`
      SELECT 1 FROM expert_private_patients
      WHERE doctor_id = ${doctorId} AND linked_user_id = ${patientUserId} LIMIT 1
    `);
    if (privRows.rows.length > 0) return true;
    return false;
  }

  // Shared: verify caller is a participant, return role or null
  async function resolveConvRole(
    req: Request,
    conv: { patientUserId: string; doctorId: number },
  ): Promise<"patient" | "expert" | null> {
    const authHeader = (req.headers["authorization"] || "") as string;
    const token = authHeader.replace(/^Bearer\s+/i, "");
    const uid = verifyUserToken(token);
    if (uid && conv.patientUserId === uid) return "patient";
    const did = verifyExpertToken(token);
    if (did && conv.doctorId === did) return "expert";
    return null;
  }

  // ── POST /api/dm/conversations/start — role-detected conversation start ────
  // Patient calls with { doctorId }; expert calls with { patientUserId }
  app.post("/api/dm/conversations/start", eitherAuth, async (req: Request, res: Response) => {
    try {
      const callerUserId = (req as any).userId as string | undefined;
      const callerDoctorId = (req as any).doctorId as number | undefined;

      if (callerUserId) {
        // Patient flow
        const { doctorId } = req.body || {};
        if (!doctorId) return res.status(400).json({ error: "doctorId required" });
        const hasRel = await patientHasDoctorRelationship(callerUserId, Number(doctorId));
        if (!hasRel) return res.status(403).json({ error: "You can only message experts you have a connection with." });
        const conv = await storage.getOrCreateDmConversation(callerUserId, Number(doctorId));
        return res.json(conv);
      }

      if (callerDoctorId) {
        // Expert flow
        const { patientUserId } = req.body || {};
        if (!patientUserId) return res.status(400).json({ error: "patientUserId required" });
        const hasRel = await expertHasPatientRelationship(callerDoctorId, patientUserId);
        if (!hasRel) return res.status(403).json({ error: "You can only message patients you have a connection with." });
        const conv = await storage.getOrCreateDmConversation(patientUserId, callerDoctorId);
        return res.json(conv);
      }

      return res.status(401).json({ error: "Unauthorized" });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── GET /api/dm/conversations — role-detected conversation list ────────────
  app.get("/api/dm/conversations", eitherAuth, async (req: Request, res: Response) => {
    try {
      const callerUserId = (req as any).userId as string | undefined;
      const callerDoctorId = (req as any).doctorId as number | undefined;
      if (callerUserId) {
        return res.json(await storage.getPatientDmConversations(callerUserId));
      }
      if (callerDoctorId) {
        return res.json(await storage.getExpertDmConversations(callerDoctorId));
      }
      return res.status(401).json({ error: "Unauthorized" });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Keep expert-specific path as an alias for backwards compatibility
  app.get("/api/expert/dm/conversations", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      res.json(await storage.getExpertDmConversations(doctorId));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── POST /api/expert/dm/conversations — expert-initiated conversation ────────
  // Body: { patientUserId: string }
  // Creates (or retrieves) a DM conversation between the expert and a patient they
  // have a relationship with.  Mirrors the expert branch of the generic
  // /api/dm/conversations/start endpoint but uses dedicated expertAuth so the
  // expert token is accepted unambiguously.
  app.post("/api/expert/dm/conversations", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      const { patientUserId } = req.body || {};
      if (!patientUserId) return res.status(400).json({ error: "patientUserId required" });
      const hasRel = await expertHasPatientRelationship(doctorId, String(patientUserId));
      if (!hasRel) return res.status(403).json({ error: "You can only message patients you have a connection with." });
      const conv = await storage.getOrCreateDmConversation(String(patientUserId), doctorId);
      return res.json(conv);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Expert: get unread count badge
  app.get("/api/expert/dm/unread", expertAuth, async (req: Request, res: Response) => {
    try {
      const doctorId = (req as any).doctorId as number;
      res.json({ unread: await storage.getTotalExpertUnreadCount(doctorId) });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Patient: get total unread message count (from experts)
  app.get("/api/dm/unread", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      res.json({ unread: await storage.getPatientTotalUnreadCount(userId) });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Patient: mark all expert messages as read across all conversations
  app.post("/api/dm/read-all", userAuth, async (req: Request, res: Response) => {
    try {
      const userId = (req as any).userId as string;
      await storage.markAllPatientMessagesRead(userId);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── GET /api/dm/conversations/:id/messages — fetch history ────────────────
  app.get("/api/dm/conversations/:id/messages", eitherAuth, async (req: Request, res: Response) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid conversation id" });
      const conv = await storage.getDmConversationById(convId);
      if (!conv) return res.status(404).json({ error: "Conversation not found" });
      const role = await resolveConvRole(req, conv);
      if (!role) return res.status(403).json({ error: "Forbidden" });
      const before = req.query.before ? parseInt(req.query.before as string, 10) : undefined;
      const limit = req.query.limit ? Math.min(parseInt(req.query.limit as string, 10), 100) : 50;
      res.json(await storage.getDmMessages(convId, limit, before));
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── POST /api/dm/conversations/:id/messages — create message via REST ─────
  // Server persists the message, then emits new_message to the Socket.IO room
  // so both participants receive it in real time.
  app.post("/api/dm/conversations/:id/messages", eitherAuth, async (req: Request, res: Response) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid conversation id" });
      const conv = await storage.getDmConversationById(convId);
      if (!conv) return res.status(404).json({ error: "Conversation not found" });
      const role = await resolveConvRole(req, conv);
      if (!role) return res.status(403).json({ error: "Forbidden" });

      const { content, fileUrl, fileName, fileMimeType } = req.body || {};
      if (!content?.trim() && !fileUrl) return res.status(400).json({ error: "content or fileUrl required" });

      const senderId = role === "patient"
        ? ((req as any).userId as string)
        : String((req as any).doctorId as number);

      // Suppress push notification when the recipient already has this
      // conversation open (active socket in the conv room).
      const recipientRole: "patient" | "expert" =
        role === "patient" ? "expert" : "patient";
      const recipientActorId =
        role === "patient" ? String(conv.doctorId) : conv.patientUserId;
      const skipPush = isDmRecipientActiveInRoom(convId, recipientRole, recipientActorId);

      const msg = await createDmMessageAndNotify({
        conversationId: convId,
        senderRole: role,
        senderId,
        content: content?.trim() || null,
        fileUrl: fileUrl || null,
        fileName: fileName || null,
        fileMimeType: fileMimeType || null,
        skipPush,
      });

      // Broadcast to all participants currently in the room
      dmEmitToRoom(`conv:${convId}`, "new_message", msg);

      // Push updated unread count to expert's personal room
      const expertDoctorId = role === "patient" ? conv.doctorId : Number(senderId);
      const unread = await storage.getTotalExpertUnreadCount(expertDoctorId);
      dmEmitToRoom(`expert:${expertDoctorId}`, "unread_count", { unread });

      // Push fresh unread count to the patient's personal room when the
      // sender is an expert, so the patient badge updates instantly.
      if (role === "expert") {
        const patientUnread = await storage.getPatientTotalUnreadCount(conv.patientUserId);
        dmEmitToRoom(`patient:${conv.patientUserId}`, "unread_count", { unread: patientUnread });
      }

      res.status(201).json(msg);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── POST /api/dm/conversations/:id/read — mark messages read ─────────────
  app.post("/api/dm/conversations/:id/read", eitherAuth, async (req: Request, res: Response) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid id" });
      const conv = await storage.getDmConversationById(convId);
      if (!conv) return res.status(404).json({ error: "Not found" });
      const role = await resolveConvRole(req, conv);
      if (!role) return res.status(403).json({ error: "Forbidden" });
      await storage.markDmMessagesRead(convId, role);
      dmEmitToRoom(`conv:${convId}`, "messages_read", { conversationId: convId, role });
      // Refresh expert badge
      const unread = await storage.getTotalExpertUnreadCount(conv.doctorId);
      dmEmitToRoom(`expert:${conv.doctorId}`, "unread_count", { unread });
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // Allowed MIME types and extensions for DM attachments (strict allowlist)
  const DM_ALLOWED_MIMES = new Set([
    // Images
    "image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
    // Documents (non-executable)
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain",
    "text/csv",
  ]);
  const DM_ALLOWED_EXTENSIONS = new Set([
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif",
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".csv",
  ]);

  // ── POST /api/dm/attachment — file upload for chat attachments ────────────
  const dmUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
  app.post("/api/dm/attachment", eitherAuth, dmUpload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file" });

      // Enforce MIME + extension allowlist to prevent stored XSS via active content
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (!DM_ALLOWED_MIMES.has(req.file.mimetype) || !DM_ALLOWED_EXTENSIONS.has(ext)) {
        return res.status(415).json({
          error: "File type not allowed. Accepted: images, PDF, Word, Excel, PowerPoint, plain text.",
        });
      }

      const filename = `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
      const fileUrl = await uploadPublicSubdirFile("dm-attachments", filename, req.file.buffer, req.file.mimetype);
      res.json({ fileUrl, fileName: req.file.originalname, fileMimeType: req.file.mimetype });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  const httpServer = createServer(app);
  return httpServer;
}
