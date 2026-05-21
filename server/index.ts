import express from "express";
import type { Request, Response, NextFunction } from "express";
import { createServer as createHttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import { registerRoutes } from "./routes";
import { setupWellKnown } from "./wellKnown";
import { startReminderCron } from "./email/cron";
import { startSyncDispatcher } from "./sync/dispatcher";
import { startMedicalRecordResecureJob } from "./jobs/resecureMedicalRecords";
import { db } from "./db";
import { sql } from "drizzle-orm";
import * as fs from "fs";
import * as path from "path";
import { uploadPrivateFile, uploadPublicSubdirFile, isCloudEnabled } from "./lib/objectStorage";
import { scheduleAutoMigrationIfNeeded } from "./lib/autoMigrateToCloud";
import { startBackupScheduler } from "./lib/backupScheduler";
import { storage } from "./storage";
import { createHmac } from "crypto";
import { setDmIo, isDmRecipientActiveInRoom } from "./dm-emitter";
import { createDmMessageAndNotify } from "./dm/service";

const _SOCKET_SESSION_SECRET = process.env.SESSION_SECRET || "dev-only-secret-do-not-use-in-prod";
const SOCKET_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function verifyUserToken(token: string): string | null {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(":");
    if (parts.length !== 3) return null;
    const [userId, ts, sig] = parts;
    if (!userId || userId === "e") return null;
    const expected = createHmac("sha256", _SOCKET_SESSION_SECRET).update(`${userId}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > SOCKET_TOKEN_MAX_AGE_MS) return null;
    return userId;
  } catch { return null; }
}

function verifyExpertToken(token: string): number | null {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(":");
    if (parts.length !== 4) return null;
    const [prefix, doctorIdStr, ts, sig] = parts;
    if (prefix !== "e") return null;
    const expected = createHmac("sha256", _SOCKET_SESSION_SECRET).update(`${prefix}:${doctorIdStr}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > SOCKET_TOKEN_MAX_AGE_MS) return null;
    return parseInt(doctorIdStr, 10);
  } catch { return null; }
}

const app = express();
const log = console.log;

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

function setupCors(app: express.Application) {
  app.use((req, res, next) => {
    const origins = new Set<string>();

    if (process.env.REPLIT_DEV_DOMAIN) {
      origins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
    }

    if (process.env.REPLIT_DOMAINS) {
      process.env.REPLIT_DOMAINS.split(",").forEach((d) => {
        origins.add(`https://${d.trim()}`);
      });
    }

    const origin = req.header("origin");

    // Allow localhost origins for Expo web development (any port)
    const isLocalhost =
      origin?.startsWith("http://localhost:") ||
      origin?.startsWith("http://127.0.0.1:");

    if (origin && (origins.has(origin) || isLocalhost)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      );
      res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.header("Access-Control-Allow-Credentials", "true");
    }

    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }

    next();
  });
}

function setupBodyParsing(app: express.Application) {
  app.use(
    express.json({
      limit: "50mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  app.use(express.urlencoded({ extended: false, limit: "50mb" }));
}

function setupRequestLogging(app: express.Application) {
  app.use((req, res, next) => {
    const start = Date.now();
    const path = req.path;
    let capturedJsonResponse: Record<string, unknown> | undefined = undefined;

    const isSensitivePath = /\/download$|\/medical-records\/|\/patient-notes\/|\/emergency-contact\//.test(path);
    const originalResJson = res.json;
    res.json = function (bodyJson, ...args) {
      if (!isSensitivePath) capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };

    res.on("finish", () => {
      if (!path.startsWith("/api")) return;

      const duration = Date.now() - start;

      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    });

    next();
  });
}

function getAppName(): string {
  try {
    const appJsonPath = path.resolve(process.cwd(), "app.json");
    const appJsonContent = fs.readFileSync(appJsonPath, "utf-8");
    const appJson = JSON.parse(appJsonContent);
    return appJson.expo?.name || "App Landing Page";
  } catch {
    return "App Landing Page";
  }
}

function serveExpoManifest(platform: string, res: Response) {
  const manifestPath = path.resolve(
    process.cwd(),
    "static-build",
    platform,
    "manifest.json",
  );

  if (!fs.existsSync(manifestPath)) {
    return res
      .status(404)
      .json({ error: `Manifest not found for platform: ${platform}` });
  }

  res.setHeader("expo-protocol-version", "1");
  res.setHeader("expo-sfv-version", "0");
  res.setHeader("content-type", "application/json");

  const manifest = fs.readFileSync(manifestPath, "utf-8");
  res.send(manifest);
}

function serveLandingPage({
  req,
  res,
  landingPageTemplate,
  appName,
}: {
  req: Request;
  res: Response;
  landingPageTemplate: string;
  appName: string;
}) {
  const forwardedProto = req.header("x-forwarded-proto");
  const protocol = forwardedProto || req.protocol || "https";
  const forwardedHost = req.header("x-forwarded-host");
  const host = forwardedHost || req.get("host");
  const baseUrl = `${protocol}://${host}`;
  const expsUrl = `${host}`;

  log(`baseUrl`, baseUrl);
  log(`expsUrl`, expsUrl);

  const html = landingPageTemplate
    .replace(/BASE_URL_PLACEHOLDER/g, baseUrl)
    .replace(/EXPS_URL_PLACEHOLDER/g, expsUrl)
    .replace(/APP_NAME_PLACEHOLDER/g, appName);

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(200).send(html);
}

function configureExpoAndLanding(app: express.Application) {
  const templatePath = path.resolve(
    process.cwd(),
    "server",
    "templates",
    "landing-page.html",
  );
  const landingPageTemplate = fs.readFileSync(templatePath, "utf-8");
  const appName = getAppName();

  log("Serving static Expo files with dynamic manifest routing");

  const webBuildPath = path.resolve(process.cwd(), "dist");
  const hasWebBuild = fs.existsSync(webBuildPath) && fs.existsSync(path.join(webBuildPath, "index.html"));

  if (hasWebBuild) {
    log("Serving Expo web build from dist/");
  }

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/admin")) {
      return next();
    }

    if (req.path === "/" || req.path === "/manifest") {
      const platform = req.header("expo-platform");
      if (platform && (platform === "ios" || platform === "android")) {
        return serveExpoManifest(platform, res);
      }
    }

    if (hasWebBuild) {
      return next();
    }

    if (req.path === "/") {
      return serveLandingPage({
        req,
        res,
        landingPageTemplate,
        appName,
      });
    }

    next();
  });

  app.use("/assets", express.static(path.resolve(process.cwd(), "assets")));
  app.use("/pdfjs", express.static(path.resolve(process.cwd(), "public/pdfjs"), {
    maxAge: "365d",
    immutable: true,
  }));

  // Force download (Content-Disposition: attachment) for DM document attachments
  // so non-image files like PDFs/Office docs are downloaded rather than rendered
  // in the browser, preventing any risk of active-content execution on the app origin.
  const DM_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"]);
  app.use("/uploads/dm-attachments", (req: Request, res: Response, next: NextFunction) => {
    const ext = path.extname(req.path).toLowerCase();
    const imageExts = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif"]);
    if (!imageExts.has(ext)) {
      res.setHeader("Content-Disposition", `attachment`);
    }
    next();
  });

  app.use("/uploads", express.static(path.resolve(process.cwd(), "uploads")));
  app.use(express.static(path.resolve(process.cwd(), "static-build")));

  if (hasWebBuild) {
    app.use(express.static(webBuildPath));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== "GET" || req.path.startsWith("/api") || req.path.startsWith("/admin")) {
        return next();
      }
      res.sendFile(path.join(webBuildPath, "index.html"));
    });
  }

  log("Expo routing: Checking expo-platform header on / and /manifest");
}

function setupErrorHandler(app: express.Application) {
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const error = err as {
      status?: number;
      statusCode?: number;
      message?: string;
    };

    const status = error.status || error.statusCode || 500;
    const message = error.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });
}

(async () => {
  setupCors(app);
  setupBodyParsing(app);

  // Serve uploaded files (profile photos, stamps, etc.) before ANY other
  // middleware so nothing can intercept /uploads/* requests.
  app.use("/uploads", express.static(path.resolve(process.cwd(), "uploads")));

  setupRequestLogging(app);

  // Apple/Google fetch `/.well-known/...` JSON to verify Universal Links and
  // App Links. Register before the SPA fallback so static handlers don't
  // accidentally serve `index.html` for these paths.
  setupWellKnown(app);

  configureExpoAndLanding(app);

  // ── worksheets: migrate file_data → file_url ─────────────────────────────
  try {
    interface WsBackfillRow { id: number; file_name: string; file_type: string; file_data: string; }
    interface CountRow { cnt: string | number; }

    await db.execute(sql`
      ALTER TABLE worksheets ADD COLUMN IF NOT EXISTS file_url TEXT
    `);

    const wsColCheck = await db.execute(sql`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'worksheets' AND column_name = 'file_data' LIMIT 1
    `);
    if (wsColCheck.rows.length > 0) {
      const pending = await db.execute(sql`
        SELECT id, file_name, file_type, file_data FROM worksheets
        WHERE file_url IS NULL AND file_data IS NOT NULL
      `);
      const rows = pending.rows as WsBackfillRow[];
      let failCount = 0;
      if (rows.length > 0) {
        log(`[migrate] backfilling ${rows.length} worksheets rows to disk`);
        const wsDir = path.join(process.cwd(), "uploads", "worksheets");
        fs.mkdirSync(wsDir, { recursive: true });
        for (const row of rows) {
          try {
            const ext = String(row.file_name ?? "bin").split(".").pop() ?? "bin";
            const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 10);
            const diskName = `ws_migrated_${row.id}.${safeExt}`;
            const raw: string = row.file_data ?? "";
            const rawBase64 = raw.includes(",") ? raw.split(",")[1] : raw;
            const fileBuffer = Buffer.from(rawBase64, "base64");
            const fileUrl = await uploadPublicSubdirFile("worksheets", diskName, fileBuffer, row.file_type ?? "application/octet-stream");
            await db.execute(sql`UPDATE worksheets SET file_url = ${fileUrl} WHERE id = ${row.id}`);
          } catch (rowErr: unknown) {
            failCount++;
            log(`[migrate] failed to migrate worksheet row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
          }
        }
        log("[migrate] worksheets backfill complete");
      }
      if (failCount === 0) {
        const remaining = await db.execute(sql`SELECT COUNT(*) AS cnt FROM worksheets WHERE file_url IS NULL`);
        const cnt = Number((remaining.rows[0] as CountRow).cnt ?? 0);
        if (cnt === 0) {
          await db.execute(sql`ALTER TABLE worksheets DROP COLUMN IF EXISTS file_data`);
          await db.execute(sql`ALTER TABLE worksheets ALTER COLUMN file_url SET NOT NULL`);
          log("[migrate] worksheets.file_data dropped; file_url set NOT NULL");
        } else {
          log(`[migrate] WARNING: ${cnt} worksheet rows still have no file_url — skipping file_data drop`);
        }
      } else {
        log(`[migrate] WARNING: ${failCount} worksheet rows failed backfill — retaining file_data column for retry`);
      }
    }
    log("[migrate] worksheets.file_url ready");
  } catch (e: unknown) {
    log("[migrate] worksheets migration error:", e instanceof Error ? e.message : e);
  }

  // ── medical_records: migrate file_data → file_url ────────────────────────
  try {
    interface MrBackfillRow { id: number; user_id: string; file_type: string; file_data: string; }
    interface CountRow { cnt: string | number; }

    await db.execute(sql`
      ALTER TABLE medical_records ADD COLUMN IF NOT EXISTS file_url TEXT
    `);

    const mrColCheck = await db.execute(sql`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'medical_records' AND column_name = 'file_data' LIMIT 1
    `);
    if (mrColCheck.rows.length > 0) {
      const pending = await db.execute(sql`
        SELECT id, user_id, file_type, file_data FROM medical_records
        WHERE file_url IS NULL AND file_data IS NOT NULL
      `);
      const rows = pending.rows as MrBackfillRow[];
      let failCount = 0;
      if (rows.length > 0) {
        log(`[migrate] backfilling ${rows.length} medical_records rows to private storage`);
        const privateDir = path.join(process.cwd(), "private-docs");
        if (!isCloudEnabled) fs.mkdirSync(privateDir, { recursive: true });
        for (const row of rows) {
          try {
            const extMap: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg" };
            const ext = extMap[row.file_type] ?? "bin";
            const diskName = `mr_migrated_${row.id}.${ext}`;
            const raw: string = row.file_data ?? "";
            const rawBase64 = raw.includes(",") ? raw.split(",")[1] : raw;
            const fileBuffer = Buffer.from(rawBase64, "base64");
            const fileUrl = await uploadPrivateFile(diskName, fileBuffer, row.file_type ?? "application/octet-stream");
            await db.execute(sql`UPDATE medical_records SET file_url = ${fileUrl} WHERE id = ${row.id}`);
          } catch (rowErr: unknown) {
            failCount++;
            log(`[migrate] failed to migrate medical_record row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
          }
        }
        log("[migrate] medical_records backfill complete");
      }
      if (failCount === 0) {
        const remaining = await db.execute(sql`SELECT COUNT(*) AS cnt FROM medical_records WHERE file_url IS NULL`);
        const cnt = Number((remaining.rows[0] as CountRow).cnt ?? 0);
        if (cnt === 0) {
          await db.execute(sql`ALTER TABLE medical_records DROP COLUMN IF EXISTS file_data`);
          await db.execute(sql`ALTER TABLE medical_records ALTER COLUMN file_url SET NOT NULL`);
          log("[migrate] medical_records.file_data dropped; file_url set NOT NULL");
        } else {
          log(`[migrate] WARNING: ${cnt} medical_record rows still have no file_url — skipping file_data drop`);
        }
      } else {
        log(`[migrate] WARNING: ${failCount} medical_record rows failed backfill — retaining file_data column for retry`);
      }
    }

    // Relocate any rows that were inadvertently stored under the public
    // uploads/medical-records/ path to private storage instead.
    interface MrRelocateRow { id: number; file_url: string; file_type: string; }
    const publicMrResult = await db.execute(sql`
      SELECT id, file_url, file_type FROM medical_records
      WHERE file_url LIKE '/uploads/medical-records/%' OR file_url LIKE 'uploads/medical-records/%'
    `);
    const publicMrRows = publicMrResult.rows as MrRelocateRow[];
    if (publicMrRows.length > 0) {
      log(`[migrate] relocating ${publicMrRows.length} medical_records from public to private storage`);
      if (!isCloudEnabled) {
        const privateDir = path.join(process.cwd(), "private-docs");
        fs.mkdirSync(privateDir, { recursive: true });
      }
      for (const row of publicMrRows) {
        try {
          const oldRelative = row.file_url.replace(/^\//, "");
          const oldPath = path.join(process.cwd(), oldRelative);
          const diskName = path.basename(oldPath);
          let newUrl: string;
          if (fs.existsSync(oldPath)) {
            const fileBuffer = fs.readFileSync(oldPath);
            newUrl = await uploadPrivateFile(diskName, fileBuffer, row.file_type ?? "application/octet-stream");
            fs.unlinkSync(oldPath);
          } else {
            log(`[migrate] skipping missing public medical_record file for row ${row.id}: ${oldPath}`);
            continue;
          }
          await db.execute(sql`UPDATE medical_records SET file_url = ${newUrl} WHERE id = ${row.id}`);
        } catch (rowErr: unknown) {
          log(`[migrate] failed to relocate medical_record row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
        }
      }
      log("[migrate] medical_records public→private relocation complete");
    }

    log("[migrate] medical_records.file_url ready");
  } catch (e: unknown) {
    log("[migrate] medical_records migration error:", e instanceof Error ? e.message : e);
  }

  // ── medical_records: re-secure any rows still pointing at public https:// URLs ──
  // Rows migrated from an older version of the app that used uploadPublicFile
  // may still have a raw public bucket/CDN URL in file_url.  The startup
  // migration above only handles /uploads/medical-records/ local paths, so
  // this job covers the cloud-public case.  It runs immediately at startup and
  // then repeats every hour so newly-discovered rows are caught automatically.
  startMedicalRecordResecureJob();

  // ── patient_documents: migrate file_data → file_url ──────────────────────
  // Must run before routes are registered so Drizzle's `file_url` column
  // reference never hits a missing-column error at runtime.
  try {
    interface DocBackfillRow { id: number; doctor_id: number; private_patient_id: number; file_name: string; file_data: string; }
    interface CountRow { cnt: string | number; }
    interface RelocateRow { id: number; file_url: string; }

    // 1. Add file_url column (nullable initially so we can backfill first)
    await db.execute(sql`
      ALTER TABLE patient_documents
        ADD COLUMN IF NOT EXISTS file_url TEXT
    `);

    // 2. Backfill: only if file_data column still exists (idempotent — skipped
    //    on subsequent boots once it has already been dropped).
    const colCheckResult = await db.execute(sql`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'patient_documents' AND column_name = 'file_data'
      LIMIT 1
    `);
    const fileDataExists = colCheckResult.rows.length > 0;

    if (fileDataExists) {
      const pendingResult = await db.execute(sql`
        SELECT id, doctor_id, private_patient_id, file_name, file_data
        FROM patient_documents
        WHERE file_url IS NULL AND file_data IS NOT NULL
      `);
      const pendingRows = pendingResult.rows as DocBackfillRow[];

      let failCount = 0;
      if (pendingRows.length > 0) {
        log(`[migrate] backfilling ${pendingRows.length} patient_documents rows to ${isCloudEnabled ? "cloud storage" : "disk"}`);
        if (!isCloudEnabled) {
          const privateDir = path.join(process.cwd(), "private-docs");
          fs.mkdirSync(privateDir, { recursive: true });
        }

        for (const row of pendingRows) {
          try {
            const ext = String(row.file_name ?? "bin").split(".").pop() ?? "bin";
            const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 10);
            const diskName = `doc_${row.doctor_id}_${row.private_patient_id}_${row.id}.${safeExt}`;
            const raw: string = row.file_data ?? "";
            const rawBase64 = raw.includes(",") ? raw.split(",")[1] : raw;
            const fileBuffer = Buffer.from(rawBase64, "base64");
            const fileUrl = await uploadPrivateFile(diskName, fileBuffer, "application/octet-stream");
            await db.execute(sql`
              UPDATE patient_documents SET file_url = ${fileUrl} WHERE id = ${row.id}
            `);
          } catch (rowErr: unknown) {
            failCount++;
            log(`[migrate] failed to migrate document row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
          }
        }
        log("[migrate] patient_documents backfill complete");
      }

      // 3. Only drop file_data / enforce NOT NULL when every row is successfully migrated.
      //    Skip if any row failed — preserves source data for a retry on next boot.
      if (failCount === 0) {
        const remainingResult = await db.execute(sql`
          SELECT COUNT(*) AS cnt FROM patient_documents WHERE file_url IS NULL
        `);
        const remainingCount = Number((remainingResult.rows[0] as CountRow).cnt ?? 0);
        if (remainingCount === 0) {
          await db.execute(sql`ALTER TABLE patient_documents DROP COLUMN IF EXISTS file_data`);
          await db.execute(sql`ALTER TABLE patient_documents ALTER COLUMN file_url SET NOT NULL`);
          log("[migrate] patient_documents.file_data dropped; file_url set NOT NULL");
        } else {
          log(`[migrate] WARNING: ${remainingCount} rows still have no file_url — skipping file_data drop`);
        }
      } else {
        log(`[migrate] WARNING: ${failCount} rows failed backfill — retaining file_data column for retry`);
      }
    }

    // 4. Relocate any files still under uploads/documents/ (old public path)
    //    to private-docs/ (local) or cloud storage so they are no longer served publicly.
    const publicResult = await db.execute(sql`
      SELECT id, file_url FROM patient_documents
      WHERE file_url LIKE '/uploads/documents/%' OR file_url LIKE 'uploads/documents/%'
    `);
    const publicRows = publicResult.rows as RelocateRow[];
    if (publicRows.length > 0) {
      log(`[migrate] relocating ${publicRows.length} patient_documents files to ${isCloudEnabled ? "cloud storage" : "private-docs/"}`);
      if (!isCloudEnabled) {
        const privateDir = path.join(process.cwd(), "private-docs");
        fs.mkdirSync(privateDir, { recursive: true });
      }
      for (const row of publicRows) {
        try {
          const oldRelative = row.file_url.replace(/^\//, "");
          const oldPath = path.join(process.cwd(), oldRelative);
          const diskName = path.basename(oldPath);
          let newUrl: string;
          if (isCloudEnabled) {
            if (fs.existsSync(oldPath)) {
              const fileBuffer = fs.readFileSync(oldPath);
              newUrl = await uploadPrivateFile(diskName, fileBuffer, "application/octet-stream");
            } else {
              log(`[migrate] skipping missing file for doc row ${row.id}: ${oldPath}`);
              continue;
            }
          } else {
            const privateDir = path.join(process.cwd(), "private-docs");
            const newPath = path.join(privateDir, diskName);
            if (fs.existsSync(oldPath)) fs.renameSync(oldPath, newPath);
            newUrl = `private-docs/${diskName}`;
          }
          await db.execute(sql`UPDATE patient_documents SET file_url = ${newUrl} WHERE id = ${row.id}`);
        } catch (rowErr: unknown) {
          log(`[migrate] failed to relocate doc row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
        }
      }
      log("[migrate] relocation complete");
    }

    log("[migrate] patient_documents.file_url ready");
  } catch (e: unknown) {
    log("[migrate] patient_documents migration error:", e instanceof Error ? e.message : e);
  }

  const server = await registerRoutes(app);

  setupErrorHandler(app);

  // ── Socket.IO real-time DM ────────────────────────────────────────────────
  const allowedOrigins = new Set<string>();
  if (process.env.REPLIT_DEV_DOMAIN) allowedOrigins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
  if (process.env.REPLIT_DOMAINS) {
    process.env.REPLIT_DOMAINS.split(",").forEach(d => allowedOrigins.add(`https://${d.trim()}`));
  }

  const io = new SocketIOServer(server, {
    cors: {
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.has(origin) || origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:")) {
          cb(null, true);
        } else {
          cb(null, true); // allow all in dev — tighten in production if needed
        }
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
    path: "/socket.io",
  });

  // Share io with routes so REST endpoints can emit socket events
  setDmIo(io);

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error("Unauthorized"));
    try {
      const userId = verifyUserToken(token);
      if (userId) {
        (socket as any).role = "patient";
        (socket as any).actorId = userId;
        return next();
      }
    } catch {}
    try {
      const doctorId = verifyExpertToken(token);
      if (doctorId) {
        (socket as any).role = "expert";
        (socket as any).actorId = String(doctorId);
        return next();
      }
    } catch {}
    next(new Error("Unauthorized"));
  });

  // Helper: verify socket caller is a participant of a conversation
  async function assertConvMembership(
    role: "patient" | "expert",
    actorId: string,
    conversationId: number,
  ): Promise<boolean> {
    const conv = await storage.getDmConversationById(conversationId);
    if (!conv) return false;
    if (role === "patient" && conv.patientUserId !== actorId) return false;
    if (role === "expert" && conv.doctorId !== Number(actorId)) return false;
    return true;
  }

  io.on("connection", (socket) => {
    const role = (socket as any).role as "patient" | "expert";
    const actorId = (socket as any).actorId as string;
    log(`[socket] ${role} ${actorId} connected`);

    // Join personal room for unread-count pushes (expert and patient)
    if (role === "expert") socket.join(`expert:${actorId}`);
    if (role === "patient") socket.join(`patient:${actorId}`);

    socket.on("join_conversation", async (conversationId: number) => {
      try {
        const allowed = await assertConvMembership(role, actorId, conversationId);
        if (!allowed) {
          socket.emit("error", { message: "Forbidden: not a participant" });
          return;
        }
        socket.join(`conv:${conversationId}`);
      } catch {}
    });

    socket.on("send_message", async (payload: {
      conversationId: number;
      content?: string;
      fileUrl?: string;
      fileName?: string;
      fileMimeType?: string;
    }) => {
      try {
        const { conversationId, content, fileUrl, fileName, fileMimeType } = payload;
        if (!conversationId || (!content?.trim() && !fileUrl)) return;
        const allowed = await assertConvMembership(role, actorId, conversationId);
        if (!allowed) return;

        const conv = await storage.getDmConversationById(conversationId);
        if (!conv) return;

        // Determine the recipient's role and actorId so we can check whether
        // they already have an active socket inside this conversation room.
        // If they do, skip the push notification — they are already reading.
        const recipientRole: "patient" | "expert" =
          role === "patient" ? "expert" : "patient";
        const recipientActorId =
          role === "patient" ? String(conv.doctorId) : conv.patientUserId;

        const recipientIsActive = isDmRecipientActiveInRoom(
          conversationId,
          recipientRole,
          recipientActorId,
        );

        const msg = await createDmMessageAndNotify({
          conversationId,
          senderRole: role,
          senderId: actorId,
          content: content?.trim() || null,
          fileUrl: fileUrl || null,
          fileName: fileName || null,
          fileMimeType: fileMimeType || null,
          skipPush: recipientIsActive,
        });
        io.to(`conv:${conversationId}`).emit("new_message", msg);

        // Push fresh unread count to the expert's personal room so their
        // badge updates in real time without waiting for the polling interval.
        const expertDoctorId = role === "patient" ? conv.doctorId : Number(actorId);
        const unread = await storage.getTotalExpertUnreadCount(expertDoctorId);
        io.to(`expert:${expertDoctorId}`).emit("unread_count", { unread });

        // Push fresh unread count to the patient's personal room when the
        // sender is an expert, so the patient badge updates instantly.
        if (role === "expert") {
          const patientUnread = await storage.getPatientTotalUnreadCount(conv.patientUserId);
          io.to(`patient:${conv.patientUserId}`).emit("unread_count", { unread: patientUnread });
        }
      } catch (e: any) {
        log("[socket] send_message error:", e.message);
      }
    });

    socket.on("mark_read", async (conversationId: number) => {
      try {
        const allowed = await assertConvMembership(role, actorId, conversationId);
        if (!allowed) return;
        await storage.markDmMessagesRead(conversationId, role);
        socket.to(`conv:${conversationId}`).emit("messages_read", { conversationId, role });

        // Refresh expert's unread badge after patient reads
        const conv = await storage.getDmConversationById(conversationId);
        if (conv) {
          const unread = await storage.getTotalExpertUnreadCount(conv.doctorId);
          io.to(`expert:${conv.doctorId}`).emit("unread_count", { unread });
        }
      } catch {}
    });

    socket.on("disconnect", () => {
      log(`[socket] ${role} ${actorId} disconnected`);
    });
  });

  log("[socket.io] DM server ready");

  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    async () => {
      log(`express server serving on port ${port}`);
      // Bootstrap system_settings key-value table used to persist durable
      // alert state (e.g. sync-stuck alert cooldown) across server restarts.
      // IMPORTANT: must complete before startReminderCron() so the first
      // sync-alert tick can always read/write the table without a race.
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS system_settings (
            key TEXT PRIMARY KEY,
            value JSONB NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        log("[system] system_settings table ready");
      } catch (e: any) {
        log("[system] system_settings table bootstrap error:", e?.message ?? e);
      }
      startReminderCron();

      // Bootstrap outbound_events table if it doesn't exist yet
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS outbound_events (
            id SERIAL PRIMARY KEY,
            event_id TEXT NOT NULL UNIQUE,
            event_type TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            payload JSONB NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            last_attempt_at TIMESTAMP,
            last_error TEXT,
            next_retry_at TIMESTAMP,
            occurred_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        log("[sync] outbound_events table ready");
      } catch (e: any) {
        log("[sync] outbound_events table bootstrap error:", e?.message ?? e);
      }
      // Add linked_user_id column to expert_private_patients for durable authz linkage.
      // Intentionally NO email-based backfill here — the link is only established
      // via the expert-vouched creation path (expert creates patient → system creates
      // a fresh user account for that email → link is set). This avoids linking
      // pre-existing user accounts whose email ownership has not been verified.
      try {
        await db.execute(sql`
          ALTER TABLE expert_private_patients
            ADD COLUMN IF NOT EXISTS linked_user_id VARCHAR
              REFERENCES users(id) ON DELETE SET NULL
        `);
        log("[system] expert_private_patients.linked_user_id ready");
      } catch (e: any) {
        log("[system] expert_private_patients.linked_user_id bootstrap error:", e?.message ?? e);
      }
      // Add MH History extended fields to expert_private_patients
      try {
        await db.execute(sql`
          ALTER TABLE expert_private_patients
            ADD COLUMN IF NOT EXISTS previous_hospitalizations TEXT,
            ADD COLUMN IF NOT EXISTS trauma_history TEXT,
            ADD COLUMN IF NOT EXISTS sleep_patterns TEXT,
            ADD COLUMN IF NOT EXISTS appetite_changes TEXT,
            ADD COLUMN IF NOT EXISTS substance_abuse_history TEXT,
            ADD COLUMN IF NOT EXISTS coping_mechanisms TEXT,
            ADD COLUMN IF NOT EXISTS support_system TEXT,
            ADD COLUMN IF NOT EXISTS current_stressors TEXT,
            ADD COLUMN IF NOT EXISTS treatment_goals TEXT
        `);
        log("[system] expert_private_patients MH History extended fields ready");
      } catch (e: any) {
        log("[system] expert_private_patients MH History extended fields bootstrap error:", e?.message ?? e);
      }
      // Add suicidal_ideation and self_harm_history select fields
      try {
        await db.execute(sql`
          ALTER TABLE expert_private_patients
            ADD COLUMN IF NOT EXISTS suicidal_ideation TEXT,
            ADD COLUMN IF NOT EXISTS self_harm_history TEXT
        `);
        log("[system] expert_private_patients suicidal_ideation/self_harm_history ready");
      } catch (e: any) {
        log("[system] expert_private_patients suicidal/self-harm bootstrap error:", e?.message ?? e);
      }
      // Performance indexes — created once, silently skipped if they exist.
      // doctors(status) speeds up getActiveDoctors (WHERE status = 'active').
      // doctors(created_at DESC) speeds up the ORDER BY on that query.
      // mood_entries(user_id), journal_entries(user_id) speed up patient feeds.
      try {
        await db.execute(sql`
          CREATE INDEX IF NOT EXISTS idx_doctors_status       ON doctors (status);
          CREATE INDEX IF NOT EXISTS idx_doctors_created_at   ON doctors (created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_mood_user            ON mood_entries (user_id);
          CREATE INDEX IF NOT EXISTS idx_journal_user         ON journal_entries (user_id);
          CREATE INDEX IF NOT EXISTS idx_appointments_user    ON appointments (user_id);
          CREATE INDEX IF NOT EXISTS idx_appointments_doctor  ON appointments (doctor_id);
        `);
        log("[system] performance indexes ready");
      } catch (e: any) {
        log("[system] performance index bootstrap error:", e?.message ?? e);
      }

      // Appointment notes — structured expert-only session notes
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS appointment_notes (
            id SERIAL PRIMARY KEY,
            appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
            doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            session_date TEXT,
            session_time TEXT,
            concern_targeted TEXT,
            subjective_account TEXT,
            objective_account TEXT,
            intervention_utilised TEXT,
            homework TEXT,
            next_appointment_date TEXT,
            next_appointment_time TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
          )
        `);
        log("[system] appointment_notes table ready");
      } catch (e: any) {
        log("[system] appointment_notes bootstrap error:", e?.message ?? e);
      }

      // Manual Session Notes table
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS manual_session_notes (
            id SERIAL PRIMARY KEY,
            doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            expert_private_patient_id INTEGER NOT NULL REFERENCES expert_private_patients(id) ON DELETE CASCADE,
            session_date TEXT,
            session_time TEXT,
            concern_targeted TEXT,
            subjective_account TEXT,
            objective_account TEXT,
            intervention_utilised TEXT,
            homework TEXT,
            next_appointment_date TEXT,
            next_appointment_time TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
          )
        `);
        log("[system] manual_session_notes table ready");
      } catch (e: any) {
        log("[system] manual_session_notes bootstrap error:", e?.message ?? e);
      }

      // Admin Package Management tables
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS admin_packages (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS admin_package_phases (
            id SERIAL PRIMARY KEY,
            package_id INTEGER NOT NULL REFERENCES admin_packages(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            description TEXT,
            price INTEGER NOT NULL DEFAULT 0,
            is_active BOOLEAN DEFAULT TRUE,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS admin_phase_session_types (
            id SERIAL PRIMARY KEY,
            phase_id INTEGER NOT NULL REFERENCES admin_package_phases(id) ON DELETE CASCADE,
            session_type TEXT NOT NULL,
            session_count INTEGER NOT NULL DEFAULT 1
          )
        `);
        log("[system] admin_packages tables ready");
      } catch (e: any) {
        log("[system] admin_packages bootstrap error:", e?.message ?? e);
      }

      // Patient package assignment tables
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS patient_package_assignments (
            id SERIAL PRIMARY KEY,
            patient_id INTEGER NOT NULL REFERENCES expert_private_patients(id) ON DELETE CASCADE,
            package_id INTEGER NOT NULL REFERENCES admin_packages(id) ON DELETE CASCADE,
            assigned_by_doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(patient_id, package_id)
          )
        `);
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS patient_package_phase_settings (
            id SERIAL PRIMARY KEY,
            assignment_id INTEGER NOT NULL REFERENCES patient_package_assignments(id) ON DELETE CASCADE,
            phase_id INTEGER NOT NULL REFERENCES admin_package_phases(id) ON DELETE CASCADE,
            is_active BOOLEAN DEFAULT TRUE,
            is_locked BOOLEAN DEFAULT FALSE,
            UNIQUE(assignment_id, phase_id)
          )
        `);
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS patient_session_progress (
            id SERIAL PRIMARY KEY,
            assignment_id INTEGER NOT NULL REFERENCES patient_package_assignments(id) ON DELETE CASCADE,
            phase_id INTEGER NOT NULL REFERENCES admin_package_phases(id) ON DELETE CASCADE,
            session_type TEXT NOT NULL,
            completed_count INTEGER NOT NULL DEFAULT 0,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(assignment_id, phase_id, session_type)
          )
        `);
        // Package visibility & expert assignment tables
        await db.execute(sql`
          ALTER TABLE admin_packages ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'all'
        `);
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS admin_package_expert_assignments (
            id SERIAL PRIMARY KEY,
            package_id INTEGER NOT NULL REFERENCES admin_packages(id) ON DELETE CASCADE,
            doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            UNIQUE(package_id, doctor_id)
          )
        `);
        log("[system] patient_package_assignment tables ready");
      } catch (e: any) {
        log("[system] patient_package_assignment bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql`
          ALTER TABLE expert_private_patients
            ADD COLUMN IF NOT EXISTS registered_by TEXT
        `);
        // Backfill: rows with a linked_user_id but no registered_by were created
        // via the admin register-patient flow before this column existed.
        await db.execute(sql`
          UPDATE expert_private_patients
          SET registered_by = 'Imperfectly'
          WHERE registered_by IS NULL
            AND linked_user_id IS NOT NULL
        `);
        // Rename legacy 'admin' value to 'Imperfectly'.
        await db.execute(sql`
          UPDATE expert_private_patients
          SET registered_by = 'Imperfectly'
          WHERE registered_by = 'admin'
        `);
        // Backfill: rows with registered_by = 'self' or NULL that were added via
        // the expert dashboard (not by admin) should carry the expert's name.
        // This fixes pre-existing records created before the bug was patched.
        await db.execute(sql`
          UPDATE expert_private_patients epp
          SET registered_by = d.name
          FROM doctors d
          WHERE epp.doctor_id = d.id
            AND (epp.registered_by IS NULL
              OR epp.registered_by IN ('self', 'Self'))
        `);
        log("[system] expert_private_patients.registered_by column ready");
      } catch (e: any) {
        log("[system] expert_private_patients.registered_by migration error:", e?.message ?? e);
      }

      // Patient referrals table
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS patient_referrals (
            id SERIAL PRIMARY KEY,
            patient_user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            referred_by_admin_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            revoked_at TIMESTAMP
          )
        `);
        log("[system] patient_referrals table ready");
      } catch (e: any) {
        log("[system] patient_referrals bootstrap error:", e?.message ?? e);
      }

      // DM (direct messaging) tables
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS dm_conversations (
            id SERIAL PRIMARY KEY,
            patient_user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            last_message_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(patient_user_id, doctor_id)
          )
        `);
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS dm_messages (
            id SERIAL PRIMARY KEY,
            conversation_id INTEGER NOT NULL REFERENCES dm_conversations(id) ON DELETE CASCADE,
            sender_role TEXT NOT NULL,
            sender_id TEXT NOT NULL,
            content TEXT,
            file_url TEXT,
            file_name TEXT,
            file_mime_type TEXT,
            read_at TIMESTAMP,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        await db.execute(sql`
          CREATE INDEX IF NOT EXISTS idx_dm_messages_conv ON dm_messages(conversation_id, created_at DESC)
        `);
        log("[system] dm_conversations + dm_messages tables ready");
      } catch (e: any) {
        log("[system] dm tables bootstrap error:", e?.message ?? e);
      }
      // Prescription expiry columns (added for expiry push reminders)
      try {
        await db.execute(sql`
          ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS expiry_date TEXT
        `);
        await db.execute(sql`
          ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS expiry_reminder_sent_at TIMESTAMP
        `);
        log("[system] prescriptions.expiry_date + expiry_reminder_sent_at ready");
      } catch (e: any) {
        log("[system] prescriptions expiry columns migration error:", e?.message ?? e);
      }

      // Bootstrap storage_migration_log table for tracking admin-triggered migrations
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS storage_migration_log (
            id SERIAL PRIMARY KEY,
            ran_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            migrated INTEGER NOT NULL DEFAULT 0,
            skipped INTEGER NOT NULL DEFAULT 0,
            failed INTEGER NOT NULL DEFAULT 0,
            remaining INTEGER NOT NULL DEFAULT 0
          )
        `);
        log("[system] storage_migration_log table ready");
      } catch (e: any) {
        log("[system] storage_migration_log table bootstrap error:", e?.message ?? e);
      }

      // Bootstrap storage_snapshots table for daily growth-trend tracking
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS storage_snapshots (
            id SERIAL PRIMARY KEY,
            snapshot_date TEXT NOT NULL UNIQUE,
            total_bytes BIGINT NOT NULL,
            object_count INTEGER NOT NULL,
            by_prefix JSONB NOT NULL,
            captured_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        // Upgrade existing INTEGER column to BIGINT on deployments that were
        // bootstrapped before this fix was applied (2 GB overflow protection).
        await db.execute(sql`
          ALTER TABLE storage_snapshots
            ALTER COLUMN total_bytes TYPE BIGINT USING total_bytes::BIGINT
        `).catch(() => { /* already BIGINT or column missing — safe to ignore */ });
        log("[system] storage_snapshots table ready");
      } catch (e: any) {
        log("[system] storage_snapshots table bootstrap error:", e?.message ?? e);
      }

      // Add duration_mins + is_package_phase columns to appointments
      try {
        await db.execute(sql`ALTER TABLE appointments ADD COLUMN IF NOT EXISTS duration_mins INTEGER`);
        await db.execute(sql`ALTER TABLE appointments ADD COLUMN IF NOT EXISTS is_package_phase BOOLEAN NOT NULL DEFAULT FALSE`);
        log("[system] appointments.duration_mins + is_package_phase ready");
      } catch (e: any) {
        log("[system] appointments duration/packagePhase migration error:", e?.message ?? e);
      }

      // Warn when cloud object storage is not configured in production.
      // Uploaded files (worksheets, medical records, thumbnails) are stored on the
      // container's local disk which is wiped on every restart/redeploy, causing
      // silent data loss.  Set all four STORAGE_* vars to enable cloud mode.
      if (process.env.NODE_ENV === "production" && !isCloudEnabled) {
        console.warn(
          "[WARN] Cloud object storage is NOT configured. " +
          "Uploaded files (worksheets, medical records, thumbnails) are stored on " +
          "the local container disk and will be LOST on the next server restart. " +
          "Set STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_KEY and STORAGE_SECRET to " +
          "enable durable cloud storage (S3/R2/MinIO). " +
          "Run `npx tsx scripts/migrate-to-cloud.ts` after enabling to migrate existing files.",
        );
      }

      // When cloud storage is newly enabled, automatically migrate any remaining
      // local-path file references to the bucket in the background.  Migration
      // runs only once (tracked by the `cloud_migration_complete` system_settings
      // key) and never blocks server startup.
      scheduleAutoMigrationIfNeeded();

      // Start the automated DB backup scheduler. Fires every BACKUP_INTERVAL_HOURS
      // (default 1). Skips silently when cloud storage is not configured.
      startBackupScheduler();

      // In production the app MUST refuse to start when PORTAL_SYNC_SECRET is
      // absent (unless the operator explicitly opts out with PORTAL_SYNC_ENABLED=false).
      // Silently running unsynced in production would create an invisible data gap
      // in the portal mirror that could take days to notice and is expensive to backfill.
      if (
        process.env.NODE_ENV === "production" &&
        !process.env.PORTAL_SYNC_SECRET &&
        !process.env.PORTAL_BRIDGE_SECRET &&
        process.env.PORTAL_SYNC_ENABLED !== "false"
      ) {
        // process.exit is the reliable way to hard-abort inside an async listen
        // callback — throwing here can be swallowed by the event loop.
        console.error(
          "[FATAL] PORTAL_SYNC_SECRET is not set in production. " +
          "Portal sync events will accumulate but never be delivered. " +
          "Set PORTAL_SYNC_SECRET, or set PORTAL_SYNC_ENABLED=false to explicitly disable sync.",
        );
        process.exit(1);
      }
      startSyncDispatcher();
    },
  );
})();
