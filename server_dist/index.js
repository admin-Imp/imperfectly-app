var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// server/lib/objectStorage.ts
var objectStorage_exports = {};
__export(objectStorage_exports, {
  deleteObject: () => deleteObject,
  deleteObjectChecked: () => deleteObjectChecked,
  isCloudEnabled: () => isCloudEnabled,
  listAllStorageObjects: () => listAllStorageObjects,
  listStorageStats: () => listStorageStats,
  probeStorageHealth: () => probeStorageHealth,
  resolveDownloadUrl: () => resolveDownloadUrl,
  streamPrivateObject: () => streamPrivateObject,
  uploadPrivateFile: () => uploadPrivateFile,
  uploadPublicFile: () => uploadPublicFile,
  uploadPublicSubdirFile: () => uploadPublicSubdirFile,
  urlToStorageKey: () => urlToStorageKey
});
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as fs from "fs";
import * as path from "path";
async function uploadPublicFile(filename, buffer, contentType) {
  if (isCloudEnabled) {
    const key = `uploads/${filename}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: buffer,
        ContentType: contentType
      })
    );
    return buildPublicUrl(key);
  }
  const dir = path.join(process.cwd(), "uploads");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  return `/uploads/${filename}`;
}
async function uploadPrivateFile(filename, buffer, contentType) {
  if (isCloudEnabled) {
    const key = `private-docs/${filename}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: buffer,
        ContentType: contentType
      })
    );
    return `s3:${key}`;
  }
  const dir = path.join(process.cwd(), "private-docs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  return `private-docs/${filename}`;
}
async function uploadPublicSubdirFile(subdir, filename, buffer, contentType) {
  if (isCloudEnabled) {
    const key = `uploads/${subdir}/${filename}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: buffer,
        ContentType: contentType
      })
    );
    return buildPublicUrl(key);
  }
  const dir = path.join(process.cwd(), "uploads", subdir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  return `/uploads/${subdir}/${filename}`;
}
async function resolveDownloadUrl(fileUrl, expiresInSeconds = 3600) {
  if (fileUrl.startsWith("s3:")) {
    const key = fileUrl.slice(3);
    const url = await getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: BUCKET, Key: key }),
      { expiresIn: expiresInSeconds }
    );
    return { kind: "presigned", url };
  }
  if (fileUrl.startsWith("http://") || fileUrl.startsWith("https://")) {
    return { kind: "redirect", url: fileUrl };
  }
  const diskPath = path.resolve(process.cwd(), fileUrl.replace(/^\//, ""));
  return { kind: "local", diskPath };
}
async function streamPrivateObject(fileUrl) {
  if (fileUrl.startsWith("s3:")) {
    const key = fileUrl.slice(3);
    const response = await s3.send(
      new GetObjectCommand({ Bucket: BUCKET, Key: key })
    );
    return {
      stream: response.Body,
      contentType: response.ContentType
    };
  }
  if (fileUrl.startsWith("http://") || fileUrl.startsWith("https://")) {
    const allowedHosts = /* @__PURE__ */ new Set();
    for (const base of [ENDPOINT, PUBLIC_URL]) {
      if (base) {
        try {
          allowedHosts.add(new URL(base).hostname);
        } catch {
        }
      }
    }
    let targetHostname;
    try {
      targetHostname = new URL(fileUrl).hostname;
    } catch {
      throw new Error("Invalid file URL");
    }
    if (allowedHosts.size === 0 || !allowedHosts.has(targetHostname)) {
      throw new Error("File URL hostname is not in the allowed storage domain list");
    }
    const FETCH_TIMEOUT_MS = 15e3;
    const { default: httpModule } = await (fileUrl.startsWith("https://") ? import("https") : import("http"));
    const response = await new Promise((resolve6, reject) => {
      const req = httpModule.get(fileUrl, resolve6);
      req.on("error", reject);
      req.setTimeout(FETCH_TIMEOUT_MS, () => {
        req.destroy(new Error("Remote file fetch timed out"));
      });
    });
    if (!response.statusCode || response.statusCode === 404) {
      response.resume();
      throw Object.assign(new Error("Remote file not found"), { code: "ENOENT" });
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      response.resume();
      throw new Error(`Remote file unavailable (status ${response.statusCode})`);
    }
    return { stream: response, contentType: response.headers["content-type"] };
  }
  const diskPath = path.resolve(process.cwd(), fileUrl.replace(/^\//, ""));
  if (!fs.existsSync(diskPath)) {
    throw new Error(`File not found on disk: ${diskPath}`);
  }
  return { stream: fs.createReadStream(diskPath), contentType: void 0 };
}
async function deleteObject(key) {
  if (!isCloudEnabled || !s3) return;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  } catch (err) {
    console.error("[storage] Failed to delete object:", key, err);
  }
}
async function deleteObjectChecked(key) {
  try {
    if (isCloudEnabled && s3) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    } else {
      const diskPath = path.resolve(process.cwd(), key);
      if (!fs.existsSync(diskPath)) {
        return { ok: false, error: `File not found on disk: ${diskPath}` };
      }
      fs.unlinkSync(diskPath);
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[storage] deleteObjectChecked failed for key:", key, err);
    return { ok: false, error: msg };
  }
}
async function probeStorageHealth() {
  if (!isCloudEnabled) {
    return { enabled: false, mode: "local", ok: true };
  }
  const probeKey = `_internal/_health-probe-${Date.now()}.txt`;
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: probeKey,
        Body: Buffer.from("ok"),
        ContentType: "text/plain"
      })
    );
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: probeKey }));
    return {
      enabled: true,
      mode: "cloud",
      bucket: BUCKET,
      endpoint: ENDPOINT,
      ok: true
    };
  } catch (err) {
    return {
      enabled: true,
      mode: "cloud",
      bucket: BUCKET,
      endpoint: ENDPOINT,
      ok: false,
      detail: err?.message ?? String(err)
    };
  }
}
async function listStorageStats() {
  if (isCloudEnabled) {
    let objectCount2 = 0;
    let totalBytes2 = 0;
    const byPrefix2 = {};
    let continuationToken;
    do {
      const cmd = new ListObjectsV2Command({
        Bucket: BUCKET,
        ContinuationToken: continuationToken
      });
      const page = await s3.send(cmd);
      for (const obj of page.Contents ?? []) {
        objectCount2++;
        const size = obj.Size ?? 0;
        totalBytes2 += size;
        const key = obj.Key ?? "";
        const slashIdx = key.indexOf("/");
        const prefix = slashIdx >= 0 ? key.slice(0, slashIdx + 1) : "(root)/";
        if (!byPrefix2[prefix]) byPrefix2[prefix] = { count: 0, bytes: 0 };
        byPrefix2[prefix].count++;
        byPrefix2[prefix].bytes += size;
      }
      continuationToken = page.NextContinuationToken;
    } while (continuationToken);
    return { mode: "cloud", objectCount: objectCount2, totalBytes: totalBytes2, byPrefix: byPrefix2 };
  }
  const roots = [
    { dir: path.join(process.cwd(), "uploads"), prefix: "uploads/" },
    { dir: path.join(process.cwd(), "private-docs"), prefix: "private-docs/" }
  ];
  let objectCount = 0;
  let totalBytes = 0;
  const byPrefix = {};
  function walkDir(dir, prefix) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDir(fullPath, prefix);
      } else if (entry.isFile()) {
        const size = fs.statSync(fullPath).size;
        objectCount++;
        totalBytes += size;
        if (!byPrefix[prefix]) byPrefix[prefix] = { count: 0, bytes: 0 };
        byPrefix[prefix].count++;
        byPrefix[prefix].bytes += size;
      }
    }
  }
  for (const { dir, prefix } of roots) walkDir(dir, prefix);
  return { mode: "local", objectCount, totalBytes, byPrefix };
}
async function listAllStorageObjects() {
  if (isCloudEnabled) {
    const objects2 = [];
    let continuationToken;
    do {
      const cmd = new ListObjectsV2Command({
        Bucket: BUCKET,
        ContinuationToken: continuationToken
      });
      const page = await s3.send(cmd);
      for (const obj of page.Contents ?? []) {
        if (obj.Key && !obj.Key.startsWith("_internal/")) {
          objects2.push({ key: obj.Key, size: obj.Size ?? 0 });
        }
      }
      continuationToken = page.NextContinuationToken;
    } while (continuationToken);
    return objects2;
  }
  const objects = [];
  const roots = [
    { dir: path.join(process.cwd(), "uploads"), prefix: "uploads" },
    { dir: path.join(process.cwd(), "private-docs"), prefix: "private-docs" }
  ];
  function walkDir(dir, prefix) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const relKey = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walkDir(fullPath, relKey);
      } else if (entry.isFile()) {
        objects.push({ key: relKey, size: fs.statSync(fullPath).size });
      }
    }
  }
  for (const { dir, prefix } of roots) walkDir(dir, prefix);
  return objects;
}
function urlToStorageKey(url) {
  if (!url) return null;
  if (url.startsWith("s3:")) return url.slice(3);
  if (url.startsWith("/uploads/")) return url.slice(1);
  if (url.startsWith("private-docs/")) return url;
  if (url.startsWith("http://") || url.startsWith("https://")) {
    if (PUBLIC_URL && url.startsWith(PUBLIC_URL + "/")) {
      return url.slice(PUBLIC_URL.length + 1);
    }
    if (ENDPOINT && BUCKET) {
      const pathStyleBase = `${ENDPOINT}/${BUCKET}/`;
      if (url.startsWith(pathStyleBase)) {
        return url.slice(pathStyleBase.length);
      }
    }
    return null;
  }
  return null;
}
function buildPublicUrl(key) {
  if (PUBLIC_URL) return `${PUBLIC_URL}/${key}`;
  return `${ENDPOINT}/${BUCKET}/${key}`;
}
var ENDPOINT, BUCKET, ACCESS_KEY, SECRET_KEY, REGION, PUBLIC_URL, isCloudEnabled, s3;
var init_objectStorage = __esm({
  "server/lib/objectStorage.ts"() {
    "use strict";
    ENDPOINT = process.env.STORAGE_ENDPOINT;
    BUCKET = process.env.STORAGE_BUCKET;
    ACCESS_KEY = process.env.STORAGE_KEY;
    SECRET_KEY = process.env.STORAGE_SECRET;
    REGION = process.env.STORAGE_REGION ?? "auto";
    PUBLIC_URL = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");
    isCloudEnabled = !!(ENDPOINT && BUCKET && ACCESS_KEY && SECRET_KEY);
    s3 = null;
    if (isCloudEnabled) {
      s3 = new S3Client({
        endpoint: ENDPOINT,
        region: REGION,
        credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
        // Force path-style so R2 / MinIO work correctly
        forcePathStyle: true
      });
      console.log(`[storage] Cloud object storage enabled (bucket: ${BUCKET})`);
    } else {
      console.log("[storage] Cloud object storage not configured \u2014 using local disk");
    }
  }
});

// server/lib/prescriptionPdf.ts
var prescriptionPdf_exports = {};
__export(prescriptionPdf_exports, {
  buildPrescriptionPdf: () => buildPrescriptionPdf
});
import PDFDocument from "pdfkit";
import { format } from "date-fns";
import { existsSync as existsSync4 } from "fs";
import path4 from "path";
function safeJson(v) {
  try {
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}
function safe(s) {
  const t = String(s ?? "").trim();
  return t.length > 0 ? t : "\u2014";
}
function drawHairline(doc, y) {
  const yy = y ?? doc.y;
  doc.moveTo(48, yy).lineTo(doc.page.width - 48, yy).strokeColor(C.hairline).lineWidth(0.5).stroke();
}
function buildPrescriptionPdf(input, output) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 48, bottom: 56, left: 48, right: 48 },
    info: { Title: `Prescription IMP-${new Date(input.createdAt).getFullYear()}-${String(input.id).padStart(4, "0")}`, Author: "Imperfectly" }
  });
  doc.pipe(output);
  const pageW = doc.page.width;
  const contentW = pageW - 96;
  const rxDate = new Date(input.createdAt);
  const rxYear = rxDate.getFullYear();
  const rxNo = `IMP-${rxYear}-${String(input.id).padStart(4, "0")}`;
  const doctorName = safe(input.doctorName);
  const specialty = safe(input.doctorExpertType) === "\u2014" ? "Consultant" : safe(input.doctorExpertType);
  const quals = Array.isArray(input.doctorQualifications) && input.doctorQualifications.length > 0 ? input.doctorQualifications.join(", ") : "";
  const regNo = input.doctorRegistrationNumber || "";
  const meds = safeJson(input.medications) ?? [];
  const vitals = safeJson(input.vitals);
  const comorbData = safeJson(input.comorbidities);
  const invData = safeJson(input.investigationsAdvised);
  const therapyData = safeJson(input.therapyAdvised);
  const logoPath = path4.join(process.cwd(), "assets", "imperfectly-logo.jpg");
  doc.rect(0, 0, pageW, 4).fill(C.text);
  let y = 14;
  if (existsSync4(logoPath)) {
    try {
      doc.image(logoPath, 48, y, { width: 64 });
    } catch {
    }
  }
  doc.font("Helvetica-Bold").fontSize(18).fillColor(C.text).text("IMPERFECTLY", 48, y + 2, { align: "center", width: contentW });
  y = 82;
  drawHairline(doc, y);
  y += 6;
  doc.rect(48, y, contentW, 68).fillColor(C.light).fill();
  doc.rect(48, y, contentW, 68).strokeColor(C.hairline).lineWidth(0.5).stroke();
  y += 10;
  doc.font("Helvetica-Bold").fontSize(8).fillColor(C.muted).text("PATIENT & CONSULTATION DETAILS", 58, y);
  y += 14;
  const col1 = 58;
  const col2 = 230;
  const col3 = 400;
  const labelW = 80;
  const lineH = 13;
  function kv(label, value, x, yy) {
    doc.font("Helvetica").fontSize(8.5).fillColor(C.muted).text(label, x, yy, { width: labelW, lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(C.text).text(value, x + labelW, yy, { width: 120, lineBreak: false });
  }
  kv("Patient:", safe(input.patientName), col1, y);
  kv("Prescriber:", doctorName, col2, y);
  doc.font("Helvetica-Bold").fontSize(10).fillColor(C.text).text(rxNo, col3, y, { width: 140, align: "right", lineBreak: false });
  y += lineH;
  kv("Age:", input.patientAge ? `${input.patientAge} yrs` : "\u2014", col1, y);
  kv("Specialty:", specialty, col2, y);
  doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(format(rxDate, "dd MMMM yyyy"), col3, y, { width: 140, align: "right", lineBreak: false });
  y += lineH;
  kv("Gender:", safe(input.patientGender), col1, y);
  kv("Type:", safe(input.consultationType) === "\u2014" ? "Tele-Consultation" : safe(input.consultationType), col2, y);
  doc.font("Helvetica").fontSize(7.5).fillColor(C.muted).text(format(rxDate, "hh:mm a"), col3, y, { width: 140, align: "right", lineBreak: false });
  y = 160;
  drawHairline(doc, y);
  y += 14;
  function section(title) {
    doc.font("Helvetica-Bold").fontSize(8).fillColor(C.muted).text(title.toUpperCase(), 48, y);
    const tw = doc.widthOfString(title.toUpperCase());
    const lx = 48 + tw + 6;
    doc.moveTo(lx, y + 4).lineTo(pageW - 48, y + 4).strokeColor(C.hairline).lineWidth(0.5).stroke();
    y += 16;
  }
  function bodyText(text2) {
    doc.font("Helvetica").fontSize(9.5).fillColor(C.text).text(text2, 48, y, { width: contentW, lineBreak: true });
    y = doc.y + 6;
  }
  if (vitals && Object.values(vitals).some(Boolean)) {
    section("Vitals");
    const vitalsLabels = { height: "Height", weight: "Weight", temperature: "Temperature", pulse: "Pulse", spo2: "SpO2", bp: "Blood Pressure" };
    const entries = Object.entries(vitals).filter(([, v]) => v);
    let vx = 48;
    entries.forEach(([k, v]) => {
      doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(vitalsLabels[k] || k, vx, y, { lineBreak: false });
      doc.font("Helvetica-Bold").fontSize(9).fillColor(C.text).text(String(v), vx, y + 11, { lineBreak: false });
      vx += 90;
      if (vx + 80 > pageW - 48) {
        vx = 48;
        y += 28;
      }
    });
    y += 28;
  }
  if (input.chiefComplaint) {
    section("Chief Complaint");
    bodyText(input.chiefComplaint);
  }
  const comorbStr = comorbData ? [...(comorbData.selected || []).filter((s) => s !== "Other"), comorbData.other].filter(Boolean).join(", ") : null;
  if (comorbStr || input.pastTreatmentHistory || input.provisionalDiagnosis) {
    section("Clinical Assessment");
    if (comorbStr) {
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Physical Comorbidities: ", 48, y, { lineBreak: false }).font("Helvetica").text(comorbStr);
      y = doc.y + 4;
    }
    if (input.pastTreatmentHistory) {
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Past Treatment History: ", 48, y, { lineBreak: false }).font("Helvetica").text(input.pastTreatmentHistory);
      y = doc.y + 4;
    }
    if (input.provisionalDiagnosis) {
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Provisional Diagnosis: ", 48, y, { lineBreak: false }).font("Helvetica").text(input.provisionalDiagnosis);
      y = doc.y + 4;
    }
    y += 4;
  }
  section("Medications");
  doc.font("Helvetica-Oblique").fontSize(22).fillColor(C.text).text("\u211E", 48, y);
  y = doc.y + 4;
  if (meds.length > 0) {
    const colWidths = [160, 60, 60, 80, 60, contentW - 420];
    const headers = ["Medicine", "Strength", "Dose", "Frequency", "Duration", "Instructions"];
    const rowH = 18;
    doc.rect(48, y, contentW, rowH).fill(C.text);
    let hx = 48;
    headers.forEach((h, i) => {
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff").text(h.toUpperCase(), hx + 4, y + 5, { width: colWidths[i] - 6, lineBreak: false });
      hx += colWidths[i];
    });
    y += rowH;
    meds.forEach((m, idx) => {
      const cells = [m.name || "\u2014", m.strength || "\u2014", m.dose || "\u2014", m.frequency || "\u2014", m.duration || "\u2014", m.instructions || "\u2014"];
      const rowBg = idx % 2 === 1 ? C.light : "#ffffff";
      const maxCellLines = cells.reduce((max, cell, ci) => {
        const lines = Math.ceil(doc.font("Helvetica").fontSize(8.5).widthOfString(cell) / (colWidths[ci] - 8));
        return Math.max(max, lines);
      }, 1);
      const dynamicH = Math.max(rowH, maxCellLines * 11 + 8);
      doc.rect(48, y, contentW, dynamicH).fill(rowBg);
      doc.rect(48, y, contentW, dynamicH).strokeColor(C.hairline).lineWidth(0.3).stroke();
      let cx = 48;
      cells.forEach((cell, ci) => {
        doc.font("Helvetica").fontSize(8.5).fillColor(ci === 0 ? C.text : C.muted).text(cell, cx + 4, y + 5, { width: colWidths[ci] - 8, lineBreak: true });
        cx += colWidths[ci];
      });
      y += dynamicH;
    });
    y += 8;
  } else {
    bodyText("No medications recorded.");
  }
  const invStr = invData ? [...(invData.selected || []).filter((s) => s !== "Other"), invData.other].filter(Boolean).join(", ") : null;
  const therapyStr = therapyData ? [...(therapyData.selected || []).filter((s) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") : null;
  if (invStr || therapyStr) {
    section("Advice & Investigations");
    if (invStr) {
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Investigations Advised: ", 48, y, { lineBreak: false }).font("Helvetica").text(invStr);
      y = doc.y + 4;
    }
    if (therapyStr) {
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Therapy Advised: ", 48, y, { lineBreak: false }).font("Helvetica").text(therapyStr);
      y = doc.y + 4;
    }
    y += 4;
  }
  if (input.nextFollowUp) {
    section("Follow-Up");
    bodyText(`Next follow-up: ${input.nextFollowUp}`);
  }
  y = doc.y + 16;
  drawHairline(doc, y);
  y += 10;
  const sigX = pageW - 48 - 180;
  doc.font("Helvetica-Bold").fontSize(10).fillColor(C.text).text(doctorName, sigX, y, { width: 180, align: "center" });
  if (quals) {
    doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(quals, sigX, doc.y + 2, { width: 180, align: "center" });
  }
  doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(specialty, sigX, doc.y + 2, { width: 180, align: "center" });
  if (regNo) {
    doc.font("Helvetica").fontSize(7.5).fillColor(C.muted).text(`Reg. No.: ${regNo}`, sigX, doc.y + 2, { width: 180, align: "center" });
  }
  const discY = doc.page.height - 110;
  doc.rect(0, discY - 2, pageW, 4).fill(C.text);
  doc.font("Helvetica-Bold").fontSize(7).fillColor(C.text).text("IMPORTANT NOTICE \u2014 Not Valid for Medico-Legal Cases (Identity Not Verified)", 48, discY + 8, { width: contentW });
  doc.font("Helvetica").fontSize(6.5).fillColor(C.muted).text("Psycho education has been provided regarding the nature of the illness and its outcome. Medicines are prescribed only for the mentioned period. In case of side effects, please visit the nearest hospital immediately. Do not drive or operate heavy machinery.", 48, doc.y + 3, { width: contentW });
  doc.font("Helvetica-Bold").fontSize(8).fillColor(C.text).text("Imperfectly Tech Pvt. Ltd.", 48, doc.page.height - 36, { width: contentW, align: "center" });
  doc.font("Helvetica").fontSize(7).fillColor(C.muted).text("C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017  \xB7  +91 8448073838  \xB7  hello@imperfectly.co", 48, doc.y + 2, { width: contentW, align: "center" });
  doc.end();
}
var C;
var init_prescriptionPdf = __esm({
  "server/lib/prescriptionPdf.ts"() {
    "use strict";
    C = {
      primary: "#FF6B2C",
      text: "#1A1A1A",
      muted: "#6B7280",
      hairline: "#E5E7EB",
      light: "#F5F5F5"
    };
  }
});

// server/lib/invoicePdf.ts
var invoicePdf_exports = {};
__export(invoicePdf_exports, {
  buildInvoicePdf: () => buildInvoicePdf,
  resolveBrandLogoPath: () => resolveBrandLogoPath
});
import PDFDocument2 from "pdfkit";
import { existsSync as existsSync5, readFileSync as readFileSync2 } from "fs";
import path5 from "path";
function fmtPaise(paise) {
  const rupees = (paise || 0) / 100;
  return "INR " + rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function safe2(s) {
  if (s === null || s === void 0) return "-";
  const t = String(s).trim();
  return t.length === 0 ? "-" : t;
}
function prettyPaymentMethod(m) {
  const v = (m || "").toLowerCase();
  if (v === "wallet") return "Imperfectly Wallet";
  if (v === "razorpay") return "Razorpay (Online)";
  if (v === "wallet+razorpay") return "Wallet + Razorpay";
  if (!v) return "-";
  return m;
}
function buildInvoicePdf(input, output) {
  const doc = new PDFDocument2({
    size: "A4",
    margins: { top: 48, bottom: 56, left: 48, right: 48 },
    info: {
      Title: `Invoice ${input.invoiceNumber}`,
      Author: input.brand.name,
      Subject: "Booking Invoice"
    }
  });
  doc.pipe(output);
  const headerTop = doc.y;
  let logoPlaced = false;
  if (input.brand.logoPath && existsSync5(input.brand.logoPath)) {
    try {
      doc.image(input.brand.logoPath, 48, headerTop, { fit: [80, 60] });
      logoPlaced = true;
    } catch {
      logoPlaced = false;
    }
  }
  const brandX = logoPlaced ? 140 : 48;
  doc.font("Helvetica-Bold").fontSize(22).fillColor(COLORS.primary).text(input.brand.name, brandX, headerTop, { lineBreak: false });
  doc.font("Helvetica").fontSize(9).fillColor(COLORS.muted).text(input.brand.address, brandX, headerTop + 28, { width: 280 });
  doc.text(`Email: ${input.brand.email}`, brandX, doc.y + 2);
  doc.text(`Phone: ${input.brand.phone}`, brandX, doc.y + 2);
  const rightX = 360;
  let rightY = headerTop;
  doc.font("Helvetica-Bold").fontSize(28).fillColor(COLORS.text).text("INVOICE", rightX, rightY, { width: 200, align: "right" });
  rightY = doc.y + 6;
  doc.font("Helvetica").fontSize(10).fillColor(COLORS.muted).text("Invoice No.", rightX, rightY, { width: 200, align: "right" });
  doc.font("Helvetica-Bold").fontSize(12).fillColor(COLORS.text).text(input.invoiceNumber, rightX, doc.y + 1, { width: 200, align: "right" });
  doc.font("Helvetica").fontSize(10).fillColor(COLORS.muted).text("Issued", rightX, doc.y + 6, { width: 200, align: "right" });
  doc.font("Helvetica").fontSize(11).fillColor(COLORS.text).text(
    input.issueDate.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    }),
    rightX,
    doc.y + 1,
    { width: 200, align: "right" }
  );
  if (input.bookingId !== null && input.bookingId !== void 0) {
    doc.font("Helvetica").fontSize(10).fillColor(COLORS.muted).text("Booking ID", rightX, doc.y + 6, { width: 200, align: "right" });
    doc.font("Helvetica-Bold").fontSize(11).fillColor(COLORS.text).text(`#${input.bookingId}`, rightX, doc.y + 1, { width: 200, align: "right" });
  }
  const headerBottom = Math.max(doc.y, headerTop + 110);
  doc.y = headerBottom + 12;
  doc.moveTo(48, doc.y).lineTo(547, doc.y).lineWidth(0.6).strokeColor(COLORS.hairline).stroke();
  doc.moveDown(1.2);
  const cardTop = doc.y;
  const colWidth = 240;
  const leftColX = 48;
  const rightColX = 48 + colWidth + 19;
  doc.font("Helvetica-Bold").fontSize(10).fillColor(COLORS.muted).text("BILLED TO", leftColX, cardTop);
  doc.font("Helvetica-Bold").fontSize(13).fillColor(COLORS.text).text(safe2(input.patient.name), leftColX, doc.y + 4, { width: colWidth });
  doc.font("Helvetica").fontSize(10).fillColor(COLORS.text);
  if (input.patient.email) {
    doc.text(input.patient.email, leftColX, doc.y + 2, { width: colWidth });
  }
  if (input.patient.phone) {
    doc.text(input.patient.phone, leftColX, doc.y + 2, { width: colWidth });
  }
  const leftBottom = doc.y;
  doc.font("Helvetica-Bold").fontSize(10).fillColor(COLORS.muted).text("SERVICE", rightColX, cardTop);
  doc.font("Helvetica-Bold").fontSize(13).fillColor(COLORS.text).text(safe2(input.service.title), rightColX, doc.y + 4, { width: colWidth });
  doc.font("Helvetica").fontSize(10).fillColor(COLORS.text);
  if (input.service.subtitle) {
    doc.fillColor(COLORS.muted).text(input.service.subtitle, rightColX, doc.y + 2, { width: colWidth });
    doc.fillColor(COLORS.text);
  }
  if (input.service.expertName) {
    const expertLine = input.service.expertType ? `Expert: ${input.service.expertName} (${input.service.expertType})` : `Expert: ${input.service.expertName}`;
    doc.text(expertLine, rightColX, doc.y + 4, { width: colWidth });
  }
  const dateLine = [input.service.appointmentDate, input.service.appointmentTime].filter(Boolean).join(" at ");
  if (dateLine) {
    doc.text(`When: ${dateLine}`, rightColX, doc.y + 2, { width: colWidth });
  }
  if (input.service.mode) {
    doc.text(`Mode: ${input.service.mode}`, rightColX, doc.y + 2, { width: colWidth });
  }
  const rightBottom = doc.y;
  doc.y = Math.max(leftBottom, rightBottom) + 16;
  const tableLeft = 48;
  const tableRight = 547;
  const tableWidth = tableRight - tableLeft;
  const colDescX = tableLeft + 14;
  const colAmtX = tableRight - 14;
  const headerY = doc.y;
  doc.rect(tableLeft, headerY, tableWidth, 28).fill(COLORS.primary);
  doc.font("Helvetica-Bold").fontSize(10).fillColor("#FFFFFF").text("DESCRIPTION", colDescX, headerY + 9, { lineBreak: false });
  doc.font("Helvetica-Bold").fontSize(10).fillColor("#FFFFFF").text("AMOUNT", tableLeft, headerY + 9, { width: tableWidth - 14, align: "right" });
  doc.y = headerY + 28;
  const drawRow = (label, sub, amount, opts) => {
    const rowTop = doc.y;
    const rowH = sub ? 36 : 24;
    if (opts?.alt) {
      doc.rect(tableLeft, rowTop, tableWidth, rowH).fill(COLORS.rowAlt);
    }
    doc.font(opts?.strong ? "Helvetica-Bold" : "Helvetica").fontSize(11).fillColor(opts?.muted ? COLORS.muted : COLORS.text).text(label, colDescX, rowTop + 7, { width: tableWidth - 120, lineBreak: false });
    if (sub) {
      doc.font("Helvetica").fontSize(9).fillColor(COLORS.muted).text(sub, colDescX, rowTop + 21, { width: tableWidth - 120, lineBreak: false });
    }
    doc.font(opts?.strong ? "Helvetica-Bold" : "Helvetica").fontSize(11).fillColor(opts?.muted ? COLORS.muted : COLORS.text).text(amount, tableLeft, rowTop + 7, { width: tableWidth - 14, align: "right", lineBreak: false });
    doc.y = rowTop + rowH;
    doc.moveTo(tableLeft, doc.y).lineTo(tableRight, doc.y).lineWidth(0.5).strokeColor(COLORS.hairline).stroke();
  };
  drawRow(
    safe2(input.service.title),
    input.service.expertName ? `with ${input.service.expertName}` : null,
    fmtPaise(input.amounts.base)
  );
  if (input.amounts.discount > 0) {
    drawRow(
      "Discount" + (input.amounts.couponCode ? ` (${input.amounts.couponCode})` : ""),
      null,
      "- " + fmtPaise(input.amounts.discount),
      { alt: true, muted: true }
    );
  }
  if (input.amounts.walletPaise > 0) {
    drawRow(
      "Paid via Wallet",
      null,
      fmtPaise(input.amounts.walletPaise),
      { muted: true }
    );
  }
  if (input.amounts.razorpayPaise > 0) {
    drawRow(
      "Paid via Razorpay",
      null,
      fmtPaise(input.amounts.razorpayPaise),
      { muted: true, alt: input.amounts.walletPaise > 0 }
    );
  }
  const totalTop = doc.y;
  doc.rect(tableLeft, totalTop, tableWidth, 36).fill(COLORS.badge);
  doc.font("Helvetica-Bold").fontSize(13).fillColor(COLORS.primary).text("TOTAL PAID", colDescX, totalTop + 11, { lineBreak: false });
  doc.font("Helvetica-Bold").fontSize(15).fillColor(COLORS.primary).text(fmtPaise(input.amounts.finalAmount), tableLeft, totalTop + 9, { width: tableWidth - 14, align: "right", lineBreak: false });
  doc.y = totalTop + 36;
  doc.moveDown(0.6);
  doc.font("Helvetica").fontSize(10).fillColor(COLORS.muted).text(`Payment method: `, tableLeft, doc.y, { continued: true }).font("Helvetica-Bold").fillColor(COLORS.text).text(prettyPaymentMethod(input.paymentMethod));
  const footerY = doc.page.height - 100;
  doc.moveTo(48, footerY).lineTo(547, footerY).lineWidth(0.5).strokeColor(COLORS.hairline).stroke();
  doc.font("Helvetica").fontSize(9).fillColor(COLORS.muted).text(
    "Thank you for choosing Imperfectly. This is a system-generated invoice and does not require a signature.",
    48,
    footerY + 12,
    { width: 499, align: "center", lineBreak: false }
  );
  doc.text(
    `For support, contact ${input.brand.email} or call ${input.brand.phone}.`,
    48,
    footerY + 30,
    { width: 499, align: "center", lineBreak: false }
  );
  doc.end();
}
function resolveBrandLogoPath() {
  const candidates = [
    path5.join(process.cwd(), "assets", "logo.png"),
    path5.join(process.cwd(), "assets", "logo.jpg")
  ];
  for (const p of candidates) {
    if (existsSync5(p)) {
      try {
        readFileSync2(p);
        return p;
      } catch {
        continue;
      }
    }
  }
  return null;
}
var COLORS;
var init_invoicePdf = __esm({
  "server/lib/invoicePdf.ts"() {
    "use strict";
    COLORS = {
      primary: "#FF6B2C",
      text: "#222222",
      muted: "#6B7280",
      hairline: "#E5E7EB",
      rowAlt: "#FFF7F1",
      badge: "#FFEDDF"
    };
  }
});

// server/dm-emitter.ts
var dm_emitter_exports = {};
__export(dm_emitter_exports, {
  dmEmitToRoom: () => dmEmitToRoom,
  isDmRecipientActiveInRoom: () => isDmRecipientActiveInRoom,
  setDmIo: () => setDmIo
});
function setDmIo(io) {
  _io = io;
}
function dmEmitToRoom(room, event, data) {
  _io?.to(room).emit(event, data);
}
function isDmRecipientActiveInRoom(conversationId, recipientRole, recipientActorId) {
  if (!_io) return false;
  const roomName = `conv:${conversationId}`;
  const socketsInRoom = _io.sockets.adapter.rooms.get(roomName);
  if (!socketsInRoom) return false;
  for (const sid of socketsInRoom) {
    const s = _io.sockets.sockets.get(sid);
    if (s && s.role === recipientRole && s.actorId === recipientActorId) {
      return true;
    }
  }
  return false;
}
var _io;
var init_dm_emitter = __esm({
  "server/dm-emitter.ts"() {
    "use strict";
    _io = null;
  }
});

// server/index.ts
import express from "express";
import { Server as SocketIOServer } from "socket.io";

// server/routes.ts
import { createServer } from "node:http";

// server/db.ts
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

// shared/schema.ts
var schema_exports = {};
__export(schema_exports, {
  EXPERT_TYPE_CODES: () => EXPERT_TYPE_CODES,
  adminPackagePhases: () => adminPackagePhases,
  adminPackages: () => adminPackages,
  adminPhaseSessionTypes: () => adminPhaseSessionTypes,
  adminUsers: () => adminUsers,
  appointmentNotes: () => appointmentNotes,
  appointments: () => appointments,
  assessmentSubmissions: () => assessmentSubmissions,
  assessments: () => assessments,
  caseReports: () => caseReports,
  conversations: () => conversations,
  corporateCompanies: () => corporateCompanies,
  corporateWellnessResults: () => corporateWellnessResults,
  couponRedemptions: () => couponRedemptions,
  coupons: () => coupons,
  dmConversations: () => dmConversations,
  dmMessages: () => dmMessages,
  doctorPackages: () => doctorPackages,
  doctorServices: () => doctorServices,
  doctors: () => doctors,
  emergencyContacts: () => emergencyContacts,
  expertPrivatePatients: () => expertPrivatePatients,
  expertTypeCode: () => expertTypeCode,
  favorites: () => favorites,
  formatExpertDisplayCode: () => formatExpertDisplayCode,
  homeworkAssignments: () => homeworkAssignments,
  homeworkSubmissions: () => homeworkSubmissions,
  insertAppointmentSchema: () => insertAppointmentSchema,
  insertAssessmentSchema: () => insertAssessmentSchema,
  insertAssessmentTemplateSchema: () => insertAssessmentTemplateSchema,
  insertDoctorSchema: () => insertDoctorSchema,
  insertFavoriteSchema: () => insertFavoriteSchema,
  insertJournalSchema: () => insertJournalSchema,
  insertMoodSchema: () => insertMoodSchema,
  insertMusicTrackSchema: () => insertMusicTrackSchema,
  insertServiceCategorySchema: () => insertServiceCategorySchema,
  insertServiceSubcategorySchema: () => insertServiceSubcategorySchema,
  insertUserSchema: () => insertUserSchema,
  invoices: () => invoices,
  journalEntries: () => journalEntries,
  manualSessionNotes: () => manualSessionNotes,
  medicalRecords: () => medicalRecords,
  messages: () => messages,
  moodEntries: () => moodEntries,
  musicTracks: () => musicTracks,
  outboundEvents: () => outboundEvents,
  patientDocuments: () => patientDocuments,
  patientNotes: () => patientNotes,
  patientReferrals: () => patientReferrals,
  portalSsoTokens: () => portalSsoTokens,
  portalToolPurchases: () => portalToolPurchases,
  portalTools: () => portalTools,
  prescriptionNotifications: () => prescriptionNotifications,
  prescriptions: () => prescriptions,
  serviceCategories: () => serviceCategories,
  serviceSubcategories: () => serviceSubcategories,
  userPushTokens: () => userPushTokens,
  users: () => users,
  walletTransactions: () => walletTransactions,
  wallets: () => wallets,
  worksheetShares: () => worksheetShares,
  worksheets: () => worksheets
});
import { sql } from "drizzle-orm";
import { pgTable, text, varchar, serial, integer, timestamp, boolean, numeric, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
var users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  fullName: text("full_name").notNull(),
  email: text("email").notNull().unique(),
  phone: text("phone").notNull(),
  age: text("age"),
  city: text("city"),
  zipCode: text("zip_code"),
  bio: text("bio"),
  password: text("password").notNull(),
  profileImage: text("profile_image"),
  notificationsEnabled: boolean("notifications_enabled").default(true),
  portalActivated: boolean("portal_activated").default(false),
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var moodEntries = pgTable("mood_entries", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  mood: text("mood").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var journalEntries = pgTable("journal_entries", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  content: text("content").notNull(),
  tags: text("tags"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var musicTracks = pgTable("music_tracks", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  artist: text("artist"),
  duration: text("duration").notNull(),
  category: text("category").notNull(),
  coverUrl: text("cover_url"),
  audioUrl: text("audio_url"),
  playCount: integer("play_count").default(0)
});
var favorites = pgTable("favorites", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  trackId: integer("track_id").notNull().references(() => musicTracks.id),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var assessments = pgTable("assessments", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  questions: text("questions").notNull(),
  scoringRules: text("scoring_rules").notNull(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var assessmentSubmissions = pgTable("assessment_submissions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  assessmentType: text("assessment_type").notNull(),
  assessmentId: integer("assessment_id").references(() => assessments.id, { onDelete: "set null" }),
  answers: text("answers").notNull(),
  score: integer("score").notNull(),
  result: text("result"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var adminUsers = pgTable("admin_users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  // Optional contact email — used as the destination for password-reset links.
  // Nullable so existing admin rows seeded without one keep working; an admin
  // without an email simply can't self-serve a reset (request returns the
  // generic anti-enumeration response and no mail is sent).
  email: text("email").unique(),
  // Hashed (sha256) reset token. The plain token only ever lives in the email
  // link; we store the hash so a DB read alone can't be used to reset.
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var doctors = pgTable("doctors", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  photoUrl: text("photo_url"),
  doctorId: text("doctor_id").notNull().unique(),
  // Public-facing anonymised identifier shown to users in place of the
  // expert's real name (e.g. "IMPPY260099"). Format is documented in
  // formatExpertDisplayCode below. Nullable so existing rows can be
  // back-filled at boot, then is functionally always populated.
  displayCode: text("display_code").unique(),
  // Required so the expert can receive password-reset links. Existing rows
  // without an email are back-filled at boot with a clearly-synthetic
  // placeholder (see backfillDoctorEmails) before this NOT NULL is enforced
  // — synthetic addresses look like `expert-<doctorId>@no-email.imperfectly.local`
  // so an admin can spot them and update with a real address.
  email: text("email").notNull().unique(),
  password: text("password"),
  expertType: text("expert_type").notNull(),
  area: text("area"),
  city: text("city"),
  pincode: text("pincode"),
  experienceYears: integer("experience_years").default(0),
  availability: jsonb("availability").default({}),
  skills: jsonb("skills").default([]),
  consultationModes: jsonb("consultation_modes").default([]),
  specialties: jsonb("specialties").default([]),
  qualifications: jsonb("qualifications").default([]),
  languages: jsonb("languages").default([]),
  rating: numeric("rating", { precision: 2, scale: 1 }).default("0"),
  consultationFee: integer("consultation_fee").default(0),
  status: text("status").default("active").notNull(),
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  // Optional pairing to a patient row in `users`. When populated the same
  // person can switch between Expert Mode and Patient Mode under one login;
  // each side keeps its own data via the existing per-table FKs (data
  // isolation is preserved automatically). Nullable so old expert rows that
  // haven't been paired yet still load — the boot-time pairing routine
  // (pairExpertsWithPatientProfiles) creates or links the matching user
  // row, then sets this column.
  userId: varchar("user_id").references(() => users.id),
  registrationNumber: text("registration_number"),
  stampUrl: text("stamp_url"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var EXPERT_TYPE_CODES = {
  Psychiatrist: "PY",
  Psychologist: "PG",
  Therapist: "TH",
  Counselor: "CN",
  "Life Coach": "LC",
  Neurologist: "NL"
};
function expertTypeCode(expertType) {
  if (!expertType) return "XX";
  if (EXPERT_TYPE_CODES[expertType]) return EXPERT_TYPE_CODES[expertType];
  const letters = expertType.replace(/[^A-Za-z]/g, "");
  if (letters.length === 0) return "XX";
  if (letters.length === 1) return (letters + "X").toUpperCase();
  return (letters[0] + letters[1]).toUpperCase();
}
function formatExpertDisplayCode(opts) {
  const tc = expertTypeCode(opts.expertType);
  const yy = String((opts.year % 100 + 100) % 100).padStart(2, "0");
  const sn = String(Math.max(0, Math.floor(opts.serial))).padStart(4, "0");
  return `IMP${tc}${yy}${sn}`;
}
var appointments = pgTable("appointments", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  doctorId: integer("doctor_id").references(() => doctors.id),
  serviceId: integer("service_id").references(() => doctorServices.id),
  packageId: integer("package_id").references(() => doctorPackages.id),
  subcategoryId: integer("subcategory_id").references(() => serviceSubcategories.id),
  appointmentDate: text("appointment_date").notNull(),
  appointmentTime: text("appointment_time").notNull(),
  mode: text("mode").notNull(),
  meetingLink: text("meeting_link"),
  status: text("status").default("Pending").notNull(),
  paymentStatus: text("payment_status").default("Pending").notNull(),
  notes: text("notes"),
  reminderSent: boolean("reminder_sent").default(false).notNull(),
  startingSoonReminderSent: boolean("starting_soon_reminder_sent").default(false).notNull(),
  // Independent flag for the ~1h push notification. Tracked separately from
  // startingSoonReminderSent so an SMTP outage doesn't suppress the push, and
  // a device with no registered token doesn't suppress the email. Each
  // channel claims/releases its own flag with the same atomic pattern.
  startingSoonPushSent: boolean("starting_soon_push_sent").default(false).notNull(),
  // When this appointment was created by or synced from the Imperfectly portal,
  // this column holds the portal's UUID for the same appointment. Used as the
  // dedup key so webhook retries never create a duplicate row. Nullable because
  // appointments created natively in the app (not via portal) have no portal ID.
  portalAppointmentId: text("portal_appointment_id").unique(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var userPushTokens = pgTable("user_push_tokens", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Expo push token, e.g. "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]". Unique
  // so the same physical device only ever has one row regardless of how many
  // times it re-registers — upsert by token, not (userId, token).
  token: text("token").notNull().unique(),
  platform: text("platform"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var serviceCategories = pgTable("service_categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description"),
  icon: text("icon"),
  sortOrder: integer("sort_order").default(0).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var serviceSubcategories = pgTable("service_subcategories", {
  id: serial("id").primaryKey(),
  categoryId: integer("category_id").notNull().references(() => serviceCategories.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  fee: integer("fee").notNull().default(0),
  durationMins: integer("duration_mins").notNull().default(60),
  consultationMode: text("consultation_mode").default("Online").notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
}, (table) => ({
  categoryNameUnique: uniqueIndex("service_subcategories_category_name_unique").on(table.categoryId, table.name)
}));
var conversations = pgTable("conversations", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var messages = pgTable("messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var wallets = pgTable("wallets", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique().references(() => users.id),
  balance: integer("balance").default(0).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var walletTransactions = pgTable("wallet_transactions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  type: text("type").notNull(),
  amount: integer("amount").notNull(),
  description: text("description"),
  appointmentId: integer("appointment_id"),
  razorpayOrderId: text("razorpay_order_id"),
  razorpayPaymentId: text("razorpay_payment_id").unique(),
  status: text("status").default("completed").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var invoices = pgTable("invoices", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  appointmentId: integer("appointment_id"),
  invoiceNumber: text("invoice_number").notNull().unique(),
  amount: integer("amount").notNull(),
  discount: integer("discount").default(0),
  finalAmount: integer("final_amount").notNull(),
  couponCode: text("coupon_code"),
  paymentMethod: text("payment_method"),
  status: text("status").default("paid").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var coupons = pgTable("coupons", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  discountPercent: integer("discount_percent").notNull(),
  // Optional cap on the rupee value of a single redemption. Stored in PAISE
  // to match `amount`/`discount`/`finalAmount` in the invoices table. NULL =
  // no cap. Example: 50% off, max ₹700 → discountPercent=50, maxDiscountAmount=70000.
  maxDiscountAmount: integer("max_discount_amount"),
  maxUses: integer("max_uses").default(100),
  usedCount: integer("used_count").default(0),
  expiryDate: timestamp("expiry_date"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var couponRedemptions = pgTable("coupon_redemptions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  couponId: integer("coupon_id").notNull().references(() => coupons.id, { onDelete: "cascade" }),
  invoiceId: integer("invoice_id"),
  redeemedAt: timestamp("redeemed_at").default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => ({
  uniquePerUser: uniqueIndex("coupon_redemptions_user_coupon_uniq").on(t.userId, t.couponId)
}));
var doctorServices = pgTable("doctor_services", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id),
  name: text("name").notNull(),
  description: text("description"),
  category: text("category"),
  durationMins: integer("duration_mins").notNull().default(60),
  fee: integer("fee").notNull().default(0),
  consultationMode: text("consultation_mode"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var doctorPackages = pgTable("doctor_packages", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id),
  name: text("name").notNull(),
  description: text("description"),
  sessions: integer("sessions").notNull().default(4),
  validityDays: integer("validity_days").notNull().default(30),
  fee: integer("fee").notNull().default(0),
  originalFee: integer("original_fee"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var medicalRecords = pgTable("medical_records", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var emergencyContacts = pgTable("emergency_contacts", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique().references(() => users.id),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  relation: text("relation").notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var patientNotes = pgTable("patient_notes", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  content: text("content").notNull(),
  type: text("type").notNull().default("patient"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var expertPrivatePatients = pgTable("expert_private_patients", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  linkedUserId: varchar("linked_user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  age: integer("age"),
  gender: text("gender"),
  notes: text("notes"),
  address: text("address"),
  chiefComplaint: text("chief_complaint"),
  historyOfIllness: text("history_of_illness"),
  treatmentPlan: text("treatment_plan"),
  currentDiagnosis: text("current_diagnosis"),
  caseReportsUnlocked: integer("case_reports_unlocked").default(0).notNull(),
  pastPsychiatricHistory: text("past_psychiatric_history"),
  medicalConditions: text("medical_conditions"),
  allergies: text("allergies"),
  currentMedications: text("current_medications"),
  familyHistory: text("family_history"),
  substanceUseHistory: text("substance_use_history"),
  previousHospitalizations: text("previous_hospitalizations"),
  traumaHistory: text("trauma_history"),
  sleepPatterns: text("sleep_patterns"),
  appetiteChanges: text("appetite_changes"),
  substanceAbuseHistory: text("substance_abuse_history"),
  copingMechanisms: text("coping_mechanisms"),
  supportSystem: text("support_system"),
  currentStressors: text("current_stressors"),
  treatmentGoals: text("treatment_goals"),
  suicidalIdeation: text("suicidal_ideation"),
  selfHarmHistory: text("self_harm_history"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  emergencyContactRelation: text("emergency_contact_relation"),
  city: text("city"),
  country: text("country"),
  pinCode: text("pin_code"),
  maritalStatus: text("marital_status"),
  occupation: text("occupation"),
  profilePhoto: text("profile_photo"),
  preferredLanguage: text("preferred_language"),
  registeredBy: text("registered_by"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var caseReports = pgTable("case_reports", {
  id: serial("id").primaryKey(),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  status: text("status").default("draft").notNull(),
  title: text("title").notNull(),
  reportDate: text("report_date").notNull(),
  chiefComplaint: text("chief_complaint"),
  diagnosis: text("diagnosis"),
  treatmentPlan: text("treatment_plan"),
  observations: text("observations"),
  followUpDate: text("follow_up_date"),
  assessmentScores: text("assessment_scores"),
  behavioralObservations: text("behavioral_observations"),
  riskScreening: text("risk_screening"),
  clinicalImpression: text("clinical_impression"),
  psychotherapyPlan: text("psychotherapy_plan"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var prescriptions = pgTable("prescriptions", {
  id: serial("id").primaryKey(),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  status: text("status").default("draft").notNull(),
  consultationType: text("consultation_type"),
  vitals: text("vitals"),
  chiefComplaint: text("chief_complaint"),
  comorbidities: text("comorbidities"),
  pastTreatmentHistory: text("past_treatment_history"),
  provisionalDiagnosis: text("provisional_diagnosis"),
  medications: text("medications"),
  investigationsAdvised: text("investigations_advised"),
  therapyAdvised: text("therapy_advised"),
  nextFollowUp: text("next_follow_up"),
  expiryDate: text("expiry_date"),
  expiryReminderSentAt: timestamp("expiry_reminder_sent_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var prescriptionNotifications = pgTable("prescription_notifications", {
  id: serial("id").primaryKey(),
  prescriptionId: integer("prescription_id").notNull().references(() => prescriptions.id, { onDelete: "cascade" }),
  sentAt: timestamp("sent_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  sentToEmail: text("sent_to_email").notNull()
});
var worksheets = pgTable("worksheets", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  fileName: text("file_name").notNull(),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var patientDocuments = pgTable("patient_documents", {
  id: serial("id").primaryKey(),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  fileName: text("file_name").notNull(),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var corporateCompanies = pgTable("corporate_companies", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  details: text("details"),
  uniqueCode: text("unique_code").notNull().unique(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var corporateWellnessResults = pgTable("corporate_wellness_results", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => corporateCompanies.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  userName: text("user_name").notNull(),
  userEmail: text("user_email"),
  overallPct: integer("overall_pct").notNull(),
  overallLabel: text("overall_label").notNull(),
  categoryResults: text("category_results").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var portalSsoTokens = pgTable("portal_sso_tokens", {
  id: serial("id").primaryKey(),
  jti: text("jti").notNull().unique(),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  used: boolean("used").default(false).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var portalTools = pgTable("portal_tools", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  price: integer("price").notNull(),
  currency: text("currency").notNull().default("INR"),
  // Who can buy this tool: "patients" | "experts" | "both"
  audience: text("audience").notNull().default("both"),
  category: text("category"),
  isActive: boolean("is_active").default(true).notNull(),
  // Delivery URL shown to buyers after purchase. May be a download link,
  // a video URL, a PDF, or any publicly-accessible resource. Null means
  // no digital delivery configured (admin must set this for bought tools
  // to be actionable).
  contentUrl: text("content_url"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var portalToolPurchases = pgTable("portal_tool_purchases", {
  id: serial("id").primaryKey(),
  toolId: integer("tool_id").notNull().references(() => portalTools.id),
  buyerUserId: varchar("buyer_user_id").notNull().references(() => users.id),
  // Populated when an expert buys on behalf of a patient
  forPatientId: varchar("for_patient_id").references(() => users.id),
  amountCharged: integer("amount_charged").notNull(),
  // Unique across the table — any duplicate key returns the existing row (idempotent)
  idempotencyKey: text("idempotency_key").notNull().unique(),
  // 'completed' on initial purchase; 'refunded' after admin issues a refund (single-use)
  status: text("status").notNull().default("completed"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var outboundEvents = pgTable("outbound_events", {
  id: serial("id").primaryKey(),
  // Stable UUID — the portal uses this as the idempotency key so replays are no-ops.
  eventId: text("event_id").notNull().unique(),
  // e.g. "user.created", "doctor.updated", "appointment.created", "wallet.transaction"
  eventType: text("event_type").notNull(),
  // e.g. "user", "doctor", "appointment", "wallet_transaction"
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  payload: jsonb("payload").notNull(),
  // "pending" → being retried | "delivered" → 2xx from portal | "failed" → gave up
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at"),
  lastError: text("last_error"),
  // When the dispatcher should next try this event (null = try immediately)
  nextRetryAt: timestamp("next_retry_at"),
  occurredAt: timestamp("occurred_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  createdAt: timestamp("created_at").notNull().default(sql`CURRENT_TIMESTAMP`)
});
var insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true });
var insertMoodSchema = createInsertSchema(moodEntries).omit({ id: true, createdAt: true });
var insertJournalSchema = createInsertSchema(journalEntries).omit({ id: true, createdAt: true, updatedAt: true });
var insertMusicTrackSchema = createInsertSchema(musicTracks).omit({ id: true });
var insertFavoriteSchema = createInsertSchema(favorites).omit({ id: true, createdAt: true });
var insertAssessmentTemplateSchema = createInsertSchema(assessments).omit({ id: true, createdAt: true });
var insertAssessmentSchema = createInsertSchema(assessmentSubmissions).omit({ id: true, createdAt: true });
var insertDoctorSchema = createInsertSchema(doctors).omit({ id: true, createdAt: true });
var insertAppointmentSchema = createInsertSchema(appointments).omit({ id: true, createdAt: true });
var insertServiceCategorySchema = createInsertSchema(serviceCategories).omit({ id: true, createdAt: true });
var insertServiceSubcategorySchema = createInsertSchema(serviceSubcategories).omit({ id: true, createdAt: true });
var worksheetShares = pgTable("worksheet_shares", {
  id: serial("id").primaryKey(),
  worksheetId: integer("worksheet_id").notNull().references(() => worksheets.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  linkedUserId: varchar("linked_user_id").references(() => users.id, { onDelete: "cascade" }),
  sharedAt: timestamp("shared_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var appointmentNotes = pgTable("appointment_notes", {
  id: serial("id").primaryKey(),
  appointmentId: integer("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }).unique(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  sessionDate: text("session_date"),
  sessionTime: text("session_time"),
  concernTargeted: text("concern_targeted"),
  subjectiveAccount: text("subjective_account"),
  objectiveAccount: text("objective_account"),
  interventionUtilised: text("intervention_utilised"),
  homework: text("homework"),
  nextAppointmentDate: text("next_appointment_date"),
  nextAppointmentTime: text("next_appointment_time"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var homeworkAssignments = pgTable("homework_assignments", {
  id: serial("id").primaryKey(),
  expertPrivatePatientId: integer("expert_private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  linkedUserId: varchar("linked_user_id").references(() => users.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  title: text("title"),
  description: text("description"),
  worksheetId: integer("worksheet_id").references(() => worksheets.id, { onDelete: "set null" }),
  repetition: integer("repetition"),
  quantity: integer("quantity"),
  frequency: text("frequency"),
  status: text("status").notNull().default("pending"),
  allowMultipleSubmissions: boolean("allow_multiple_submissions").default(false).notNull(),
  patientResponse: text("patient_response"),
  patientFileUrl: text("patient_file_url"),
  submittedAt: timestamp("submitted_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var homeworkSubmissions = pgTable("homework_submissions", {
  id: serial("id").primaryKey(),
  homeworkId: integer("homework_id").notNull().references(() => homeworkAssignments.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  response: text("response").notNull(),
  fileUrl: text("file_url"),
  submittedAt: timestamp("submitted_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var adminPackages = pgTable("admin_packages", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  visibility: text("visibility").notNull().default("all"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var adminPackagePhases = pgTable("admin_package_phases", {
  id: serial("id").primaryKey(),
  packageId: integer("package_id").notNull().references(() => adminPackages.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  price: integer("price").notNull().default(0),
  isActive: boolean("is_active").default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var adminPhaseSessionTypes = pgTable("admin_phase_session_types", {
  id: serial("id").primaryKey(),
  phaseId: integer("phase_id").notNull().references(() => adminPackagePhases.id, { onDelete: "cascade" }),
  sessionType: text("session_type").notNull(),
  sessionCount: integer("session_count").notNull().default(1)
});
var patientReferrals = pgTable("patient_referrals", {
  id: serial("id").primaryKey(),
  patientUserId: varchar("patient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  referredByAdminId: integer("referred_by_admin_id").references(() => adminUsers.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  revokedAt: timestamp("revoked_at")
});
var dmConversations = pgTable("dm_conversations", {
  id: serial("id").primaryKey(),
  patientUserId: varchar("patient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  lastMessageAt: timestamp("last_message_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => ({
  uniqPair: uniqueIndex("dm_conversations_patient_doctor_uniq").on(t.patientUserId, t.doctorId)
}));
var dmMessages = pgTable("dm_messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => dmConversations.id, { onDelete: "cascade" }),
  // "patient" | "expert"
  senderRole: text("sender_role").notNull(),
  // FK to users.id for patient messages, and doctors.id (cast to varchar) for expert
  senderId: text("sender_id").notNull(),
  content: text("content"),
  fileUrl: text("file_url"),
  fileName: text("file_name"),
  fileMimeType: text("file_mime_type"),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});
var manualSessionNotes = pgTable("manual_session_notes", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  expertPrivatePatientId: integer("expert_private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  sessionDate: text("session_date"),
  sessionTime: text("session_time"),
  concernTargeted: text("concern_targeted"),
  subjectiveAccount: text("subjective_account"),
  objectiveAccount: text("objective_account"),
  interventionUtilised: text("intervention_utilised"),
  homework: text("homework"),
  nextAppointmentDate: text("next_appointment_date"),
  nextAppointmentTime: text("next_appointment_time"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull()
});

// server/db.ts
var { Pool } = pg;
if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?"
  );
}
var pool = new Pool({ connectionString: process.env.DATABASE_URL });
var db = drizzle(pool, { schema: schema_exports });

// server/storage.ts
import { eq, desc, and, gte, lte, lt, sql as sql2, count, ilike, or, isNotNull, isNull, inArray, not } from "drizzle-orm";
import { createHash } from "crypto";
function hashPassword(password) {
  return createHash("sha256").update(password + process.env.SESSION_SECRET).digest("hex");
}
var SYNTHETIC_DOCTOR_EMAIL_DOMAIN = "no-email.imperfectly.local";
function isSyntheticDoctorEmail(email) {
  if (!email) return false;
  return email.toLowerCase().endsWith("@" + SYNTHETIC_DOCTOR_EMAIL_DOMAIN);
}
var DEFAULT_QUALIFICATIONS = {
  Psychiatrist: ["MBBS", "MD (Psychiatry)"],
  Psychologist: ["MA Psychology", "MSc Psychology"],
  Therapist: ["MA Counseling", "Diploma in Therapy"],
  Counselor: ["MA Counseling", "Diploma in Counseling"],
  "Life Coach": ["Certified Life Coach"],
  Neurologist: ["MBBS", "MD (Neurology)"],
  Nutritionist: ["MSc Nutrition"],
  "Child Specialist": ["MBBS", "MD (Pediatrics)"]
};
function defaultQualificationsForExpertType(t) {
  if (!t) return [];
  return DEFAULT_QUALIFICATIONS[t] ?? [];
}
function syntheticDoctorEmail(doctorId) {
  const slug = String(doctorId).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "expert";
  return `${slug}@${SYNTHETIC_DOCTOR_EMAIL_DOMAIN}`;
}
var storage = {
  async createUser(data) {
    const hashed = hashPassword(data.password);
    const [user] = await db.insert(users).values({ ...data, password: hashed }).returning();
    return user;
  },
  async getUserByEmail(email) {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  },
  async getUserById(id) {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  },
  async validateUser(email, password) {
    const user = await this.getUserByEmail(email);
    if (!user) return null;
    const hashed = hashPassword(password);
    if (user.password !== hashed) return null;
    return user;
  },
  async updateUser(id, data, tx2) {
    const qb = tx2 ?? db;
    const updateData = { ...data };
    delete updateData.id;
    delete updateData.createdAt;
    if (updateData.password) {
      updateData.password = hashPassword(updateData.password);
    }
    const [user] = await qb.update(users).set(updateData).where(eq(users.id, id)).returning();
    if (updateData.password) {
      await this.syncPairedPasswordFromUser(id, updateData.password, tx2);
    }
    return user;
  },
  // Mirror a hashed password from one side of a paired account to the
  // other. Both `users.password` and `doctors.password` use the same
  // SHA-256 hashing helper, so we copy the hash directly — no re-hashing
  // is needed (and re-hashing would actually break the mirror because
  // it would double-hash). Both helpers no-op when no pair exists, so
  // they are safe to call on solo accounts.
  async syncPairedPasswordFromUser(userId, hashedPassword, tx2) {
    const qb = tx2 ?? db;
    await qb.update(doctors).set({ password: hashedPassword }).where(eq(doctors.userId, userId));
  },
  async syncPairedPasswordFromDoctor(doctorId, hashedPassword, tx2) {
    const qb = tx2 ?? db;
    const [doc] = await qb.select({ userId: doctors.userId }).from(doctors).where(eq(doctors.id, doctorId));
    if (!doc?.userId) return;
    await qb.update(users).set({ password: hashedPassword }).where(eq(users.id, doc.userId));
  },
  async getAllUsers(opts) {
    const q = db.select().from(users).orderBy(desc(users.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },
  async deleteUser(id, tx2) {
    const qb = tx2 ?? db;
    await qb.delete(moodEntries).where(eq(moodEntries.userId, id));
    await qb.delete(journalEntries).where(eq(journalEntries.userId, id));
    await qb.delete(favorites).where(eq(favorites.userId, id));
    await qb.delete(assessmentSubmissions).where(eq(assessmentSubmissions.userId, id));
    await qb.delete(users).where(eq(users.id, id));
  },
  async createMoodEntry(data) {
    const [entry] = await db.insert(moodEntries).values(data).returning();
    return entry;
  },
  async getMoodEntries(userId, startDate, endDate) {
    let conditions = [eq(moodEntries.userId, userId)];
    if (startDate) conditions.push(gte(moodEntries.createdAt, startDate));
    if (endDate) conditions.push(lte(moodEntries.createdAt, endDate));
    return db.select().from(moodEntries).where(and(...conditions)).orderBy(desc(moodEntries.createdAt));
  },
  async getAllMoodEntries() {
    const entries = await db.select({
      id: moodEntries.id,
      userId: moodEntries.userId,
      mood: moodEntries.mood,
      note: moodEntries.note,
      createdAt: moodEntries.createdAt,
      userName: users.fullName
    }).from(moodEntries).leftJoin(users, eq(moodEntries.userId, users.id)).orderBy(desc(moodEntries.createdAt));
    return entries;
  },
  async deleteMoodEntry(id) {
    await db.delete(moodEntries).where(eq(moodEntries.id, id));
  },
  // Lightweight owner lookup used by route-level ownership checks. Returns
  // the row's userId, or null when the row doesn't exist. We deliberately
  // avoid loading the whole row to keep cross-row authorization cheap.
  async getMoodEntryOwner(id) {
    const [row] = await db.select({ userId: moodEntries.userId }).from(moodEntries).where(eq(moodEntries.id, id));
    return row?.userId ?? null;
  },
  async createJournalEntry(data) {
    const [entry] = await db.insert(journalEntries).values(data).returning();
    return entry;
  },
  async getJournalEntries(userId) {
    return db.select().from(journalEntries).where(eq(journalEntries.userId, userId)).orderBy(desc(journalEntries.createdAt));
  },
  async getAllJournalEntries() {
    const entries = await db.select({
      id: journalEntries.id,
      userId: journalEntries.userId,
      content: journalEntries.content,
      tags: journalEntries.tags,
      createdAt: journalEntries.createdAt,
      updatedAt: journalEntries.updatedAt,
      userName: users.fullName
    }).from(journalEntries).leftJoin(users, eq(journalEntries.userId, users.id)).orderBy(desc(journalEntries.createdAt));
    return entries;
  },
  async updateJournalEntry(id, data) {
    const [entry] = await db.update(journalEntries).set({ ...data, updatedAt: /* @__PURE__ */ new Date() }).where(eq(journalEntries.id, id)).returning();
    return entry;
  },
  async deleteJournalEntry(id) {
    await db.delete(journalEntries).where(eq(journalEntries.id, id));
  },
  async getJournalEntryOwner(id) {
    const [row] = await db.select({ userId: journalEntries.userId }).from(journalEntries).where(eq(journalEntries.id, id));
    return row?.userId ?? null;
  },
  async getMusicTracks(category) {
    if (category && category !== "All") {
      return db.select().from(musicTracks).where(eq(musicTracks.category, category));
    }
    return db.select().from(musicTracks);
  },
  async incrementPlayCount(id) {
    await db.update(musicTracks).set({ playCount: sql2`${musicTracks.playCount} + 1` }).where(eq(musicTracks.id, id));
  },
  async createMusicTrack(data) {
    const [track] = await db.insert(musicTracks).values(data).returning();
    return track;
  },
  async updateMusicTrack(id, data) {
    const [track] = await db.update(musicTracks).set(data).where(eq(musicTracks.id, id)).returning();
    return track;
  },
  async deleteMusicTrack(id) {
    await db.delete(favorites).where(eq(favorites.trackId, id));
    await db.delete(musicTracks).where(eq(musicTracks.id, id));
  },
  async toggleFavorite(userId, trackId) {
    const [existing] = await db.select().from(favorites).where(and(eq(favorites.userId, userId), eq(favorites.trackId, trackId)));
    if (existing) {
      await db.delete(favorites).where(eq(favorites.id, existing.id));
      return false;
    }
    await db.insert(favorites).values({ userId, trackId });
    return true;
  },
  async getFavorites(userId) {
    const favs = await db.select({ trackId: favorites.trackId }).from(favorites).where(eq(favorites.userId, userId));
    return favs.map((f) => f.trackId);
  },
  async createAssessment(data) {
    const [sub] = await db.insert(assessmentSubmissions).values(data).returning();
    return sub;
  },
  async getAssessments(userId) {
    return db.select().from(assessmentSubmissions).where(eq(assessmentSubmissions.userId, userId)).orderBy(desc(assessmentSubmissions.createdAt));
  },
  async getAllAssessments() {
    const subs = await db.select({
      id: assessmentSubmissions.id,
      userId: assessmentSubmissions.userId,
      assessmentType: assessmentSubmissions.assessmentType,
      answers: assessmentSubmissions.answers,
      score: assessmentSubmissions.score,
      result: assessmentSubmissions.result,
      createdAt: assessmentSubmissions.createdAt,
      userName: users.fullName
    }).from(assessmentSubmissions).leftJoin(users, eq(assessmentSubmissions.userId, users.id)).orderBy(desc(assessmentSubmissions.createdAt));
    return subs;
  },
  async getActiveAssessmentTemplates() {
    return db.select().from(assessments).where(eq(assessments.isActive, true)).orderBy(desc(assessments.createdAt));
  },
  async getAllAssessmentTemplates() {
    return db.select().from(assessments).orderBy(desc(assessments.createdAt));
  },
  async getAssessmentTemplate(id) {
    const [a] = await db.select().from(assessments).where(eq(assessments.id, id));
    return a;
  },
  async createAssessmentTemplate(data) {
    const [a] = await db.insert(assessments).values(data).returning();
    return a;
  },
  async updateAssessmentTemplate(id, data) {
    const [a] = await db.update(assessments).set(data).where(eq(assessments.id, id)).returning();
    return a;
  },
  async deleteAssessmentTemplate(id) {
    await db.delete(assessments).where(eq(assessments.id, id));
  },
  async getAdminUser(username) {
    const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.username, username));
    return admin;
  },
  async getAdminUserByEmail(email) {
    const normalized = email.trim().toLowerCase();
    const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.email, normalized));
    return admin;
  },
  async validateAdmin(username, password) {
    const admin = await this.getAdminUser(username);
    if (!admin) return false;
    const hashed = hashPassword(password);
    return admin.password === hashed;
  },
  async ensureDefaultAdmin() {
    const existing = await this.getAdminUser("admin");
    const hashed = hashPassword("admin123");
    const seedEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase() || null;
    if (!existing) {
      await db.insert(adminUsers).values({ username: "admin", password: hashed, email: seedEmail });
    } else {
      const updates = {};
      if (existing.password !== hashed) updates.password = hashed;
      if (seedEmail && !existing.email) updates.email = seedEmail;
      if (Object.keys(updates).length > 0) {
        await db.update(adminUsers).set(updates).where(eq(adminUsers.username, "admin"));
      }
    }
  },
  async storeAdminPasswordResetToken(email, hashedToken, expiry) {
    const normalized = email.trim().toLowerCase();
    await db.update(adminUsers).set({ passwordResetToken: hashedToken, passwordResetExpiry: expiry }).where(eq(adminUsers.email, normalized));
  },
  async getAdminByPasswordResetToken(hashedToken) {
    const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.passwordResetToken, hashedToken));
    return admin || null;
  },
  // Atomic single-use reset for admins: matches on hashed token AND non-expired
  // in the WHERE clause and clears both fields in the same UPDATE. Two concurrent
  // requests with the same token can't both succeed, and a token whose expiry
  // just passed can't sneak through between a pre-check and the update.
  async resetAdminPasswordByToken(hashedToken, newPassword) {
    const hashed = hashPassword(newPassword);
    const [updated] = await db.update(adminUsers).set({
      password: hashed,
      passwordResetToken: null,
      passwordResetExpiry: null
    }).where(
      and(
        eq(adminUsers.passwordResetToken, hashedToken),
        gte(adminUsers.passwordResetExpiry, /* @__PURE__ */ new Date())
      )
    ).returning();
    return updated || null;
  },
  async getDashboardStats() {
    const [userCount] = await db.select({ count: count() }).from(users);
    const [moodCount] = await db.select({ count: count() }).from(moodEntries);
    const [journalCount] = await db.select({ count: count() }).from(journalEntries);
    const [assessmentCount] = await db.select({ count: count() }).from(assessmentSubmissions);
    const [trackCount] = await db.select({ count: count() }).from(musicTracks);
    const today = /* @__PURE__ */ new Date();
    today.setHours(0, 0, 0, 0);
    const [todayMoods] = await db.select({ count: count() }).from(moodEntries).where(gte(moodEntries.createdAt, today));
    const moodDistribution = await db.select({
      mood: moodEntries.mood,
      count: count()
    }).from(moodEntries).groupBy(moodEntries.mood);
    return {
      totalUsers: userCount.count,
      totalMoodEntries: moodCount.count,
      totalJournalEntries: journalCount.count,
      totalAssessments: assessmentCount.count,
      totalTracks: trackCount.count,
      todayMoodEntries: todayMoods.count,
      moodDistribution
    };
  },
  async storePasswordResetToken(email, hashedToken, expiry) {
    await db.update(users).set({
      passwordResetToken: hashedToken,
      passwordResetExpiry: expiry
    }).where(eq(users.email, email));
  },
  async validatePasswordResetToken(email, hashedToken) {
    const user = await this.getUserByEmail(email);
    if (!user) return false;
    if (!user.passwordResetToken || !user.passwordResetExpiry) return false;
    if (user.passwordResetToken !== hashedToken) return false;
    if (/* @__PURE__ */ new Date() > user.passwordResetExpiry) return false;
    return true;
  },
  async resetPassword(email, newPassword, tx2) {
    const qb = tx2 ?? db;
    const hashed = hashPassword(newPassword);
    const [updated] = await qb.update(users).set({
      password: hashed,
      passwordResetToken: null,
      passwordResetExpiry: null
    }).where(eq(users.email, email.trim().toLowerCase())).returning();
    if (updated) {
      await this.syncPairedPasswordFromUser(updated.id, hashed, tx2);
    }
    return updated ? { id: updated.id, hash: hashed } : null;
  },
  async getUserByPasswordResetToken(hashedToken) {
    const [user] = await db.select().from(users).where(eq(users.passwordResetToken, hashedToken));
    return user || null;
  },
  // Atomic single-use reset: we match on hashed token AND non-expired in the
  // WHERE clause and clear both fields in the same UPDATE. Two concurrent
  // requests with the same token can't both succeed, and a token whose expiry
  // just passed can't sneak through between a pre-check and the update.
  async resetPasswordByToken(hashedToken, newPassword, tx2) {
    const qb = tx2 ?? db;
    const hashed = hashPassword(newPassword);
    const [updated] = await qb.update(users).set({
      password: hashed,
      passwordResetToken: null,
      passwordResetExpiry: null
    }).where(
      and(
        eq(users.passwordResetToken, hashedToken),
        gte(users.passwordResetExpiry, /* @__PURE__ */ new Date())
      )
    ).returning();
    if (updated) {
      await this.syncPairedPasswordFromUser(updated.id, hashed, tx2);
    }
    return updated || null;
  },
  async seedMusicTracks() {
    const [existing] = await db.select({ count: count() }).from(musicTracks);
    if (Number(existing.count) > 0) return;
    const SH = (n) => `https://www.soundhelix.com/examples/mp3/SoundHelix-Song-${n}.mp3`;
    const tracks = [
      { title: "Morning Meditation", artist: "Zen Masters", duration: "10:00", category: "Meditation", playCount: 0, audioUrl: SH(1) },
      { title: "Deep Breath Flow", artist: "Mindful Audio", duration: "8:30", category: "Meditation", playCount: 0, audioUrl: SH(2) },
      { title: "Inner Peace Guide", artist: "Calm Collective", duration: "12:00", category: "Meditation", playCount: 0, audioUrl: SH(3) },
      { title: "Dreamscape Lullaby", artist: "Sleep Sounds", duration: "15:00", category: "Sleep", playCount: 0, audioUrl: SH(4) },
      { title: "Moonlight Drift", artist: "Night Waves", duration: "20:00", category: "Sleep", playCount: 0, audioUrl: SH(5) },
      { title: "Starlight Serenade", artist: "Dream Weaver", duration: "18:00", category: "Sleep", playCount: 0, audioUrl: SH(6) },
      { title: "Calm Waters", artist: "Relief Audio", duration: "7:00", category: "Stress Relief", playCount: 0, audioUrl: SH(7) },
      { title: "Tension Release", artist: "Relax Zone", duration: "9:30", category: "Stress Relief", playCount: 0, audioUrl: SH(8) },
      { title: "Peaceful Mind", artist: "Serenity Sounds", duration: "11:00", category: "Stress Relief", playCount: 0, audioUrl: SH(9) },
      { title: "Deep Focus Alpha", artist: "Brain Waves", duration: "25:00", category: "Focus", playCount: 0, audioUrl: SH(10) },
      { title: "Study Session", artist: "Concentration FM", duration: "30:00", category: "Focus", playCount: 0, audioUrl: SH(11) },
      { title: "Productivity Flow", artist: "Work Music", duration: "22:00", category: "Focus", playCount: 0, audioUrl: SH(12) },
      { title: "Forest Morning", artist: "Nature Audio", duration: "14:00", category: "Nature Sounds", playCount: 0, audioUrl: SH(13) },
      { title: "Ocean Breeze", artist: "Sea Sounds", duration: "16:00", category: "Nature Sounds", playCount: 0, audioUrl: SH(14) },
      { title: "Mountain Stream", artist: "Wilderness", duration: "13:00", category: "Nature Sounds", playCount: 0, audioUrl: SH(15) },
      { title: "Gentle Strings", artist: "Classical Calm", duration: "6:00", category: "Instrumental", playCount: 0, audioUrl: SH(16) },
      { title: "Acoustic Journey", artist: "Guitar Dreams", duration: "8:00", category: "Instrumental", playCount: 0, audioUrl: SH(17) },
      { title: "Flute Whispers", artist: "Wind Ensemble", duration: "7:30", category: "Instrumental", playCount: 0, audioUrl: SH(1) },
      { title: "432Hz Harmony", artist: "Frequency Lab", duration: "20:00", category: "Healing Frequencies", playCount: 0, audioUrl: SH(2) },
      { title: "528Hz Love Signal", artist: "Tone Therapy", duration: "15:00", category: "Healing Frequencies", playCount: 0, audioUrl: SH(3) },
      { title: "Chakra Balance", artist: "Energy Healers", duration: "18:00", category: "Healing Frequencies", playCount: 0, audioUrl: SH(4) },
      { title: "Moonlit Keys", artist: "Piano Dreams", duration: "5:00", category: "Soft Piano", playCount: 0, audioUrl: SH(5) },
      { title: "Gentle Nocturne", artist: "Keys of Calm", duration: "6:30", category: "Soft Piano", playCount: 0, audioUrl: SH(6) },
      { title: "Silent Reflection", artist: "Piano Whispers", duration: "4:45", category: "Soft Piano", playCount: 0, audioUrl: SH(7) },
      { title: "Gentle Rain Fall", artist: "Rain Studio", duration: "30:00", category: "Rain Sounds", playCount: 0, audioUrl: SH(8) },
      { title: "Thunderstorm Calm", artist: "Storm Audio", duration: "25:00", category: "Rain Sounds", playCount: 0, audioUrl: SH(9) },
      { title: "Window Rain", artist: "Cozy Sounds", duration: "20:00", category: "Rain Sounds", playCount: 0, audioUrl: SH(10) },
      { title: "Sunrise Energy", artist: "Positive Vibes", duration: "8:00", category: "Positive Energy", playCount: 0, audioUrl: SH(11) },
      { title: "Joy Frequency", artist: "Happy Tones", duration: "10:00", category: "Positive Energy", playCount: 0, audioUrl: SH(12) },
      { title: "Uplift Anthem", artist: "Good Energy Co", duration: "7:00", category: "Positive Energy", playCount: 0, audioUrl: SH(13) }
    ];
    await db.insert(musicTracks).values(tracks);
  },
  async seedDoctors() {
    const defaultExpertPassword = hashPassword("expert123");
    const [existing] = await db.select({ count: count() }).from(doctors);
    const PHOTO = (n) => `https://i.pravatar.cc/300?img=${n}`;
    const demoDoctors = [
      {
        name: "Dr. Sarah Patel",
        doctorId: "DOC-SARAH-001",
        email: "sarah@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Psychiatrist",
        area: "Bandra West",
        city: "Mumbai",
        pincode: "400050",
        experienceYears: 12,
        photoUrl: PHOTO(47),
        availability: { Monday: ["9:00 AM", "10:00 AM", "11:00 AM", "2:00 PM", "3:00 PM"], Wednesday: ["9:00 AM", "10:00 AM", "11:00 AM", "2:00 PM"], Friday: ["10:00 AM", "11:00 AM", "3:00 PM", "4:00 PM"] },
        skills: ["Anxiety Disorders", "Depression", "OCD", "PTSD", "Mood Disorders"],
        consultationModes: ["Video Call", "Audio Call", "In Clinic"],
        specialties: ["Adult Psychiatry", "Anxiety", "Depression", "Mood Disorders"],
        languages: ["English", "Hindi", "Gujarati"],
        rating: "4.8",
        consultationFee: 2e3,
        status: "active"
      },
      {
        name: "Dr. Arjun Mehta",
        doctorId: "DOC-ARJUN-002",
        email: "arjun@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Psychologist",
        area: "Koramangala",
        city: "Bengaluru",
        pincode: "560034",
        experienceYears: 8,
        photoUrl: PHOTO(13),
        availability: { Tuesday: ["10:00 AM", "11:00 AM", "12:00 PM", "4:00 PM"], Thursday: ["10:00 AM", "11:00 AM", "4:00 PM", "5:00 PM"], Saturday: ["9:00 AM", "10:00 AM", "11:00 AM"] },
        skills: ["Cognitive Behavioral Therapy", "Mindfulness", "Relationship Issues", "Work Stress"],
        consultationModes: ["Video Call", "Chat", "In Clinic"],
        specialties: ["CBT", "Anxiety", "Relationship Issues", "Career Stress"],
        languages: ["English", "Hindi", "Kannada"],
        rating: "4.7",
        consultationFee: 1800,
        status: "active"
      },
      {
        name: "Dr. Priya Sharma",
        doctorId: "DOC-PRIYA-003",
        email: "priya@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Therapist",
        area: "Defence Colony",
        city: "New Delhi",
        pincode: "110024",
        experienceYears: 15,
        photoUrl: PHOTO(45),
        availability: { Monday: ["11:00 AM", "12:00 PM", "3:00 PM"], Tuesday: ["11:00 AM", "12:00 PM"], Wednesday: ["3:00 PM", "4:00 PM", "5:00 PM"], Friday: ["11:00 AM", "12:00 PM"] },
        skills: ["Trauma Therapy", "EMDR", "Grief Counseling", "Family Therapy", "Child Psychology"],
        consultationModes: ["Video Call", "In Clinic", "At Home"],
        specialties: ["Trauma", "PTSD", "Grief", "Family Therapy"],
        languages: ["English", "Hindi"],
        rating: "4.9",
        consultationFee: 2500,
        status: "active"
      },
      {
        name: "Dr. Kavita Reddy",
        doctorId: "DOC-KAVITA-004",
        email: "kavita@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Counselor",
        area: "Jubilee Hills",
        city: "Hyderabad",
        pincode: "500033",
        experienceYears: 6,
        photoUrl: PHOTO(32),
        availability: { Monday: ["9:00 AM", "10:00 AM", "2:00 PM", "3:00 PM"], Wednesday: ["9:00 AM", "10:00 AM", "2:00 PM"], Friday: ["9:00 AM", "11:00 AM", "3:00 PM"] },
        skills: ["Career Counseling", "Stress Management", "Self-Esteem", "Personal Development"],
        consultationModes: ["Video Call", "Audio Call", "Chat"],
        specialties: ["Career Counseling", "Work Stress", "Personal Growth", "Self-Esteem"],
        languages: ["English", "Hindi", "Telugu"],
        rating: "4.6",
        consultationFee: 1200,
        status: "active"
      },
      {
        name: "Dr. Rohit Nair",
        doctorId: "DOC-ROHIT-005",
        email: "rohit@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Life Coach",
        area: "Anna Nagar",
        city: "Chennai",
        pincode: "600040",
        experienceYears: 10,
        photoUrl: PHOTO(60),
        availability: { Tuesday: ["8:00 AM", "9:00 AM", "5:00 PM", "6:00 PM"], Thursday: ["8:00 AM", "9:00 AM", "5:00 PM"], Saturday: ["10:00 AM", "11:00 AM", "12:00 PM"] },
        skills: ["Goal Setting", "Habit Building", "Mindset Coaching", "Executive Coaching", "Productivity"],
        consultationModes: ["Video Call", "Audio Call", "Chat", "In Clinic"],
        specialties: ["Goal Setting", "Productivity", "Mindset", "Leadership"],
        languages: ["English", "Malayalam", "Tamil"],
        rating: "4.7",
        consultationFee: 1500,
        status: "active"
      },
      {
        name: "Dr. Meera Iyer",
        doctorId: "DOC-MEERA-006",
        email: "meera@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Neurologist",
        area: "Aundh",
        city: "Pune",
        pincode: "411007",
        experienceYears: 18,
        photoUrl: PHOTO(49),
        availability: { Monday: ["10:00 AM", "11:00 AM", "3:00 PM"], Thursday: ["10:00 AM", "11:00 AM", "3:00 PM", "4:00 PM"], Saturday: ["9:00 AM", "10:00 AM", "11:00 AM"] },
        skills: ["Cognitive Assessment", "Headache Management", "Sleep Disorders", "Memory Disorders", "Neurological Rehab"],
        consultationModes: ["Video Call", "In Clinic"],
        specialties: ["Cognitive Health", "Sleep Disorders", "Memory", "Headache"],
        languages: ["English", "Hindi", "Marathi", "Tamil"],
        rating: "4.9",
        consultationFee: 3e3,
        status: "active"
      }
    ];
    const existingRows = await db.select({
      doctorId: doctors.doctorId,
      email: doctors.email,
      password: doctors.password,
      photoUrl: doctors.photoUrl
    }).from(doctors);
    const existingDoctorIds = new Set(existingRows.map((d) => d.doctorId));
    const existingEmails = new Set(existingRows.map((d) => (d.email ?? "").toLowerCase()).filter((e) => e.length > 0));
    const toInsert = demoDoctors.filter((d) => !existingDoctorIds.has(d.doctorId) && !existingEmails.has(d.email.toLowerCase()));
    if (toInsert.length > 0) {
      await db.insert(doctors).values(toInsert).onConflictDoNothing();
    }
    for (const demo of demoDoctors) {
      const existing2 = existingRows.find((r) => r.doctorId === demo.doctorId);
      if (!existing2) continue;
      const updates = {};
      if (!existing2.email || isSyntheticDoctorEmail(existing2.email)) updates.email = demo.email;
      if (!existing2.password) updates.password = demo.password;
      if (!existing2.photoUrl && demo.photoUrl) updates.photoUrl = demo.photoUrl;
      if (Object.keys(updates).length > 0) {
        await db.update(doctors).set(updates).where(eq(doctors.doctorId, demo.doctorId));
      }
    }
  },
  async seedDoctorServicesAndPackages() {
    const [existingSvc] = await db.select({ count: count() }).from(doctorServices);
    if (Number(existingSvc.count) > 0) return;
    const allDoctors = await db.select().from(doctors).where(eq(doctors.status, "active"));
    const servicesByType = {
      Psychiatrist: [
        { name: "Initial Psychiatric Evaluation", description: "Comprehensive first assessment covering mental health history, current symptoms, and personalised treatment planning.", category: "Consultation", durationMins: 60, fee: 2e3, consultationMode: "Video Call" },
        { name: "Medication Management", description: "Review and adjustment of psychiatric medications with progress tracking and side-effect monitoring.", category: "Follow-up", durationMins: 30, fee: 1200, consultationMode: "Video Call" },
        { name: "Psychiatric Follow-up Session", description: "Regular follow-up to monitor treatment progress, adjust plans, and provide ongoing support.", category: "Follow-up", durationMins: 45, fee: 1500, consultationMode: "Audio Call" }
      ],
      Psychologist: [
        { name: "Psychological Assessment", description: "Standardised tests and in-depth clinical interview to identify mental health patterns and strengths.", category: "Assessment", durationMins: 90, fee: 3e3, consultationMode: "Video Call" },
        { name: "Cognitive Behavioural Therapy (CBT)", description: "Evidence-based therapy targeting thought patterns and behaviours that contribute to emotional distress.", category: "Therapy", durationMins: 60, fee: 1800, consultationMode: "Video Call" },
        { name: "Individual Psychotherapy", description: "One-on-one therapy to explore emotions, relationships, and personal challenges in a safe space.", category: "Therapy", durationMins: 60, fee: 2e3, consultationMode: "In Clinic" }
      ],
      Therapist: [
        { name: "Individual Therapy Session", description: "Personalised therapeutic support for managing emotions, relationships, and life transitions.", category: "Therapy", durationMins: 60, fee: 2500, consultationMode: "Video Call" },
        { name: "Trauma-Focused Therapy (EMDR)", description: "Specialised EMDR sessions to process traumatic memories and reduce their emotional impact.", category: "Therapy", durationMins: 75, fee: 3e3, consultationMode: "In Clinic" },
        { name: "Grief & Loss Counselling", description: "Compassionate support for navigating grief, bereavement, and significant life losses.", category: "Counselling", durationMins: 60, fee: 2200, consultationMode: "Video Call" }
      ],
      Counselor: [
        { name: "Career Counselling Session", description: "Explore career options, overcome work-related stress, and create actionable plans for professional growth.", category: "Counselling", durationMins: 60, fee: 1200, consultationMode: "Video Call" },
        { name: "Stress & Anxiety Management", description: "Practical techniques and coping strategies to reduce stress, anxiety, and overwhelm in daily life.", category: "Counselling", durationMins: 45, fee: 1e3, consultationMode: "Audio Call" },
        { name: "Relationship & Communication Skills", description: "Build healthier communication patterns and strengthen personal and professional relationships.", category: "Counselling", durationMins: 60, fee: 1200, consultationMode: "Chat" }
      ],
      "Life Coach": [
        { name: "Life Coaching Discovery Session", description: "Identify your goals, values, and limiting beliefs to build a clear and motivated life direction.", category: "Coaching", durationMins: 60, fee: 1500, consultationMode: "Video Call" },
        { name: "Goal Setting & Accountability", description: "Set SMART goals, build action plans, and receive weekly accountability support for real results.", category: "Coaching", durationMins: 45, fee: 1200, consultationMode: "Video Call" },
        { name: "Mindset & Habit Coaching", description: "Rewire thought patterns, build empowering habits, and unlock your highest potential.", category: "Coaching", durationMins: 60, fee: 1500, consultationMode: "Audio Call" }
      ],
      Neurologist: [
        { name: "Neurological Consultation", description: "Expert consultation for headaches, memory issues, sleep disorders, and other neurological concerns.", category: "Consultation", durationMins: 45, fee: 3e3, consultationMode: "In Clinic" },
        { name: "Cognitive Health Assessment", description: "Detailed cognitive evaluation for memory, attention, and executive function using validated tools.", category: "Assessment", durationMins: 90, fee: 4e3, consultationMode: "In Clinic" },
        { name: "Sleep Disorder Evaluation", description: "Comprehensive assessment and management plan for insomnia, sleep apnea, and circadian disorders.", category: "Consultation", durationMins: 60, fee: 2500, consultationMode: "Video Call" }
      ]
    };
    const packagesByType = {
      Psychiatrist: [
        { name: "Monthly Wellness Plan", description: "4 sessions over 30 days for consistent psychiatric care, medication review, and mental health monitoring.", sessions: 4, validityDays: 30, fee: 6500, originalFee: 8e3 },
        { name: "Quarterly Mental Health Programme", description: "12 sessions over 90 days for deep, sustained psychiatric support and long-term wellness.", sessions: 12, validityDays: 90, fee: 18e3, originalFee: 24e3 }
      ],
      Psychologist: [
        { name: "Therapy Starter Pack", description: "4 CBT or psychotherapy sessions to get started on your mental health journey with professional guidance.", sessions: 4, validityDays: 30, fee: 6500, originalFee: 8e3 },
        { name: "Transformation Programme", description: "8 sessions over 60 days for a comprehensive psychological transformation with measurable outcomes.", sessions: 8, validityDays: 60, fee: 12e3, originalFee: 16e3 }
      ],
      Therapist: [
        { name: "Healing Foundations Pack", description: "4 therapy sessions designed to build foundational coping skills and a personalised healing roadmap.", sessions: 4, validityDays: 30, fee: 8500, originalFee: 1e4 },
        { name: "Deep Healing Journey", description: "10 intensive sessions over 90 days for profound emotional healing and lasting therapeutic change.", sessions: 10, validityDays: 90, fee: 2e4, originalFee: 25e3 }
      ],
      Counselor: [
        { name: "Clarity Pack", description: "4 counselling sessions to gain clarity, set priorities, and overcome immediate life challenges.", sessions: 4, validityDays: 30, fee: 4e3, originalFee: 4800 },
        { name: "Growth & Resilience Programme", description: "8 sessions over 60 days to build resilience, improve wellbeing, and achieve personal growth goals.", sessions: 8, validityDays: 60, fee: 7500, originalFee: 9600 }
      ],
      "Life Coach": [
        { name: "Momentum Starter", description: "4 coaching sessions to spark momentum, set clear goals, and build the habits that drive real results.", sessions: 4, validityDays: 30, fee: 5e3, originalFee: 6e3 },
        { name: "90-Day Life Transformation", description: "12 coaching sessions over 90 days for a full mindset and lifestyle overhaul with ongoing accountability.", sessions: 12, validityDays: 90, fee: 14e3, originalFee: 18e3 }
      ],
      Neurologist: [
        { name: "Neuro Care Follow-up Pack", description: "3 follow-up consultations to monitor neurological health, review investigations, and adjust management.", sessions: 3, validityDays: 60, fee: 7500, originalFee: 9e3 },
        { name: "Comprehensive Brain Health Programme", description: "6 sessions over 90 days including assessments, consultations, and a personalised brain health plan.", sessions: 6, validityDays: 90, fee: 16e3, originalFee: 22e3 }
      ]
    };
    const fallbackServices = [
      { name: "Initial Consultation", description: "A thorough first session to understand your concerns, history, and goals.", category: "Consultation", durationMins: 60, fee: 1500, consultationMode: "Video Call" },
      { name: "Follow-up Session", description: "Regular check-in to track progress and refine your personalised plan.", category: "Follow-up", durationMins: 45, fee: 1200, consultationMode: "Video Call" },
      { name: "Intensive Support Session", description: "Extended session for deeper exploration and targeted therapeutic work.", category: "Therapy", durationMins: 75, fee: 2e3, consultationMode: "In Clinic" }
    ];
    const fallbackPackages = [
      { name: "Starter Pack", description: "4 sessions over 30 days to begin your wellness journey.", sessions: 4, validityDays: 30, fee: 5e3, originalFee: 6e3 },
      { name: "Growth Programme", description: "8 sessions over 60 days for sustained progress and lasting change.", sessions: 8, validityDays: 60, fee: 9e3, originalFee: 12e3 }
    ];
    for (const doctor of allDoctors) {
      const svcs = servicesByType[doctor.expertType] ?? fallbackServices;
      await db.insert(doctorServices).values(svcs.map((s) => ({ ...s, doctorId: doctor.id, isActive: true })));
      const pkgs = packagesByType[doctor.expertType] ?? fallbackPackages;
      await db.insert(doctorPackages).values(pkgs.map((p) => ({ ...p, doctorId: doctor.id, isActive: true })));
    }
  },
  async getActiveDoctors() {
    return db.select({
      id: doctors.id,
      name: doctors.name,
      photoUrl: doctors.photoUrl,
      doctorId: doctors.doctorId,
      expertType: doctors.expertType,
      area: doctors.area,
      city: doctors.city,
      pincode: doctors.pincode,
      experienceYears: doctors.experienceYears,
      availability: doctors.availability,
      skills: doctors.skills,
      consultationModes: doctors.consultationModes,
      specialties: doctors.specialties,
      languages: doctors.languages,
      rating: doctors.rating,
      consultationFee: doctors.consultationFee,
      status: doctors.status,
      createdAt: doctors.createdAt,
      displayCode: doctors.displayCode,
      qualifications: doctors.qualifications,
      userId: doctors.userId
    }).from(doctors).where(eq(doctors.status, "active")).orderBy(desc(doctors.createdAt));
  },
  async getAllDoctors(opts) {
    const q = db.select().from(doctors).orderBy(desc(doctors.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },
  async getDoctorById(id) {
    const [doc] = await db.select().from(doctors).where(eq(doctors.id, id));
    return doc;
  },
  async createDoctor(data, tx2) {
    const { displayCode: _ignoredCode, ...clean } = data || {};
    const email = typeof clean.email === "string" ? clean.email.trim().toLowerCase() : "";
    if (!email) {
      throw new Error("Doctor email is required");
    }
    clean.email = email;
    const qb = tx2 ?? db;
    const [doc] = await qb.insert(doctors).values(clean).returning();
    let pairedUserId = null;
    if (doc.password && !isSyntheticDoctorEmail(doc.email)) {
      const [existingUser] = await qb.select().from(users).where(eq(users.email, doc.email));
      if (existingUser) {
        pairedUserId = existingUser.id;
        if (existingUser.password !== doc.password) {
          await qb.update(users).set({ password: doc.password }).where(eq(users.id, existingUser.id));
        }
      } else {
        const [newUser] = await qb.insert(users).values({
          fullName: doc.name,
          email: doc.email,
          phone: "0000000000",
          password: doc.password
        }).returning();
        pairedUserId = newUser.id;
      }
    }
    const updates = {};
    if (pairedUserId) updates.userId = pairedUserId;
    if (!doc.displayCode) {
      updates.displayCode = formatExpertDisplayCode({
        expertType: doc.expertType,
        year: new Date(doc.createdAt).getFullYear(),
        serial: doc.id
      });
    }
    if (Object.keys(updates).length > 0) {
      const [updated] = await qb.update(doctors).set(updates).where(eq(doctors.id, doc.id)).returning();
      return updated;
    }
    return doc;
  },
  // Run on server boot BEFORE any code path that depends on every expert
  // having an email (and before drizzle pushes the NOT NULL constraint).
  // Any expert row with a NULL or empty email gets a clearly-synthetic
  // placeholder so:
  //   * the column can safely flip to NOT NULL,
  //   * the password-reset endpoint won't silently send into the void
  //     (the synthetic .local domain bounces, which is the loud signal we
  //     want admins to notice and replace with a real address),
  //   * existing seeded demo experts already have real emails so this is
  //     effectively a no-op for the standard dataset.
  async backfillDoctorEmails() {
    const rows = await db.select({ id: doctors.id, doctorId: doctors.doctorId, email: doctors.email }).from(doctors).where(or(isNull(doctors.email), eq(doctors.email, "")));
    if (rows.length === 0) return;
    const taken = new Set(
      (await db.select({ email: doctors.email }).from(doctors).where(isNotNull(doctors.email))).map((r) => (r.email ?? "").toLowerCase()).filter((e) => e.length > 0)
    );
    for (const r of rows) {
      let candidate = syntheticDoctorEmail(r.doctorId);
      let suffix = 1;
      while (taken.has(candidate.toLowerCase())) {
        candidate = syntheticDoctorEmail(`${r.doctorId}-${suffix}`);
        suffix += 1;
      }
      taken.add(candidate.toLowerCase());
      await db.update(doctors).set({ email: candidate }).where(eq(doctors.id, r.id));
    }
  },
  // Pair every expert with a patient profile under one login. Idempotent:
  //   * Doctors already carrying a userId are skipped.
  //   * Doctors whose email is the synthetic placeholder
  //     (`<doctorId>@no-email.imperfectly.local`) are skipped — pairing them
  //     would seed bogus patient rows. An admin needs to set a real email
  //     first; the next boot then pairs them automatically.
  //   * Doctors whose email matches an existing user link to that user
  //     (no duplicate row created).
  //   * Otherwise a new patient row is created with the doctor's name,
  //     email, and the SAME already-hashed password (both tables hash with
  //     the same SESSION_SECRET, so logins on either side validate
  //     identically). Phone is required by `users` but we don't have one
  //     for the expert — we use an obvious placeholder the user can update
  //     from the patient profile screen.
  async pairExpertsWithPatientProfiles() {
    const unpaired = await db.select().from(doctors).where(isNull(doctors.userId));
    for (const doc of unpaired) {
      if (!doc.email || !doc.password) continue;
      if (isSyntheticDoctorEmail(doc.email)) continue;
      const [existingUser] = await db.select().from(users).where(eq(users.email, doc.email));
      let userId;
      if (existingUser) {
        userId = existingUser.id;
        if (existingUser.password !== doc.password) {
          await db.update(users).set({ password: doc.password }).where(eq(users.id, existingUser.id));
        }
      } else {
        const [newUser] = await db.insert(users).values({
          fullName: doc.name,
          email: doc.email,
          phone: "0000000000",
          password: doc.password
        }).returning();
        userId = newUser.id;
      }
      await db.update(doctors).set({ userId }).where(eq(doctors.id, doc.id));
    }
  },
  // Run on server boot. Generates displayCode for any doctor that doesn't
  // have one yet (e.g. seeded rows or rows created before this column
  // existed). Idempotent: rows already carrying a code are left untouched
  // so the public ID stays stable across restarts.
  async backfillDoctorDisplayCodes() {
    const rows = await db.select().from(doctors).orderBy(doctors.id);
    for (const d of rows) {
      if (d.displayCode) continue;
      const code = formatExpertDisplayCode({
        expertType: d.expertType,
        year: new Date(d.createdAt).getFullYear(),
        serial: d.id
      });
      await db.update(doctors).set({ displayCode: code }).where(eq(doctors.id, d.id));
    }
  },
  async updateDoctor(id, data, tx2) {
    const qb = tx2 ?? db;
    const clean = { ...data };
    if (clean.email !== void 0) {
      const email = typeof clean.email === "string" ? clean.email.trim().toLowerCase() : "";
      if (!email) throw new Error("Doctor email is required");
      clean.email = email;
    }
    let hashedForSync = null;
    if (typeof clean.password === "string" && clean.password.length > 0) {
      const hashed = hashPassword(clean.password);
      clean.password = hashed;
      hashedForSync = hashed;
    } else if (clean.password !== void 0) {
      delete clean.password;
    }
    const [doc] = await qb.update(doctors).set(clean).where(eq(doctors.id, id)).returning();
    if (hashedForSync) {
      await this.syncPairedPasswordFromDoctor(id, hashedForSync);
    }
    return doc;
  },
  async deleteDoctor(id, tx2) {
    const qb = tx2 ?? db;
    await qb.delete(doctors).where(eq(doctors.id, id));
  },
  async setDoctorStatus(id, status, tx2) {
    const qb = tx2 ?? db;
    const [doc] = await qb.update(doctors).set({ status }).where(eq(doctors.id, id)).returning();
    return doc;
  },
  // Clone an existing expert into a new row with a unique doctorId, email,
  // and displayCode. The copy starts as "active" so the admin can review it
  // immediately. We deliberately strip the auto-managed columns (id,
  // createdAt, displayCode) so the new row gets fresh values.
  async duplicateDoctor(id) {
    const src = await this.getDoctorById(id);
    if (!src) throw new Error("Source doctor not found");
    const existing = await db.select({ doctorId: doctors.doctorId, email: doctors.email }).from(doctors);
    const takenIds = new Set(existing.map((r) => r.doctorId));
    const takenEmails = new Set(existing.map((r) => (r.email || "").toLowerCase()).filter(Boolean));
    let newDoctorId = `${src.doctorId}-COPY`;
    let suffix = 2;
    while (takenIds.has(newDoctorId)) {
      newDoctorId = `${src.doctorId}-COPY-${suffix}`;
      suffix += 1;
    }
    const srcEmail = (src.email || "").trim().toLowerCase();
    const at = srcEmail.indexOf("@");
    const local = at > 0 ? srcEmail.slice(0, at) : srcEmail;
    const domain = at > 0 ? srcEmail.slice(at) : "@no-email.imperfectly.local";
    let newEmail = `${local}+copy${domain}`;
    let emailSuffix = 2;
    while (takenEmails.has(newEmail)) {
      newEmail = `${local}+copy${emailSuffix}${domain}`;
      emailSuffix += 1;
    }
    const { id: _id, createdAt: _ca, displayCode: _dc, doctorId: _did, email: _em, ...rest } = src;
    const payload = {
      ...rest,
      doctorId: newDoctorId,
      email: newEmail,
      name: `${src.name} (Copy)`,
      status: "active"
    };
    return this.createDoctor(payload, tx);
  },
  async getDoctorByEmail(email) {
    const [doc] = await db.select().from(doctors).where(eq(doctors.email, email));
    return doc;
  },
  // Reverse lookup used during login to discover whether the user account
  // is paired to an expert profile (so we can issue both tokens up-front).
  async getDoctorByUserId(userId) {
    const [doc] = await db.select().from(doctors).where(eq(doctors.userId, userId));
    return doc;
  },
  async validateDoctor(email, password) {
    const doc = await this.getDoctorByEmail(email);
    if (!doc || !doc.password) return null;
    const hashed = hashPassword(password);
    if (doc.password !== hashed) return null;
    return doc;
  },
  async updateDoctorPassword(id, newPassword, tx2) {
    const qb = tx2 ?? db;
    const hashed = hashPassword(newPassword);
    await qb.update(doctors).set({ password: hashed }).where(eq(doctors.id, id));
    await this.syncPairedPasswordFromDoctor(id, hashed, tx2);
    return hashed;
  },
  async storeDoctorPasswordResetToken(email, hashedToken, expiry) {
    await db.update(doctors).set({
      passwordResetToken: hashedToken,
      passwordResetExpiry: expiry
    }).where(eq(doctors.email, email));
  },
  async getDoctorByPasswordResetToken(hashedToken) {
    const [doc] = await db.select().from(doctors).where(eq(doctors.passwordResetToken, hashedToken));
    return doc || null;
  },
  // Atomic single-use reset for doctors: matches on hashed token AND non-expired
  // in the WHERE clause and clears both fields in the same UPDATE. Two concurrent
  // requests with the same token can't both succeed, and a token whose expiry
  // just passed can't sneak through between a pre-check and the update.
  async resetDoctorPasswordByToken(hashedToken, newPassword, tx2) {
    const qb = tx2 ?? db;
    const hashed = hashPassword(newPassword);
    const [updated] = await qb.update(doctors).set({
      password: hashed,
      passwordResetToken: null,
      passwordResetExpiry: null
    }).where(
      and(
        eq(doctors.passwordResetToken, hashedToken),
        gte(doctors.passwordResetExpiry, /* @__PURE__ */ new Date())
      )
    ).returning();
    if (updated) {
      await this.syncPairedPasswordFromDoctor(updated.id, hashed, tx2);
    }
    return updated ? { ...updated, _newHash: hashed } : null;
  },
  async getAppointmentsByDoctor(doctorId) {
    const rows = await db.select({
      id: appointments.id,
      userId: appointments.userId,
      doctorId: appointments.doctorId,
      appointmentDate: appointments.appointmentDate,
      appointmentTime: appointments.appointmentTime,
      mode: appointments.mode,
      status: appointments.status,
      paymentStatus: appointments.paymentStatus,
      notes: appointments.notes,
      meetingLink: appointments.meetingLink,
      createdAt: appointments.createdAt,
      userName: users.fullName,
      userEmail: users.email,
      userPhone: users.phone,
      userPhoto: users.profileImage,
      serviceId: appointments.serviceId,
      serviceName: doctorServices.name,
      packageId: appointments.packageId,
      packageName: doctorPackages.name,
      subcategoryId: appointments.subcategoryId,
      subcategoryName: serviceSubcategories.name,
      subcategoryFee: serviceSubcategories.fee,
      subcategoryCategoryName: serviceCategories.name,
      subcategoryCategoryIcon: serviceCategories.icon
    }).from(appointments).leftJoin(users, eq(appointments.userId, users.id)).leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id)).leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id)).leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id)).leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id)).where(or(
      eq(appointments.doctorId, doctorId),
      inArray(
        appointments.serviceId,
        db.select({ id: doctorServices.id }).from(doctorServices).where(eq(doctorServices.doctorId, doctorId))
      ),
      inArray(
        appointments.packageId,
        db.select({ id: doctorPackages.id }).from(doctorPackages).where(eq(doctorPackages.doctorId, doctorId))
      )
    )).orderBy(desc(appointments.appointmentDate), desc(appointments.appointmentTime));
    return rows;
  },
  async createAppointment(data, tx2) {
    const qb = tx2 ?? db;
    const [appt] = await qb.insert(appointments).values(data).returning();
    return appt;
  },
  async getAppointmentsByUser(userId) {
    const rows = await db.select({
      id: appointments.id,
      userId: appointments.userId,
      doctorId: appointments.doctorId,
      appointmentDate: appointments.appointmentDate,
      appointmentTime: appointments.appointmentTime,
      mode: appointments.mode,
      status: appointments.status,
      paymentStatus: appointments.paymentStatus,
      notes: appointments.notes,
      meetingLink: appointments.meetingLink,
      createdAt: appointments.createdAt,
      doctorName: doctors.name,
      doctorDisplayCode: doctors.displayCode,
      doctorType: doctors.expertType,
      doctorFee: doctors.consultationFee,
      doctorPhoto: doctors.photoUrl,
      serviceId: appointments.serviceId,
      serviceName: doctorServices.name,
      serviceFee: doctorServices.fee,
      packageId: appointments.packageId,
      packageName: doctorPackages.name,
      packageFee: doctorPackages.fee,
      subcategoryId: appointments.subcategoryId,
      subcategoryName: serviceSubcategories.name,
      subcategoryFee: serviceSubcategories.fee,
      subcategoryCategoryName: serviceCategories.name,
      subcategoryCategoryIcon: serviceCategories.icon
    }).from(appointments).leftJoin(doctors, eq(appointments.doctorId, doctors.id)).leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id)).leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id)).leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id)).leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id)).where(eq(appointments.userId, userId)).orderBy(desc(appointments.createdAt));
    return rows;
  },
  async getAllAppointments(opts) {
    const q = db.select({
      id: appointments.id,
      userId: appointments.userId,
      doctorId: appointments.doctorId,
      appointmentDate: appointments.appointmentDate,
      appointmentTime: appointments.appointmentTime,
      mode: appointments.mode,
      status: appointments.status,
      paymentStatus: appointments.paymentStatus,
      notes: appointments.notes,
      meetingLink: appointments.meetingLink,
      createdAt: appointments.createdAt,
      userName: users.fullName,
      userEmail: users.email,
      userPhone: users.phone,
      doctorName: doctors.name,
      doctorDisplayCode: doctors.displayCode,
      doctorType: doctors.expertType,
      serviceId: appointments.serviceId,
      serviceName: doctorServices.name,
      packageId: appointments.packageId,
      packageName: doctorPackages.name,
      subcategoryId: appointments.subcategoryId,
      subcategoryName: serviceSubcategories.name,
      subcategoryFee: serviceSubcategories.fee,
      subcategoryCategoryName: serviceCategories.name,
      subcategoryCategoryIcon: serviceCategories.icon
    }).from(appointments).leftJoin(users, eq(appointments.userId, users.id)).leftJoin(doctors, eq(appointments.doctorId, doctors.id)).leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id)).leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id)).leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id)).leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id)).orderBy(desc(appointments.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },
  async getAppointmentById(id) {
    const [appt] = await db.select().from(appointments).where(eq(appointments.id, id));
    return appt;
  },
  async getAppointmentByPortalId(portalAppointmentId) {
    const [appt] = await db.select().from(appointments).where(eq(appointments.portalAppointmentId, portalAppointmentId));
    return appt;
  },
  async updateAppointment(id, data, tx2) {
    const qb = tx2 ?? db;
    const clean = { ...data };
    delete clean.id;
    delete clean.createdAt;
    const [appt] = await qb.update(appointments).set(clean).where(eq(appointments.id, id)).returning();
    return appt;
  },
  async deleteAppointment(id) {
    await db.delete(appointments).where(eq(appointments.id, id));
  },
  async getAppointmentNote(appointmentId) {
    const [note] = await db.select().from(appointmentNotes).where(eq(appointmentNotes.appointmentId, appointmentId));
    return note;
  },
  async upsertAppointmentNote(appointmentId, doctorId, data) {
    const [existing] = await db.select({ id: appointmentNotes.id }).from(appointmentNotes).where(eq(appointmentNotes.appointmentId, appointmentId));
    if (existing) {
      const clean = { ...data, updatedAt: /* @__PURE__ */ new Date() };
      delete clean.id;
      delete clean.appointmentId;
      delete clean.doctorId;
      delete clean.createdAt;
      const [updated] = await db.update(appointmentNotes).set(clean).where(eq(appointmentNotes.appointmentId, appointmentId)).returning();
      return updated;
    }
    const [created] = await db.insert(appointmentNotes).values({ appointmentId, doctorId, ...data }).returning();
    return created;
  },
  async getManualSessionNotes(expertPrivatePatientId, doctorId) {
    return db.select().from(manualSessionNotes).where(and(eq(manualSessionNotes.expertPrivatePatientId, expertPrivatePatientId), eq(manualSessionNotes.doctorId, doctorId))).orderBy(desc(manualSessionNotes.createdAt));
  },
  async createManualSessionNote(expertPrivatePatientId, doctorId, data, tx2) {
    const ctx = tx2 ?? db;
    const [created] = await ctx.insert(manualSessionNotes).values({ expertPrivatePatientId, doctorId, ...data }).returning();
    return created;
  },
  async updateManualSessionNote(noteId, doctorId, data) {
    const clean = { ...data, updatedAt: /* @__PURE__ */ new Date() };
    delete clean.id;
    delete clean.doctorId;
    delete clean.expertPrivatePatientId;
    delete clean.createdAt;
    const [updated] = await db.update(manualSessionNotes).set(clean).where(and(eq(manualSessionNotes.id, noteId), eq(manualSessionNotes.doctorId, doctorId))).returning();
    if (!updated) throw new Error("Note not found or forbidden");
    return updated;
  },
  async deleteManualSessionNote(noteId, doctorId) {
    await db.delete(manualSessionNotes).where(and(eq(manualSessionNotes.id, noteId), eq(manualSessionNotes.doctorId, doctorId)));
  },
  // Appointments needing a 24-hour reminder. We pull anything Pending/Confirmed,
  // not yet reminded, and dated today/tomorrow; the cron does precise window filtering
  // (since appointmentDate/Time are stored as separate text columns).
  async getAppointmentsNeedingReminder() {
    const today = /* @__PURE__ */ new Date();
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1e3);
    const dayAfter = new Date(today.getTime() + 48 * 3600 * 1e3);
    const fmt = (d) => d.toISOString().slice(0, 10);
    const candidateDates = [fmt(today), fmt(tomorrow), fmt(dayAfter)];
    const rows = await db.select().from(appointments).where(
      and(
        eq(appointments.reminderSent, false),
        or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed"))
      )
    );
    return rows.filter((r) => candidateDates.includes(r.appointmentDate));
  },
  async markAppointmentReminded(id) {
    await db.update(appointments).set({ reminderSent: true }).where(eq(appointments.id, id));
  },
  // Atomic claim: flip reminderSent to true ONLY if it's still false AND the
  // appointment is still in a remindable state (Pending/Confirmed). Returns
  // true if this tick "won" the claim (caller should send), false if another
  // worker/tick already claimed it OR the row was cancelled/completed/etc.
  // between candidate fetch and claim. Prevents duplicate sends under
  // concurrent crons or restart-induced ticks, and prevents emailing about
  // appointments that no longer exist as scheduled. We claim BEFORE sending
  // and revert on failure to avoid permanently suppressing a row whose send
  // actually failed.
  async claimAppointmentForReminder(id) {
    const updated = await db.update(appointments).set({ reminderSent: true }).where(
      and(
        eq(appointments.id, id),
        eq(appointments.reminderSent, false),
        or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed"))
      )
    ).returning({ id: appointments.id });
    return updated.length > 0;
  },
  async releaseAppointmentReminderClaim(id) {
    await db.update(appointments).set({ reminderSent: false }).where(eq(appointments.id, id));
  },
  // Appointments needing a "starting soon" (~1 hour) reminder. Pulls anything
  // Pending/Confirmed today (the 1h window can only land on a same-day appointment
  // — even an appointment at 00:30 needs a tick from 23:30 the day before, but
  // those tick-times share the same calendar day in practice; we still include
  // tomorrow as a safety net for boundary cases). The cron does precise window
  // filtering since appointmentDate/Time are stored as separate text columns.
  async getAppointmentsNeedingStartingSoonReminder() {
    const today = /* @__PURE__ */ new Date();
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1e3);
    const fmt = (d) => d.toISOString().slice(0, 10);
    const candidateDates = [fmt(today), fmt(tomorrow)];
    const rows = await db.select().from(appointments).where(
      and(
        eq(appointments.startingSoonReminderSent, false),
        or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed"))
      )
    );
    return rows.filter((r) => candidateDates.includes(r.appointmentDate));
  },
  // Atomic claim mirroring claimAppointmentForReminder, but for the second
  // (1-hour) reminder. Flip startingSoonReminderSent to true ONLY if it's
  // still false AND the appointment is still in a remindable state
  // (Pending/Confirmed). This prevents duplicate sends across concurrent
  // ticks or restart-induced re-runs, and prevents emailing about
  // appointments that were cancelled/completed between candidate fetch and
  // claim. We claim BEFORE sending and revert on failure.
  async claimAppointmentForStartingSoonReminder(id) {
    const updated = await db.update(appointments).set({ startingSoonReminderSent: true }).where(
      and(
        eq(appointments.id, id),
        eq(appointments.startingSoonReminderSent, false),
        or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed"))
      )
    ).returning({ id: appointments.id });
    return updated.length > 0;
  },
  async releaseAppointmentStartingSoonReminderClaim(id) {
    await db.update(appointments).set({ startingSoonReminderSent: false }).where(eq(appointments.id, id));
  },
  // Same shape as getAppointmentsNeedingStartingSoonReminder, but keyed off
  // the independent startingSoonPushSent flag. Kept as a parallel method so
  // an SMTP failure (which leaves startingSoonReminderSent flipped) doesn't
  // prevent a follow-up push, and vice versa.
  async getAppointmentsNeedingStartingSoonPush() {
    const today = /* @__PURE__ */ new Date();
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1e3);
    const fmt = (d) => d.toISOString().slice(0, 10);
    const candidateDates = [fmt(today), fmt(tomorrow)];
    const rows = await db.select().from(appointments).where(
      and(
        eq(appointments.startingSoonPushSent, false),
        or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed"))
      )
    );
    return rows.filter((r) => candidateDates.includes(r.appointmentDate));
  },
  // Atomic claim mirroring claimAppointmentForStartingSoonReminder, but for
  // the push channel. Flip startingSoonPushSent to true ONLY if it's still
  // false AND the appointment is still Pending/Confirmed. Independent of
  // the email claim so the two channels never block each other.
  async claimAppointmentForStartingSoonPush(id) {
    const updated = await db.update(appointments).set({ startingSoonPushSent: true }).where(
      and(
        eq(appointments.id, id),
        eq(appointments.startingSoonPushSent, false),
        or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed"))
      )
    ).returning({ id: appointments.id });
    return updated.length > 0;
  },
  async releaseAppointmentStartingSoonPushClaim(id) {
    await db.update(appointments).set({ startingSoonPushSent: false }).where(eq(appointments.id, id));
  },
  // Upsert a push token for a user. Tokens are device-scoped and unique, so
  // if the same physical device re-registers (token rotation, re-login on
  // the same device, or the same device handed to a different user) we
  // re-bind it to the most recent userId rather than creating duplicates —
  // otherwise stale ownership would cause notifications to be delivered to
  // the wrong account on shared devices.
  async upsertUserPushToken(userId, token, platform) {
    const now = /* @__PURE__ */ new Date();
    const [row] = await db.insert(userPushTokens).values({ userId, token, platform: platform ?? null }).onConflictDoUpdate({
      target: userPushTokens.token,
      set: { userId, platform: platform ?? null, updatedAt: now }
    }).returning();
    return row;
  },
  // Unscoped token delete. Used by the push send path when Expo reports
  // DeviceNotRegistered — at that point we KNOW the token is dead and the
  // owner is irrelevant. Never use this in a request-handler path that's
  // driven by user input; use deleteUserPushTokenForUser instead so that
  // one user can't revoke another user's notifications.
  async deleteUserPushToken(token) {
    if (!token) return;
    await db.delete(userPushTokens).where(eq(userPushTokens.token, token));
  },
  // Owner-scoped token delete used by the logout / opt-out endpoint. The
  // WHERE clause requires both userId AND token to match, so an attacker
  // who somehow learned another user's Expo token can't revoke it via the
  // public route. Returns true if a row was deleted (lets the route log
  // attempts that targeted a token the caller doesn't own).
  async deleteUserPushTokenForUser(userId, token) {
    if (!userId || !token) return false;
    const deleted = await db.delete(userPushTokens).where(and(eq(userPushTokens.userId, userId), eq(userPushTokens.token, token))).returning({ id: userPushTokens.id });
    return deleted.length > 0;
  },
  async getUserPushTokens(userId) {
    if (!userId) return [];
    const rows = await db.select({ token: userPushTokens.token }).from(userPushTokens).where(eq(userPushTokens.userId, userId));
    return rows.map((r) => r.token).filter((t) => !!t);
  },
  async getUserIdsWithPushTokens() {
    const rows = await db.select({ userId: userPushTokens.userId }).from(userPushTokens).where(isNotNull(userPushTokens.userId));
    return new Set(rows.map((r) => r.userId).filter((id) => !!id));
  },
  async getOrCreateWallet(userId, tx2) {
    const qb = tx2 ?? db;
    let [wallet] = await qb.select().from(wallets).where(eq(wallets.userId, userId));
    if (!wallet) {
      [wallet] = await qb.insert(wallets).values({ userId, balance: 0 }).returning();
    }
    return wallet;
  },
  async getWalletTransactionByPaymentId(razorpayPaymentId) {
    if (!razorpayPaymentId) return void 0;
    const [tx2] = await db.select().from(walletTransactions).where(eq(walletTransactions.razorpayPaymentId, razorpayPaymentId)).limit(1);
    return tx2;
  },
  async addToWallet(userId, amount, description, opts = {}, tx2) {
    const qb = tx2 ?? db;
    await this.getOrCreateWallet(userId, tx2);
    await qb.update(wallets).set({
      balance: sql2`${wallets.balance} + ${amount}`,
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq(wallets.userId, userId));
    const [{ newBal }] = await qb.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
    const [walletTx] = await qb.insert(walletTransactions).values({
      userId,
      type: "topup",
      amount,
      description,
      razorpayOrderId: opts.razorpayOrderId ?? null,
      razorpayPaymentId: opts.razorpayPaymentId ?? null,
      status: "completed"
    }).returning();
    return { ...walletTx, newBalance: newBal ?? 0 };
  },
  async deductFromWallet(userId, amount, description, appointmentId, tx2) {
    const qb = tx2 ?? db;
    const wallet = await this.getOrCreateWallet(userId, tx2);
    if (wallet.balance < amount) throw new Error("Insufficient wallet balance");
    await qb.update(wallets).set({
      balance: sql2`${wallets.balance} - ${amount}`,
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq(wallets.userId, userId));
    const [{ newBal }] = await qb.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
    const [walletTx] = await qb.insert(walletTransactions).values({
      userId,
      type: "payment",
      amount,
      description,
      appointmentId: appointmentId ?? null,
      status: "completed"
    }).returning();
    return { ...walletTx, newBalance: newBal ?? 0 };
  },
  async refundToWallet(userId, amount, description, appointmentId, tx2) {
    const qb = tx2 ?? db;
    await this.getOrCreateWallet(userId, tx2);
    await qb.update(wallets).set({
      balance: sql2`${wallets.balance} + ${amount}`,
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq(wallets.userId, userId));
    const [{ newBal }] = await qb.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
    const [walletTx] = await qb.insert(walletTransactions).values({
      userId,
      type: "refund",
      amount,
      description,
      appointmentId: appointmentId ?? null,
      status: "completed"
    }).returning();
    return { ...walletTx, newBalance: newBal ?? 0 };
  },
  async getTransactions(userId) {
    return db.select().from(walletTransactions).where(eq(walletTransactions.userId, userId)).orderBy(desc(walletTransactions.createdAt));
  },
  async getAllTransactions(opts) {
    const q = db.select({
      id: walletTransactions.id,
      userId: walletTransactions.userId,
      type: walletTransactions.type,
      amount: walletTransactions.amount,
      description: walletTransactions.description,
      appointmentId: walletTransactions.appointmentId,
      razorpayOrderId: walletTransactions.razorpayOrderId,
      razorpayPaymentId: walletTransactions.razorpayPaymentId,
      status: walletTransactions.status,
      createdAt: walletTransactions.createdAt,
      userName: users.fullName,
      userEmail: users.email
    }).from(walletTransactions).leftJoin(users, eq(walletTransactions.userId, users.id)).orderBy(desc(walletTransactions.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },
  async createInvoice(data, tx2) {
    const qb = tx2 ?? db;
    const invoiceNumber = "INV-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 5).toUpperCase();
    const [inv] = await qb.insert(invoices).values({
      userId: data.userId,
      appointmentId: data.appointmentId ?? null,
      invoiceNumber,
      amount: data.amount,
      discount: data.discount ?? 0,
      finalAmount: data.finalAmount,
      couponCode: data.couponCode ?? null,
      paymentMethod: data.paymentMethod,
      status: "paid"
    }).returning();
    return inv;
  },
  async getInvoicesByUser(userId) {
    return db.select().from(invoices).where(eq(invoices.userId, userId)).orderBy(desc(invoices.createdAt));
  },
  async getInvoiceById(id) {
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
    return inv;
  },
  // Returns the invoice plus everything needed to render a full PDF: the
  // payer (user), the booked appointment, and whichever of doctor /
  // doctor-service / doctor-package / service-subcategory it points at.
  // Returns undefined if the invoice does not exist.
  async getInvoiceWithDetails(id) {
    const [row] = await db.select({
      // invoice
      id: invoices.id,
      userId: invoices.userId,
      appointmentId: invoices.appointmentId,
      invoiceNumber: invoices.invoiceNumber,
      amount: invoices.amount,
      discount: invoices.discount,
      finalAmount: invoices.finalAmount,
      couponCode: invoices.couponCode,
      paymentMethod: invoices.paymentMethod,
      status: invoices.status,
      createdAt: invoices.createdAt,
      // user
      userFullName: users.fullName,
      userEmail: users.email,
      userPhone: users.phone,
      // appointment
      appointmentDate: appointments.appointmentDate,
      appointmentTime: appointments.appointmentTime,
      appointmentMode: appointments.mode,
      // expert
      doctorId: appointments.doctorId,
      doctorName: doctors.name,
      doctorDisplayCode: doctors.displayCode,
      doctorType: doctors.expertType,
      // service / package / subcategory
      serviceName: doctorServices.name,
      serviceFee: doctorServices.fee,
      packageName: doctorPackages.name,
      packageFee: doctorPackages.fee,
      subcategoryName: serviceSubcategories.name,
      subcategoryFee: serviceSubcategories.fee,
      subcategoryCategoryName: serviceCategories.name
    }).from(invoices).leftJoin(users, eq(invoices.userId, users.id)).leftJoin(appointments, eq(invoices.appointmentId, appointments.id)).leftJoin(doctors, eq(appointments.doctorId, doctors.id)).leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id)).leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id)).leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id)).leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id)).where(eq(invoices.id, id)).limit(1);
    return row;
  },
  async getAllInvoices(opts) {
    const q = db.select({
      id: invoices.id,
      userId: invoices.userId,
      appointmentId: invoices.appointmentId,
      invoiceNumber: invoices.invoiceNumber,
      amount: invoices.amount,
      discount: invoices.discount,
      finalAmount: invoices.finalAmount,
      couponCode: invoices.couponCode,
      paymentMethod: invoices.paymentMethod,
      status: invoices.status,
      createdAt: invoices.createdAt,
      userName: users.fullName,
      userEmail: users.email
    }).from(invoices).leftJoin(users, eq(invoices.userId, users.id)).orderBy(desc(invoices.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },
  async createCoupon(data) {
    const [c] = await db.insert(coupons).values({
      code: data.code.toUpperCase(),
      discountPercent: data.discountPercent,
      maxUses: data.maxUses ?? 100,
      // Stored in PAISE; admin UI captures rupees and multiplies by 100.
      maxDiscountAmount: data.maxDiscountAmount ?? null,
      expiryDate: data.expiryDate ? new Date(data.expiryDate) : null,
      isActive: true
    }).returning();
    return c;
  },
  async getAllCoupons() {
    return db.select().from(coupons).orderBy(desc(coupons.createdAt));
  },
  async getCouponByCode(code) {
    const [c] = await db.select().from(coupons).where(eq(coupons.code, code.toUpperCase()));
    return c;
  },
  async updateCoupon(id, data) {
    const clean = { ...data };
    delete clean.id;
    delete clean.createdAt;
    if (clean.expiryDate) clean.expiryDate = new Date(clean.expiryDate);
    const [c] = await db.update(coupons).set(clean).where(eq(coupons.id, id)).returning();
    return c;
  },
  async deleteCoupon(id) {
    await db.delete(coupons).where(eq(coupons.id, id));
  },
  async incrementCouponUse(id, tx2) {
    const qb = tx2 ?? db;
    await qb.update(coupons).set({ usedCount: sql2`${coupons.usedCount} + 1` }).where(eq(coupons.id, id));
  },
  // True iff the user has already redeemed this coupon at least once. Used to
  // enforce the "each user can use each coupon only once" rule on both the
  // validate endpoint (cheap pre-check) and the booking/wallet apply paths
  // (authoritative, race-safe via the unique index on the redemptions table).
  async hasUserRedeemedCoupon(userId, couponId) {
    const [row] = await db.select({ id: couponRedemptions.id }).from(couponRedemptions).where(and(eq(couponRedemptions.userId, userId), eq(couponRedemptions.couponId, couponId))).limit(1);
    return !!row;
  },
  // Atomically reserves a coupon for a user via INSERT ... ON CONFLICT DO
  // NOTHING. Returns true iff a new row was actually inserted (i.e. the user
  // had not redeemed this coupon before). Returns false if a redemption row
  // already exists. This is the race-safe alternative to a pre-check + later
  // insert: even with two concurrent requests, exactly one wins.
  // The invoiceId stays null until the booking is finalized via
  // attachInvoiceToCouponRedemption — that lets failure paths cleanly release
  // an unused reservation through releaseCouponReservation.
  async reserveCouponRedemption(userId, couponId) {
    const inserted = await db.insert(couponRedemptions).values({ userId, couponId, invoiceId: null }).onConflictDoNothing({
      target: [couponRedemptions.userId, couponRedemptions.couponId]
    }).returning({ id: couponRedemptions.id });
    return inserted.length > 0;
  },
  // Releases a reservation that was made via reserveCouponRedemption but
  // never finalized (payment failed, validation failed downstream, etc.).
  // Deletes only rows with invoiceId IS NULL so we never remove a redemption
  // that is already attached to a paid invoice.
  async releaseCouponReservation(userId, couponId) {
    await db.delete(couponRedemptions).where(
      and(
        eq(couponRedemptions.userId, userId),
        eq(couponRedemptions.couponId, couponId),
        isNull(couponRedemptions.invoiceId)
      )
    );
  },
  // Attaches the resulting invoice to a previously reserved redemption,
  // marking the redemption as finalized (no longer eligible for release).
  async attachInvoiceToCouponRedemption(userId, couponId, invoiceId, tx2) {
    const qb = tx2 ?? db;
    await qb.update(couponRedemptions).set({ invoiceId }).where(
      and(
        eq(couponRedemptions.userId, userId),
        eq(couponRedemptions.couponId, couponId)
      )
    );
  },
  async getMedicalRecords(userId) {
    return db.select({ id: medicalRecords.id, userId: medicalRecords.userId, title: medicalRecords.title, fileType: medicalRecords.fileType, fileUrl: medicalRecords.fileUrl, createdAt: medicalRecords.createdAt }).from(medicalRecords).where(eq(medicalRecords.userId, userId)).orderBy(desc(medicalRecords.createdAt));
  },
  async getMedicalRecordById(id) {
    const [rec] = await db.select().from(medicalRecords).where(eq(medicalRecords.id, id));
    return rec;
  },
  async createMedicalRecord(data) {
    const [rec] = await db.insert(medicalRecords).values(data).returning();
    return rec;
  },
  async updateMedicalRecord(id, userId, title) {
    const [rec] = await db.update(medicalRecords).set({ title }).where(eq(medicalRecords.id, id)).returning();
    return rec;
  },
  async deleteMedicalRecord(id) {
    await db.delete(medicalRecords).where(eq(medicalRecords.id, id));
  },
  async getEmergencyContact(userId) {
    const [ec] = await db.select().from(emergencyContacts).where(eq(emergencyContacts.userId, userId));
    return ec;
  },
  async upsertEmergencyContact(userId, data) {
    const existing = await this.getEmergencyContact(userId);
    if (existing) {
      const [ec2] = await db.update(emergencyContacts).set({ ...data, updatedAt: /* @__PURE__ */ new Date() }).where(eq(emergencyContacts.userId, userId)).returning();
      return ec2;
    }
    const [ec] = await db.insert(emergencyContacts).values({ userId, ...data }).returning();
    return ec;
  },
  async getPatientNotes(userId) {
    return db.select().from(patientNotes).where(eq(patientNotes.userId, userId)).orderBy(desc(patientNotes.createdAt));
  },
  async createPatientNote(userId, content, type = "patient") {
    const [note] = await db.insert(patientNotes).values({ userId, content, type }).returning();
    return note;
  },
  async updatePatientNote(id, content) {
    const [note] = await db.update(patientNotes).set({ content, updatedAt: /* @__PURE__ */ new Date() }).where(eq(patientNotes.id, id)).returning();
    return note;
  },
  async deletePatientNote(id) {
    await db.delete(patientNotes).where(eq(patientNotes.id, id));
  },
  async searchExperts(opts) {
    const dbConditions = [eq(doctors.status, "active")];
    if (opts.expertType) dbConditions.push(eq(doctors.expertType, opts.expertType));
    if (opts.feeMin !== void 0) dbConditions.push(gte(doctors.consultationFee, opts.feeMin));
    if (opts.feeMax !== void 0) dbConditions.push(lte(doctors.consultationFee, opts.feeMax));
    if (opts.experience !== void 0) dbConditions.push(gte(doctors.experienceYears, opts.experience));
    if (opts.city) dbConditions.push(ilike(doctors.city, `%${opts.city}%`));
    if (opts.pinCode) dbConditions.push(ilike(doctors.pincode, `%${opts.pinCode}%`));
    let all = await db.select().from(doctors).where(and(...dbConditions));
    const { q, language, feeMin, feeMax, rating, mode, experience, speciality, date, qualification } = opts;
    if (q) {
      const lq = q.toLowerCase();
      all = all.filter(
        (d) => d.name.toLowerCase().includes(lq) || d.expertType.toLowerCase().includes(lq) || d.city && d.city.toLowerCase().includes(lq) || Array.isArray(d.specialties) && d.specialties.some((s) => s.toLowerCase().includes(lq)) || Array.isArray(d.skills) && d.skills.some((s) => s.toLowerCase().includes(lq))
      );
    }
    if (language) all = all.filter((d) => Array.isArray(d.languages) && d.languages.some((l) => l.toLowerCase().includes(language.toLowerCase())));
    if (speciality) all = all.filter((d) => Array.isArray(d.specialties) && d.specialties.some((s) => s.toLowerCase().includes(speciality.toLowerCase())));
    if (qualification) {
      const lq = qualification.toLowerCase();
      all = all.filter((d) => {
        const stored = Array.isArray(d.qualifications) ? d.qualifications : [];
        const effective = stored.length > 0 ? stored : defaultQualificationsForExpertType(d.expertType);
        return effective.some((qq) => qq.toLowerCase().includes(lq));
      });
    }
    if (feeMin !== void 0) all = all.filter((d) => (d.consultationFee ?? 0) >= feeMin);
    if (feeMax !== void 0) all = all.filter((d) => (d.consultationFee ?? 0) <= feeMax);
    if (rating !== void 0) all = all.filter((d) => parseFloat(String(d.rating ?? 0)) >= rating);
    if (mode) {
      const onlineModes = ["Video Call", "Audio Call", "Chat"];
      const offlineModes = ["In Clinic", "At Home"];
      all = all.filter((d) => {
        const modes = d.consultationModes ?? [];
        if (!Array.isArray(modes) || modes.length === 0) return true;
        if (mode === "online" || mode === "Online") return modes.some((m) => onlineModes.includes(m));
        if (mode === "offline" || mode === "Offline") return modes.some((m) => offlineModes.includes(m));
        if (mode === "both" || mode === "Both") return modes.some((m) => onlineModes.includes(m)) && modes.some((m) => offlineModes.includes(m));
        return modes.includes(mode);
      });
    }
    if (experience !== void 0) all = all.filter((d) => (d.experienceYears ?? 0) >= experience);
    if (date) {
      const dayName = new Date(date).toLocaleDateString("en-US", { weekday: "long" });
      all = all.filter((d) => {
        const av = d.availability;
        if (!av || typeof av !== "object") return true;
        if (Object.keys(av).length === 0) return true;
        return !!av[dayName] || !!av[dayName.toLowerCase()];
      });
    }
    return all;
  },
  async searchServices(opts) {
    const rows = await db.select({
      service: doctorServices,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, rating: doctors.rating, photoUrl: doctors.photoUrl }
    }).from(doctorServices).innerJoin(doctors, eq(doctorServices.doctorId, doctors.id)).where(and(eq(doctorServices.isActive, true), eq(doctors.status, "active")));
    let results = rows;
    const { q, category, mode, feeMin, feeMax } = opts;
    if (q) {
      const lq = q.toLowerCase();
      results = results.filter(
        (r) => r.service.name.toLowerCase().includes(lq) || r.service.description && r.service.description.toLowerCase().includes(lq) || r.doctor.name.toLowerCase().includes(lq) || r.service.category && r.service.category.toLowerCase().includes(lq)
      );
    }
    if (category) results = results.filter((r) => r.service.category && r.service.category.toLowerCase() === category.toLowerCase());
    if (mode) {
      const onlineModes = ["Video Call", "Audio Call", "Chat"];
      const offlineModes = ["In Clinic", "At Home"];
      const lm = mode.toLowerCase();
      results = results.filter((r) => {
        const cm = r.service.consultationMode ?? "";
        if (lm === "online") return onlineModes.some((m) => cm.includes(m));
        if (lm === "offline") return offlineModes.some((m) => cm.includes(m));
        if (lm === "both") return onlineModes.some((m) => cm.includes(m)) && offlineModes.some((m) => cm.includes(m));
        return true;
      });
    }
    if (feeMin !== void 0) results = results.filter((r) => r.service.fee >= feeMin);
    if (feeMax !== void 0) results = results.filter((r) => r.service.fee <= feeMax);
    return results;
  },
  async searchPackages(opts) {
    const rows = await db.select({
      pkg: doctorPackages,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, rating: doctors.rating, photoUrl: doctors.photoUrl }
    }).from(doctorPackages).innerJoin(doctors, eq(doctorPackages.doctorId, doctors.id)).where(and(eq(doctorPackages.isActive, true), eq(doctors.status, "active")));
    let results = rows;
    const { q, feeMin, feeMax } = opts;
    if (q) {
      const lq = q.toLowerCase();
      results = results.filter(
        (r) => r.pkg.name.toLowerCase().includes(lq) || r.pkg.description && r.pkg.description.toLowerCase().includes(lq) || r.doctor.name.toLowerCase().includes(lq)
      );
    }
    if (feeMin !== void 0) results = results.filter((r) => r.pkg.fee >= feeMin);
    if (feeMax !== void 0) results = results.filter((r) => r.pkg.fee <= feeMax);
    return results;
  },
  async getService(id) {
    const rows = await db.select({
      service: doctorServices,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, area: doctors.area, rating: doctors.rating, photoUrl: doctors.photoUrl, consultationFee: doctors.consultationFee }
    }).from(doctorServices).innerJoin(doctors, eq(doctorServices.doctorId, doctors.id)).where(eq(doctorServices.id, id));
    return rows[0] || null;
  },
  async getPackage(id) {
    const rows = await db.select({
      pkg: doctorPackages,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, area: doctors.area, rating: doctors.rating, photoUrl: doctors.photoUrl, consultationFee: doctors.consultationFee }
    }).from(doctorPackages).innerJoin(doctors, eq(doctorPackages.doctorId, doctors.id)).where(eq(doctorPackages.id, id));
    return rows[0] || null;
  },
  async getDoctorServices(doctorId) {
    return db.select().from(doctorServices).where(and(eq(doctorServices.doctorId, doctorId), eq(doctorServices.isActive, true)));
  },
  async getDoctorPackages(doctorId) {
    return db.select().from(doctorPackages).where(and(eq(doctorPackages.doctorId, doctorId), eq(doctorPackages.isActive, true)));
  },
  async getServiceById(id) {
    const [row] = await db.select().from(doctorServices).where(eq(doctorServices.id, id));
    return row;
  },
  async getPackageById(id) {
    const [row] = await db.select().from(doctorPackages).where(eq(doctorPackages.id, id));
    return row;
  },
  async getAllServices() {
    const rows = await db.select({
      service: doctorServices,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType }
    }).from(doctorServices).leftJoin(doctors, eq(doctorServices.doctorId, doctors.id)).orderBy(desc(doctorServices.createdAt));
    return rows.map((r) => ({ ...r.service, doctor: r.doctor }));
  },
  async createService(data) {
    const [row] = await db.insert(doctorServices).values(data).returning();
    return row;
  },
  async updateService(id, data) {
    const [row] = await db.update(doctorServices).set(data).where(eq(doctorServices.id, id)).returning();
    return row;
  },
  async deleteService(id) {
    await db.delete(doctorServices).where(eq(doctorServices.id, id));
  },
  async getAllPackages() {
    const rows = await db.select({
      pkg: doctorPackages,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType }
    }).from(doctorPackages).leftJoin(doctors, eq(doctorPackages.doctorId, doctors.id)).orderBy(desc(doctorPackages.createdAt));
    return rows.map((r) => ({ ...r.pkg, doctor: r.doctor }));
  },
  async createPackage(data) {
    const [row] = await db.insert(doctorPackages).values(data).returning();
    return row;
  },
  async updatePackage(id, data) {
    const [row] = await db.update(doctorPackages).set(data).where(eq(doctorPackages.id, id)).returning();
    return row;
  },
  async deletePackage(id) {
    await db.delete(doctorPackages).where(eq(doctorPackages.id, id));
  },
  // Clears expired password reset tokens from both `users` and `doctors`.
  // Tokens past their expiry can no longer be redeemed (the redeem path
  // double-checks expiry in the WHERE clause), but the rows linger forever
  // otherwise. This is run periodically from the email cron to keep the
  // table tidy and to remove stale hashed tokens at rest.
  //
  // Each table is swept independently inside its own try/catch so a failure
  // sweeping doctors (e.g. the `password_reset_*` columns are missing on a
  // particular environment) doesn't prevent the users sweep, and vice versa.
  //
  // Returns the total number of rows whose token+expiry were cleared so the
  // caller can log it for observability.
  async cleanupExpiredPasswordResetTokens() {
    const now = /* @__PURE__ */ new Date();
    let total = 0;
    try {
      const clearedUsers = await db.update(users).set({ passwordResetToken: null, passwordResetExpiry: null }).where(
        and(
          isNotNull(users.passwordResetExpiry),
          lt(users.passwordResetExpiry, now)
        )
      ).returning({ id: users.id });
      total += clearedUsers.length;
    } catch (err) {
      console.error(
        "[storage] cleanupExpiredPasswordResetTokens(users) failed:",
        err?.message || err
      );
    }
    try {
      const clearedDoctors = await db.update(doctors).set({ passwordResetToken: null, passwordResetExpiry: null }).where(
        and(
          isNotNull(doctors.passwordResetExpiry),
          lt(doctors.passwordResetExpiry, now)
        )
      ).returning({ id: doctors.id });
      total += clearedDoctors.length;
    } catch (err) {
      console.error(
        "[storage] cleanupExpiredPasswordResetTokens(doctors) failed:",
        err?.message || err
      );
    }
    try {
      const clearedAdmins = await db.update(adminUsers).set({ passwordResetToken: null, passwordResetExpiry: null }).where(
        and(
          isNotNull(adminUsers.passwordResetExpiry),
          lt(adminUsers.passwordResetExpiry, now)
        )
      ).returning({ id: adminUsers.id });
      total += clearedAdmins.length;
    } catch (err) {
      console.error(
        "[storage] cleanupExpiredPasswordResetTokens(admins) failed:",
        err?.message || err
      );
    }
    return total;
  },
  // ===== Service Categories & Subcategories =====
  async seedServiceCatalogueIfEmpty() {
    const [{ count: catCount }] = await db.select({ count: count() }).from(serviceCategories);
    if (Number(catCount) > 0) return;
    const seedData = [
      {
        name: "Counselling",
        description: "One-to-one talk-therapy sessions for everyday emotional challenges.",
        icon: "chatbubbles-outline",
        sortOrder: 1,
        subs: [
          { name: "Individual Counselling", fee: 1200, durationMins: 60, description: "Personal sessions to manage stress, low mood and life transitions." },
          { name: "Relationship Counselling", fee: 1800, durationMins: 75, description: "Improve communication and resolve conflicts with your partner." },
          { name: "Family Counselling", fee: 2e3, durationMins: 75, description: "Support for parents, siblings and family systems." },
          { name: "Adolescent Counselling", fee: 1500, durationMins: 60, description: "Safe space for teenagers to work through identity, school and peer issues." },
          { name: "Grief & Loss Counselling", fee: 1500, durationMins: 60, description: "Compassionate support for bereavement and significant loss." },
          { name: "Trauma Support", fee: 1800, durationMins: 60, description: "Gentle, paced support for distressing past experiences." }
        ]
      },
      {
        name: "Therapy",
        description: "Structured, evidence-based therapy with trained mental health professionals.",
        icon: "medkit-outline",
        sortOrder: 2,
        subs: [
          { name: "Cognitive Behavioural Therapy (CBT)", fee: 1800, durationMins: 60, description: "Evidence-based therapy targeting thought patterns and behaviour." },
          { name: "Trauma-Focused Therapy (EMDR)", fee: 3e3, durationMins: 75, description: "Specialised EMDR sessions for processing traumatic memories." },
          { name: "Couples Therapy", fee: 2500, durationMins: 75, description: "Therapy for partners working through relationship difficulties." },
          { name: "Anxiety & Depression Therapy", fee: 1800, durationMins: 60, description: "Targeted support for anxiety, depression and mood disorders." }
        ]
      },
      {
        name: "Coaching",
        description: "Goal-oriented sessions to build habits, mindset and personal growth.",
        icon: "trending-up-outline",
        sortOrder: 3,
        subs: [
          { name: "Life Coaching", fee: 1500, durationMins: 60, description: "Clarify your values and direction with a certified life coach." },
          { name: "Career Coaching", fee: 1800, durationMins: 60, description: "Career planning, interview prep and workplace growth." },
          { name: "Mindset & Habit Coaching", fee: 1500, durationMins: 60, description: "Build empowering daily habits and overcome limiting beliefs." }
        ]
      },
      {
        name: "Consultation",
        description: "Expert-led consultations for diagnosis, second opinions and treatment planning.",
        icon: "clipboard-outline",
        sortOrder: 4,
        subs: [
          { name: "Initial Psychiatric Consultation", fee: 2e3, durationMins: 60, description: "First mental health evaluation with a psychiatrist." },
          { name: "Medication Review", fee: 1200, durationMins: 30, description: "Review and adjustment of psychiatric medications." },
          { name: "Neurological Consultation", fee: 3e3, durationMins: 45, description: "Expert consultation for headaches, sleep, memory and more." },
          { name: "Second Opinion Consultation", fee: 2500, durationMins: 45, description: "Independent expert opinion on an existing treatment plan." }
        ]
      },
      {
        name: "Assessment",
        description: "Standardised tests and clinical assessments to understand mental health.",
        icon: "analytics-outline",
        sortOrder: 5,
        subs: [
          { name: "Psychological Assessment", fee: 3e3, durationMins: 90, description: "Comprehensive psychological evaluation with standardised tests." },
          { name: "Cognitive Health Assessment", fee: 4e3, durationMins: 90, description: "Detailed assessment of memory, attention and executive function." },
          { name: "ADHD Evaluation", fee: 3500, durationMins: 90, description: "Specialised assessment for attention and hyperactivity concerns." }
        ]
      },
      {
        name: "Wellness",
        description: "Holistic wellness sessions that complement clinical care.",
        icon: "leaf-outline",
        sortOrder: 6,
        subs: [
          { name: "Mindfulness & Meditation", fee: 800, durationMins: 45, description: "Guided practices for calming the mind and reducing stress." },
          { name: "Sleep Wellness Session", fee: 1200, durationMins: 60, description: "Build healthier sleep routines and address insomnia." },
          { name: "Stress Management Workshop", fee: 1e3, durationMins: 60, description: "Practical strategies to manage workplace and life stress." }
        ]
      }
    ];
    for (const cat of seedData) {
      const [created] = await db.insert(serviceCategories).values({
        name: cat.name,
        description: cat.description,
        icon: cat.icon,
        sortOrder: cat.sortOrder,
        isActive: true
      }).returning();
      let order = 1;
      for (const sub of cat.subs) {
        await db.insert(serviceSubcategories).values({
          categoryId: created.id,
          name: sub.name,
          description: sub.description,
          fee: sub.fee,
          durationMins: sub.durationMins,
          sortOrder: order++,
          isActive: true
        });
      }
    }
  },
  async getServiceCategories(includeInactive = false) {
    const rows = includeInactive ? await db.select().from(serviceCategories).orderBy(serviceCategories.sortOrder, serviceCategories.id) : await db.select().from(serviceCategories).where(eq(serviceCategories.isActive, true)).orderBy(serviceCategories.sortOrder, serviceCategories.id);
    return rows;
  },
  async getServiceCategoryById(id) {
    const [row] = await db.select().from(serviceCategories).where(eq(serviceCategories.id, id));
    return row;
  },
  async createServiceCategory(data) {
    const [row] = await db.insert(serviceCategories).values(data).returning();
    return row;
  },
  async updateServiceCategory(id, data) {
    const [row] = await db.update(serviceCategories).set(data).where(eq(serviceCategories.id, id)).returning();
    return row || null;
  },
  async deleteServiceCategory(id) {
    const [{ count: subCount }] = await db.select({ count: count() }).from(serviceSubcategories).where(eq(serviceSubcategories.categoryId, id));
    if (Number(subCount) > 0) {
      return { ok: false, reason: "Category still has subcategories. Delete or move them first." };
    }
    await db.delete(serviceCategories).where(eq(serviceCategories.id, id));
    return { ok: true };
  },
  async getSubcategoriesForCategory(categoryId, includeInactive = false) {
    const where = includeInactive ? eq(serviceSubcategories.categoryId, categoryId) : and(eq(serviceSubcategories.categoryId, categoryId), eq(serviceSubcategories.isActive, true));
    return db.select().from(serviceSubcategories).where(where).orderBy(serviceSubcategories.sortOrder, serviceSubcategories.id);
  },
  async getServiceSubcategoryById(id) {
    const [row] = await db.select().from(serviceSubcategories).where(eq(serviceSubcategories.id, id));
    return row;
  },
  async getServiceSubcategoryWithCategory(id) {
    const [row] = await db.select({
      subcategory: serviceSubcategories,
      category: serviceCategories
    }).from(serviceSubcategories).innerJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id)).where(eq(serviceSubcategories.id, id));
    return row;
  },
  async createServiceSubcategory(data) {
    const [row] = await db.insert(serviceSubcategories).values(data).returning();
    return row;
  },
  async updateServiceSubcategory(id, data) {
    const [row] = await db.update(serviceSubcategories).set(data).where(eq(serviceSubcategories.id, id)).returning();
    return row || null;
  },
  async deleteServiceSubcategory(id) {
    const [{ count: usageCount }] = await db.select({ count: count() }).from(appointments).where(eq(appointments.subcategoryId, id));
    if (Number(usageCount) > 0) {
      await db.update(serviceSubcategories).set({ isActive: false }).where(eq(serviceSubcategories.id, id));
      return { ok: true, soft: true, reason: "Subcategory has bookings \u2014 marked inactive instead of deleted." };
    }
    await db.delete(serviceSubcategories).where(eq(serviceSubcategories.id, id));
    return { ok: true, soft: false };
  },
  async getServiceCatalogueWithSubcategories() {
    const cats = await db.select().from(serviceCategories).where(eq(serviceCategories.isActive, true)).orderBy(serviceCategories.sortOrder, serviceCategories.id);
    const subs = await db.select().from(serviceSubcategories).where(eq(serviceSubcategories.isActive, true)).orderBy(serviceSubcategories.sortOrder, serviceSubcategories.id);
    return cats.map((c) => ({
      ...c,
      subcategories: subs.filter((s) => s.categoryId === c.id)
    }));
  },
  async getExpertPrivatePatients(doctorId) {
    return db.select().from(expertPrivatePatients).where(eq(expertPrivatePatients.doctorId, doctorId)).orderBy(desc(expertPrivatePatients.createdAt));
  },
  async getAllExpertPrivatePatients() {
    return db.select({
      id: expertPrivatePatients.id,
      doctorId: expertPrivatePatients.doctorId,
      linkedUserId: expertPrivatePatients.linkedUserId,
      name: expertPrivatePatients.name,
      phone: expertPrivatePatients.phone,
      email: expertPrivatePatients.email,
      age: expertPrivatePatients.age,
      gender: expertPrivatePatients.gender,
      notes: expertPrivatePatients.notes,
      createdAt: expertPrivatePatients.createdAt,
      registeredBy: expertPrivatePatients.registeredBy,
      doctorName: doctors.name
    }).from(expertPrivatePatients).leftJoin(doctors, eq(expertPrivatePatients.doctorId, doctors.id)).orderBy(desc(expertPrivatePatients.createdAt));
  },
  async getExpertPrivatePatientById(id, doctorId) {
    const [row] = await db.select().from(expertPrivatePatients).where(and(eq(expertPrivatePatients.id, id), eq(expertPrivatePatients.doctorId, doctorId)));
    return row;
  },
  async createPatientReferral(patientUserId, doctorId, adminId) {
    const [existing] = await db.select().from(patientReferrals).where(and(
      eq(patientReferrals.patientUserId, patientUserId),
      eq(patientReferrals.doctorId, doctorId),
      eq(patientReferrals.status, "active")
    ));
    if (existing) throw new Error("This patient is already referred to that expert");
    const [row] = await db.insert(patientReferrals).values({ patientUserId, doctorId, referredByAdminId: adminId ?? null, status: "active" }).returning();
    return row;
  },
  async revokePatientReferral(referralId) {
    const [row] = await db.update(patientReferrals).set({ status: "revoked", revokedAt: /* @__PURE__ */ new Date() }).where(eq(patientReferrals.id, referralId)).returning();
    return row;
  },
  async getPatientReferrals(patientUserId) {
    return db.select({
      id: patientReferrals.id,
      doctorId: patientReferrals.doctorId,
      doctorName: doctors.name,
      status: patientReferrals.status,
      createdAt: patientReferrals.createdAt,
      revokedAt: patientReferrals.revokedAt
    }).from(patientReferrals).leftJoin(doctors, eq(patientReferrals.doctorId, doctors.id)).where(eq(patientReferrals.patientUserId, patientUserId)).orderBy(desc(patientReferrals.createdAt));
  },
  async getDoctorReferredPatients(doctorId) {
    return db.select({
      referralId: patientReferrals.id,
      patientUserId: patientReferrals.patientUserId,
      referredAt: patientReferrals.createdAt,
      patientName: users.fullName,
      patientEmail: users.email,
      patientPhone: users.phone,
      patientAge: users.age,
      patientCity: users.city
    }).from(patientReferrals).innerJoin(users, eq(patientReferrals.patientUserId, users.id)).where(and(
      eq(patientReferrals.doctorId, doctorId),
      eq(patientReferrals.status, "active")
    )).orderBy(desc(patientReferrals.createdAt));
  },
  async getCorporateCompanies() {
    return db.select().from(corporateCompanies).orderBy(desc(corporateCompanies.createdAt));
  },
  async createCorporateCompany(data) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let code = "";
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    const [row] = await db.insert(corporateCompanies).values({ name: data.name, details: data.details ?? null, uniqueCode: code }).returning();
    return row;
  },
  async deleteCorporateCompany(id) {
    await db.delete(corporateCompanies).where(eq(corporateCompanies.id, id));
  },
  async getCorporateCompanyById(id) {
    const [row] = await db.select().from(corporateCompanies).where(eq(corporateCompanies.id, id));
    return row ?? null;
  },
  async getCorporateCompanyByCode(code) {
    const [row] = await db.select().from(corporateCompanies).where(eq(corporateCompanies.uniqueCode, code.toUpperCase()));
    return row ?? null;
  },
  async createCorporateWellnessResult(data) {
    const [row] = await db.insert(corporateWellnessResults).values({
      companyId: data.companyId,
      userId: data.userId ?? null,
      userName: data.userName,
      userEmail: data.userEmail ?? null,
      overallPct: data.overallPct,
      overallLabel: data.overallLabel,
      categoryResults: data.categoryResults
    }).returning();
    return row;
  },
  async getCorporateWellnessResults(companyId) {
    return db.select().from(corporateWellnessResults).where(eq(corporateWellnessResults.companyId, companyId)).orderBy(desc(corporateWellnessResults.createdAt));
  },
  async createExpertPrivatePatient(doctorId, data) {
    const [row] = await db.insert(expertPrivatePatients).values({ doctorId, ...data }).returning();
    return row;
  },
  async updateExpertPrivatePatient(id, doctorId, data) {
    const [row] = await db.update(expertPrivatePatients).set(data).where(and(eq(expertPrivatePatients.id, id), eq(expertPrivatePatients.doctorId, doctorId))).returning();
    return row;
  },
  async deleteExpertPrivatePatient(id, doctorId) {
    await db.delete(expertPrivatePatients).where(and(eq(expertPrivatePatients.id, id), eq(expertPrivatePatients.doctorId, doctorId)));
  },
  async createPortalSsoToken(jti, userId, expiresAt) {
    const [row] = await db.insert(portalSsoTokens).values({ jti, userId: userId ?? void 0, expiresAt }).returning();
    return row;
  },
  async consumePortalSsoToken(jti) {
    const [updated] = await db.update(portalSsoTokens).set({ used: true }).where(
      and(
        eq(portalSsoTokens.jti, jti),
        eq(portalSsoTokens.used, false),
        gte(portalSsoTokens.expiresAt, /* @__PURE__ */ new Date())
      )
    ).returning();
    if (updated) return "ok";
    const [row] = await db.select().from(portalSsoTokens).where(eq(portalSsoTokens.jti, jti));
    if (!row) return "not_found";
    if (row.used) return "already_used";
    return "expired";
  },
  async cleanupExpiredPortalSsoTokens() {
    await db.delete(portalSsoTokens).where(lt(portalSsoTokens.expiresAt, /* @__PURE__ */ new Date()));
  },
  // ── Portal Tools ────────────────────────────────────────────────────────
  async getAllPortalTools() {
    return db.select().from(portalTools).orderBy(desc(portalTools.createdAt));
  },
  async getActivePortalTools(role) {
    const audienceFilter = role === "expert" ? or(eq(portalTools.audience, "experts"), eq(portalTools.audience, "both")) : or(eq(portalTools.audience, "patients"), eq(portalTools.audience, "both"));
    return db.select().from(portalTools).where(and(eq(portalTools.isActive, true), audienceFilter)).orderBy(portalTools.name);
  },
  async getPortalTool(id) {
    const [row] = await db.select().from(portalTools).where(eq(portalTools.id, id));
    return row ?? null;
  },
  async createPortalTool(data) {
    const [row] = await db.insert(portalTools).values(data).returning();
    return row;
  },
  async updatePortalTool(id, data) {
    const [row] = await db.update(portalTools).set(data).where(eq(portalTools.id, id)).returning();
    return row ?? null;
  },
  async deletePortalTool(id) {
    await db.delete(portalTools).where(eq(portalTools.id, id));
  },
  // ── Portal Tool Purchases ───────────────────────────────────────────────
  async getPortalToolPurchaseByIdempotencyKey(idempotencyKey) {
    const [row] = await db.select().from(portalToolPurchases).where(eq(portalToolPurchases.idempotencyKey, idempotencyKey));
    return row ?? null;
  },
  async getPortalToolPurchases(userId) {
    return db.select({
      id: portalToolPurchases.id,
      toolId: portalToolPurchases.toolId,
      toolName: portalTools.name,
      toolDescription: portalTools.description,
      amountCharged: portalToolPurchases.amountCharged,
      currency: portalTools.currency,
      forPatientId: portalToolPurchases.forPatientId,
      contentUrl: portalTools.contentUrl,
      status: portalToolPurchases.status,
      createdAt: portalToolPurchases.createdAt
    }).from(portalToolPurchases).innerJoin(portalTools, eq(portalToolPurchases.toolId, portalTools.id)).where(eq(portalToolPurchases.buyerUserId, userId)).orderBy(desc(portalToolPurchases.createdAt));
  },
  async getAllPortalToolPurchases(opts) {
    const rows = await db.select({
      id: portalToolPurchases.id,
      toolId: portalToolPurchases.toolId,
      toolName: portalTools.name,
      buyerUserId: portalToolPurchases.buyerUserId,
      forPatientId: portalToolPurchases.forPatientId,
      amountCharged: portalToolPurchases.amountCharged,
      currency: portalTools.currency,
      status: portalToolPurchases.status,
      createdAt: portalToolPurchases.createdAt
    }).from(portalToolPurchases).innerJoin(portalTools, eq(portalToolPurchases.toolId, portalTools.id)).orderBy(desc(portalToolPurchases.createdAt)).limit(opts?.limit ?? 200).offset(opts?.offset ?? 0);
    return rows;
  },
  // Credit the buyer's wallet and mark the purchase as refunded — all in one transaction.
  // The status transition is guarded atomically: the UPDATE only matches rows where
  // status='completed', so a concurrent request that also reaches this point will
  // get 0 rows back and be rejected before any wallet credit occurs.
  // Throws if the purchase doesn't exist or has already been refunded.
  async refundPortalToolPurchase(purchaseId) {
    return db.transaction(async (tx2) => {
      const [claimed] = await tx2.update(portalToolPurchases).set({ status: "refunded" }).where(and(eq(portalToolPurchases.id, purchaseId), eq(portalToolPurchases.status, "completed"))).returning({
        id: portalToolPurchases.id,
        buyerUserId: portalToolPurchases.buyerUserId,
        amountCharged: portalToolPurchases.amountCharged,
        toolId: portalToolPurchases.toolId
      });
      if (!claimed) {
        const [existing] = await tx2.select({ status: portalToolPurchases.status }).from(portalToolPurchases).where(eq(portalToolPurchases.id, purchaseId));
        if (!existing) throw new Error("Purchase not found");
        throw new Error("Purchase has already been refunded");
      }
      const [tool] = await tx2.select({ name: portalTools.name }).from(portalTools).where(eq(portalTools.id, claimed.toolId));
      const toolName = tool?.name ?? "Unknown Tool";
      await this.getOrCreateWallet(claimed.buyerUserId, tx2);
      await tx2.update(wallets).set({ balance: sql2`${wallets.balance} + ${claimed.amountCharged}`, updatedAt: /* @__PURE__ */ new Date() }).where(eq(wallets.userId, claimed.buyerUserId));
      const [{ newBal }] = await tx2.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, claimed.buyerUserId));
      await tx2.insert(walletTransactions).values({
        userId: claimed.buyerUserId,
        type: "refund",
        amount: claimed.amountCharged,
        description: `Refund: Portal: ${toolName}`,
        status: "completed"
      });
      return {
        newBalance: newBal ?? 0,
        buyerUserId: claimed.buyerUserId,
        toolName,
        amountRefunded: claimed.amountCharged
      };
    });
  },
  // Atomic wallet deduction + purchase record + wallet transaction.
  // Throws "Insufficient wallet balance" if balance < price.
  // The three writes are wrapped in a single DB transaction so they
  // either all succeed or all roll back — no partial state is possible.
  async purchasePortalTool(opts) {
    const wallet = await this.getOrCreateWallet(opts.buyerUserId);
    if (wallet.balance < opts.price) throw new Error("Insufficient wallet balance");
    return db.transaction(async (tx2) => {
      const [deductedWallet] = await tx2.update(wallets).set({ balance: sql2`${wallets.balance} - ${opts.price}`, updatedAt: /* @__PURE__ */ new Date() }).where(and(eq(wallets.userId, opts.buyerUserId), gte(wallets.balance, opts.price))).returning({ balance: wallets.balance });
      if (!deductedWallet) {
        throw new Error("Insufficient wallet balance");
      }
      await tx2.insert(walletTransactions).values({
        userId: opts.buyerUserId,
        type: "payment",
        amount: opts.price,
        description: `Portal: ${opts.toolName}`,
        status: "completed"
      });
      const [purchase] = await tx2.insert(portalToolPurchases).values({
        toolId: opts.toolId,
        buyerUserId: opts.buyerUserId,
        forPatientId: opts.forPatientId,
        amountCharged: opts.price,
        idempotencyKey: opts.idempotencyKey
      }).returning();
      return { purchaseId: purchase.id, newBalance: deductedWallet.balance };
    });
  },
  async getCaseReports(privatePatientId, doctorId) {
    return db.select().from(caseReports).where(and(eq(caseReports.privatePatientId, privatePatientId), eq(caseReports.doctorId, doctorId))).orderBy(desc(caseReports.createdAt));
  },
  async getPrescriptions(privatePatientId, doctorId) {
    return db.select().from(prescriptions).where(and(eq(prescriptions.privatePatientId, privatePatientId), eq(prescriptions.doctorId, doctorId))).orderBy(desc(prescriptions.createdAt));
  },
  async getPatientProfileByUserId(userId) {
    const [row] = await db.select().from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId)).limit(1);
    return row ?? null;
  },
  async getPatientCaseReportsByUserId(userId) {
    const privatePatients = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
    if (privatePatients.length === 0) return [];
    const patientIds = privatePatients.map((p) => p.id);
    return db.select({
      id: caseReports.id,
      privatePatientId: caseReports.privatePatientId,
      doctorId: caseReports.doctorId,
      status: caseReports.status,
      title: caseReports.title,
      reportDate: caseReports.reportDate,
      chiefComplaint: caseReports.chiefComplaint,
      diagnosis: caseReports.diagnosis,
      treatmentPlan: caseReports.treatmentPlan,
      observations: caseReports.observations,
      followUpDate: caseReports.followUpDate,
      assessmentScores: caseReports.assessmentScores,
      behavioralObservations: caseReports.behavioralObservations,
      riskScreening: caseReports.riskScreening,
      clinicalImpression: caseReports.clinicalImpression,
      psychotherapyPlan: caseReports.psychotherapyPlan,
      createdAt: caseReports.createdAt,
      doctorName: doctors.name,
      doctorExpertType: doctors.expertType,
      doctorQualifications: doctors.qualifications,
      doctorRegistrationNumber: doctors.registrationNumber,
      doctorStampUrl: doctors.stampUrl,
      patientName: expertPrivatePatients.name,
      patientAge: expertPrivatePatients.age,
      patientGender: expertPrivatePatients.gender
    }).from(caseReports).leftJoin(doctors, eq(caseReports.doctorId, doctors.id)).leftJoin(expertPrivatePatients, eq(caseReports.privatePatientId, expertPrivatePatients.id)).where(
      and(
        inArray(caseReports.privatePatientId, patientIds),
        eq(caseReports.status, "approved")
      )
    ).orderBy(desc(caseReports.createdAt));
  },
  async linkPrivatePatientsByEmail(userId, email) {
    await db.update(expertPrivatePatients).set({ linkedUserId: userId }).where(
      and(
        eq(expertPrivatePatients.email, email),
        isNull(expertPrivatePatients.linkedUserId)
      )
    );
  },
  async getPatientPrescriptionByIdForUser(prescriptionId, userId) {
    const privatePatients = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
    if (privatePatients.length === 0) return null;
    const patientIds = privatePatients.map((p) => p.id);
    const rows = await db.select({
      id: prescriptions.id,
      privatePatientId: prescriptions.privatePatientId,
      doctorId: prescriptions.doctorId,
      status: prescriptions.status,
      consultationType: prescriptions.consultationType,
      vitals: prescriptions.vitals,
      chiefComplaint: prescriptions.chiefComplaint,
      comorbidities: prescriptions.comorbidities,
      pastTreatmentHistory: prescriptions.pastTreatmentHistory,
      provisionalDiagnosis: prescriptions.provisionalDiagnosis,
      medications: prescriptions.medications,
      investigationsAdvised: prescriptions.investigationsAdvised,
      therapyAdvised: prescriptions.therapyAdvised,
      nextFollowUp: prescriptions.nextFollowUp,
      createdAt: prescriptions.createdAt,
      updatedAt: prescriptions.updatedAt,
      doctorName: doctors.name,
      doctorExpertType: doctors.expertType,
      doctorQualifications: doctors.qualifications,
      doctorRegistrationNumber: doctors.registrationNumber,
      doctorStampUrl: doctors.stampUrl,
      patientName: expertPrivatePatients.name,
      patientAge: expertPrivatePatients.age,
      patientGender: expertPrivatePatients.gender
    }).from(prescriptions).leftJoin(doctors, eq(prescriptions.doctorId, doctors.id)).leftJoin(expertPrivatePatients, eq(prescriptions.privatePatientId, expertPrivatePatients.id)).where(
      and(
        eq(prescriptions.id, prescriptionId),
        inArray(prescriptions.privatePatientId, patientIds),
        not(eq(prescriptions.status, "draft"))
      )
    ).limit(1);
    return rows[0] ?? null;
  },
  async getPatientPrescriptionsByUserId(userId) {
    const privatePatients = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
    if (privatePatients.length === 0) return [];
    const patientIds = privatePatients.map((p) => p.id);
    return db.select({
      id: prescriptions.id,
      privatePatientId: prescriptions.privatePatientId,
      doctorId: prescriptions.doctorId,
      status: prescriptions.status,
      consultationType: prescriptions.consultationType,
      vitals: prescriptions.vitals,
      chiefComplaint: prescriptions.chiefComplaint,
      comorbidities: prescriptions.comorbidities,
      pastTreatmentHistory: prescriptions.pastTreatmentHistory,
      provisionalDiagnosis: prescriptions.provisionalDiagnosis,
      medications: prescriptions.medications,
      investigationsAdvised: prescriptions.investigationsAdvised,
      therapyAdvised: prescriptions.therapyAdvised,
      nextFollowUp: prescriptions.nextFollowUp,
      createdAt: prescriptions.createdAt,
      updatedAt: prescriptions.updatedAt,
      doctorName: doctors.name,
      doctorExpertType: doctors.expertType,
      doctorQualifications: doctors.qualifications,
      doctorRegistrationNumber: doctors.registrationNumber,
      doctorStampUrl: doctors.stampUrl,
      patientName: expertPrivatePatients.name,
      patientAge: expertPrivatePatients.age,
      patientGender: expertPrivatePatients.gender,
      expiryDate: prescriptions.expiryDate
    }).from(prescriptions).leftJoin(doctors, eq(prescriptions.doctorId, doctors.id)).leftJoin(expertPrivatePatients, eq(prescriptions.privatePatientId, expertPrivatePatients.id)).where(
      and(
        inArray(prescriptions.privatePatientId, patientIds),
        not(eq(prescriptions.status, "draft"))
      )
    ).orderBy(desc(prescriptions.createdAt));
  },
  async getPrescription(id, doctorId) {
    const [row] = await db.select().from(prescriptions).where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId)));
    return row ?? null;
  },
  async createPrescription(data) {
    const [row] = await db.insert(prescriptions).values(data).returning();
    return row;
  },
  async deletePrescription(id, doctorId) {
    const [row] = await db.delete(prescriptions).where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId), eq(prescriptions.status, "draft"))).returning();
    return row ?? null;
  },
  async updatePrescription(id, doctorId, data) {
    const setData = { ...data, updatedAt: /* @__PURE__ */ new Date() };
    if ("expiryDate" in data) {
      const [current] = await db.select({ expiryDate: prescriptions.expiryDate }).from(prescriptions).where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId)));
      if (current && current.expiryDate !== (data.expiryDate ?? null)) {
        setData.expiryReminderSentAt = null;
      }
    }
    const [row] = await db.update(prescriptions).set(setData).where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId))).returning();
    return row ?? null;
  },
  async logPrescriptionNotification(prescriptionId, sentToEmail) {
    await db.insert(prescriptionNotifications).values({ prescriptionId, sentToEmail });
  },
  async getPrescriptionNotificationsByIds(prescriptionIds) {
    if (prescriptionIds.length === 0) return [];
    return db.select().from(prescriptionNotifications).where(inArray(prescriptionNotifications.prescriptionId, prescriptionIds)).orderBy(desc(prescriptionNotifications.sentAt));
  },
  async getPrescriptionsExpiringSoon(withinDays) {
    const nowUtc = /* @__PURE__ */ new Date();
    const todayUtc = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate()));
    const cutoffUtc = new Date(todayUtc);
    cutoffUtc.setUTCDate(cutoffUtc.getUTCDate() + withinDays);
    const todayStr = todayUtc.toISOString().slice(0, 10);
    const cutoffStr = cutoffUtc.toISOString().slice(0, 10);
    return db.select({
      id: prescriptions.id,
      privatePatientId: prescriptions.privatePatientId,
      doctorId: prescriptions.doctorId,
      status: prescriptions.status,
      medications: prescriptions.medications,
      expiryDate: prescriptions.expiryDate,
      expiryReminderSentAt: prescriptions.expiryReminderSentAt,
      linkedUserId: expertPrivatePatients.linkedUserId,
      patientName: expertPrivatePatients.name,
      patientEmail: expertPrivatePatients.email,
      doctorName: doctors.name
    }).from(prescriptions).leftJoin(expertPrivatePatients, eq(prescriptions.privatePatientId, expertPrivatePatients.id)).leftJoin(doctors, eq(prescriptions.doctorId, doctors.id)).where(
      and(
        not(eq(prescriptions.status, "draft")),
        isNotNull(prescriptions.expiryDate),
        isNull(prescriptions.expiryReminderSentAt),
        sql2`${prescriptions.expiryDate} >= ${todayStr}`,
        sql2`${prescriptions.expiryDate} <= ${cutoffStr}`
      )
    );
  },
  async markPrescriptionExpiryReminderSent(prescriptionId) {
    const rows = await db.update(prescriptions).set({ expiryReminderSentAt: /* @__PURE__ */ new Date() }).where(and(eq(prescriptions.id, prescriptionId), isNull(prescriptions.expiryReminderSentAt))).returning({ id: prescriptions.id });
    return rows.length > 0;
  },
  async createCaseReport(data) {
    const [row] = await db.insert(caseReports).values(data).returning();
    return row;
  },
  async updateCaseReport(id, doctorId, data) {
    const [row] = await db.update(caseReports).set(data).where(and(eq(caseReports.id, id), eq(caseReports.doctorId, doctorId))).returning();
    return row ?? null;
  },
  async createWorksheet(data) {
    const [ws] = await db.insert(worksheets).values(data).returning();
    return ws;
  },
  async getWorksheets() {
    return db.select({ id: worksheets.id, title: worksheets.title, description: worksheets.description, fileName: worksheets.fileName, fileType: worksheets.fileType, fileUrl: worksheets.fileUrl, createdAt: worksheets.createdAt }).from(worksheets).orderBy(desc(worksheets.createdAt));
  },
  async getWorksheetById(id) {
    const [ws] = await db.select().from(worksheets).where(eq(worksheets.id, id));
    return ws ?? null;
  },
  async deleteWorksheet(id) {
    await db.delete(worksheets).where(eq(worksheets.id, id));
  },
  async shareWorksheet(worksheetId, doctorId, privatePatientIds) {
    if (privatePatientIds.length === 0) return { sharedCount: 0 };
    const patientRows = await db.select({ id: expertPrivatePatients.id, linkedUserId: expertPrivatePatients.linkedUserId }).from(expertPrivatePatients).where(
      and(
        eq(expertPrivatePatients.doctorId, doctorId),
        inArray(expertPrivatePatients.id, privatePatientIds)
      )
    );
    let sharedCount = 0;
    for (const p of patientRows) {
      try {
        await db.insert(worksheetShares).values({
          worksheetId,
          doctorId,
          privatePatientId: p.id,
          linkedUserId: p.linkedUserId ?? null
        }).onConflictDoNothing();
        sharedCount++;
      } catch {
      }
    }
    return { sharedCount };
  },
  async getWorksheetSharesByPrivatePatient(privatePatientId, doctorId) {
    return db.select({
      shareId: worksheetShares.id,
      worksheetId: worksheets.id,
      title: worksheets.title,
      description: worksheets.description,
      fileName: worksheets.fileName,
      fileType: worksheets.fileType,
      sharedAt: worksheetShares.sharedAt
    }).from(worksheetShares).innerJoin(worksheets, eq(worksheetShares.worksheetId, worksheets.id)).where(
      and(
        eq(worksheetShares.privatePatientId, privatePatientId),
        eq(worksheetShares.doctorId, doctorId)
      )
    ).orderBy(desc(worksheetShares.sharedAt));
  },
  async getSharedWorksheetsByUserId(userId) {
    const rows = await db.select({
      id: worksheets.id,
      title: worksheets.title,
      description: worksheets.description,
      fileName: worksheets.fileName,
      fileType: worksheets.fileType,
      sharedAt: worksheetShares.sharedAt,
      expertName: doctors.name
    }).from(worksheetShares).innerJoin(worksheets, eq(worksheetShares.worksheetId, worksheets.id)).innerJoin(doctors, eq(worksheetShares.doctorId, doctors.id)).where(eq(worksheetShares.linkedUserId, userId)).orderBy(desc(worksheetShares.sharedAt));
    return rows;
  },
  async createHomeworkAssignment(data) {
    const [hw] = await db.insert(homeworkAssignments).values(data).returning();
    return hw;
  },
  async getHomeworkByPrivatePatient(expertPrivatePatientId, doctorId) {
    return db.select().from(homeworkAssignments).where(and(
      eq(homeworkAssignments.expertPrivatePatientId, expertPrivatePatientId),
      eq(homeworkAssignments.doctorId, doctorId)
    )).orderBy(desc(homeworkAssignments.createdAt));
  },
  async getHomeworkByUser(userId) {
    return db.select().from(homeworkAssignments).where(eq(homeworkAssignments.linkedUserId, userId)).orderBy(desc(homeworkAssignments.createdAt));
  },
  async markHomeworkReviewed(id, doctorId) {
    const [hw] = await db.update(homeworkAssignments).set({ status: "reviewed", updatedAt: /* @__PURE__ */ new Date() }).where(and(
      eq(homeworkAssignments.id, id),
      eq(homeworkAssignments.doctorId, doctorId),
      eq(homeworkAssignments.status, "submitted")
    )).returning();
    return hw ?? null;
  },
  async submitHomework(id, userId, response, fileUrl) {
    const [hw] = await db.update(homeworkAssignments).set({
      status: "submitted",
      patientResponse: response,
      patientFileUrl: fileUrl ?? null,
      submittedAt: /* @__PURE__ */ new Date(),
      updatedAt: /* @__PURE__ */ new Date()
    }).where(and(
      eq(homeworkAssignments.id, id),
      eq(homeworkAssignments.linkedUserId, userId),
      eq(homeworkAssignments.status, "pending")
    )).returning();
    return hw ?? null;
  },
  async addHomeworkSubmission(homeworkId, userId, response, fileUrl) {
    const [existing] = await db.select().from(homeworkAssignments).where(and(eq(homeworkAssignments.id, homeworkId), eq(homeworkAssignments.linkedUserId, userId))).limit(1);
    if (!existing || !existing.allowMultipleSubmissions) return null;
    const [submission] = await db.insert(homeworkSubmissions).values({
      homeworkId,
      userId,
      response,
      fileUrl: fileUrl ?? null
    }).returning();
    const [assignment] = await db.update(homeworkAssignments).set({ status: "submitted", updatedAt: /* @__PURE__ */ new Date() }).where(eq(homeworkAssignments.id, homeworkId)).returning();
    return { assignment, submission };
  },
  async getHomeworkSubmissions(homeworkId, userId) {
    return db.select().from(homeworkSubmissions).where(and(eq(homeworkSubmissions.homeworkId, homeworkId), eq(homeworkSubmissions.userId, userId))).orderBy(desc(homeworkSubmissions.submittedAt));
  },
  async getHomeworkSubmissionsForExpert(homeworkId, doctorId) {
    const [hw] = await db.select({ id: homeworkAssignments.id }).from(homeworkAssignments).where(and(eq(homeworkAssignments.id, homeworkId), eq(homeworkAssignments.doctorId, doctorId))).limit(1);
    if (!hw) return [];
    return db.select().from(homeworkSubmissions).where(eq(homeworkSubmissions.homeworkId, homeworkId)).orderBy(desc(homeworkSubmissions.submittedAt));
  },
  async getHomeworkAssignmentByIdForDoctor(id, doctorId) {
    const [row] = await db.select().from(homeworkAssignments).where(and(eq(homeworkAssignments.id, id), eq(homeworkAssignments.doctorId, doctorId))).limit(1);
    return row ?? null;
  },
  async deleteHomeworkAssignment(id, doctorId) {
    await db.delete(homeworkAssignments).where(and(eq(homeworkAssignments.id, id), eq(homeworkAssignments.doctorId, doctorId)));
  },
  async isPrivatePatientOwnedByDoctor(privatePatientId, doctorId) {
    const [row] = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(and(eq(expertPrivatePatients.id, privatePatientId), eq(expertPrivatePatients.doctorId, doctorId)));
    return !!row;
  },
  async getPrivatePatientById(privatePatientId, doctorId) {
    const [row] = await db.select({ id: expertPrivatePatients.id, linkedUserId: expertPrivatePatients.linkedUserId }).from(expertPrivatePatients).where(and(eq(expertPrivatePatients.id, privatePatientId), eq(expertPrivatePatients.doctorId, doctorId)));
    return row ?? null;
  },
  async createPatientDocument(data) {
    const [doc] = await db.insert(patientDocuments).values(data).returning();
    return doc;
  },
  async getPatientDocumentsByPrivatePatient(privatePatientId, doctorId) {
    return db.select({
      id: patientDocuments.id,
      privatePatientId: patientDocuments.privatePatientId,
      doctorId: patientDocuments.doctorId,
      title: patientDocuments.title,
      fileName: patientDocuments.fileName,
      fileType: patientDocuments.fileType,
      createdAt: patientDocuments.createdAt
    }).from(patientDocuments).where(
      and(
        eq(patientDocuments.privatePatientId, privatePatientId),
        eq(patientDocuments.doctorId, doctorId)
      )
    ).orderBy(desc(patientDocuments.createdAt));
  },
  async deletePatientDocument(id, doctorId) {
    await db.delete(patientDocuments).where(and(eq(patientDocuments.id, id), eq(patientDocuments.doctorId, doctorId)));
  },
  async getPatientDocumentByIdForDoctor(docId, privatePatientId, doctorId) {
    const [doc] = await db.select().from(patientDocuments).where(
      and(
        eq(patientDocuments.id, docId),
        eq(patientDocuments.privatePatientId, privatePatientId),
        eq(patientDocuments.doctorId, doctorId)
      )
    );
    return doc ?? null;
  },
  async getPatientDocumentsByUserId(userId) {
    const linked = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
    if (linked.length === 0) return [];
    const privatePatientIds = linked.map((p) => p.id);
    return db.select({
      id: patientDocuments.id,
      privatePatientId: patientDocuments.privatePatientId,
      doctorId: patientDocuments.doctorId,
      title: patientDocuments.title,
      fileName: patientDocuments.fileName,
      fileType: patientDocuments.fileType,
      createdAt: patientDocuments.createdAt
    }).from(patientDocuments).where(inArray(patientDocuments.privatePatientId, privatePatientIds)).orderBy(desc(patientDocuments.createdAt));
  },
  async getPatientDocumentByIdForUser(docId, userId) {
    const linked = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq(expertPrivatePatients.linkedUserId, userId));
    if (linked.length === 0) return null;
    const privatePatientIds = linked.map((p) => p.id);
    const [doc] = await db.select().from(patientDocuments).where(
      and(
        eq(patientDocuments.id, docId),
        inArray(patientDocuments.privatePatientId, privatePatientIds)
      )
    );
    return doc ?? null;
  },
  // ── Direct Messaging ───────────────────────────────────────────────────────
  async getOrCreateDmConversation(patientUserId, doctorId) {
    const [existing] = await db.select().from(dmConversations).where(and(eq(dmConversations.patientUserId, patientUserId), eq(dmConversations.doctorId, doctorId)));
    if (existing) return existing;
    const [created] = await db.insert(dmConversations).values({ patientUserId, doctorId }).returning();
    return created;
  },
  async getDmConversationById(id) {
    const [conv] = await db.select().from(dmConversations).where(eq(dmConversations.id, id));
    return conv;
  },
  async getDmMessages(conversationId, limit = 50, before) {
    const conditions = [eq(dmMessages.conversationId, conversationId)];
    if (before != null) conditions.push(lt(dmMessages.id, before));
    const rows = await db.select().from(dmMessages).where(and(...conditions)).orderBy(desc(dmMessages.createdAt)).limit(limit);
    return rows.reverse();
  },
  async createDmMessage(data) {
    const [msg] = await db.insert(dmMessages).values(data).returning();
    await db.update(dmConversations).set({ lastMessageAt: /* @__PURE__ */ new Date() }).where(eq(dmConversations.id, data.conversationId));
    return msg;
  },
  async markDmMessagesRead(conversationId, readerRole) {
    const senderRole = readerRole === "patient" ? "expert" : "patient";
    await db.update(dmMessages).set({ readAt: /* @__PURE__ */ new Date() }).where(
      and(
        eq(dmMessages.conversationId, conversationId),
        eq(dmMessages.senderRole, senderRole),
        isNull(dmMessages.readAt)
      )
    );
  },
  async getExpertDmConversations(doctorId) {
    const convs = await db.select().from(dmConversations).where(eq(dmConversations.doctorId, doctorId)).orderBy(desc(dmConversations.lastMessageAt));
    if (convs.length === 0) return [];
    const results = await Promise.all(
      convs.map(async (conv) => {
        const [lastMsg] = await db.select().from(dmMessages).where(eq(dmMessages.conversationId, conv.id)).orderBy(desc(dmMessages.createdAt)).limit(1);
        const [unreadRow] = await db.select({ cnt: count() }).from(dmMessages).where(
          and(
            eq(dmMessages.conversationId, conv.id),
            eq(dmMessages.senderRole, "patient"),
            isNull(dmMessages.readAt)
          )
        );
        const [patient] = await db.select({ id: users.id, fullName: users.fullName, profileImage: users.profileImage }).from(users).where(eq(users.id, conv.patientUserId));
        return {
          ...conv,
          patient: patient ?? { id: conv.patientUserId, fullName: "Unknown", profileImage: null },
          lastMessage: lastMsg ?? null,
          unreadCount: Number(unreadRow?.cnt ?? 0)
        };
      })
    );
    return results;
  },
  async getPatientDmConversations(patientUserId) {
    const convs = await db.select().from(dmConversations).where(eq(dmConversations.patientUserId, patientUserId)).orderBy(desc(dmConversations.lastMessageAt));
    if (convs.length === 0) return [];
    const results = await Promise.all(
      convs.map(async (conv) => {
        const [lastMsg] = await db.select().from(dmMessages).where(eq(dmMessages.conversationId, conv.id)).orderBy(desc(dmMessages.createdAt)).limit(1);
        const [unreadRow] = await db.select({ cnt: count() }).from(dmMessages).where(
          and(
            eq(dmMessages.conversationId, conv.id),
            eq(dmMessages.senderRole, "expert"),
            isNull(dmMessages.readAt)
          )
        );
        const [doctor] = await db.select({ id: doctors.id, name: doctors.name, photoUrl: doctors.photoUrl, expertType: doctors.expertType }).from(doctors).where(eq(doctors.id, conv.doctorId));
        return {
          ...conv,
          doctor: doctor ?? { id: conv.doctorId, name: "Expert", photoUrl: null, expertType: null },
          lastMessage: lastMsg ?? null,
          unreadCount: Number(unreadRow?.cnt ?? 0)
        };
      })
    );
    return results;
  },
  async markAllPatientMessagesRead(patientUserId) {
    const convs = await db.select({ id: dmConversations.id }).from(dmConversations).where(eq(dmConversations.patientUserId, patientUserId));
    if (convs.length === 0) return;
    const ids = convs.map((c) => c.id);
    await db.update(dmMessages).set({ readAt: /* @__PURE__ */ new Date() }).where(
      and(
        inArray(dmMessages.conversationId, ids),
        eq(dmMessages.senderRole, "expert"),
        isNull(dmMessages.readAt)
      )
    );
  },
  async getPatientTotalUnreadCount(patientUserId) {
    const convs = await db.select({ id: dmConversations.id }).from(dmConversations).where(eq(dmConversations.patientUserId, patientUserId));
    if (convs.length === 0) return 0;
    const ids = convs.map((c) => c.id);
    const [row] = await db.select({ cnt: count() }).from(dmMessages).where(
      and(
        inArray(dmMessages.conversationId, ids),
        eq(dmMessages.senderRole, "expert"),
        isNull(dmMessages.readAt)
      )
    );
    return Number(row?.cnt ?? 0);
  },
  async getTotalExpertUnreadCount(doctorId) {
    const convs = await db.select({ id: dmConversations.id }).from(dmConversations).where(eq(dmConversations.doctorId, doctorId));
    if (convs.length === 0) return 0;
    const ids = convs.map((c) => c.id);
    const [row] = await db.select({ cnt: count() }).from(dmMessages).where(
      and(
        inArray(dmMessages.conversationId, ids),
        eq(dmMessages.senderRole, "patient"),
        isNull(dmMessages.readAt)
      )
    );
    return Number(row?.cnt ?? 0);
  }
};

// server/routes.ts
import { sql as drizzleSql, eq as eq3, desc as desc3, and as and3, inArray as inArray3 } from "drizzle-orm";
import { createHash as createHash2, createHmac as createHmac2, randomBytes } from "crypto";

// server/sync/dispatcher.ts
import { createHmac, randomUUID } from "crypto";
import { eq as eq2, and as and2, lte as lte2, or as or2, isNull as isNull2, inArray as inArray2, desc as desc2 } from "drizzle-orm";
import { sql as sql3 } from "drizzle-orm";
var PORTAL_SYNC_SECRET = process.env.PORTAL_SYNC_SECRET || process.env.PORTAL_BRIDGE_SECRET || "";
var PORTAL_SYNC_URL = process.env.PORTAL_SYNC_URL || `${(process.env.PORTAL_BASE_URL || "https://portal.imperfectly.co").replace(/\/$/, "")}/api/sync/intake`;
function isSyncEnabled() {
  if (!PORTAL_SYNC_SECRET) return false;
  const flag = process.env.PORTAL_SYNC_ENABLED;
  if (flag === "false" || flag === "0") return false;
  return true;
}
var MAX_ATTEMPTS = 5;
var HOLD_DELAY_S = 86400;
function retryDelaySeconds(attempt) {
  const schedule = [60, 300, 1800, 7200, 28800];
  return schedule[Math.min(attempt - 1, schedule.length - 1)];
}
function signBody(body) {
  return "sha256=" + createHmac("sha256", PORTAL_SYNC_SECRET).update(body).digest("hex");
}
async function enqueueEvent(eventType, entityType, entityId, payload, tx2) {
  const qb = tx2 ?? db;
  const eventId = randomUUID();
  await qb.insert(outboundEvents).values({
    eventId,
    eventType,
    entityType,
    entityId,
    payload,
    status: "pending",
    attempts: 0
  });
}
var dispatcherRunning = false;
async function dispatchOnce() {
  if (!isSyncEnabled()) return;
  const now = /* @__PURE__ */ new Date();
  const rows = await db.select().from(outboundEvents).where(
    and2(
      or2(
        eq2(outboundEvents.status, "pending"),
        eq2(outboundEvents.status, "failed")
      ),
      or2(isNull2(outboundEvents.nextRetryAt), lte2(outboundEvents.nextRetryAt, now))
    )
  ).orderBy(outboundEvents.id).limit(20);
  if (rows.length === 0) return;
  console.log(`[sync] dispatching ${rows.length} event(s) \u2192 ${PORTAL_SYNC_URL}`);
  for (const row of rows) {
    try {
      const envelope = {
        eventId: row.eventId,
        eventType: row.eventType,
        entityType: row.entityType,
        entityId: row.entityId,
        occurredAt: row.occurredAt.toISOString(),
        payload: row.payload
      };
      const body = JSON.stringify(envelope);
      const sig = signBody(body);
      const resp = await fetch(PORTAL_SYNC_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Signature": sig
        },
        body,
        signal: AbortSignal.timeout(1e4)
      });
      if (resp.ok) {
        await db.update(outboundEvents).set({ status: "delivered", lastAttemptAt: /* @__PURE__ */ new Date(), lastError: null }).where(eq2(outboundEvents.id, row.id));
        console.log(`[sync] \u2713 delivered ${row.eventType} ${row.eventId}`);
      } else {
        const errText = await resp.text().catch(() => `HTTP ${resp.status}`);
        await handleFailure(row, `HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      }
    } catch (e) {
      await handleFailure(row, e?.message ?? String(e));
    }
  }
}
async function handleFailure(row, error) {
  const attempts = (row.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    const nextRetry = new Date(Date.now() + HOLD_DELAY_S * 1e3);
    await db.update(outboundEvents).set({
      status: "failed",
      attempts,
      lastAttemptAt: /* @__PURE__ */ new Date(),
      lastError: error,
      nextRetryAt: nextRetry
    }).where(eq2(outboundEvents.id, row.id));
    console.warn(
      `[sync] \u2717 ${row.eventType} ${row.eventId} marked failed after ${attempts} attempts (will auto-retry in 24 h): ${error}`
    );
  } else {
    const delayMs = retryDelaySeconds(attempts) * 1e3;
    const nextRetry = new Date(Date.now() + delayMs);
    await db.update(outboundEvents).set({
      status: "pending",
      attempts,
      lastAttemptAt: /* @__PURE__ */ new Date(),
      lastError: error,
      nextRetryAt: nextRetry
    }).where(eq2(outboundEvents.id, row.id));
    console.warn(
      `[sync] retry ${attempts}/${MAX_ATTEMPTS} for ${row.eventType} ${row.eventId} in ${retryDelaySeconds(attempts)}s: ${error}`
    );
  }
}
async function getSyncStats() {
  const { sql: rawSql } = await import("drizzle-orm");
  const rows = await db.select({
    status: outboundEvents.status,
    count: rawSql`cast(count(*) as int)`,
    minOccurred: rawSql`min(${outboundEvents.occurredAt})`,
    maxLastAttempt: rawSql`max(${outboundEvents.lastAttemptAt})`
  }).from(outboundEvents).groupBy(outboundEvents.status);
  let pending = 0, delivered = 0, failed = 0;
  let oldestPendingAge = null;
  let lastDeliveredAt = null;
  for (const r of rows) {
    if (r.status === "pending") {
      pending = r.count;
      if (r.minOccurred) {
        oldestPendingAge = Math.floor((Date.now() - new Date(r.minOccurred).getTime()) / 1e3);
      }
    } else if (r.status === "delivered") {
      delivered = r.count;
      if (r.maxLastAttempt) lastDeliveredAt = new Date(r.maxLastAttempt);
    } else if (r.status === "failed") {
      failed = r.count;
    }
  }
  const TWO_HOURS_MS = 2 * 60 * 60 * 1e3;
  const stuck = await getStuckEventCounts(TWO_HOURS_MS);
  return { pending, delivered, failed, oldestPendingAge, lastDeliveredAt, stuckCount: stuck.total };
}
async function getStuckEventCounts(olderThanMs) {
  const { sql: rawSql, lt: lt2 } = await import("drizzle-orm");
  const cutoff = new Date(Date.now() - olderThanMs);
  const rows = await db.select({
    status: outboundEvents.status,
    count: rawSql`cast(count(*) as int)`
  }).from(outboundEvents).where(
    and2(
      or2(
        eq2(outboundEvents.status, "pending"),
        eq2(outboundEvents.status, "failed")
      ),
      lt2(outboundEvents.occurredAt, cutoff)
    )
  ).groupBy(outboundEvents.status);
  let pending = 0, failed = 0;
  for (const r of rows) {
    if (r.status === "pending") pending = r.count;
    else if (r.status === "failed") failed = r.count;
  }
  return { pending, failed, total: pending + failed };
}
async function getRecentEvents(limit = 50) {
  return db.select().from(outboundEvents).orderBy(desc2(outboundEvents.id)).limit(limit);
}
async function retryFailedEvents() {
  const rows = await db.select({ id: outboundEvents.id }).from(outboundEvents).where(eq2(outboundEvents.status, "failed")).limit(200);
  if (rows.length === 0) return 0;
  await db.update(outboundEvents).set({ status: "pending", attempts: 0, lastError: null, nextRetryAt: null }).where(inArray2(outboundEvents.id, rows.map((r) => r.id)));
  return rows.length;
}
async function retryEvent(id) {
  const [row] = await db.select().from(outboundEvents).where(eq2(outboundEvents.id, id)).limit(1);
  if (!row) return false;
  await db.update(outboundEvents).set({ status: "pending", attempts: 0, lastError: null, nextRetryAt: null }).where(eq2(outboundEvents.id, id));
  return true;
}
var SYNC_ALERT_STATE_KEY = "sync_alert_state";
async function getSyncAlertState() {
  try {
    const result = await db.execute(
      sql3`SELECT value FROM system_settings WHERE key = ${SYNC_ALERT_STATE_KEY} LIMIT 1`
    );
    if (result.rows.length === 0) return { ok: true, state: null };
    const val = result.rows[0].value;
    if (!val || typeof val.sentAt !== "number" || typeof val.totalKey !== "number") {
      return { ok: true, state: null };
    }
    return { ok: true, state: val };
  } catch (e) {
    console.error("[sync-alert] failed to read alert state from DB:", e?.message ?? e);
    return { ok: false };
  }
}
async function setSyncAlertState(state) {
  try {
    if (state === null) {
      await db.execute(
        sql3`DELETE FROM system_settings WHERE key = ${SYNC_ALERT_STATE_KEY}`
      );
    } else {
      await db.execute(sql3`
        INSERT INTO system_settings (key, value, updated_at)
        VALUES (${SYNC_ALERT_STATE_KEY}, ${JSON.stringify(state)}::jsonb, CURRENT_TIMESTAMP)
        ON CONFLICT (key) DO UPDATE
          SET value = EXCLUDED.value,
              updated_at = CURRENT_TIMESTAMP
      `);
    }
  } catch (e) {
    console.error("[sync-alert] failed to persist alert state to DB:", e?.message ?? e);
  }
}
function startSyncDispatcher() {
  if (dispatcherRunning) return;
  if (!PORTAL_SYNC_SECRET) {
    if (process.env.NODE_ENV === "production") {
      console.warn(
        "[sync] WARNING: PORTAL_SYNC_SECRET is not set in production. Outbound events will queue but never be delivered. Set PORTAL_SYNC_SECRET (or PORTAL_BRIDGE_SECRET) to enable sync."
      );
    } else {
      console.log("[sync] dispatcher disabled (no secret or PORTAL_SYNC_ENABLED=false)");
    }
    return;
  }
  if (!isSyncEnabled()) {
    console.log("[sync] dispatcher paused (PORTAL_SYNC_ENABLED=false)");
    return;
  }
  dispatcherRunning = true;
  console.log(`[sync] dispatcher started \u2192 ${PORTAL_SYNC_URL}`);
  dispatchOnce().catch((e) => console.error("[sync] dispatchOnce error:", e?.message ?? e));
  setInterval(() => {
    dispatchOnce().catch((e) => console.error("[sync] dispatchOnce error:", e?.message ?? e));
  }, 3e4);
}

// server/routes.ts
init_objectStorage();
import * as fs4 from "fs";
import * as path6 from "path";
import multer from "multer";

// server/lib/dbBackup.ts
init_objectStorage();
import { spawn } from "child_process";
import * as fs2 from "fs";
import * as zlib from "zlib";
import * as path2 from "path";
import {
  S3Client as S3Client2,
  PutObjectCommand as PutObjectCommand2,
  ListObjectsV2Command as ListObjectsV2Command2,
  DeleteObjectsCommand,
  GetObjectCommand as GetObjectCommand2
} from "@aws-sdk/client-s3";
import { getSignedUrl as getSignedUrl2 } from "@aws-sdk/s3-request-presigner";
var ENDPOINT2 = process.env.STORAGE_ENDPOINT;
var BUCKET2 = process.env.STORAGE_BUCKET;
var ACCESS_KEY2 = process.env.STORAGE_KEY;
var SECRET_KEY2 = process.env.STORAGE_SECRET;
var REGION2 = process.env.STORAGE_REGION ?? "auto";
var BACKUP_RETENTION_DAYS = parseInt(process.env.BACKUP_RETENTION_DAYS ?? "30", 10);
var BACKUP_INTERVAL_HOURS = parseInt(process.env.BACKUP_INTERVAL_HOURS ?? "1", 10);
function resolvePgDumpBin() {
  if (process.env.PG_DUMP_BIN) return process.env.PG_DUMP_BIN;
  const nixPath = "/nix/store/bgwr5i8jf8jpg75rr53rz3fqv5k8yrwp-postgresql-16.10/bin/pg_dump";
  if (fs2.existsSync(nixPath)) return nixPath;
  return "pg_dump";
}
var PG_DUMP_BIN = resolvePgDumpBin();
function getS3() {
  return new S3Client2({
    endpoint: ENDPOINT2,
    region: REGION2,
    credentials: { accessKeyId: ACCESS_KEY2, secretAccessKey: SECRET_KEY2 },
    forcePathStyle: true
  });
}
function buildBackupKey() {
  const now = /* @__PURE__ */ new Date();
  const datePart = now.toISOString().slice(0, 10);
  const timePart = now.toISOString().slice(11, 19).replace(/:/g, "-");
  return `backups/${datePart}/${timePart}.sql.gz`;
}
function dumpAndCompress() {
  return new Promise((resolve6, reject) => {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      return reject(new Error("DATABASE_URL is not set \u2014 cannot run pg_dump"));
    }
    const child = spawn(PG_DUMP_BIN, [
      "--no-password",
      "--format=plain",
      "--encoding=UTF8",
      dbUrl
    ], {
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"]
    });
    const gzip = zlib.createGzip({ level: 9 });
    const chunks = [];
    let stderrOutput = "";
    let exitCode = null;
    let gzipFinished = false;
    let settled = false;
    function trySettle() {
      if (settled) return;
      if (exitCode === null || !gzipFinished) return;
      settled = true;
      if (exitCode !== 0) {
        reject(new Error(`pg_dump exited with code ${exitCode}: ${stderrOutput.slice(0, 500)}`));
      } else {
        resolve6(Buffer.concat(chunks));
      }
    }
    child.stderr.on("data", (d) => {
      stderrOutput += d.toString();
    });
    child.stdout.pipe(gzip);
    gzip.on("data", (chunk) => chunks.push(chunk));
    gzip.on("finish", () => {
      gzipFinished = true;
      trySettle();
    });
    child.on("close", (code) => {
      exitCode = code ?? 1;
      trySettle();
    });
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(new Error(`Failed to start pg_dump: ${err.message}`));
      }
    });
    gzip.on("error", (err) => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Gzip error: ${err.message}`));
      }
    });
  });
}
async function pruneOldBackups(s32) {
  const cutoff = /* @__PURE__ */ new Date();
  cutoff.setDate(cutoff.getDate() - BACKUP_RETENTION_DAYS);
  const toDelete = [];
  let continuationToken;
  do {
    const page = await s32.send(
      new ListObjectsV2Command2({
        Bucket: BUCKET2,
        Prefix: "backups/",
        ContinuationToken: continuationToken
      })
    );
    for (const obj of page.Contents ?? []) {
      if (obj.Key && obj.LastModified && obj.LastModified < cutoff) {
        toDelete.push({ Key: obj.Key });
      }
    }
    continuationToken = page.NextContinuationToken;
  } while (continuationToken);
  if (toDelete.length === 0) return 0;
  for (let i = 0; i < toDelete.length; i += 1e3) {
    const batch = toDelete.slice(i, i + 1e3);
    await s32.send(
      new DeleteObjectsCommand({
        Bucket: BUCKET2,
        Delete: { Objects: batch, Quiet: true }
      })
    );
  }
  return toDelete.length;
}
async function runBackup() {
  if (!isCloudEnabled) {
    throw new Error("Cloud storage is not configured \u2014 backup requires S3 credentials");
  }
  const s32 = getS3();
  const key = buildBackupKey();
  console.log(`[backup] Starting backup \u2192 ${key}`);
  const compressed = await dumpAndCompress();
  const size = compressed.length;
  await s32.send(
    new PutObjectCommand2({
      Bucket: BUCKET2,
      Key: key,
      Body: compressed,
      ContentType: "application/gzip",
      ContentEncoding: "gzip"
    })
  );
  console.log(`[backup] Uploaded ${(size / 1024 / 1024).toFixed(2)} MB \u2192 s3://${BUCKET2}/${key}`);
  const pruned = await pruneOldBackups(s32);
  if (pruned > 0) {
    console.log(`[backup] Pruned ${pruned} backup(s) older than ${BACKUP_RETENTION_DAYS} days`);
  }
  const filename = path2.basename(key);
  return {
    ok: true,
    key,
    filename,
    size,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    pruned
  };
}
async function listBackups(limit = 50) {
  if (!isCloudEnabled) return [];
  const s32 = getS3();
  const objects = [];
  let continuationToken;
  do {
    const page = await s32.send(
      new ListObjectsV2Command2({
        Bucket: BUCKET2,
        Prefix: "backups/",
        ContinuationToken: continuationToken
      })
    );
    for (const obj of page.Contents ?? []) {
      if (obj.Key && obj.Size !== void 0 && obj.LastModified) {
        objects.push({
          key: obj.Key,
          filename: path2.basename(obj.Key),
          size: obj.Size,
          lastModified: obj.LastModified
        });
      }
    }
    continuationToken = page.NextContinuationToken;
  } while (continuationToken);
  objects.sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
  return objects.slice(0, limit);
}
async function getBackupPresignedUrl(key) {
  if (!isCloudEnabled) throw new Error("Cloud storage not configured");
  const s32 = getS3();
  return getSignedUrl2(
    s32,
    new GetObjectCommand2({ Bucket: BUCKET2, Key: key }),
    { expiresIn: 15 * 60 }
  );
}

// server/jobs/orphanCleanup.ts
init_objectStorage();
import { sql as sql4 } from "drizzle-orm";
var AUTO_CLEANUP_KEY = "orphan_cleanup_last_auto_run";
async function getLastOrphanCleanupTimestamp() {
  try {
    const result = await db.execute(
      sql4`SELECT value FROM system_settings WHERE key = ${AUTO_CLEANUP_KEY} LIMIT 1`
    );
    if (result.rows.length === 0) return null;
    const val = result.rows[0].value;
    return val?.ranAt ?? null;
  } catch (e) {
    console.error("[orphan-cleanup] failed to read last-run timestamp:", e?.message ?? e);
    return null;
  }
}
async function recordAutoCleanupTimestamp(ranAt) {
  try {
    await db.execute(sql4`
      INSERT INTO system_settings (key, value, updated_at)
      VALUES (${AUTO_CLEANUP_KEY}, ${JSON.stringify({ ranAt })}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (key) DO UPDATE
        SET value      = EXCLUDED.value,
            updated_at = CURRENT_TIMESTAMP
    `);
  } catch (e) {
    console.error("[orphan-cleanup] failed to persist last-run timestamp:", e?.message ?? e);
  }
}
async function runOrphanPurge() {
  const dbResult = await db.execute(sql4`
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
  const referencedKeys = /* @__PURE__ */ new Set();
  for (const row of dbResult.rows) {
    const key = urlToStorageKey(row.url);
    if (key) referencedKeys.add(key);
  }
  const allObjects = await listAllStorageObjects();
  const orphans = allObjects.filter((obj) => !referencedKeys.has(obj.key));
  let deletedCount = 0;
  let deletedBytes = 0;
  const errors = [];
  for (const obj of orphans) {
    const result = await deleteObjectChecked(obj.key);
    if (result.ok) {
      deletedCount++;
      deletedBytes += obj.size;
    } else {
      errors.push(`${obj.key}: ${result.error}`);
    }
  }
  const ranAt = (/* @__PURE__ */ new Date()).toISOString();
  return { deletedCount, deletedBytes, errors, ranAt };
}

// server/jobs/resecureMedicalRecords.ts
init_objectStorage();
import { sql as sql5 } from "drizzle-orm";
var RESECURE_STATS_KEY = "resecure_medical_records_last_run";
async function getResecureStats() {
  try {
    const result = await db.execute(
      sql5`SELECT value FROM system_settings WHERE key = ${RESECURE_STATS_KEY} LIMIT 1`
    );
    if (result.rows.length === 0) return null;
    return result.rows[0].value;
  } catch (e) {
    console.error("[resecure-medical-records] failed to read stats:", e?.message ?? e);
    return null;
  }
}
async function persistResecureStats(stats) {
  try {
    await db.execute(sql5`
      INSERT INTO system_settings (key, value, updated_at)
      VALUES (${RESECURE_STATS_KEY}, ${JSON.stringify(stats)}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (key) DO UPDATE
        SET value      = EXCLUDED.value,
            updated_at = CURRENT_TIMESTAMP
    `);
  } catch (e) {
    console.error("[resecure-medical-records] failed to persist stats:", e?.message ?? e);
  }
}
var log = (...args) => console.log("[resecure-medical-records]", ...args);
var isRunning = false;
async function collectStream(stream) {
  const chunks = [];
  await new Promise((resolve6, reject) => {
    stream.on(
      "data",
      (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    );
    stream.on("end", resolve6);
    stream.on("error", reject);
  });
  return Buffer.concat(chunks);
}
function mimeToExt(mime) {
  const map = {
    "application/pdf": "pdf",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp"
  };
  return map[mime] ?? mime.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
}
async function resecurePublicMedicalRecords() {
  if (isRunning) {
    log("previous sweep still in progress \u2014 skipping this tick");
    return { checked: 0, secured: 0, failed: 0, skipped: 0 };
  }
  isRunning = true;
  let checked = 0;
  let secured = 0;
  let failed = 0;
  let skipped = 0;
  try {
    const result = await db.execute(sql5`
      SELECT id, file_url, file_type FROM medical_records
      WHERE file_url LIKE 'http://%' OR file_url LIKE 'https://%'
    `);
    const rows = result.rows;
    checked = rows.length;
    if (rows.length === 0) {
      log("no public-URL medical records found \u2014 nothing to do");
    } else if (!isCloudEnabled) {
      log(
        `WARNING: ${rows.length} medical record(s) have public URLs but cloud storage is not configured \u2014 cannot re-secure without STORAGE_* env vars. Configure cloud storage and restart to process these rows.`
      );
      skipped = rows.length;
    } else {
      log(
        `found ${rows.length} medical record(s) with public URL(s) \u2014 re-securing`
      );
      for (const row of rows) {
        try {
          const { stream, contentType } = await streamPrivateObject(row.file_url);
          const fileBuffer = await collectStream(stream);
          const ct = contentType ?? row.file_type ?? "application/octet-stream";
          const ext = mimeToExt(ct);
          const diskName = `mr_resecured_${row.id}_${Date.now()}.${ext}`;
          const newUrl = await uploadPrivateFile(diskName, fileBuffer, ct);
          await db.execute(
            sql5`UPDATE medical_records SET file_url = ${newUrl} WHERE id = ${row.id}`
          );
          log(
            `secured medical_record id=${row.id}: ${row.file_url} \u2192 ${newUrl}`
          );
          secured++;
          const storageKey = urlToStorageKey(row.file_url);
          if (storageKey) {
            await deleteObject(storageKey);
            log(`deleted old public object key=${storageKey}`);
          } else {
            log(
              `could not derive storage key for ${row.file_url} \u2014 skipping bucket deletion`
            );
          }
        } catch (rowErr) {
          failed++;
          log(
            `failed to re-secure medical_record id=${row.id}:`,
            rowErr instanceof Error ? rowErr.message : rowErr
          );
        }
      }
      log(`sweep complete \u2014 secured=${secured} failed=${failed} skipped=${skipped}`);
    }
    await persistResecureStats({
      ranAt: (/* @__PURE__ */ new Date()).toISOString(),
      checked,
      secured,
      failed,
      skipped
    });
  } catch (e) {
    log("sweep error:", e instanceof Error ? e.message : e);
  } finally {
    isRunning = false;
  }
  return { checked, secured, failed, skipped };
}
var INTERVAL_MS = 60 * 60 * 1e3;
function startMedicalRecordResecureJob() {
  log("starting (immediate sweep + hourly schedule)");
  void resecurePublicMedicalRecords();
  const timer = setInterval(
    () => void resecurePublicMedicalRecords(),
    INTERVAL_MS
  );
  timer.unref();
}

// server/lib/migrationRunner.ts
import * as fs3 from "fs";
import * as path3 from "path";
import { S3Client as S3Client3, PutObjectCommand as PutObjectCommand3 } from "@aws-sdk/client-s3";
import { sql as sql6 } from "drizzle-orm";
function isCloudConfigured() {
  return !!(process.env.STORAGE_ENDPOINT && process.env.STORAGE_BUCKET && process.env.STORAGE_KEY && process.env.STORAGE_SECRET);
}
function publicUrlForKey(key) {
  const PUBLIC_URL3 = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");
  const ENDPOINT4 = process.env.STORAGE_ENDPOINT;
  const BUCKET4 = process.env.STORAGE_BUCKET;
  if (PUBLIC_URL3) return `${PUBLIC_URL3}/${key}`;
  if (ENDPOINT4 && BUCKET4) return `${ENDPOINT4}/${BUCKET4}/${key}`;
  return `<STORAGE_PUBLIC_URL>/${key}`;
}
function guessMime(filename) {
  const ext = path3.extname(filename).toLowerCase();
  const map = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".pdf": "application/pdf"
  };
  return map[ext] ?? "application/octet-stream";
}
function fileExistsOnDisk(localUrl) {
  const rel = localUrl.replace(/^\//, "");
  const diskPath = path3.resolve(process.cwd(), rel);
  return fs3.existsSync(diskPath);
}
async function previewMigration() {
  const tables = [];
  {
    const result = await db.execute(sql6`
      SELECT id, file_url FROM patient_documents
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 's3:%'
        AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    const missing = rows.filter((r) => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "patient_documents.file_url", toMigrate: rows.length, missingOnDisk: missing });
  }
  {
    const result = await db.execute(sql6`
      SELECT id, profile_photo AS file_url FROM expert_private_patients
      WHERE profile_photo IS NOT NULL
        AND profile_photo NOT LIKE 'http%'
    `);
    const rows = result.rows;
    const missing = rows.filter((r) => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "expert_private_patients.profile_photo", toMigrate: rows.length, missingOnDisk: missing });
  }
  {
    const result = await db.execute(sql6`
      SELECT id, stamp_url AS file_url FROM doctors
      WHERE stamp_url IS NOT NULL
        AND stamp_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    const missing = rows.filter((r) => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "doctors.stamp_url", toMigrate: rows.length, missingOnDisk: missing });
  }
  {
    const result = await db.execute(sql6`
      SELECT id, patient_file_url AS file_url FROM homework_assignments
      WHERE patient_file_url IS NOT NULL
        AND patient_file_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    const missing = rows.filter((r) => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "homework_assignments.patient_file_url", toMigrate: rows.length, missingOnDisk: missing });
  }
  {
    const result = await db.execute(sql6`
      SELECT id, file_url FROM homework_submissions
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    const missing = rows.filter((r) => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "homework_submissions.file_url", toMigrate: rows.length, missingOnDisk: missing });
  }
  const totalToMigrate = tables.reduce((s, t) => s + t.toMigrate, 0);
  const totalMissingOnDisk = tables.reduce((s, t) => s + t.missingOnDisk, 0);
  return {
    tables,
    totalToMigrate,
    totalMissingOnDisk,
    cloudConfigured: isCloudConfigured()
  };
}
async function runMigration(onProgress) {
  if (!isCloudConfigured()) {
    throw new Error(
      "Cloud storage is not configured. Set STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_KEY, and STORAGE_SECRET."
    );
  }
  const ENDPOINT4 = process.env.STORAGE_ENDPOINT;
  const BUCKET4 = process.env.STORAGE_BUCKET;
  const ACCESS_KEY4 = process.env.STORAGE_KEY;
  const SECRET_KEY4 = process.env.STORAGE_SECRET;
  const REGION4 = process.env.STORAGE_REGION ?? "auto";
  const s32 = new S3Client3({
    endpoint: ENDPOINT4,
    region: REGION4,
    credentials: { accessKeyId: ACCESS_KEY4, secretAccessKey: SECRET_KEY4 },
    forcePathStyle: true
  });
  let totalMigrated = 0;
  let totalSkipped = 0;
  let totalFailed = 0;
  async function migrateFile(localUrl, isPrivate) {
    const rel = localUrl.replace(/^\//, "");
    const diskPath = path3.resolve(process.cwd(), rel);
    if (!fs3.existsSync(diskPath)) {
      return null;
    }
    const filename = path3.basename(diskPath);
    const relFromUploads = rel.startsWith("uploads/") ? rel.slice("uploads/".length) : filename;
    const key = isPrivate ? `private-docs/${filename}` : `uploads/${relFromUploads}`;
    const buffer = fs3.readFileSync(diskPath);
    const mime = guessMime(filename);
    await s32.send(
      new PutObjectCommand3({ Bucket: BUCKET4, Key: key, Body: buffer, ContentType: mime })
    );
    return isPrivate ? `s3:${key}` : publicUrlForKey(key);
  }
  onProgress({ type: "progress", message: "Scanning patient_documents\u2026" });
  {
    const result = await db.execute(sql6`
      SELECT id, file_url FROM patient_documents
      WHERE file_url IS NOT NULL AND file_url NOT LIKE 's3:%' AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    onProgress({ type: "progress", message: `patient_documents: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, true);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  \u26A0 doc ${row.id}: file not found on disk \u2014 skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql6`UPDATE patient_documents SET file_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  \u2713 doc ${row.id}: migrated` });
        totalMigrated++;
      } catch (err) {
        onProgress({ type: "progress", message: `  \u2717 doc ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }
  onProgress({ type: "progress", message: "Scanning expert_private_patients\u2026" });
  {
    const result = await db.execute(sql6`
      SELECT id, profile_photo AS file_url FROM expert_private_patients
      WHERE profile_photo IS NOT NULL AND profile_photo NOT LIKE 'http%'
    `);
    const rows = result.rows;
    onProgress({ type: "progress", message: `expert_private_patients: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  \u26A0 patient ${row.id}: file not found on disk \u2014 skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql6`UPDATE expert_private_patients SET profile_photo = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  \u2713 patient ${row.id}: migrated` });
        totalMigrated++;
      } catch (err) {
        onProgress({ type: "progress", message: `  \u2717 patient ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }
  onProgress({ type: "progress", message: "Scanning doctors (stamp_url)\u2026" });
  {
    const result = await db.execute(sql6`
      SELECT id, stamp_url AS file_url FROM doctors
      WHERE stamp_url IS NOT NULL AND stamp_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    onProgress({ type: "progress", message: `doctors.stamp_url: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  \u26A0 doctor ${row.id}: file not found on disk \u2014 skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql6`UPDATE doctors SET stamp_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  \u2713 doctor ${row.id}: migrated` });
        totalMigrated++;
      } catch (err) {
        onProgress({ type: "progress", message: `  \u2717 doctor ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }
  onProgress({ type: "progress", message: "Scanning homework_assignments\u2026" });
  {
    const result = await db.execute(sql6`
      SELECT id, patient_file_url AS file_url FROM homework_assignments
      WHERE patient_file_url IS NOT NULL AND patient_file_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    onProgress({ type: "progress", message: `homework_assignments: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  \u26A0 assignment ${row.id}: file not found on disk \u2014 skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql6`UPDATE homework_assignments SET patient_file_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  \u2713 assignment ${row.id}: migrated` });
        totalMigrated++;
      } catch (err) {
        onProgress({ type: "progress", message: `  \u2717 assignment ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }
  onProgress({ type: "progress", message: "Scanning homework_submissions\u2026" });
  {
    const result = await db.execute(sql6`
      SELECT id, file_url FROM homework_submissions
      WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows;
    onProgress({ type: "progress", message: `homework_submissions: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  \u26A0 submission ${row.id}: file not found on disk \u2014 skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql6`UPDATE homework_submissions SET file_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  \u2713 submission ${row.id}: migrated` });
        totalMigrated++;
      } catch (err) {
        onProgress({ type: "progress", message: `  \u2717 submission ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }
  let remaining = 0;
  const remainChecks = [
    db.execute(sql6`SELECT COUNT(*) AS cnt FROM patient_documents WHERE file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
    db.execute(sql6`SELECT COUNT(*) AS cnt FROM expert_private_patients WHERE profile_photo IS NOT NULL AND profile_photo NOT LIKE 'http%'`),
    db.execute(sql6`SELECT COUNT(*) AS cnt FROM doctors WHERE stamp_url IS NOT NULL AND stamp_url NOT LIKE 'http%'`),
    db.execute(sql6`SELECT COUNT(*) AS cnt FROM homework_assignments WHERE patient_file_url IS NOT NULL AND patient_file_url NOT LIKE 'http%'`),
    db.execute(sql6`SELECT COUNT(*) AS cnt FROM homework_submissions WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`)
  ];
  for (const q of remainChecks) {
    const r = await q;
    remaining += Number(r.rows[0].cnt ?? 0);
  }
  onProgress({
    type: "summary",
    migrated: totalMigrated,
    skipped: totalSkipped,
    failed: totalFailed,
    remaining
  });
  return { migrated: totalMigrated, skipped: totalSkipped, failed: totalFailed, remaining };
}

// server/lib/googleMeet.ts
import { createSign } from "crypto";
function base64url(input) {
  const buf = typeof input === "string" ? Buffer.from(input) : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function getServiceAccountAccessToken(key, subject) {
  const now = Math.floor(Date.now() / 1e3);
  const jwtClaims = {
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/calendar.events",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  };
  if (subject) jwtClaims.sub = subject;
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify(jwtClaims));
  const sigInput = `${header}.${payload}`;
  const sign = createSign("RSA-SHA256");
  sign.update(sigInput);
  const signature = base64url(sign.sign(key.private_key));
  const jwt = `${sigInput}.${signature}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    }).toString()
  });
  const data = await res.json();
  if (!data.access_token) {
    throw new Error("No access_token returned: " + JSON.stringify(data));
  }
  return data.access_token;
}
async function getOAuthAccessToken() {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("GOOGLE_OAUTH_CLIENT_ID / CLIENT_SECRET / REFRESH_TOKEN not all set");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    }).toString()
  });
  const data = await res.json();
  if (!data.access_token) {
    throw new Error("OAuth token refresh failed: " + JSON.stringify(data));
  }
  return data.access_token;
}
function hasGoogleCredentials() {
  const hasServiceAccount = !!process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  const hasOAuth = !!process.env.GOOGLE_OAUTH_CLIENT_ID && !!process.env.GOOGLE_OAUTH_CLIENT_SECRET && !!process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  return hasServiceAccount || hasOAuth;
}
function buildGoogleOAuthUrl(redirectUri, state) {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  if (!clientId) throw new Error("GOOGLE_OAUTH_CLIENT_ID is not set");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "https://www.googleapis.com/auth/calendar.events");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  return url.toString();
}
async function exchangeGoogleAuthCode(code, redirectUri) {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_OAUTH_CLIENT_ID / CLIENT_SECRET not set");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code"
    }).toString()
  });
  const data = await res.json();
  if (!data.refresh_token) {
    throw new Error("No refresh_token in response: " + JSON.stringify(data));
  }
  return { access_token: data.access_token, refresh_token: data.refresh_token };
}
async function createMeetLink(summary, startIso, endIso) {
  let accessToken;
  const hasOAuthToken = !!process.env.GOOGLE_OAUTH_CLIENT_ID && !!process.env.GOOGLE_OAUTH_CLIENT_SECRET && !!process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (hasOAuthToken) {
    accessToken = await getOAuthAccessToken();
    console.log("[googleMeet] Using OAuth refresh-token credentials");
  } else if (process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    const key = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
    const subject = process.env.GOOGLE_CALENDAR_SUBJECT || void 0;
    accessToken = await getServiceAccountAccessToken(key, subject);
    console.log("[googleMeet] Using service-account credentials");
  } else {
    accessToken = await getOAuthAccessToken();
    console.log("[googleMeet] Using OAuth refresh-token credentials");
  }
  const calendarId = encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || "primary");
  const requestId = Date.now().toString(36) + Math.random().toString(36).slice(2, 11);
  const apiUrl = `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events?conferenceDataVersion=1`;
  const eventRes = await fetch(apiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      summary,
      start: { dateTime: startIso, timeZone: "Asia/Kolkata" },
      end: { dateTime: endIso, timeZone: "Asia/Kolkata" },
      conferenceData: {
        createRequest: {
          requestId,
          conferenceSolutionKey: { type: "hangoutsMeet" }
        }
      }
    })
  });
  const event = await eventRes.json();
  const link = event?.hangoutLink ?? event?.conferenceData?.entryPoints?.find(
    (ep) => ep.entryPointType === "video"
  )?.uri;
  if (!link) {
    throw new Error(
      "Event created but no hangoutLink found \u2014 check calendar permissions. Response: " + JSON.stringify(event)
    );
  }
  console.log("[googleMeet] Meet link created successfully");
  return link;
}
async function tryCreateMeetLink(appointmentDate, appointmentTime) {
  if (!hasGoogleCredentials()) {
    console.log("[googleMeet] No credentials configured \u2014 meeting link skipped");
    return null;
  }
  try {
    const [year, month, day] = appointmentDate.split("-").map(Number);
    const match = appointmentTime.match(/^(\d+):(\d+)\s*(AM|PM)$/i);
    let hours = 0, minutes = 0;
    if (match) {
      hours = parseInt(match[1], 10);
      minutes = parseInt(match[2], 10);
      const ampm = match[3].toUpperCase();
      if (ampm === "PM" && hours !== 12) hours += 12;
      if (ampm === "AM" && hours === 12) hours = 0;
    }
    const start = new Date(year, month - 1, day, hours, minutes, 0);
    const end = new Date(start.getTime() + 60 * 60 * 1e3);
    return await createMeetLink(
      "Imperfectly Consultation",
      start.toISOString(),
      end.toISOString()
    );
  } catch (err) {
    console.error("[googleMeet] Failed to create Google Meet link:", err?.message ?? err);
    return null;
  }
}

// server/email/mailer.ts
import nodemailer from "nodemailer";
var FROM_ADDRESS = `Imperfectly <notifications@imperfectlytech.com>`;
var ADMIN_BCC = ["tisqhealth24@gmail.com", "admin@imperfectly.co"];
var cachedTransport = null;
var warnedNoCreds = false;
function buildTransport() {
  const host = process.env.SMTP_HOST;
  const portStr = process.env.SMTP_PORT;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !portStr || !user || !pass) {
    if (!warnedNoCreds) {
      console.warn(
        "[email] SMTP credentials not set (SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS) \u2014 outgoing emails will be logged but not sent."
      );
      warnedNoCreds = true;
    }
    return null;
  }
  const port = parseInt(portStr, 10);
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass }
  });
}
function getTransport() {
  if (cachedTransport) return cachedTransport;
  cachedTransport = buildTransport();
  return cachedTransport;
}
function uniq(arr) {
  return Array.from(new Set(arr.filter(Boolean).map((s) => s.trim())));
}
async function sendMail(args) {
  const toList = Array.isArray(args.to) ? args.to : [args.to];
  const bccExtra = args.bcc ? Array.isArray(args.bcc) ? args.bcc : [args.bcc] : [];
  const baseBcc = args.suppressAdminBcc ? [] : ADMIN_BCC;
  const bcc = uniq([...baseBcc, ...bccExtra]);
  const to = uniq(toList);
  const transport = getTransport();
  if (!transport) {
    const extras = [];
    if (args.icalEvent) extras.push(`ical=${args.icalEvent.filename}`);
    if (args.attachments?.length) extras.push(`attachments=${args.attachments.length}`);
    console.log(
      `[email:noop] would send "${args.subject}" \u2192 to=${to.join(",")} bcc=${bcc.join(",")}${extras.length ? " " + extras.join(" ") : ""}`
    );
    return { ok: false, skipped: true };
  }
  try {
    const info = await transport.sendMail({
      from: FROM_ADDRESS,
      to,
      bcc,
      replyTo: args.replyTo,
      subject: args.subject,
      html: args.html,
      text: args.text,
      attachments: args.attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType
      })),
      // nodemailer renders this as both a multipart/alternative calendar
      // part (so clients show inline "Add to Calendar") AND as a downloadable
      // .ics attachment for clients that don't auto-render it.
      icalEvent: args.icalEvent ? {
        method: args.icalEvent.method,
        filename: args.icalEvent.filename,
        content: args.icalEvent.content
      } : void 0
    });
    console.log(`[email] sent "${args.subject}" id=${info.messageId}`);
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    console.error(`[email] FAILED "${args.subject}": ${err?.message || err}`);
    return { ok: false, error: err?.message || String(err) };
  }
}
function fireAndForget(p, label = "email") {
  p.catch((err) => console.error(`[${label}] unexpected error:`, err));
}
function getAppBaseUrl() {
  const explicit = process.env.APP_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  const replitDomains = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
  if (replitDomains) return `https://${replitDomains}`;
  const dev = process.env.REPLIT_DEV_DOMAIN;
  if (dev) return `https://${dev}`;
  return "https://imperfectly.co";
}

// server/push/notifications.ts
var EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
var EXPO_BATCH_SIZE = 100;
function isExpoToken(token) {
  return typeof token === "string" && /^Expo(nent)?PushToken\[[^\]]+\]$/.test(token);
}
async function sendBatch(messages2) {
  if (messages2.length === 0) return { ok: true, invalidTokens: [], delivered: 0 };
  let response;
  try {
    const headers = {
      Accept: "application/json",
      "Accept-Encoding": "gzip, deflate",
      "Content-Type": "application/json"
    };
    if (process.env.EXPO_ACCESS_TOKEN) {
      headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }
    response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(messages2)
    });
  } catch (err) {
    return {
      ok: false,
      invalidTokens: [],
      delivered: 0,
      error: `network: ${err?.message || String(err)}`
    };
  }
  if (!response.ok) {
    const text2 = await response.text().catch(() => "");
    return {
      ok: false,
      invalidTokens: [],
      delivered: 0,
      error: `http ${response.status}: ${text2.slice(0, 500)}`
    };
  }
  let body;
  try {
    body = await response.json();
  } catch (err) {
    return {
      ok: false,
      invalidTokens: [],
      delivered: 0,
      error: `json: ${err?.message || String(err)}`
    };
  }
  const tickets = Array.isArray(body?.data) ? body.data : [];
  const invalidTokens = [];
  let delivered = 0;
  tickets.forEach((ticket, i) => {
    if (ticket?.status === "ok") {
      delivered += 1;
      return;
    }
    if (ticket?.status === "error") {
      const code = ticket?.details?.error;
      if (code === "DeviceNotRegistered") {
        const original = messages2[i]?.to;
        if (original) invalidTokens.push(original);
      }
    }
  });
  return { ok: true, invalidTokens, delivered };
}
async function sendExpoPushMessages(messages2) {
  const valid = messages2.filter((m) => isExpoToken(m.to));
  if (valid.length === 0) {
    return { ok: true, invalidTokens: [], delivered: 0 };
  }
  const aggregate = { ok: true, invalidTokens: [], delivered: 0 };
  for (let i = 0; i < valid.length; i += EXPO_BATCH_SIZE) {
    const slice = valid.slice(i, i + EXPO_BATCH_SIZE);
    const r = await sendBatch(slice);
    if (!r.ok) {
      return { ok: false, invalidTokens: aggregate.invalidTokens, delivered: aggregate.delivered, error: r.error };
    }
    aggregate.delivered += r.delivered;
    aggregate.invalidTokens.push(...r.invalidTokens);
  }
  if (aggregate.invalidTokens.length > 0) {
    await Promise.all(
      aggregate.invalidTokens.map(
        (t) => storage.deleteUserPushToken(t).catch((err) => {
          console.error(`[push] failed to evict dead token: ${err?.message || err}`);
        })
      )
    );
  }
  return aggregate;
}
function prettifyTime(t) {
  if (!t) return "";
  const ampm = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(t);
  if (ampm) {
    const h = parseInt(ampm[1], 10);
    const m = ampm[2];
    return `${h}:${m} ${ampm[3].toUpperCase()}`;
  }
  const h24 = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (h24) {
    let h = parseInt(h24[1], 10);
    const m = h24[2];
    const meridiem = h >= 12 ? "PM" : "AM";
    h = (h + 11) % 12 + 1;
    return `${h}:${m} ${meridiem}`;
  }
  return t;
}
async function sendStartingSoonPushForAppointment(appointmentId, expected) {
  const live = await storage.getAppointmentById(appointmentId);
  if (!live) {
    console.log(`[push:starting-soon] aborting \u2014 appt #${appointmentId} no longer exists`);
    return { ok: false, reason: "missing" };
  }
  if (live.status !== "Pending" && live.status !== "Confirmed") {
    console.log(`[push:starting-soon] aborting \u2014 appt #${appointmentId} status=${live.status}`);
    return { ok: false, reason: "cancelled" };
  }
  if (expected && (live.appointmentDate !== expected.appointmentDate || live.appointmentTime !== expected.appointmentTime)) {
    console.log(
      `[push:starting-soon] aborting \u2014 appt #${appointmentId} rescheduled from ${expected.appointmentDate} ${expected.appointmentTime} to ${live.appointmentDate} ${live.appointmentTime}`
    );
    return { ok: false, reason: "rescheduled" };
  }
  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return { ok: false, reason: "missing" };
  const tokens = await storage.getUserPushTokens(live.userId);
  if (tokens.length === 0) {
    console.log(`[push:starting-soon] no push tokens for user ${live.userId}, skipping appt #${appointmentId}`);
    return { ok: true };
  }
  const expertName = payload.expertName || "your expert";
  const timeText = prettifyTime(payload.appointmentTime);
  const title = `Your session starts in 1 hour`;
  const body = `Your session with ${expertName}` + (timeText ? ` at ${timeText}` : "") + ` starts soon \u2014 tap to ${payload.meetingLink ? "join" : "open"}.`;
  const data = {
    type: "appointment-starting-soon",
    appointmentId: payload.bookingId,
    mode: payload.mode,
    appointmentDate: payload.appointmentDate,
    appointmentTime: payload.appointmentTime,
    meetingLink: payload.meetingLink ?? null,
    deepLink: "/(tabs)/profile?view=appointments"
  };
  const messages2 = tokens.map((to) => ({
    to,
    title,
    body,
    data,
    sound: "default",
    priority: "high",
    channelId: "appointments"
  }));
  const result = await sendExpoPushMessages(messages2);
  if (!result.ok) {
    console.error(
      `[push:starting-soon] send failed for appt #${appointmentId}: ${result.error || "unknown"}`
    );
    return { ok: false, reason: "send_failed" };
  }
  console.log(
    `[push:starting-soon] sent ${result.delivered}/${tokens.length} for appt #${appointmentId}` + (result.invalidTokens.length ? ` (evicted ${result.invalidTokens.length} dead token(s))` : "")
  );
  return { ok: true };
}
async function sendDmPushNotification(opts) {
  const { conversationId, senderRole, senderId, content, fileUrl } = opts;
  try {
    const conv = await storage.getDmConversationById(conversationId);
    if (!conv) return;
    let recipientUserId = null;
    let senderName = "Someone";
    if (senderRole === "patient") {
      const expertDoctor = await storage.getDoctorById(conv.doctorId);
      recipientUserId = expertDoctor?.userId ?? null;
      const senderUser = await storage.getUserById(senderId);
      senderName = senderUser?.fullName || "A patient";
    } else {
      recipientUserId = conv.patientUserId;
      const senderDoctor = await storage.getDoctorById(Number(senderId));
      senderName = senderDoctor?.name || "Your expert";
    }
    if (!recipientUserId) {
      console.log(`[push:dm] no userId for recipient of conv #${conversationId}, skipping`);
      return;
    }
    const tokens = await storage.getUserPushTokens(recipientUserId);
    if (tokens.length === 0) return;
    const MAX_PREVIEW = 100;
    const body = fileUrl ? "\u{1F4CE} Attachment" : content ? content.length > MAX_PREVIEW ? content.slice(0, MAX_PREVIEW) + "\u2026" : content : "";
    const messages2 = tokens.map((to) => ({
      to,
      title: senderName,
      body,
      data: {
        type: "dm-message",
        conversationId,
        deepLink: `/dm/${conversationId}`
      },
      sound: "default",
      priority: "high",
      channelId: "messages"
    }));
    const result = await sendExpoPushMessages(messages2);
    if (!result.ok) {
      console.error(`[push:dm] send failed for conv #${conversationId}: ${result.error || "unknown"}`);
    } else {
      console.log(
        `[push:dm] sent ${result.delivered}/${tokens.length} for conv #${conversationId}` + (result.invalidTokens.length ? ` (evicted ${result.invalidTokens.length} dead token(s))` : "")
      );
    }
  } catch (err) {
    console.error(`[push:dm] unexpected error for conv #${conversationId}: ${err?.message || err}`);
  }
}

// server/email/templates/layout.ts
var BRAND = {
  name: "Imperfectly",
  primary: "#FF6B2C",
  primaryDark: "#F97316",
  text: "#1A1A1A",
  muted: "#6B7280",
  border: "#E5E7EB",
  bg: "#F8F8F8",
  cardBg: "#FFFFFF",
  contactEmail: "admin@imperfectly.co",
  websiteUrl: "https://imperfectly.co",
  address: "Imperfectly \u2022 Mental Wellness Platform"
};
function escapeHtml(input) {
  return String(input ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function ctaButton(href, label) {
  return `
    <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:24px 0;">
      <tr>
        <td bgcolor="${BRAND.primary}" style="border-radius:10px;">
          <a href="${escapeHtml(href)}" target="_blank" rel="noopener"
             style="display:inline-block;padding:14px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
            ${escapeHtml(label)}
          </a>
        </td>
      </tr>
    </table>
  `;
}
function detailsTable(rows) {
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:12px;border-collapse:separate;overflow:hidden;margin:8px 0 16px;">
      ${rows.map(
    (r, i) => `
        <tr>
          <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:13px;color:${BRAND.muted};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;width:38%;border-bottom:1px solid ${BRAND.border};">
            ${escapeHtml(r.label)}
          </td>
          <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:14px;color:${BRAND.text};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-weight:500;border-bottom:1px solid ${BRAND.border};">
            ${escapeHtml(r.value)}
          </td>
        </tr>
      `
  ).join("")}
    </table>
  `;
}
function layout(bodyHtml, opts = {}) {
  const baseUrl = getAppBaseUrl();
  const logoUrl = `${baseUrl}/assets/logo.png`;
  const preheader = opts.preheader ?? "";
  const cta = opts.ctaHref && opts.ctaLabel ? ctaButton(opts.ctaHref, opts.ctaLabel) : "";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="x-apple-disable-message-reformatting" />
    <title>${escapeHtml(BRAND.name)}</title>
  </head>
  <body style="margin:0;padding:0;background:${BRAND.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND.text};-webkit-text-size-adjust:100%;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      ${escapeHtml(preheader)}
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${BRAND.bg};">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"
            style="max-width:600px;width:100%;background:${BRAND.cardBg};border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.04);">
            <tr>
              <td style="background:linear-gradient(135deg, ${BRAND.primary} 0%, ${BRAND.primaryDark} 100%);padding:28px 32px;" align="left">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td align="left">
                      <img src="${logoUrl}" alt="${escapeHtml(BRAND.name)}" width="48" height="48"
                        style="display:block;border:0;border-radius:10px;background:#ffffff;padding:6px;" />
                    </td>
                    <td align="right" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#ffffff;font-size:18px;font-weight:600;letter-spacing:0.2px;">
                      ${escapeHtml(BRAND.name)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND.text};font-size:15px;line-height:1.55;">
                ${bodyHtml}
                ${cta}
              </td>
            </tr>
            <tr>
              <td style="padding:24px 32px;background:#FAFAFA;border-top:1px solid ${BRAND.border};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND.muted};font-size:12px;line-height:1.6;" align="center">
                <div style="margin-bottom:6px;font-weight:600;color:${BRAND.text};">${escapeHtml(BRAND.name)}</div>
                <div>${escapeHtml(BRAND.address)}</div>
                <div style="margin-top:6px;">
                  Need help? <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};text-decoration:none;">${BRAND.contactEmail}</a>
                  &nbsp;\xB7&nbsp;
                  <a href="${BRAND.websiteUrl}" style="color:${BRAND.primary};text-decoration:none;">imperfectly.co</a>
                </div>
                <div style="margin-top:12px;color:#9CA3AF;">
                  You are receiving this email because you have an account or active booking with ${escapeHtml(BRAND.name)}.
                  To stop receiving these emails, please reply with "unsubscribe".
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
function textWrap(lines) {
  return lines.filter((l) => l !== void 0 && l !== null).join("\n");
}

// server/email/templates/welcome.ts
function welcomePatient(p) {
  const subject = `Welcome to ${BRAND.name}, ${p.fullName.split(" ")[0]}!`;
  const html = layout(
    `
    <h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Welcome aboard, ${escapeHtml(p.fullName.split(" ")[0])} \u{1F33F}
    </h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:15px;">
      Thanks for joining ${BRAND.name} \u2014 your space to track moods, journal your thoughts,
      listen to calm music, take self-assessments, and book sessions with verified mental wellness experts.
    </p>
    <p style="margin:0 0 8px;font-size:15px;">Here are a few ways to get started:</p>
    <ul style="margin:0 0 16px;padding-left:20px;color:${BRAND.text};">
      <li style="margin-bottom:6px;">Log your first mood and start a streak</li>
      <li style="margin-bottom:6px;">Write a private journal entry</li>
      <li style="margin-bottom:6px;">Browse and book a verified expert</li>
      <li style="margin-bottom:6px;">Try a quick self-assessment (PHQ-9 / GAD-7)</li>
    </ul>
    <p style="margin:0;color:${BRAND.muted};font-size:14px;">
      Your account email: <strong style="color:${BRAND.text};">${escapeHtml(p.email)}</strong>
    </p>
    `,
    {
      preheader: `Welcome to Imperfectly. Your wellness journey starts here.`
    }
  );
  const text2 = textWrap([
    `Welcome to ${BRAND.name}, ${p.fullName}!`,
    ``,
    `Thanks for joining Imperfectly \u2014 your space to track moods, journal, listen to calm music, take self-assessments, and book sessions with verified experts.`,
    ``,
    `Get started:`,
    `\u2022 Log your first mood`,
    `\u2022 Write a private journal entry`,
    `\u2022 Browse and book a verified expert`,
    `\u2022 Try a quick self-assessment (PHQ-9 / GAD-7)`,
    ``,
    `Account email: ${p.email}`,
    ``,
    `\u2014 The Imperfectly Team`
  ]);
  return { subject, html, text: text2 };
}
function expertPatientWelcome(p) {
  const subject = `Welcome to ${BRAND.name} \u2014 Your Account Details`;
  const html = layout(
    `
    <h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Welcome to ${escapeHtml(BRAND.name)}, ${escapeHtml(p.fullName.split(" ")[0])} \u{1F33F}
    </h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};font-size:15px;line-height:1.6;">
      ${p.expertName ? `Your wellness expert, <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong>, has registered you on ${BRAND.name}.` : `An expert has registered you on ${BRAND.name}.`}
      Here are your account details \u2014 please keep them safe.
    </p>
    <h3 style="margin:0 0 8px;font-size:15px;font-weight:600;color:${BRAND.text};">Your Registration Details</h3>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:12px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};width:38%;border-bottom:1px solid ${BRAND.border};">Name</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:14px;font-weight:600;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.fullName)}</td>
      </tr>
      <tr>
        <td style="padding:12px 16px;font-size:13px;color:${BRAND.muted};border-bottom:1px solid ${BRAND.border};">Email ID</td>
        <td style="padding:12px 16px;font-size:14px;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.email)}</td>
      </tr>
      ${p.phone ? `
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};border-bottom:1px solid ${BRAND.border};">Phone Number</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:14px;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.phone)}</td>
      </tr>` : ""}
      <tr>
        <td style="padding:12px 16px;font-size:13px;color:${BRAND.muted};">Password</td>
        <td style="padding:12px 16px;font-size:15px;font-weight:700;color:${BRAND.primary};font-family:monospace,monospace;letter-spacing:1px;">${escapeHtml(p.password)}</td>
      </tr>
    </table>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:13px;line-height:1.6;">
      Download the <strong style="color:${BRAND.text};">Imperfectly</strong> app and log in with the credentials above.
      We recommend changing your password after your first login.
    </p>
    `,
    {
      preheader: `Your Imperfectly account is ready. Here are your login credentials.`,
      ctaLabel: "Open Imperfectly",
      ctaHref: BRAND.websiteUrl
    }
  );
  const text2 = textWrap([
    `Welcome to ${BRAND.name}, ${p.fullName}!`,
    ``,
    p.expertName ? `Your wellness expert ${p.expertName} has registered you on ${BRAND.name}.` : `An expert has registered you on ${BRAND.name}.`,
    ``,
    `Your Registration Details`,
    `\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500`,
    `Name         : ${p.fullName}`,
    `Email ID     : ${p.email}`,
    p.phone ? `Phone Number : ${p.phone}` : "",
    `Password     : ${p.password}`,
    ``,
    `Download the Imperfectly app and log in with the above credentials.`,
    `We recommend changing your password after your first login.`,
    ``,
    `\u2014 The Imperfectly Team`
  ]);
  return { subject, html, text: text2 };
}
function welcomeExpert(p) {
  const subject = `Welcome to ${BRAND.name} \u2014 Your Expert Account Details`;
  const html = layout(
    `
    <h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Welcome, ${escapeHtml(p.name.split(" ")[0])}! \u{1F389}
    </h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};font-size:15px;line-height:1.6;">
      Your expert account on <strong style="color:${BRAND.text};">${BRAND.name}</strong> is ready.
      Here are your login credentials \u2014 please keep them safe and change your password after your first login.
    </p>

    <h3 style="margin:0 0 8px;font-size:15px;font-weight:600;color:${BRAND.text};">Your Login Details</h3>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:12px;border-collapse:separate;overflow:hidden;margin:0 0 24px;">
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};width:38%;border-bottom:1px solid ${BRAND.border};">Expert Name</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:14px;font-weight:600;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.name)}</td>
      </tr>
      <tr>
        <td style="padding:12px 16px;font-size:13px;color:${BRAND.muted};border-bottom:1px solid ${BRAND.border};">User ID (Email)</td>
        <td style="padding:12px 16px;font-size:14px;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.email)}</td>
      </tr>
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};">Password</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:15px;font-weight:700;color:${BRAND.primary};font-family:monospace,monospace;letter-spacing:1px;">${escapeHtml(p.password)}</td>
      </tr>
    </table>

    <h3 style="margin:0 0 12px;font-size:15px;font-weight:600;color:${BRAND.text};">Download the App</h3>
    <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
      <tr>
        <td style="padding-right:12px;">
          <a href="https://apps.apple.com/in/app/imperfectly/id6761806990"
            style="display:inline-block;background:${BRAND.text};color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px;">
            \u{1F34E} Download on App Store
          </a>
        </td>
        <td>
          <a href="https://play.google.com/store/apps/details?id=com.imperfectly.app&pcampaignid=web_share"
            style="display:inline-block;background:${BRAND.text};color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px;">
            \u{1F916} Download on Google Play
          </a>
        </td>
      </tr>
    </table>

    <p style="margin:0;color:${BRAND.muted};font-size:13px;line-height:1.6;">
      Log in with your email and password above. We recommend updating your password from the Profile screen after your first login.
    </p>
    `,
    {
      preheader: `Your Imperfectly expert account is ready. Here are your login credentials.`
    }
  );
  const text2 = textWrap([
    `Welcome to ${BRAND.name}, ${p.name}!`,
    ``,
    `Your expert account is ready. Here are your login credentials:`,
    ``,
    `Expert Name  : ${p.name}`,
    `User ID      : ${p.email}`,
    `Password     : ${p.password}`,
    ``,
    `Download the app:`,
    `iOS     \u2192 https://apps.apple.com/in/app/imperfectly/id6761806990`,
    `Android \u2192 https://play.google.com/store/apps/details?id=com.imperfectly.app`,
    ``,
    `We recommend changing your password after your first login.`,
    ``,
    `\u2014 The Imperfectly Team`
  ]);
  return { subject, html, text: text2 };
}
function welcomeAdminNotice(p) {
  const subject = `New patient signup: ${p.fullName}`;
  const html = layout(
    `
    <h2 style="margin:0 0 12px;font-size:20px;font-weight:700;color:${BRAND.text};">New patient registered</h2>
    <p style="margin:0 0 12px;color:${BRAND.muted};">A new user just created an account on Imperfectly.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid ${BRAND.border};border-radius:12px;overflow:hidden;">
      <tr><td style="padding:10px 14px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};width:35%;">Name</td><td style="padding:10px 14px;background:#FAFAFA;font-size:14px;font-weight:600;">${escapeHtml(p.fullName)}</td></tr>
      <tr><td style="padding:10px 14px;font-size:13px;color:${BRAND.muted};">Email</td><td style="padding:10px 14px;font-size:14px;">${escapeHtml(p.email)}</td></tr>
      ${p.phone ? `<tr><td style="padding:10px 14px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};">Phone</td><td style="padding:10px 14px;background:#FAFAFA;font-size:14px;">${escapeHtml(p.phone)}</td></tr>` : ""}
      ${p.city ? `<tr><td style="padding:10px 14px;font-size:13px;color:${BRAND.muted};">City</td><td style="padding:10px 14px;font-size:14px;">${escapeHtml(p.city)}</td></tr>` : ""}
    </table>
    `,
    { preheader: `New signup: ${p.fullName}` }
  );
  const text2 = textWrap([
    `New patient registered`,
    `Name: ${p.fullName}`,
    `Email: ${p.email}`,
    p.phone ? `Phone: ${p.phone}` : "",
    p.city ? `City: ${p.city}` : ""
  ]);
  return { subject, html, text: text2 };
}

// server/email/templates/booking.ts
function formatINR(paise) {
  if (paise === void 0 || paise === null) return "\u2014";
  const inr = paise / 100;
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(inr);
  } catch {
    return `\u20B9${inr.toFixed(0)}`;
  }
}
function kindLabel(k) {
  return k === "expert" ? "Expert Consultation" : k === "service" ? "Service Booking" : "Package Booking";
}
function commonRows(p) {
  const rows = [
    { label: "Booking ID", value: `#${p.bookingId}` },
    { label: "Type", value: kindLabel(p.kind) },
    { label: p.kind === "expert" ? "Expert" : p.kind === "service" ? "Service" : "Package", value: p.itemName },
    { label: "Date", value: p.appointmentDate },
    { label: "Time", value: p.appointmentTime },
    { label: "Mode", value: p.mode }
  ];
  if (p.kind !== "expert" || p.expertName) {
    rows.splice(3, 0, { label: "With", value: p.expertName });
  }
  return rows;
}
function paymentRows(p) {
  if (p.paymentMethod === "free" || !p.paymentMethod) return [];
  const rows = [];
  rows.push({ label: "Payment Method", value: p.paymentMethod === "wallet" ? "Imperfectly Wallet" : "Razorpay" });
  if (p.amount !== void 0) rows.push({ label: "Amount", value: formatINR(p.amount) });
  if (p.discount && p.discount > 0) rows.push({ label: "Discount", value: `\u2212 ${formatINR(p.discount)}` });
  if (p.finalAmount !== void 0) rows.push({ label: "Total Paid", value: formatINR(p.finalAmount) });
  if (p.transactionId) rows.push({ label: "Transaction ID", value: p.transactionId });
  return rows;
}
function bookingPatient(p) {
  const subject = `Your ${kindLabel(p.kind).toLowerCase()} is confirmed \u2014 #${p.bookingId}`;
  const isOnline = /online|video|audio|chat|phone/i.test(p.mode ?? "");
  const isConfirmed = p.status === "Confirmed";
  const meetCta = isConfirmed && p.meetingLink ? `<div style="margin:20px 0 0;text-align:center;">
        <a href="${escapeHtml(p.meetingLink)}" target="_blank"
           style="display:inline-block;padding:12px 28px;background-color:${BRAND.primary};color:#fff;text-decoration:none;border-radius:8px;font-weight:700;font-size:15px;">
          Join Now
        </a>
        <p style="margin:8px 0 0;color:${BRAND.muted};font-size:12px;">
          Your meeting link for this session. Save it or use it when the time comes.
        </p>
      </div>` : isOnline ? `<div style="margin:20px 0 0;padding:12px 16px;background-color:#E8F0FE;border-radius:8px;border-left:4px solid #1A73E8;">
          <p style="margin:0;font-size:13px;color:#1A73E8;font-weight:600;">Online session</p>
          <p style="margin:4px 0 0;font-size:12px;color:#444;">${isConfirmed ? "Your meeting link will be available in the app." : "Your meeting link will be shared once the expert confirms your appointment."}</p>
        </div>` : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Booking confirmed \u2705</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your ${escapeHtml(kindLabel(p.kind).toLowerCase())} with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> is locked in.
    </p>
    ${detailsTable(commonRows(p))}
    ${paymentRows(p).length ? `<h3 style="margin:20px 0 8px;font-size:15px;color:${BRAND.text};">Payment receipt</h3>${detailsTable(paymentRows(p))}` : ""}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    ${meetCta}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      We've attached a calendar invite (.ics) \u2014 tap it to add this appointment to Apple Calendar, Google Calendar,
      or Outlook so your phone reminds you on the day.
    </p>
    <p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;">
      We'll also send you a reminder 24 hours before your appointment. If you need to reschedule, please contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `${kindLabel(p.kind)} confirmed for ${p.appointmentDate} at ${p.appointmentTime}`
    }
  );
  const text2 = textWrap([
    `Booking confirmed (#${p.bookingId})`,
    ``,
    `Hi ${p.patientName}, your ${kindLabel(p.kind).toLowerCase()} with ${p.expertName} is confirmed.`,
    ``,
    ...commonRows(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    ...paymentRows(p).length ? ["Payment:", ...paymentRows(p).map((r) => `  ${r.label}: ${r.value}`), ""] : [],
    p.notes ? `Notes: ${p.notes}` : "",
    isConfirmed && p.meetingLink ? `
Join Now: ${p.meetingLink}` : isOnline ? `
This is an online session.${isConfirmed ? " Your meeting link is available in the app." : " Your meeting link will be shared once the expert confirms."}` : "",
    ``,
    `A calendar invite (.ics) is attached \u2014 tap it to add this appointment to your calendar.`
  ]);
  return { subject, html, text: text2 };
}
function bookingExpert(p) {
  const subject = `New booking from ${p.patientName} \u2014 #${p.bookingId}`;
  const isOnline = /online|video|audio|chat|phone/i.test(p.mode ?? "");
  const isConfirmed = p.status === "Confirmed";
  const meetCta = isConfirmed && p.meetingLink ? `<div style="margin:20px 0 0;text-align:center;">
        <a href="${escapeHtml(p.meetingLink)}" target="_blank"
           style="display:inline-block;padding:12px 28px;background-color:${BRAND.primary};color:#fff;text-decoration:none;border-radius:8px;font-weight:700;font-size:15px;">
          Join Now
        </a>
        <p style="margin:8px 0 0;color:${BRAND.muted};font-size:12px;">
          Meeting link for this online session.
        </p>
      </div>` : isOnline ? `<div style="margin:20px 0 0;padding:12px 16px;background-color:#E8F0FE;border-radius:8px;border-left:4px solid #1A73E8;">
          <p style="margin:0;font-size:13px;color:#1A73E8;font-weight:600;">Online session</p>
          <p style="margin:4px 0 0;font-size:12px;color:#444;">${isConfirmed ? "Meeting link available in the app." : "Confirm this appointment to activate the meeting link."}</p>
        </div>` : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">New patient booking \u{1FA7A}</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))}, you have a new ${escapeHtml(kindLabel(p.kind).toLowerCase())} booking.
    </p>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: p.patientName },
      { label: "Patient Email", value: p.patientEmail },
      ...p.patientPhone ? [{ label: "Patient Phone", value: p.patientPhone }] : [],
      { label: "Type", value: kindLabel(p.kind) },
      { label: p.kind === "service" ? "Service" : p.kind === "package" ? "Package" : "Consultation", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode }
    ])}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    ${meetCta}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      A calendar invite (.ics) is attached \u2014 open it to add the session to your calendar.
    </p>
    `,
    {
      preheader: `${p.patientName} booked you on ${p.appointmentDate} at ${p.appointmentTime}`
    }
  );
  const text2 = textWrap([
    `New patient booking (#${p.bookingId})`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    p.patientPhone ? `Phone: ${p.patientPhone}` : "",
    `Type: ${kindLabel(p.kind)}`,
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
    isConfirmed && p.meetingLink ? `
Join Now: ${p.meetingLink}` : isOnline ? `
This is an online session.${isConfirmed ? " Meeting link available in the app." : " Confirm this appointment to activate the meeting link."}` : "",
    ``,
    `A calendar invite (.ics) is attached \u2014 open it to add the session to your calendar.`
  ]);
  return { subject, html, text: text2 };
}
function bookingRescheduledPatient(p, prev) {
  const subject = `Updated: your ${kindLabel(p.kind).toLowerCase()} time changed \u2014 #${p.bookingId}`;
  const prevLine = prev?.appointmentDate || prev?.appointmentTime ? `<p style="margin:0 0 12px;color:${BRAND.muted};font-size:13px;">Previously: <s>${escapeHtml(prev.appointmentDate ?? "")} ${escapeHtml(prev.appointmentTime ?? "")}</s></p>` : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Appointment rescheduled \u{1F4C5}</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your ${escapeHtml(kindLabel(p.kind).toLowerCase())} with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> has moved to a new time.
    </p>
    ${prevLine}
    ${detailsTable(commonRows(p))}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      We've attached an updated calendar invite (.ics). Opening it will replace the old event in your calendar
      with the new time.
    </p>
    `,
    {
      preheader: `New time: ${p.appointmentDate} at ${p.appointmentTime}`
    }
  );
  const text2 = textWrap([
    `Appointment rescheduled (#${p.bookingId})`,
    ``,
    `Hi ${p.patientName}, your ${kindLabel(p.kind).toLowerCase()} with ${p.expertName} has been rescheduled.`,
    prev?.appointmentDate || prev?.appointmentTime ? `Previously: ${prev.appointmentDate ?? ""} ${prev.appointmentTime ?? ""}` : "",
    ``,
    ...commonRows(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    p.notes ? `Notes: ${p.notes}` : "",
    `An updated calendar invite (.ics) is attached \u2014 opening it will replace the old event with the new time.`
  ]);
  return { subject, html, text: text2 };
}
function bookingRescheduledExpert(p, prev) {
  const subject = `Updated: ${p.patientName} rescheduled \u2014 #${p.bookingId}`;
  const prevLine = prev?.appointmentDate || prev?.appointmentTime ? `<p style="margin:0 0 12px;color:${BRAND.muted};font-size:13px;">Previously: <s>${escapeHtml(prev.appointmentDate ?? "")} ${escapeHtml(prev.appointmentTime ?? "")}</s></p>` : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Patient session rescheduled \u{1F4C5}</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))},
      <strong style="color:${BRAND.text};">${escapeHtml(p.patientName)}</strong>'s ${escapeHtml(kindLabel(p.kind).toLowerCase())} has moved to a new slot.
    </p>
    ${prevLine}
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      ...p.patientPhone ? [{ label: "Patient Phone", value: p.patientPhone }] : [],
      { label: "Item", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode }
    ])}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      An updated calendar invite (.ics) is attached \u2014 opening it will replace the prior event in your calendar.
    </p>
    `,
    {
      preheader: `New time: ${p.appointmentDate} at ${p.appointmentTime}`
    }
  );
  const text2 = textWrap([
    `Patient session rescheduled (#${p.bookingId})`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    prev?.appointmentDate || prev?.appointmentTime ? `Previously: ${prev.appointmentDate ?? ""} ${prev.appointmentTime ?? ""}` : "",
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
    ``,
    `An updated calendar invite (.ics) is attached \u2014 opening it will replace the prior event.`
  ]);
  return { subject, html, text: text2 };
}
function bookingAdmin(p) {
  const subject = `[Ops] ${kindLabel(p.kind)} booked \u2014 #${p.bookingId}`;
  const adminMeetCta = p.meetingLink ? `<div style="margin:16px 0 0;text-align:center;">
        <a href="${escapeHtml(p.meetingLink)}" target="_blank"
           style="display:inline-block;padding:10px 24px;background-color:${BRAND.primary};color:#fff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">
          Join Meeting
        </a>
        <p style="margin:6px 0 0;color:${BRAND.muted};font-size:12px;">
          Google Meet link for this session \xB7 <a href="${escapeHtml(p.meetingLink)}" style="color:${BRAND.muted};">${escapeHtml(p.meetingLink)}</a>
        </p>
      </div>` : "";
  const html = layout(
    `
    <h2 style="margin:0 0 12px;font-size:20px;font-weight:700;">Booking summary</h2>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Type", value: kindLabel(p.kind) },
      { label: "Item", value: p.itemName },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      ...p.patientPhone ? [{ label: "Patient Phone", value: p.patientPhone }] : [],
      { label: "Expert", value: `${p.expertName}${p.expertEmail ? ` <${p.expertEmail}>` : ""}` },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode },
      ...paymentRows(p)
    ])}
    ${adminMeetCta}
    `,
    { preheader: `${kindLabel(p.kind)} booked by ${p.patientName}` }
  );
  const text2 = textWrap([
    `Booking summary (#${p.bookingId})`,
    `Type: ${kindLabel(p.kind)}`,
    `Item: ${p.itemName}`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    `Expert: ${p.expertName}${p.expertEmail ? ` <${p.expertEmail}>` : ""}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.meetingLink ? `Meet Link: ${p.meetingLink}` : "",
    ...paymentRows(p).map((r) => `${r.label}: ${r.value}`)
  ]);
  return { subject, html, text: text2 };
}

// server/email/templates/walletRecharge.ts
function formatINR2(paise) {
  const inr = paise / 100;
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(inr);
  } catch {
    return `\u20B9${inr.toFixed(0)}`;
  }
}
function walletRechargePatient(p) {
  const subject = `Wallet recharged: ${formatINR2(p.amount)} added`;
  const rows = [
    { label: "Amount Added", value: formatINR2(p.amount) },
    { label: "New Wallet Balance", value: formatINR2(p.newBalance) },
    { label: "Payment Method", value: p.paymentMethod === "razorpay" ? "Razorpay" : "Imperfectly Wallet" },
    ...p.transactionId ? [{ label: "Transaction ID", value: p.transactionId }] : [],
    ...p.orderId ? [{ label: "Order ID", value: p.orderId }] : []
  ];
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Wallet recharged \u{1F4B0}</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your wallet top-up was successful.
      You can use this balance to book sessions with our experts.
    </p>
    ${detailsTable(rows)}
    <p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;">
      This receipt is for your records. Please keep the transaction ID handy if you need support.
    </p>
    `,
    {
      preheader: `${formatINR2(p.amount)} added to your Imperfectly wallet`
    }
  );
  const text2 = textWrap([
    `Wallet recharged`,
    ``,
    `Hi ${p.patientName}, ${formatINR2(p.amount)} was added to your Imperfectly wallet.`,
    ``,
    ...rows.map((r) => `${r.label}: ${r.value}`)
  ]);
  return { subject, html, text: text2 };
}
function walletRechargeAdmin(p) {
  const subject = `[Ops] Wallet recharge ${formatINR2(p.amount)} \u2014 ${p.patientName}`;
  const rows = [
    { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
    { label: "Amount", value: formatINR2(p.amount) },
    { label: "New Balance", value: formatINR2(p.newBalance) },
    { label: "Payment Method", value: p.paymentMethod === "razorpay" ? "Razorpay" : "Wallet" },
    ...p.transactionId ? [{ label: "Transaction ID", value: p.transactionId }] : [],
    ...p.orderId ? [{ label: "Order ID", value: p.orderId }] : []
  ];
  const html = layout(
    `
    <h2 style="margin:0 0 12px;font-size:20px;font-weight:700;">Wallet recharge</h2>
    ${detailsTable(rows)}
    `,
    { preheader: `${p.patientName} recharged ${formatINR2(p.amount)}` }
  );
  const text2 = textWrap([`Wallet recharge`, ...rows.map((r) => `${r.label}: ${r.value}`)]);
  return { subject, html, text: text2 };
}

// server/email/templates/portalToolRefund.ts
function formatINR3(paise) {
  const inr = paise / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0
    }).format(inr);
  } catch {
    return `\u20B9${inr.toFixed(0)}`;
  }
}
function portalToolRefundPatient(p) {
  const subject = `Your refund for ${p.toolName} has been processed`;
  const rows = [
    { label: "Tool", value: p.toolName },
    { label: "Refund Amount", value: formatINR3(p.amountRefunded) },
    { label: "Updated Wallet Balance", value: formatINR3(p.newBalance) }
  ];
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Refund processed \u2705</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your refund for <strong>${escapeHtml(p.toolName)}</strong> has been issued.
      The amount has been credited back to your Imperfectly wallet and is available immediately.
    </p>
    ${detailsTable(rows)}
    <p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;">
      If you have any questions about this refund, please contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};text-decoration:none;">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `${formatINR3(p.amountRefunded)} refunded to your Imperfectly wallet`
    }
  );
  const text2 = textWrap([
    `Refund processed`,
    ``,
    `Hi ${p.patientName}, your refund for "${p.toolName}" has been processed.`,
    ``,
    ...rows.map((r) => `${r.label}: ${r.value}`),
    ``,
    `If you have questions, contact us at ${BRAND.contactEmail}.`
  ]);
  return { subject, html, text: text2 };
}

// server/email/templates/reminder.ts
function hasJoinLink(p) {
  return typeof p.meetingLink === "string" && p.meetingLink.trim().length > 0;
}
function commonRows2(p) {
  return [
    { label: "Booking ID", value: `#${p.bookingId}` },
    { label: "With", value: p.expertName },
    { label: "Date", value: p.appointmentDate },
    { label: "Time", value: p.appointmentTime },
    { label: "Mode", value: p.mode }
  ];
}
function reminderPatient(p) {
  const subject = `Reminder: your session tomorrow at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">See you tomorrow \u23F0</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, this is a friendly reminder that your session with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> is coming up in about 24 hours.
    </p>
    ${detailsTable(commonRows2(p))}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      Tip: find a quiet, well-lit space and join a few minutes early. We've attached a calendar invite (.ics) again
      in case you'd like to add it now. If you need to reschedule, contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `Your session with ${p.expertName} is in 24 hours`
    }
  );
  const text2 = textWrap([
    `Reminder \u2014 session tomorrow`,
    ``,
    `Hi ${p.patientName}, this is a reminder for your session with ${p.expertName}.`,
    ``,
    ...commonRows2(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    p.notes ? `Notes: ${p.notes}` : "",
    `A calendar invite (.ics) is attached \u2014 open it to add this appointment to your calendar.`
  ]);
  return { subject, html, text: text2 };
}
function reminderExpert(p) {
  const subject = `Reminder: ${p.patientName} tomorrow at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Upcoming patient session \u23F0</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))}, this is a reminder for your upcoming session.
    </p>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      { label: "Item", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode }
    ])}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      A calendar invite (.ics) is attached \u2014 open it to keep this session on your calendar.
    </p>
    `,
    {
      preheader: `Reminder: session with ${p.patientName}`
    }
  );
  const text2 = textWrap([
    `Reminder \u2014 patient session tomorrow`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
    ``,
    `A calendar invite (.ics) is attached \u2014 open it to keep this session on your calendar.`
  ]);
  return { subject, html, text: text2 };
}
function reminderStartingSoonPatient(p) {
  const joinLink = hasJoinLink(p) ? p.meetingLink.trim() : null;
  const subject = `Starting soon: your session at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Starting in about 1 hour \u23F3</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your session with
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> starts in roughly 1 hour.
      ${joinLink ? `When you're ready, tap <strong style="color:${BRAND.text};">Join Now</strong> below.` : ""}
    </p>
    ${detailsTable(commonRows2(p))}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Your notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:13px;">
      Tip: join a couple of minutes early so you're settled in. A calendar invite (.ics) is attached again
      for your reference. If something has come up, please contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: joinLink ? `Your session with ${p.expertName} starts in ~1 hour \u2014 tap to join` : `Your session with ${p.expertName} starts in ~1 hour`,
      ...joinLink ? { ctaLabel: "Join Now", ctaHref: joinLink } : {}
    }
  );
  const text2 = textWrap([
    `Starting soon \u2014 session in about 1 hour`,
    ``,
    `Hi ${p.patientName}, your session with ${p.expertName} is about to start.`,
    ``,
    ...commonRows2(p).map((r) => `${r.label}: ${r.value}`),
    ``,
    p.notes ? `Notes: ${p.notes}` : "",
    `A calendar invite (.ics) is attached.`,
    joinLink ? `Join now: ${joinLink}` : ""
  ]);
  return { subject, html, text: text2 };
}
function reminderStartingSoonExpert(p) {
  const joinLink = hasJoinLink(p) ? p.meetingLink.trim() : null;
  const subject = `Starting soon: ${p.patientName} at ${p.appointmentTime}`;
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Patient session in ~1 hour \u23F3</h1>
    <p style="margin:0 0 12px;color:${BRAND.muted};">
      Hi Dr. ${escapeHtml(p.expertName.replace(/^Dr\.?\s*/, ""))}, your session with
      <strong style="color:${BRAND.text};">${escapeHtml(p.patientName)}</strong> begins in about 1 hour.
    </p>
    ${detailsTable([
      { label: "Booking ID", value: `#${p.bookingId}` },
      { label: "Patient", value: `${p.patientName} <${p.patientEmail}>` },
      { label: "Item", value: p.itemName },
      { label: "Date", value: p.appointmentDate },
      { label: "Time", value: p.appointmentTime },
      { label: "Mode", value: p.mode }
    ])}
    ${joinLink ? `<p style="margin:12px 0 0;color:${BRAND.muted};font-size:13px;">Use the same join link you shared with the patient \u2014 the button below opens it.</p>` : ""}
    ${p.notes ? `<p style="margin:8px 0 0;color:${BRAND.muted};font-size:13px;"><strong>Patient notes:</strong> ${escapeHtml(p.notes)}</p>` : ""}
    <p style="margin:12px 0 0;color:${BRAND.muted};font-size:13px;">
      A calendar invite (.ics) is attached.
    </p>
    `,
    {
      preheader: joinLink ? `Session with ${p.patientName} starts in ~1 hour \u2014 tap to join` : `Session with ${p.patientName} starts in ~1 hour`,
      ...joinLink ? { ctaLabel: "Join Now", ctaHref: joinLink } : {}
    }
  );
  const text2 = textWrap([
    `Starting soon \u2014 patient session in about 1 hour`,
    `Patient: ${p.patientName} <${p.patientEmail}>`,
    `Item: ${p.itemName}`,
    `Date: ${p.appointmentDate} ${p.appointmentTime}`,
    `Mode: ${p.mode}`,
    p.notes ? `Notes: ${p.notes}` : "",
    `A calendar invite (.ics) is attached.`,
    joinLink ? `Join now: ${joinLink}` : ""
  ]);
  return { subject, html, text: text2 };
}

// server/email/templates/passwordReset.ts
function passwordReset(p) {
  const firstName = (p.fullName || "there").split(" ")[0];
  const subject = `Reset your ${BRAND.name} password`;
  const html = layout(
    `
    <h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Reset your password \u{1F510}
    </h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:15px;">
      Hi ${escapeHtml(firstName)}, we received a request to reset the password
      for your ${BRAND.name} account. Tap the button below to choose a new password.
    </p>
    <p style="margin:0 0 4px;font-size:14px;color:${BRAND.text};">
      This link will expire in
      <strong style="color:${BRAND.text};">${p.expiresInMinutes} minutes</strong>
      and can only be used once.
    </p>
    <p style="margin:18px 0 6px;font-size:13px;color:${BRAND.muted};">
      If the button doesn't work, copy and paste this link into your browser:
    </p>
    <p style="margin:0 0 8px;font-size:13px;word-break:break-all;">
      <a href="${escapeHtml(p.resetUrl)}" style="color:${BRAND.primary};text-decoration:none;">
        ${escapeHtml(p.resetUrl)}
      </a>
    </p>
    <p style="margin:24px 0 0;color:${BRAND.muted};font-size:13px;">
      Didn't request a password reset? You can safely ignore this email \u2014
      your password won't change unless you use the link above.
    </p>
    `,
    {
      preheader: `Reset your Imperfectly password. This link expires in ${p.expiresInMinutes} minutes.`,
      ctaLabel: "Reset Password",
      ctaHref: p.resetUrl
    }
  );
  const text2 = textWrap([
    `Reset your ${BRAND.name} password`,
    ``,
    `Hi ${firstName},`,
    ``,
    `We received a request to reset the password for your ${BRAND.name} account.`,
    `Open this link to choose a new password:`,
    ``,
    p.resetUrl,
    ``,
    `This link will expire in ${p.expiresInMinutes} minutes and can only be used once.`,
    ``,
    `If you didn't request a password reset, you can safely ignore this email \u2014 your password won't change.`,
    ``,
    `\u2014 The ${BRAND.name} Team`
  ]);
  return { subject, html, text: text2 };
}

// server/email/templates/dnsHealth.ts
function dnsHealthAlert(args) {
  const { domain, checkedAt, failed, passed } = args;
  const failedCount = failed.length;
  const subject = `[Imperfectly] ${failedCount} email DNS record${failedCount === 1 ? "" : "s"} failing for ${domain}`;
  const failedRows = failed.map(
    (c) => `
        <tr>
          <td style="padding:12px 14px;background:#FEF2F2;border-bottom:1px solid #FECACA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;vertical-align:top;">
            <div style="font-weight:600;color:#991B1B;font-size:14px;">${escapeHtml(c.label)}</div>
            <div style="color:${BRAND.muted};font-size:12px;margin-top:2px;">${escapeHtml(c.type)} \xB7 ${escapeHtml(c.name)}</div>
            ${c.detail ? `<div style="color:#7F1D1D;font-size:12px;margin-top:6px;font-style:italic;">${escapeHtml(c.detail)}</div>` : ""}
            <div style="margin-top:8px;padding:8px 10px;background:#ffffff;border:1px solid #FECACA;border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;color:${BRAND.text};word-break:break-all;">${escapeHtml(c.value)}</div>
          </td>
        </tr>`
  ).join("");
  const passedRows = passed.map(
    (c) => `
        <tr>
          <td style="padding:10px 14px;background:#FFFFFF;border-bottom:1px solid ${BRAND.border};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;vertical-align:top;">
            <div style="color:${BRAND.text};font-size:13px;"><span style="color:#15803D;font-weight:600;">\u2713</span> ${escapeHtml(c.label)}</div>
            <div style="color:${BRAND.muted};font-size:12px;margin-top:2px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;word-break:break-all;">${escapeHtml(c.value)}</div>
          </td>
        </tr>`
  ).join("");
  const body = `
    <h1 style="margin:0 0 8px;font-size:20px;color:${BRAND.text};font-weight:700;">Email DNS drift detected</h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:14px;line-height:1.5;">
      The daily DNS health check for <strong style="color:${BRAND.text};">${escapeHtml(domain)}</strong>
      found ${failedCount} failing record${failedCount === 1 ? "" : "s"}. Outgoing mail may stop
      delivering if this isn't fixed.
    </p>

    <div style="margin:0 0 8px;font-size:13px;font-weight:600;color:#991B1B;text-transform:uppercase;letter-spacing:0.4px;">
      Failing (${failedCount})
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid #FECACA;border-radius:10px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      ${failedRows}
    </table>

    ${passed.length ? `
    <div style="margin:0 0 8px;font-size:13px;font-weight:600;color:#15803D;text-transform:uppercase;letter-spacing:0.4px;">
      Passing (${passed.length})
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:10px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      ${passedRows}
    </table>` : ""}

    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:12px;line-height:1.5;">
      Checked at ${escapeHtml(checkedAt)} (UTC). To recheck or fix, open the
      Admin \u2192 Email DNS Health card. This alert is sent at most once per day
      while a record is failing.
    </p>
  `;
  const html = layout(body, {
    preheader: `${failedCount} email DNS record${failedCount === 1 ? "" : "s"} failing for ${domain}`
  });
  const text2 = textWrap([
    `Email DNS drift detected for ${domain}`,
    `Checked at ${checkedAt}`,
    "",
    `Failing (${failedCount}):`,
    ...failed.map(
      (c) => `  - [${c.type}] ${c.label} (${c.name})
      value: ${c.value}${c.detail ? `
      detail: ${c.detail}` : ""}`
    ),
    "",
    passed.length ? `Passing (${passed.length}):` : "",
    ...passed.map((c) => `  - [${c.type}] ${c.label}: ${c.value}`)
  ]);
  return { subject, html, text: text2 };
}

// server/email/templates/syncAlert.ts
function syncStuckAlert(args) {
  const { pendingCount, failedCount, totalCount, adminSyncUrl, checkedAt } = args;
  const subject = `[Imperfectly] ${totalCount} portal sync event${totalCount === 1 ? "" : "s"} stuck for >2 hours`;
  const rows = [];
  if (pendingCount > 0) {
    rows.push({ label: "Pending (undelivered)", value: String(pendingCount), highlight: true });
  }
  if (failedCount > 0) {
    rows.push({ label: "Failed (exhausted retries)", value: String(failedCount), highlight: true });
  }
  const tableRows = rows.map(
    (r, i) => `
      <tr>
        <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:13px;color:${BRAND.muted};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;width:55%;border-bottom:1px solid ${BRAND.border};">
          ${escapeHtml(r.label)}
        </td>
        <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:14px;color:#991B1B;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-weight:600;border-bottom:1px solid ${BRAND.border};">
          ${escapeHtml(r.value)}
        </td>
      </tr>`
  ).join("");
  const body = `
    <h1 style="margin:0 0 8px;font-size:20px;color:${BRAND.text};font-weight:700;">Portal sync events stuck</h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:14px;line-height:1.5;">
      <strong style="color:#991B1B;">${escapeHtml(String(totalCount))} event${totalCount === 1 ? "" : "s"}</strong>
      ha${totalCount === 1 ? "s" : "ve"} been in a non-delivered state for more than 2 hours.
      This usually means the portal is down or is rejecting events. Without action, the portal
      mirror will fall out of sync with the app.
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid #FECACA;border-radius:10px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      <tr>
        <td colspan="2" style="padding:10px 16px 8px;background:#FEF2F2;border-bottom:1px solid #FECACA;font-size:12px;font-weight:600;color:#991B1B;text-transform:uppercase;letter-spacing:0.4px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
          Stuck events breakdown
        </td>
      </tr>
      ${tableRows}
    </table>

    <p style="margin:0 0 4px;color:${BRAND.muted};font-size:13px;line-height:1.5;">
      Open the <strong>Admin \u2192 Portal Sync</strong> tab to inspect the queue, retry events manually,
      or investigate portal connectivity.
    </p>

    ${ctaButton(adminSyncUrl, "Open Portal Sync \u2192")}

    <p style="margin:16px 0 0;color:${BRAND.muted};font-size:12px;line-height:1.5;">
      Checked at ${escapeHtml(checkedAt)}. This alert is sent at most once every 6 hours while events remain stuck.
    </p>
  `;
  const html = layout(body, {
    preheader: `${totalCount} portal sync event${totalCount === 1 ? "" : "s"} stuck for >2 hours`
  });
  const text2 = textWrap([
    `Portal sync events stuck \u2014 ${totalCount} event${totalCount === 1 ? "" : "s"} undelivered for >2 hours`,
    "",
    pendingCount > 0 ? `  Pending (undelivered): ${pendingCount}` : "",
    failedCount > 0 ? `  Failed (exhausted retries): ${failedCount}` : "",
    "",
    `Open the Admin Portal Sync tab to review: ${adminSyncUrl}`,
    "",
    `Checked at ${checkedAt}. This alert fires at most once every 6 hours while events remain stuck.`
  ]);
  return { subject, html, text: text2 };
}

// server/email/templates/prescription.ts
function prescriptionShare(p) {
  const subject = `Prescription from Imperfectly \u2014 ${p.date}`;
  const rows = [
    { label: "Prescription ID", value: `#${p.prescriptionId}` },
    { label: "Date", value: p.date },
    { label: "Patient", value: p.patientName },
    { label: "Prescribing Expert", value: p.expertName },
    ...p.consultationType ? [{ label: "Consultation Type", value: p.consultationType }] : [],
    ...p.nextFollowUp ? [{ label: "Next Follow-Up", value: p.nextFollowUp }] : []
  ];
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Prescription enclosed \u{1F4CB}</h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};">
      <strong style="color:${BRAND.text};">${escapeHtml(p.patientName)}</strong> has shared a prescription
      from <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> via Imperfectly.
      The prescription PDF is attached to this email.
    </p>
    ${detailsTable(rows)}
    <p style="margin:20px 0 0;color:${BRAND.muted};font-size:13px;">
      This prescription was shared by the patient. For queries, contact
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    { preheader: `Prescription from ${p.expertName} shared by ${p.patientName}` }
  );
  const textLines = [
    `Prescription from Imperfectly`,
    ``,
    `${p.patientName} has shared a prescription from ${p.expertName}.`,
    `The prescription PDF is attached to this email.`,
    ``,
    `Prescription ID: #${p.prescriptionId}`,
    `Date: ${p.date}`,
    `Patient: ${p.patientName}`,
    `Prescribing Expert: ${p.expertName}`
  ];
  if (p.consultationType) textLines.push(`Consultation Type: ${p.consultationType}`);
  if (p.nextFollowUp) textLines.push(`Next Follow-Up: ${p.nextFollowUp}`);
  textLines.push(``, `Questions? Contact us at ${BRAND.contactEmail}`);
  return { subject, html, text: textWrap(textLines) };
}
function prescriptionSubmitted(p) {
  const subject = `Your prescription is ready \u2014 ${p.date}`;
  const rows = [
    { label: "Prescription ID", value: `#${p.prescriptionId}` },
    { label: "Date", value: p.date },
    { label: "Prescribing Expert", value: p.expertName },
    ...p.consultationType ? [{ label: "Consultation Type", value: p.consultationType }] : [],
    ...p.nextFollowUp ? [{ label: "Next Follow-Up", value: p.nextFollowUp }] : []
  ];
  const medicationsHtml = p.medications ? `
    <div style="margin:16px 0 0;">
      <p style="margin:0 0 6px;font-size:14px;font-weight:600;color:${BRAND.text};">Medications</p>
      <div style="background:#FAFAFA;border:1px solid ${BRAND.border};border-radius:10px;padding:14px 16px;font-size:14px;color:${BRAND.text};white-space:pre-wrap;line-height:1.6;">
        ${escapeHtml(p.medications)}
      </div>
    </div>` : "";
  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Your prescription is ready \u{1F4CB}</h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your expert
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong>
      has submitted a prescription for you. Please review the details below.
    </p>
    ${detailsTable(rows)}
    ${medicationsHtml}
    <p style="margin:20px 0 0;color:${BRAND.muted};font-size:13px;">
      If you have questions about your prescription, please reach out to your expert or contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `${p.expertName} has submitted a new prescription for you`
    }
  );
  const textLines = [
    `Your prescription is ready`,
    ``,
    `Hi ${p.patientName},`,
    ``,
    `${p.expertName} has submitted a prescription for you.`,
    ``,
    `Prescription ID: #${p.prescriptionId}`,
    `Date: ${p.date}`,
    `Prescribing Expert: ${p.expertName}`
  ];
  if (p.consultationType) textLines.push(`Consultation Type: ${p.consultationType}`);
  if (p.medications) {
    textLines.push(``, `Medications:`, p.medications);
  }
  if (p.nextFollowUp) textLines.push(``, `Next Follow-Up: ${p.nextFollowUp}`);
  textLines.push(``, `Questions? Contact us at ${BRAND.contactEmail}`);
  return { subject, html, text: textWrap(textLines) };
}

// server/email/ics.ts
var ICS_ORGANIZER_NAME = "Imperfectly";
var ICS_ORGANIZER_EMAIL = "notifications@imperfectlytech.com";
var ICS_DOMAIN = "imperfectly.co";
var DEFAULT_DURATION_MS = 30 * 60 * 1e3;
function pad2(n) {
  return String(n).padStart(2, "0");
}
function formatIcsUtc(d) {
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
}
function escapeIcsText(v) {
  return String(v ?? "").replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
}
function escapeIcsParam(v) {
  const cleaned = String(v ?? "").replace(/"/g, "");
  return /[:;,]/.test(cleaned) ? `"${cleaned}"` : cleaned;
}
function foldIcsLines(lines) {
  const out = [];
  for (const raw of lines) {
    if (raw.length <= 75) {
      out.push(raw);
      continue;
    }
    out.push(raw.slice(0, 75));
    let rest = raw.slice(75);
    while (rest.length > 74) {
      out.push(" " + rest.slice(0, 74));
      rest = rest.slice(74);
    }
    if (rest.length) out.push(" " + rest);
  }
  return out;
}
function buildIcs(input) {
  const orgName = input.organizerName ?? ICS_ORGANIZER_NAME;
  const orgEmail = input.organizerEmail ?? ICS_ORGANIZER_EMAIL;
  const method = input.method ?? "REQUEST";
  const seq = Math.max(0, Math.floor(input.sequence ?? 0));
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Imperfectly//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(input.uid)}`,
    `SEQUENCE:${seq}`,
    `DTSTAMP:${formatIcsUtc(/* @__PURE__ */ new Date())}`,
    `DTSTART:${formatIcsUtc(input.startUtc)}`,
    `DTEND:${formatIcsUtc(input.endUtc)}`,
    `SUMMARY:${escapeIcsText(input.summary)}`
  ];
  if (input.description) lines.push(`DESCRIPTION:${escapeIcsText(input.description)}`);
  if (input.location) lines.push(`LOCATION:${escapeIcsText(input.location)}`);
  if (input.url) lines.push(`URL:${escapeIcsText(input.url)}`);
  lines.push(`ORGANIZER;CN=${escapeIcsParam(orgName)}:mailto:${orgEmail}`);
  for (const att of input.attendees ?? []) {
    if (!att.email) continue;
    const cn = att.name ? `;CN=${escapeIcsParam(att.name)}` : "";
    lines.push(
      `ATTENDEE${cn};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:${att.email}`
    );
  }
  lines.push(method === "CANCEL" ? "STATUS:CANCELLED" : "STATUS:CONFIRMED");
  lines.push("TRANSP:OPAQUE");
  lines.push("END:VEVENT");
  lines.push("END:VCALENDAR");
  return foldIcsLines(lines).join("\r\n") + "\r\n";
}
function bookingUid(bookingId) {
  return `booking-${bookingId}@${ICS_DOMAIN}`;
}
function parseAppointmentStart(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const t = timeStr.trim();
  let hours = 0;
  let minutes = 0;
  const ampm = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const h24 = t.match(/^(\d{1,2}):(\d{2})$/);
  if (ampm) {
    hours = parseInt(ampm[1], 10);
    minutes = parseInt(ampm[2], 10);
    const m = ampm[3].toUpperCase();
    if (m === "PM" && hours < 12) hours += 12;
    if (m === "AM" && hours === 12) hours = 0;
  } else if (h24) {
    hours = parseInt(h24[1], 10);
    minutes = parseInt(h24[2], 10);
  } else {
    return null;
  }
  const [y, mo, d] = dateStr.split("-").map((s) => parseInt(s, 10));
  if (!y || !mo || !d) return null;
  return new Date(y, mo - 1, d, hours, minutes, 0, 0);
}
function buildIcsForBooking(p, opts = {}) {
  const start = parseAppointmentStart(p.appointmentDate, p.appointmentTime);
  if (!start) return null;
  const end = new Date(start.getTime() + DEFAULT_DURATION_MS);
  const isOnline = typeof p.meetingLink === "string" && p.meetingLink.trim().length > 0;
  const meetingLink = isOnline ? p.meetingLink.trim() : null;
  const location = meetingLink ?? (p.mode || "Imperfectly");
  const url = meetingLink ?? getAppBaseUrl();
  const summary = `${p.itemName} with ${p.expertName}`;
  const descLines = [];
  descLines.push(`Booking #${p.bookingId} \u2014 ${p.itemName}`);
  descLines.push(`With: ${p.expertName}`);
  descLines.push(`Mode: ${p.mode}`);
  if (meetingLink) descLines.push(`Join link: ${meetingLink}`);
  if (p.notes) descLines.push(`Your notes: ${p.notes}`);
  descLines.push("");
  descLines.push(`Open in app: ${getAppBaseUrl()}`);
  const method = opts.method ?? "REQUEST";
  const content = buildIcs({
    uid: bookingUid(p.bookingId),
    sequence: opts.sequence,
    method,
    summary,
    description: descLines.join("\n"),
    location,
    url,
    startUtc: start,
    endUtc: end,
    organizerName: ICS_ORGANIZER_NAME,
    organizerEmail: ICS_ORGANIZER_EMAIL,
    attendees: [
      { name: p.patientName, email: p.patientEmail },
      ...p.expertEmail ? [{ name: p.expertName, email: p.expertEmail }] : []
    ]
  });
  return {
    filename: `imperfectly-booking-${p.bookingId}.ics`,
    content,
    method
  };
}
function rescheduleSequence() {
  return Math.floor(Date.now() / 1e3);
}

// server/email/notifications.ts
async function buildBookingPayload(args) {
  const appt = await storage.getAppointmentById(args.appointmentId);
  if (!appt) return null;
  const patient = await storage.getUserById(appt.userId);
  if (!patient) return null;
  let doctorId = appt.doctorId ?? null;
  let kind = "expert";
  let itemName = "Consultation";
  if (appt.serviceId) {
    kind = "service";
    const svc = await storage.getServiceById(appt.serviceId);
    if (svc) {
      itemName = svc.name || "Service";
      if (!doctorId && svc.doctorId) doctorId = svc.doctorId;
    }
  } else if (appt.packageId) {
    kind = "package";
    const pk = await storage.getPackageById(appt.packageId);
    if (pk) {
      itemName = pk.name || "Package";
      if (!doctorId && pk.doctorId) doctorId = pk.doctorId;
    }
  }
  let expertName = "Imperfectly Expert";
  let expertEmail;
  if (doctorId) {
    const doc = await storage.getDoctorById(doctorId);
    if (doc) {
      expertName = doc.name || expertName;
      expertEmail = doc.email || void 0;
      if (kind === "expert") {
        itemName = doc.expertType ? `${doc.expertType} Consultation` : "Consultation";
      }
    }
  }
  return {
    kind,
    bookingId: appt.id,
    patientName: patient.fullName,
    patientEmail: patient.email,
    patientPhone: patient.phone || void 0,
    expertName,
    expertEmail,
    itemName,
    appointmentDate: appt.appointmentDate,
    appointmentTime: appt.appointmentTime,
    mode: appt.mode,
    status: appt.status,
    meetingLink: appt.meetingLink,
    notes: appt.notes,
    paymentMethod: args.paymentMethod,
    amount: args.amount,
    discount: args.discount,
    finalAmount: args.finalAmount,
    transactionId: args.transactionId
  };
}
function buildBookingIcalEvent(payload, opts) {
  const ics = buildIcsForBooking(payload, { sequence: opts?.sequence });
  if (!ics) return void 0;
  return { filename: ics.filename, content: ics.content, method: ics.method };
}
function notifyBookingCreated(args) {
  fireAndForget(
    (async () => {
      const payload = await buildBookingPayload(args);
      if (!payload) return { ok: false, error: "no payload" };
      const icalEvent = buildBookingIcalEvent(payload);
      const pat = bookingPatient(payload);
      const patSend = sendMail({
        to: payload.patientEmail,
        subject: pat.subject,
        html: pat.html,
        text: pat.text,
        icalEvent
      });
      const expSend = payload.expertEmail ? sendMail({
        to: payload.expertEmail,
        subject: bookingExpert(payload).subject,
        html: bookingExpert(payload).html,
        text: bookingExpert(payload).text,
        icalEvent
      }) : Promise.resolve({ ok: false, skipped: true });
      const adm = bookingAdmin(payload);
      const admSend = sendMail({
        to: "admin@imperfectly.co",
        subject: adm.subject,
        html: adm.html,
        text: adm.text
      });
      await Promise.all([patSend, expSend, admSend]);
      return { ok: true };
    })(),
    "email:booking"
  );
}
function notifyBookingRescheduled(args) {
  fireAndForget(
    (async () => {
      const payload = await buildBookingPayload({ appointmentId: args.appointmentId });
      if (!payload) return { ok: false, error: "no payload" };
      const sameDate = args.previousAppointmentDate === void 0 || args.previousAppointmentDate === payload.appointmentDate;
      const sameTime = args.previousAppointmentTime === void 0 || args.previousAppointmentTime === payload.appointmentTime;
      if (sameDate && sameTime) return { ok: true, skipped: true };
      const prev = {
        appointmentDate: args.previousAppointmentDate,
        appointmentTime: args.previousAppointmentTime
      };
      const icalEvent = buildBookingIcalEvent(payload, { sequence: rescheduleSequence() });
      const pat = bookingRescheduledPatient(payload, prev);
      const patSend = sendMail({
        to: payload.patientEmail,
        subject: pat.subject,
        html: pat.html,
        text: pat.text,
        icalEvent
      });
      const expSend = payload.expertEmail ? (() => {
        const exp = bookingRescheduledExpert(payload, prev);
        return sendMail({
          to: payload.expertEmail,
          subject: exp.subject,
          html: exp.html,
          text: exp.text,
          icalEvent
        });
      })() : Promise.resolve({ ok: false, skipped: true });
      await Promise.all([patSend, expSend]);
      return { ok: true };
    })(),
    "email:booking-rescheduled"
  );
}
function notifyWelcomeExpert(expert) {
  fireAndForget(
    (async () => {
      const w = welcomeExpert({ name: expert.name, email: expert.email, password: expert.password });
      await sendMail({ to: expert.email, subject: w.subject, html: w.html, text: w.text });
      return { ok: true };
    })(),
    "email:welcome-expert"
  );
}
function notifyWelcome(user) {
  fireAndForget(
    (async () => {
      const w = welcomePatient({ fullName: user.fullName, email: user.email });
      await sendMail({
        to: user.email,
        subject: w.subject,
        html: w.html,
        text: w.text
      });
      const adm = welcomeAdminNotice({
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        city: user.city
      });
      await sendMail({
        to: "admin@imperfectly.co",
        subject: adm.subject,
        html: adm.html,
        text: adm.text
      });
      return { ok: true };
    })(),
    "email:welcome"
  );
}
function notifyExpertPatientWelcome(p) {
  fireAndForget(
    (async () => {
      const tpl = expertPatientWelcome(p);
      const result = await sendMail({
        to: p.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        suppressAdminBcc: true
        // contains plain-text password — never bcc admin
      });
      return result;
    })(),
    "email:expert-patient-welcome"
  );
}
function notifyPortalToolRefund(args) {
  fireAndForget(
    (async () => {
      const u = await storage.getUserById(args.buyerUserId);
      if (!u) return { ok: false };
      const tpl = portalToolRefundPatient({
        patientName: u.fullName,
        patientEmail: u.email,
        toolName: args.toolName,
        amountRefunded: args.amountRefunded,
        newBalance: args.newBalance
      });
      const emailResult = await sendMail({
        to: u.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text
      });
      const pushTokens = await storage.getUserPushTokens(args.buyerUserId);
      if (pushTokens.length > 0) {
        const pushResult = await sendExpoPushMessages(
          pushTokens.map((to) => ({
            to,
            title: "Purchase Refunded",
            body: `Your purchase of '${args.toolName}' has been refunded. The amount has been credited back to your wallet.`,
            data: {
              type: "portal-tool-refund",
              toolName: args.toolName,
              deepLink: "/(tabs)/profile?view=wallet"
            },
            sound: "default",
            priority: "high",
            channelId: "wallet"
          }))
        );
        if (!pushResult.ok) {
          console.error(`[push:portal-tool-refund] send failed for user ${args.buyerUserId}: ${pushResult.error}`);
        } else {
          console.log(`[push:portal-tool-refund] sent ${pushResult.delivered}/${pushTokens.length} for user ${args.buyerUserId}`);
        }
      }
      return emailResult;
    })(),
    "email:portal-tool-refund"
  );
}
function notifyPrescriptionSubmitted(args) {
  fireAndForget(
    (async () => {
      const patient = await storage.getExpertPrivatePatientById(args.privatePatientId, args.doctorId);
      if (!patient) return { ok: false, skipped: true };
      const doctor = await storage.getDoctorById(args.doctorId);
      const expertName = doctor?.name || "Your Expert";
      if (!patient.email) return { ok: false, skipped: true };
      const date = args.createdAt.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric"
      });
      const tpl = prescriptionSubmitted({
        patientName: patient.name,
        patientEmail: patient.email,
        expertName,
        prescriptionId: args.prescriptionId,
        date,
        consultationType: args.consultationType,
        medications: args.medications,
        nextFollowUp: args.nextFollowUp
      });
      const result = await sendMail({
        to: patient.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text
      });
      if (result.ok) {
        await storage.logPrescriptionNotification(args.prescriptionId, patient.email);
        if (patient.linkedUserId) {
          const tokens = await storage.getUserPushTokens(patient.linkedUserId);
          if (tokens.length > 0) {
            const messages2 = tokens.map((to) => ({
              to,
              title: "New Prescription Ready",
              body: "Your expert has submitted a new prescription for you.",
              data: {
                type: "prescription-submitted",
                prescriptionId: args.prescriptionId,
                deepLink: "/(tabs)/prescriptions"
              },
              sound: "default",
              priority: "high",
              channelId: "prescriptions"
            }));
            const pushResult = await sendExpoPushMessages(messages2).catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              console.error(`[push:prescription-submitted] send threw: ${msg}`);
              return { ok: false, error: msg };
            });
            if (!pushResult.ok) {
              console.error(`[push:prescription-submitted] delivery failed: ${pushResult.error ?? "unknown"}`);
            } else {
              console.log(`[push:prescription-submitted] sent ${pushResult.delivered}/${tokens.length} for patient ${patient.linkedUserId}`);
            }
          }
        }
      }
      return result;
    })(),
    "email:prescription-submitted"
  );
}
async function notifyPrescriptionExpiringSoon(args) {
  const tokens = await storage.getUserPushTokens(args.linkedUserId);
  if (tokens.length === 0) {
    return { ok: false, skipped: true };
  }
  const displayDate = (() => {
    const [y, m, d] = args.expiryDate.split("-").map(Number);
    if (!y || !m || !d) return args.expiryDate;
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric"
    });
  })();
  const messages2 = tokens.map((to) => ({
    to,
    title: "Prescription Expiring Soon",
    body: `Your prescription expires on ${displayDate}. Contact your expert to renew.`,
    data: {
      type: "prescription-expiry",
      prescriptionId: args.prescriptionId,
      deepLink: "/(tabs)/prescriptions"
    },
    sound: "default",
    priority: "high",
    channelId: "prescriptions"
  }));
  const pushResult = await sendExpoPushMessages(messages2).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[push:prescription-expiry] send threw: ${msg}`);
    return { ok: false, error: msg };
  });
  if (!pushResult.ok) {
    console.error(`[push:prescription-expiry] delivery failed for prescription #${args.prescriptionId}: ${pushResult.error ?? "unknown"}`);
    return { ok: false };
  }
  console.log(`[push:prescription-expiry] sent ${pushResult.delivered}/${tokens.length} for patient ${args.linkedUserId} (prescription #${args.prescriptionId}, expires ${args.expiryDate})`);
  return { ok: true };
}
function notifyWalletRecharge(args) {
  fireAndForget(
    (async () => {
      const u = await storage.getUserById(args.userId);
      if (!u) return { ok: false };
      const payload = {
        patientName: u.fullName,
        patientEmail: u.email,
        amount: args.amount,
        newBalance: args.newBalance,
        transactionId: args.transactionId,
        orderId: args.orderId,
        paymentMethod: args.paymentMethod
      };
      const pat = walletRechargePatient(payload);
      const adm = walletRechargeAdmin(payload);
      await Promise.all([
        sendMail({ to: u.email, subject: pat.subject, html: pat.html, text: pat.text }),
        sendMail({
          to: "admin@imperfectly.co",
          subject: adm.subject,
          html: adm.html,
          text: adm.text
        })
      ]);
      return { ok: true };
    })(),
    "email:wallet-recharge"
  );
}
async function notifyPasswordReset(args) {
  const tpl = passwordReset({
    fullName: args.fullName,
    resetUrl: args.resetUrl,
    expiresInMinutes: args.expiresInMinutes
  });
  return sendMail({
    to: args.to,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    // Critical: password reset emails carry a live single-use auth token.
    // Never copy them to operational/admin BCC inboxes — anyone with access
    // there could otherwise reset the user's password.
    suppressAdminBcc: true
  });
}
async function precheckReminderTarget(appointmentId, expected, logTag) {
  const live = await storage.getAppointmentById(appointmentId);
  if (!live) {
    console.log(`${logTag} aborting send for appt #${appointmentId} \u2014 appointment no longer exists`);
    return { ok: false, reason: "missing" };
  }
  if (live.status !== "Pending" && live.status !== "Confirmed") {
    console.log(`${logTag} aborting send for appt #${appointmentId} \u2014 status=${live.status}`);
    return { ok: false, reason: "cancelled" };
  }
  if (expected && (live.appointmentDate !== expected.appointmentDate || live.appointmentTime !== expected.appointmentTime)) {
    console.log(
      `${logTag} aborting send for appt #${appointmentId} \u2014 rescheduled from ${expected.appointmentDate} ${expected.appointmentTime} to ${live.appointmentDate} ${live.appointmentTime}`
    );
    return { ok: false, reason: "rescheduled" };
  }
  return null;
}
async function sendReminderForAppointment(appointmentId, expected) {
  const skip = await precheckReminderTarget(appointmentId, expected, "[email:reminder]");
  if (skip) return skip;
  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return { ok: false, reason: "missing" };
  const pat = reminderPatient(payload);
  const exp = reminderExpert(payload);
  const icalEvent = buildBookingIcalEvent(payload);
  const results = [];
  results.push(await sendMail({ to: payload.patientEmail, subject: pat.subject, html: pat.html, text: pat.text, icalEvent }));
  if (payload.expertEmail) {
    results.push(
      await sendMail({ to: payload.expertEmail, subject: exp.subject, html: exp.html, text: exp.text, icalEvent })
    );
  }
  return results.every((r) => r.ok === true) ? { ok: true } : { ok: false, reason: "send_failed" };
}
async function sendStartingSoonReminderForAppointment(appointmentId, expected) {
  const skip = await precheckReminderTarget(appointmentId, expected, "[email:starting-soon]");
  if (skip) return skip;
  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return { ok: false, reason: "missing" };
  const pat = reminderStartingSoonPatient(payload);
  const exp = reminderStartingSoonExpert(payload);
  const icalEvent = buildBookingIcalEvent(payload);
  const results = [];
  results.push(await sendMail({ to: payload.patientEmail, subject: pat.subject, html: pat.html, text: pat.text, icalEvent }));
  if (payload.expertEmail) {
    results.push(
      await sendMail({ to: payload.expertEmail, subject: exp.subject, html: exp.html, text: exp.text, icalEvent })
    );
  }
  return results.every((r) => r.ok === true) ? { ok: true } : { ok: false, reason: "send_failed" };
}

// server/dm/service.ts
async function createDmMessageAndNotify(data) {
  const msg = await storage.createDmMessage(data);
  if (!data.skipPush) {
    sendDmPushNotification({
      conversationId: data.conversationId,
      senderRole: data.senderRole,
      senderId: data.senderId,
      content: data.content,
      fileUrl: data.fileUrl
    }).catch(() => {
    });
  }
  return msg;
}

// server/email/dnsHealth.ts
import { promises as dns } from "node:dns";
function getMailDomain() {
  const m = FROM_ADDRESS.match(/<([^>]+)>/);
  const addr = (m ? m[1] : FROM_ADDRESS).trim();
  const at = addr.lastIndexOf("@");
  return at >= 0 ? addr.slice(at + 1).toLowerCase() : addr.toLowerCase();
}
async function buildDnsHealth() {
  const domain = getMailDomain();
  const checks = [];
  try {
    const mx = await dns.resolveMx(domain);
    const sorted = [...mx].sort((a, b) => a.priority - b.priority);
    const exchanges = sorted.map(
      (r) => r.exchange.toLowerCase().replace(/\.$/, "")
    );
    const expected = ["mx1.hostinger.com", "mx2.hostinger.com"];
    const missing = expected.filter((e) => !exchanges.includes(e));
    checks.push({
      label: "MX (mail servers)",
      name: domain,
      type: "MX",
      ok: missing.length === 0,
      value: sorted.length ? sorted.map((r) => `${r.priority} ${r.exchange}`).join(", ") : "(no MX records)",
      detail: missing.length ? `Missing: ${missing.join(", ")}` : void 0
    });
  } catch (err) {
    checks.push({
      label: "MX (mail servers)",
      name: domain,
      type: "MX",
      ok: false,
      value: `Lookup failed: ${err.code || err.message}`
    });
  }
  try {
    let flat = [];
    try {
      const txt = await dns.resolveTxt(domain);
      flat = txt.map((parts) => parts.join(""));
    } catch (err) {
      if (err.code !== "ENODATA" && err.code !== "ENOTFOUND") throw err;
    }
    const spfRecords = flat.filter((r) => r.toLowerCase().startsWith("v=spf1"));
    const includesHostinger = spfRecords.some(
      (r) => r.toLowerCase().includes("include:_spf.mail.hostinger.com")
    );
    checks.push({
      label: "SPF (sender policy)",
      name: domain,
      type: "TXT",
      ok: spfRecords.length > 0 && includesHostinger,
      value: spfRecords.length ? spfRecords.join(" | ") : "(no SPF record found)",
      detail: spfRecords.length === 0 ? "No v=spf1 record on the domain" : !includesHostinger ? "Missing include:_spf.mail.hostinger.com" : void 0
    });
  } catch (err) {
    checks.push({
      label: "SPF (sender policy)",
      name: domain,
      type: "TXT",
      ok: false,
      value: `Lookup failed: ${err.code || err.message}`
    });
  }
  for (const sel of ["a", "b", "c"]) {
    const host = `hostingermail-${sel}._domainkey.${domain}`;
    try {
      const cname = await dns.resolveCname(host);
      const target = (cname[0] || "").toLowerCase().replace(/\.$/, "");
      const ok = target === "hostinger.com" || target.endsWith(".hostinger.com");
      checks.push({
        label: `DKIM (hostingermail-${sel})`,
        name: host,
        type: "CNAME",
        ok,
        value: cname.length ? cname.join(", ") : "(no CNAME)",
        detail: ok ? void 0 : "CNAME target should be a hostinger.com host"
      });
    } catch (err) {
      checks.push({
        label: `DKIM (hostingermail-${sel})`,
        name: host,
        type: "CNAME",
        ok: false,
        value: `Lookup failed: ${err.code || err.message}`
      });
    }
  }
  const dmarcHost = `_dmarc.${domain}`;
  try {
    let flat = [];
    try {
      const txt = await dns.resolveTxt(dmarcHost);
      flat = txt.map((parts) => parts.join(""));
    } catch (err) {
      if (err.code !== "ENODATA" && err.code !== "ENOTFOUND") throw err;
    }
    const dmarc = flat.find((r) => r.toLowerCase().startsWith("v=dmarc1"));
    const policyMatch = dmarc?.match(/\bp\s*=\s*(none|quarantine|reject)\b/i);
    checks.push({
      label: "DMARC (policy)",
      name: dmarcHost,
      type: "TXT",
      ok: !!dmarc && !!policyMatch,
      value: dmarc || (flat.length ? flat.join(" | ") : "(no DMARC record found)"),
      detail: !dmarc ? "No v=DMARC1 record" : !policyMatch ? "Missing p= policy tag" : void 0
    });
  } catch (err) {
    checks.push({
      label: "DMARC (policy)",
      name: dmarcHost,
      type: "TXT",
      ok: false,
      value: `Lookup failed: ${err.code || err.message}`
    });
  }
  return { domain, checkedAt: (/* @__PURE__ */ new Date()).toISOString(), checks };
}

// server/routes.ts
var upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    cb(null, allowed.includes(file.mimetype));
  }
});
var SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("[FATAL] SESSION_SECRET environment variable must be set in production.");
  }
  console.warn("[WARN] SESSION_SECRET is not set \u2014 using insecure dev-only default. Set it before going live.");
}
var _SESSION_SECRET = SESSION_SECRET || "dev-only-secret-do-not-use-in-prod";
var PORTAL_BASE_URL = process.env.PORTAL_BASE_URL || "https://portal.imperfectly.co";
var PORTAL_BRIDGE_SECRET = process.env.PORTAL_BRIDGE_SECRET;
if (!PORTAL_BRIDGE_SECRET) {
  console.warn("[WARN] PORTAL_BRIDGE_SECRET is not set \u2014 portal SSO bridge calls will be skipped.");
}
function generatePortalSsoJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac2("sha256", PORTAL_BRIDGE_SECRET || "").update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}
function parseAppointmentDateTime(date, time) {
  try {
    const [timePart, ampm] = time.trim().split(" ");
    const [h, m] = timePart.split(":").map(Number);
    if (isNaN(h) || isNaN(m)) return null;
    const h24 = ampm?.toUpperCase() === "PM" ? h === 12 ? 12 : h + 12 : h === 12 ? 0 : h;
    const [year, month, day] = date.split("-").map(Number);
    if (isNaN(year) || isNaN(month) || isNaN(day)) return null;
    return new Date(year, month - 1, day, h24, m, 0, 0).getTime();
  } catch {
    return null;
  }
}
function isOnlineMode(mode) {
  if (!mode) return false;
  const m = mode.toLowerCase();
  return m.includes("online") || /video|audio|chat|phone/.test(m);
}
function validateExpiryDate(raw) {
  if (!raw) return { value: null };
  const s = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return { error: "expiryDate must be in YYYY-MM-DD format (e.g. 2026-12-31)" };
  }
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (isNaN(dt.getTime()) || dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    return { error: "expiryDate is not a valid calendar date" };
  }
  const todayUtc = /* @__PURE__ */ new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  if (dt < todayUtc) {
    return { error: "expiryDate must be today or a future date" };
  }
  return { value: s };
}
var ADMIN_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
function generateAdminToken(username) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + ADMIN_TOKEN_TTL_MS })).toString("base64url");
  const sig = createHmac2("sha256", _SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${sig}`;
}
function verifyAdminToken(token) {
  try {
    const lastDot = token.lastIndexOf(".");
    if (lastDot < 1) return false;
    const payload = token.slice(0, lastDot);
    const sig = token.slice(lastDot + 1);
    const expected = createHmac2("sha256", _SESSION_SECRET).update(payload).digest("hex");
    if (sig !== expected) return false;
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof exp === "number" && Date.now() < exp;
  } catch {
    return false;
  }
}
function generateUserToken(userId) {
  const ts = Date.now().toString(36);
  const sig = createHmac2("sha256", _SESSION_SECRET).update(`${userId}:${ts}`).digest("hex");
  return Buffer.from(`${userId}:${ts}:${sig}`).toString("base64url");
}
var TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1e3;
function verifyUserToken(token) {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(":");
    if (parts.length !== 3) return null;
    const [userId, ts, sig] = parts;
    if (!userId || userId === "e") return null;
    const expected = createHmac2("sha256", _SESSION_SECRET).update(`${userId}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > TOKEN_MAX_AGE_MS) return null;
    return userId;
  } catch {
    return null;
  }
}
function userAuth(req, res, next) {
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
  req.userId = userId;
  next();
}
function generateExpertToken(doctorId) {
  const ts = Date.now().toString(36);
  const payload = `e:${doctorId}`;
  const sig = createHmac2("sha256", _SESSION_SECRET).update(`${payload}:${ts}`).digest("hex");
  return Buffer.from(`${payload}:${ts}:${sig}`).toString("base64url");
}
function verifyExpertToken(token) {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(":");
    if (parts.length !== 4) return null;
    const [prefix, doctorIdStr, ts, sig] = parts;
    if (prefix !== "e") return null;
    const expected = createHmac2("sha256", _SESSION_SECRET).update(`${prefix}:${doctorIdStr}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > TOKEN_MAX_AGE_MS) return null;
    const id = parseInt(doctorIdStr, 10);
    return Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}
function expertAuth(req, res, next) {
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
  req.doctorId = doctorId;
  next();
}
async function buildPairedExpertSlot(userId) {
  const doc = await storage.getDoctorByUserId(userId);
  if (!doc) return {};
  const { password: _, ...safeDoc } = doc;
  return {
    expertToken: generateExpertToken(doc.id),
    expert: safeDoc
  };
}
async function buildPairedUserSlot(doctorUserId) {
  if (!doctorUserId) return {};
  const user = await storage.getUserById(doctorUserId);
  if (!user) return {};
  const { password: _, ...safeUser } = user;
  return {
    userToken: generateUserToken(String(user.id)),
    user: safeUser
  };
}
var adminTokens = /* @__PURE__ */ new Set();
var appSettings = {
  bookingWhatsApp: "918448073838"
};
var builtinAssessmentOverrides = {
  "partner-compatibility": { title: null, questions: null, description: null, scoringRules: null },
  "ocd-severity": { title: null, questions: null, description: null, scoringRules: null }
};
var builtinAssessmentOverride = builtinAssessmentOverrides["partner-compatibility"];
function getWellnessOverallMeta(pct) {
  if (pct >= 80) return {
    emoji: "\u{1F31F}",
    advice: ["Continue current habits and routines", "Consider leadership or mentoring roles", "Focus on growth, creativity, and innovation"]
  };
  if (pct >= 60) return {
    emoji: "\u{1F44D}",
    advice: ["Improve stress management (breaks, boundaries)", "Work on emotional awareness and communication", "Introduce structured self-care routines"]
  };
  if (pct >= 40) return {
    emoji: "\u26A0\uFE0F",
    advice: ["Recommend guided counseling sessions", "Introduce workload restructuring or support", "Practice emotional regulation techniques", "Encourage regular check-ins with HR/wellness teams"]
  };
  return {
    emoji: "\u{1F6A8}",
    advice: ["Strong recommendation for professional psychological support", "Immediate workload reassessment", "Introduce burnout recovery plan", "Frequent monitoring (weekly check-ins)"]
  };
}
function buildWellnessEmailContent(params) {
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
  const adviceRows = advice.map(
    (a) => `<li style="margin-bottom:8px;color:#374151;line-height:1.6;">${a}</li>`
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
    <div style="font-size:40px;margin-bottom:8px;">\u{1F9D8}</div>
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
    <p style="margin:0;font-size:13px;color:#9ca3af;">Sent by <strong style="color:#FF6B2C;">Imperfectly</strong> \xB7 Your mental wellness companion</p>
  </div>
</div>
</body></html>`;
  const text2 = `Wellness Assessment Report for ${name}

Overall Score: ${overallPct}% \u2014 ${overallLabel}

Category Results:
${categoryResults.map((cr) => `\u2022 ${cr.emoji} ${cr.name}: ${cr.score}/${cr.maxScore} (${cr.band})`).join("\n")}

Recommended Actions:
${advice.map((a) => `\u2022 ${a}`).join("\n")}

This is a self-screening tool, not a clinical diagnosis.`;
  return { subject: `Your Wellness Report \u2014 ${overallEmoji} ${overallLabel} (${overallPct}%)`, html, text: text2 };
}
var _doctorsCache = null;
var DOCTORS_CACHE_TTL = 6e4;
async function registerRoutes(app2) {
  await storage.ensureDefaultAdmin();
  await storage.seedMusicTracks();
  await storage.backfillDoctorEmails();
  await storage.seedDoctors();
  await storage.backfillDoctorDisplayCodes();
  await storage.pairExpertsWithPatientProfiles();
  await storage.seedDoctorServicesAndPackages();
  await storage.seedServiceCatalogueIfEmpty();
  app2.get("/open", (req, res) => {
    const rawTo = typeof req.query.to === "string" ? req.query.to : "/";
    const safePath = rawTo.startsWith("/") && !rawTo.startsWith("//") ? rawTo : "/";
    const baseUrl = (process.env.APP_BASE_URL || process.env.REPLIT_DOMAINS?.split(",")[0]?.trim() && `https://${process.env.REPLIT_DOMAINS.split(",")[0].trim()}` || process.env.REPLIT_DEV_DOMAIN && `https://${process.env.REPLIT_DEV_DOMAIN}` || "https://imperfectly.co").replace(/\/$/, "");
    const deepLink = `imperfectly://${safePath.replace(/^\//, "")}`;
    const webFallback = `${baseUrl}${safePath}`;
    res.set("Cache-Control", "no-store");
    res.send(`<!doctype html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Opening Imperfectly\u2026</title>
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
  <h1>Opening Imperfectly\u2026</h1>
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
  app2.post("/api/auth/register", async (req, res) => {
    try {
      const { fullName, email, phone, age, city, zipCode, bio, password } = req.body;
      if (!fullName || !email || !phone || !age || !city || !zipCode || !password) {
        return res.status(400).json({ error: "All fields except bio are required" });
      }
      const existing = await storage.getUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: "Email already registered" });
      }
      const user = await db.transaction(async (tx2) => {
        const hashed = hashPassword(password);
        const [u] = await tx2.insert(users).values({
          fullName,
          email,
          phone,
          age,
          city,
          zipCode,
          bio: bio ?? null,
          password: hashed
        }).returning();
        await enqueueEvent("user.created", "user", String(u.id), {
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          phone: u.phone ?? null,
          age: u.age ?? null,
          city: u.city ?? null,
          zipCode: u.zipCode ?? null,
          bio: u.bio ?? null,
          profileImage: u.profileImage ?? null,
          createdAt: u.createdAt?.toISOString?.() ?? null
        }, tx2);
        return u;
      });
      const { password: _, ...safeUser } = user;
      const token = generateUserToken(String(safeUser.id));
      try {
        await db.transaction(async (tx2) => {
          const wt = await storage.addToWallet(String(user.id), 1e4, "Welcome bonus \u2014 \u20B9100 added on signup", {}, tx2);
          await enqueueEvent("wallet.transaction", "wallet_transaction", String(wt?.id ?? `welcome-${user.id}`), {
            userId: String(user.id),
            type: "topup",
            amount: 1e4,
            description: "Welcome bonus \u2014 \u20B9100 added on signup",
            status: "completed",
            balanceAfter: wt.newBalance
          }, tx2);
        });
      } catch (e) {
        console.error("[register] welcome bonus failed for user", user.id, e?.message || e);
      }
      storage.linkPrivatePatientsByEmail(String(user.id), user.email).catch(
        (e) => console.error("[register] auto-link private patients failed:", e?.message ?? e)
      );
      notifyWelcome({
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        city: user.city || void 0
      });
      res.status(201).json({ ...safeUser, token });
      if (PORTAL_BRIDGE_SECRET) {
        void (async () => {
          try {
            const resp = await fetch(`${PORTAL_BASE_URL}/api/bridge/create-patient`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Bridge-Secret": PORTAL_BRIDGE_SECRET
              },
              body: JSON.stringify({
                name: user.fullName,
                email: user.email,
                phone: user.phone ?? void 0,
                age: user.age ?? void 0
                // expertEmail intentionally omitted — self-registration
              })
            });
            console.log(`[portal-bridge] self-register create-patient \u2192 HTTP ${resp.status}`);
          } catch (e) {
            console.error("[portal-bridge] self-register create-patient failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Registration failed" });
    }
  });
  app2.post("/api/auth/login", async (req, res) => {
    try {
      const { email, password } = req.body;
      const user = await storage.validateUser(email, password);
      if (!user) {
        return res.status(401).json({ error: "Invalid email or password" });
      }
      const { password: _, ...safeUser } = user;
      const token = generateUserToken(String(safeUser.id));
      const pair = await buildPairedExpertSlot(String(safeUser.id));
      res.json({ ...safeUser, token, ...pair });
    } catch (error) {
      res.status(500).json({ error: error.message || "Login failed" });
    }
  });
  app2.post("/api/auth/login-unified", async (req, res) => {
    try {
      const { email, password } = req.body || {};
      if (!email || !password || typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({ error: "Email and password are required" });
      }
      const normalized = email.trim().toLowerCase();
      const user = await storage.validateUser(normalized, password);
      if (user) {
        const pairedDoc = await storage.getDoctorByUserId(String(user.id));
        if (pairedDoc) {
          const { password: _dpw, ...safeDoc } = pairedDoc;
          const { password: _upw, ...safeUser2 } = user;
          const expertToken = generateExpertToken(pairedDoc.id);
          const userToken = generateUserToken(String(user.id));
          return res.json({
            ...safeDoc,
            token: expertToken,
            role: "expert",
            userToken,
            user: safeUser2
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
        const pair = await buildPairedUserSlot(doc.userId);
        return res.json({ ...safeDoc, token, role: "expert", ...pair });
      }
      return res.status(401).json({ error: "Invalid email or password" });
    } catch (error) {
      res.status(500).json({ error: error.message || "Login failed" });
    }
  });
  app2.post("/api/auth/expert/login", async (req, res) => {
    try {
      const { email, password } = req.body;
      if (!email || !password) return res.status(400).json({ error: "Email and password required" });
      const doc = await storage.validateDoctor(String(email).trim().toLowerCase(), password);
      if (!doc) return res.status(401).json({ error: "Invalid email or password" });
      const { password: _, ...safeDoc } = doc;
      const token = generateExpertToken(doc.id);
      const pair = await buildPairedUserSlot(doc.userId);
      res.json({ ...safeDoc, token, ...pair });
    } catch (error) {
      res.status(500).json({ error: error.message || "Login failed" });
    }
  });
  app2.get("/api/expert/me", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc) return res.status(404).json({ error: "Expert not found" });
      const { password: _, ...safeDoc } = doc;
      res.json(safeDoc);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/appointments", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const list = await storage.getAppointmentsByDoctor(doctorId);
      res.json(list);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/expert/appointments/:id", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment id" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.doctorId !== doctorId) return res.status(403).json({ error: "Forbidden" });
      const { status, notes, meetingLink, appointmentDate, appointmentTime, mode } = req.body;
      const updates = {};
      if (status) updates.status = status;
      if (notes !== void 0) updates.notes = notes;
      if (meetingLink !== void 0) updates.meetingLink = meetingLink;
      if (appointmentDate) updates.appointmentDate = appointmentDate;
      if (appointmentTime) updates.appointmentTime = appointmentTime;
      if (mode) updates.mode = mode;
      const updated = await db.transaction(async (tx2) => {
        const u = await storage.updateAppointment(id, updates, tx2);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id,
          status: updates.status ?? u?.status,
          appointmentDate: updates.appointmentDate ?? u?.appointmentDate,
          appointmentTime: updates.appointmentTime ?? u?.appointmentTime,
          notes: updates.notes ?? null
        }, tx2);
        return u;
      });
      res.json(updated);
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
                  "X-Bridge-Secret": PORTAL_BRIDGE_SECRET
                },
                body: JSON.stringify({ status })
              }
            );
            console.log(`[portal-bridge] PATCH appointment/${portalApptId} \u2192 HTTP ${resp.status}`);
          } catch (e) {
            console.error("[portal-bridge] PATCH appointment failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/appointments/:id/complete", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
      const SESSION_FEE_PAISE = 5e3;
      const result = await db.transaction(async (tx2) => {
        const walletTx = await storage.deductFromWallet(
          doc.userId,
          SESSION_FEE_PAISE,
          `Session fee${patientLabel}`,
          id,
          tx2
        );
        const appt = await storage.updateAppointment(id, { status: "Completed" }, tx2);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(walletTx.id), {
          userId: doc.userId,
          type: "payment",
          amount: SESSION_FEE_PAISE,
          description: `Session fee${patientLabel}`,
          newBalance: walletTx.newBalance
        }, tx2);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id,
          status: "Completed",
          appointmentDate: existing.appointmentDate,
          appointmentTime: existing.appointmentTime
        }, tx2);
        return { appointment: appt, walletBalance: walletTx.newBalance, transaction: walletTx };
      });
      res.json(result);
      if (PORTAL_BRIDGE_SECRET && existing.portalAppointmentId) {
        const portalApptId = existing.portalAppointmentId;
        void (async () => {
          try {
            await fetch(`${PORTAL_BASE_URL}/api/bridge/appointment/${portalApptId}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json", "X-Bridge-Secret": PORTAL_BRIDGE_SECRET },
              body: JSON.stringify({ status: "Completed" })
            });
          } catch (e) {
            console.error("[portal-bridge] PATCH complete failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error) {
      if ((error.message ?? "").includes("Insufficient wallet balance")) {
        return res.status(402).json({ error: "Insufficient wallet balance. Please top up your wallet to complete this session." });
      }
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/appointments/:id/notes", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment id" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.doctorId !== doctorId) return res.status(403).json({ error: "Forbidden" });
      const note = await storage.getAppointmentNote(id);
      res.json(note ?? null);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/expert/appointments/:id/notes", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment id" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.doctorId !== doctorId) return res.status(403).json({ error: "Forbidden" });
      const {
        sessionDate,
        sessionTime,
        concernTargeted,
        subjectiveAccount,
        objectiveAccount,
        interventionUtilised,
        homework,
        nextAppointmentDate,
        nextAppointmentTime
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
        nextAppointmentTime: nextAppointmentTime ?? null
      });
      res.json(note);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.put("/api/expert/availability", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { availability } = req.body;
      if (!availability || typeof availability !== "object") {
        return res.status(400).json({ error: "availability object required" });
      }
      const updated = await db.transaction(async (tx2) => {
        const u = await storage.updateDoctor(doctorId, { availability }, tx2);
        await enqueueEvent("doctor.updated", "doctor", String(doctorId), {
          id: u.id,
          doctorId: u.doctorId,
          name: u.name,
          email: u.email,
          expertType: u.expertType,
          status: u.status ?? "active",
          photoUrl: u.photoUrl ?? null,
          area: u.area ?? null,
          city: u.city ?? null,
          pincode: u.pincode ?? null,
          experienceYears: u.experienceYears ?? 0,
          skills: u.skills ?? [],
          consultationModes: u.consultationModes ?? [],
          specialties: u.specialties ?? [],
          qualifications: u.qualifications ?? [],
          languages: u.languages ?? [],
          consultationFee: u.consultationFee ?? 0,
          availability: u.availability ?? {}
        }, tx2);
        return u;
      });
      const { password: _, ...safe3 } = updated;
      _doctorsCache = null;
      res.json(safe3);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/expert/profile", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const allowed = ["name", "photoUrl", "area", "city", "pincode", "experienceYears", "skills", "consultationModes", "specialties", "languages", "consultationFee", "expertType", "qualifications", "registrationNumber", "stampUrl"];
      const updates = {};
      for (const key of allowed) {
        if (key in req.body) updates[key] = req.body[key];
      }
      if (Object.keys(updates).length === 0) {
        const doc = await storage.getDoctorById(doctorId);
        if (!doc) return res.status(404).json({ error: "Expert not found" });
        const { password: _2, ...safe4 } = doc;
        return res.json(safe4);
      }
      const updated = await db.transaction(async (tx2) => {
        const u = await storage.updateDoctor(doctorId, updates, tx2);
        await enqueueEvent("doctor.updated", "doctor", String(doctorId), {
          id: u.id,
          doctorId: u.doctorId,
          name: u.name,
          email: u.email,
          expertType: u.expertType,
          status: u.status ?? "active",
          photoUrl: u.photoUrl ?? null,
          area: u.area ?? null,
          city: u.city ?? null,
          pincode: u.pincode ?? null,
          experienceYears: u.experienceYears ?? 0,
          skills: u.skills ?? [],
          consultationModes: u.consultationModes ?? [],
          specialties: u.specialties ?? [],
          qualifications: u.qualifications ?? [],
          languages: u.languages ?? [],
          consultationFee: u.consultationFee ?? 0,
          availability: u.availability ?? {}
        }, tx2);
        return u;
      });
      const { password: _, ...safe3 } = updated;
      _doctorsCache = null;
      res.json(safe3);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/expert/password", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { currentPassword, newPassword } = req.body || {};
      if (typeof currentPassword !== "string" || !currentPassword) {
        return res.status(400).json({ error: "Current password is required" });
      }
      if (typeof newPassword !== "string" || newPassword.length < 6) {
        return res.status(400).json({ error: "New password must be at least 6 characters" });
      }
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
      await db.transaction(async (tx2) => {
        const newHash = await storage.updateDoctorPassword(doctorId, newPassword, tx2);
        await enqueueEvent("doctor.password_changed", "doctor", String(doctorId), {
          id: doctorId,
          passwordHash: newHash,
          changedAt: (/* @__PURE__ */ new Date()).toISOString(),
          method: "self-service",
          hashAlgorithm: "sha256-salted"
        }, tx2);
      });
      res.json({ message: "Password updated" });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.patch("/api/expert/me", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
      if (isSyntheticDoctorEmail(email)) {
        return res.status(400).json({ error: "Please use a real email address" });
      }
      const existing = await storage.getDoctorById(doctorId);
      if (!existing) return res.status(404).json({ error: "Expert not found" });
      if (email !== (existing.email || "").toLowerCase()) {
        const clash = await storage.getDoctorByEmail(email);
        if (clash && clash.id !== doctorId) {
          return res.status(409).json({ error: "Another expert is already using this email" });
        }
      }
      const updated = await db.transaction(async (tx2) => {
        const u = await storage.updateDoctor(doctorId, { email }, tx2);
        await enqueueEvent("doctor.updated", "doctor", String(doctorId), {
          id: u.id,
          doctorId: u.doctorId,
          name: u.name,
          email: u.email,
          expertType: u.expertType,
          status: u.status ?? "active",
          photoUrl: u.photoUrl ?? null,
          area: u.area ?? null,
          city: u.city ?? null,
          pincode: u.pincode ?? null,
          experienceYears: u.experienceYears ?? 0,
          skills: u.skills ?? [],
          consultationModes: u.consultationModes ?? [],
          specialties: u.specialties ?? [],
          qualifications: u.qualifications ?? [],
          languages: u.languages ?? [],
          consultationFee: u.consultationFee ?? 0,
          availability: u.availability ?? {}
        }, tx2);
        return u;
      });
      const { password: _, ...safe3 } = updated;
      res.json(safe3);
    } catch (error) {
      const msg = String(error?.message || "");
      if (/doctors_email_unique|doctors\.email|\(email\)=/i.test(msg)) {
        return res.status(409).json({ error: "Another expert is already using this email" });
      }
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/portal/activation", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const user = await storage.getUserById(userId);
      res.json({ activated: user?.portalActivated ?? false });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/portal/sso-token", async (req, res) => {
    try {
      const bearer = req.headers.authorization;
      if (!bearer?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Authentication required" });
      }
      const rawToken = bearer.slice(7);
      let userId = null;
      let role = "client";
      let email = null;
      let name = null;
      const patientUserId = verifyUserToken(rawToken);
      let dbUserId = null;
      let payloadUserId = "";
      if (patientUserId) {
        const user = await storage.getUserById(patientUserId);
        if (!user) return res.status(401).json({ error: "User not found" });
        userId = patientUserId;
        dbUserId = patientUserId;
        role = "client";
        email = user.email;
        name = user.fullName;
        payloadUserId = patientUserId;
      } else {
        const doctorId = verifyExpertToken(rawToken);
        if (doctorId) {
          const doctor = await storage.getDoctorById(doctorId);
          if (doctor) {
            userId = String(doctor.id);
            dbUserId = doctor.userId ?? null;
            role = "expert";
            email = doctor.email;
            name = doctor.name;
            payloadUserId = String(doctor.id);
          }
        }
      }
      if (!userId || !email) {
        return res.status(401).json({ error: "Invalid or expired token" });
      }
      if (!PORTAL_BRIDGE_SECRET) {
        return res.json({ token: null });
      }
      const jti = randomBytes(16).toString("hex");
      const exp = Math.floor(Date.now() / 1e3) + 5 * 60;
      const payload = { jti, userId: payloadUserId, role, email, name, exp };
      const ssoToken = generatePortalSsoJwt(payload);
      await storage.createPortalSsoToken(jti, dbUserId, new Date(exp * 1e3));
      void storage.cleanupExpiredPortalSsoTokens().catch(
        (e) => console.error("[portal-sso] cleanup failed:", e?.message ?? e)
      );
      return res.json({ token: ssoToken });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/portal/appointment-webhook", async (req, res) => {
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
        const existing = await storage.getAppointmentByPortalId(String(portalAppointmentId));
        if (existing) {
          return res.json({ ok: true, appAppointmentId: existing.id, duplicate: true });
        }
        if (!patientEmail || !expertEmail || !date || !time || !mode) {
          return res.status(400).json({ error: "patientEmail, expertEmail, date, time, and mode are required for created events" });
        }
        const normalizedPatientEmail = String(patientEmail).trim().toLowerCase();
        const normalizedExpertEmail = String(expertEmail).trim().toLowerCase();
        const patientUser = await storage.getUserByEmail(normalizedPatientEmail);
        if (!patientUser) {
          return res.status(422).json({ error: `No app user found for patient email ${normalizedPatientEmail}` });
        }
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
            portalAppointmentId: String(portalAppointmentId)
          });
        } catch (insertErr) {
          if (insertErr?.code === "23505") {
            const race = await storage.getAppointmentByPortalId(String(portalAppointmentId));
            if (race) return res.json({ ok: true, appAppointmentId: race.id, duplicate: true });
          }
          throw insertErr;
        }
        if (/online|video|audio|chat|phone/i.test(String(mode))) {
          tryCreateMeetLink(String(date), String(time)).then((link) => {
            if (link) storage.updateAppointment(appt.id, { meetingLink: link }).catch(() => {
            });
          }).catch(() => {
          });
        }
        return res.json({ ok: true, appAppointmentId: appt.id });
      } else if (event === "updated" || event === "cancelled") {
        const existing = await storage.getAppointmentByPortalId(String(portalAppointmentId));
        if (!existing) {
          return res.json({ ok: true, appAppointmentId: null, skipped: true });
        }
        const updates = {};
        if (event === "cancelled") {
          updates.status = "Cancelled";
        } else if (status) {
          updates.status = String(status);
        }
        if (date) updates.appointmentDate = String(date);
        if (time) updates.appointmentTime = String(time);
        if (mode) updates.mode = String(mode);
        if (notes !== void 0) updates.notes = notes ? String(notes) : null;
        const updated = await storage.updateAppointment(existing.id, updates);
        return res.json({ ok: true, appAppointmentId: updated.id });
      } else {
        return res.status(400).json({ error: `Unknown event: ${event}` });
      }
    } catch (error) {
      console.error("[portal-webhook] appointment-webhook error:", error?.message ?? error);
      return res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/portal/sso-token/consume", async (req, res) => {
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
      if (result === "not_found" || result === "expired")
        return res.status(404).json({ error: "Token not found or expired" });
      if (result === "already_used")
        return res.status(409).json({ error: "Token already used" });
      return res.json({ ok: true });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/private-patients", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const patients = await storage.getExpertPrivatePatients(doctorId);
      res.json(patients);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/private-patients", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { name, phone, email, age, gender, notes } = req.body || {};
      if (!name || typeof name !== "string" || !name.trim()) return res.status(400).json({ error: "Full name is required" });
      if (!phone || typeof phone !== "string" || !phone.trim()) return res.status(400).json({ error: "Mobile number is required" });
      if (!email || typeof email !== "string" || !email.trim()) return res.status(400).json({ error: "Email ID is required" });
      if (!age) return res.status(400).json({ error: "Age is required" });
      if (!gender || typeof gender !== "string" || !gender.trim()) return res.status(400).json({ error: "Gender is required" });
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert not linked to a user account" });
      const isPsychiatristOrPhysician = doc.expertType === "Psychiatrist" || doc.expertType === "Physician";
      const PATIENT_COST_PAISE = isPsychiatristOrPhysician ? 5e3 : 1e4;
      const patientCostRupees = PATIENT_COST_PAISE / 100;
      const wallet = await storage.getOrCreateWallet(doc.userId);
      if (wallet.balance < PATIENT_COST_PAISE) {
        return res.status(402).json({
          error: `Insufficient wallet balance. Adding a patient costs \u20B9${patientCostRupees}. Your current balance is \u20B9${Math.floor(wallet.balance / 100)}.`,
          balance: wallet.balance,
          cost: PATIENT_COST_PAISE
        });
      }
      const patient = await storage.createExpertPrivatePatient(doctorId, {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        age: age ? parseInt(String(age), 10) : void 0,
        gender: gender.trim(),
        notes: notes?.trim() || void 0,
        registeredBy: doc.name || "Expert"
      });
      await storage.deductFromWallet(doc.userId, PATIENT_COST_PAISE, `Patient added: ${patient.name}`);
      res.status(201).json(patient);
      void (async () => {
        try {
          const normalizedEmail = patient.email.trim().toLowerCase();
          let existingUser = await storage.getUserByEmail(normalizedEmail);
          if (!existingUser) {
            const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
            const rawPassword = "Imp" + Array.from(
              { length: 6 },
              () => charset[Math.floor(Math.random() * charset.length)]
            ).join("");
            const newUser = await storage.createUser({
              fullName: patient.name,
              email: normalizedEmail,
              phone: patient.phone ?? "",
              password: rawPassword,
              age: patient.age ?? void 0,
              portalActivated: true
            });
            await db.execute(drizzleSql`
              UPDATE expert_private_patients
              SET linked_user_id = ${newUser.id}
              WHERE id = ${patient.id} AND linked_user_id IS NULL
            `);
            const docForEmail = await storage.getDoctorById(doctorId);
            notifyExpertPatientWelcome({
              fullName: patient.name,
              email: normalizedEmail,
              phone: patient.phone ?? void 0,
              password: rawPassword,
              expertName: docForEmail?.name ?? void 0
            });
          } else {
            await storage.updateUser(existingUser.id, { portalActivated: true });
          }
        } catch (err) {
          console.error("[expert/private-patients] user auto-create failed:", err?.message ?? err);
        }
      })();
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
                "X-Bridge-Secret": PORTAL_BRIDGE_SECRET
              },
              body: JSON.stringify({
                name: patient.name,
                email: patient.email ?? void 0,
                phone: patient.phone ?? void 0,
                age: patient.age ?? void 0,
                gender: patient.gender ?? void 0,
                expertEmail
              })
            });
            console.log(`[portal-bridge] create-patient \u2192 HTTP ${resp.status}`);
          } catch (e) {
            console.error("[portal-bridge] create-patient failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/book-for-patient", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { privatePatientId, appointmentDate, appointmentTime, mode, notes } = req.body || {};
      if (!privatePatientId || !appointmentDate || !appointmentTime || !mode) {
        return res.status(400).json({ error: "privatePatientId, appointmentDate, appointmentTime, and mode are required" });
      }
      const patient = await storage.getExpertPrivatePatientById(parseInt(privatePatientId), doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      const doctor = await storage.getDoctorById(doctorId);
      if (!doctor?.userId) {
        return res.status(400).json({ error: "Your expert account is not linked to a user profile. Please contact support." });
      }
      const combinedNotes = notes?.trim() ? `[For: ${patient.name}] ${notes.trim()}` : `[For: ${patient.name}]`;
      const meetLinkExpert = isOnlineMode(mode) ? await tryCreateMeetLink(appointmentDate, appointmentTime) : null;
      const appt = await db.transaction(async (tx2) => {
        const a = await storage.createAppointment({
          userId: doctor.userId,
          doctorId,
          appointmentDate,
          appointmentTime,
          mode,
          notes: combinedNotes,
          status: "Confirmed",
          paymentStatus: "Paid",
          ...meetLinkExpert ? { meetingLink: meetLinkExpert } : {}
        }, tx2);
        await enqueueEvent("appointment.created", "appointment", String(a.id), {
          id: a.id,
          userId: a.userId,
          doctorId: a.doctorId ?? null,
          appointmentDate: a.appointmentDate,
          appointmentTime: a.appointmentTime,
          mode: a.mode,
          status: "Confirmed",
          paymentStatus: "Paid",
          notes: a.notes ?? null,
          createdAt: a.createdAt?.toISOString?.() ?? null
        }, tx2);
        return a;
      });
      res.status(201).json({ appointment: appt });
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
                "X-Bridge-Secret": PORTAL_BRIDGE_SECRET
              },
              body: JSON.stringify({
                appAppointmentId: String(appt.id),
                patientEmail,
                expertEmail,
                date: appointmentDate,
                time: appointmentTime,
                mode,
                notes: notes?.trim() || void 0
              })
            });
            if (resp.ok) {
              const body = await resp.json();
              const portalId = body?.portalAppointmentId ?? body?.id ?? null;
              if (portalId) {
                await storage.updateAppointment(appt.id, { portalAppointmentId: String(portalId) });
              }
            }
            console.log(`[portal-bridge] create appointment \u2192 HTTP ${resp.status}`);
          } catch (e) {
            console.error("[portal-bridge] create appointment failed:", e?.message ?? e);
          }
        })();
      }
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/expert/private-patients/:id", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const { name, phone, email, age, gender, notes, address, chiefComplaint, emergencyContactName, emergencyContactPhone, emergencyContactRelation } = req.body || {};
      if (name !== void 0 && (!name || !name.trim())) return res.status(400).json({ error: "Full name is required" });
      if (phone !== void 0 && (!phone || !phone.trim())) return res.status(400).json({ error: "Mobile number is required" });
      if (email !== void 0 && (!email || !email.trim())) return res.status(400).json({ error: "Email ID is required" });
      if (age !== void 0 && !age) return res.status(400).json({ error: "Age is required" });
      if (gender !== void 0 && (!gender || !gender.trim())) return res.status(400).json({ error: "Gender is required" });
      const updates = {};
      if (name !== void 0) updates.name = name.trim();
      if (phone !== void 0) updates.phone = phone.trim();
      if (email !== void 0) updates.email = email.trim();
      if (age !== void 0) updates.age = age ? parseInt(String(age), 10) : null;
      if (gender !== void 0) updates.gender = gender.trim();
      if (notes !== void 0) updates.notes = notes?.trim() || null;
      if (address !== void 0) updates.address = address?.trim() || null;
      if (chiefComplaint !== void 0) updates.chiefComplaint = chiefComplaint?.trim() || null;
      if (req.body.historyOfIllness !== void 0) updates.historyOfIllness = req.body.historyOfIllness?.trim() || null;
      if (req.body.treatmentPlan !== void 0) updates.treatmentPlan = req.body.treatmentPlan?.trim() || null;
      if (req.body.currentDiagnosis !== void 0) updates.currentDiagnosis = req.body.currentDiagnosis?.trim() || null;
      if (req.body.pastPsychiatricHistory !== void 0) updates.pastPsychiatricHistory = req.body.pastPsychiatricHistory?.trim() || null;
      if (req.body.medicalConditions !== void 0) updates.medicalConditions = req.body.medicalConditions?.trim() || null;
      if (req.body.allergies !== void 0) updates.allergies = req.body.allergies?.trim() || null;
      if (req.body.currentMedications !== void 0) updates.currentMedications = req.body.currentMedications?.trim() || null;
      if (req.body.familyHistory !== void 0) updates.familyHistory = req.body.familyHistory?.trim() || null;
      if (req.body.substanceUseHistory !== void 0) updates.substanceUseHistory = req.body.substanceUseHistory?.trim() || null;
      if (req.body.previousHospitalizations !== void 0) updates.previousHospitalizations = req.body.previousHospitalizations?.trim() || null;
      if (req.body.traumaHistory !== void 0) updates.traumaHistory = req.body.traumaHistory?.trim() || null;
      if (req.body.sleepPatterns !== void 0) updates.sleepPatterns = req.body.sleepPatterns?.trim() || null;
      if (req.body.appetiteChanges !== void 0) updates.appetiteChanges = req.body.appetiteChanges?.trim() || null;
      if (req.body.substanceAbuseHistory !== void 0) updates.substanceAbuseHistory = req.body.substanceAbuseHistory?.trim() || null;
      if (req.body.copingMechanisms !== void 0) updates.copingMechanisms = req.body.copingMechanisms?.trim() || null;
      if (req.body.supportSystem !== void 0) updates.supportSystem = req.body.supportSystem?.trim() || null;
      if (req.body.currentStressors !== void 0) updates.currentStressors = req.body.currentStressors?.trim() || null;
      if (req.body.treatmentGoals !== void 0) updates.treatmentGoals = req.body.treatmentGoals?.trim() || null;
      if (req.body.suicidalIdeation !== void 0) updates.suicidalIdeation = req.body.suicidalIdeation?.trim() || null;
      if (req.body.selfHarmHistory !== void 0) updates.selfHarmHistory = req.body.selfHarmHistory?.trim() || null;
      if (emergencyContactName !== void 0) updates.emergencyContactName = emergencyContactName?.trim() || null;
      if (emergencyContactPhone !== void 0) updates.emergencyContactPhone = emergencyContactPhone?.trim() || null;
      if (emergencyContactRelation !== void 0) updates.emergencyContactRelation = emergencyContactRelation?.trim() || null;
      if (req.body.city !== void 0) updates.city = req.body.city?.trim() || null;
      if (req.body.country !== void 0) updates.country = req.body.country?.trim() || null;
      if (req.body.pinCode !== void 0) updates.pinCode = req.body.pinCode?.trim() || null;
      if (req.body.maritalStatus !== void 0) updates.maritalStatus = req.body.maritalStatus?.trim() || null;
      if (req.body.occupation !== void 0) updates.occupation = req.body.occupation?.trim() || null;
      if (req.body.profilePhoto !== void 0) updates.profilePhoto = req.body.profilePhoto?.trim() || null;
      if (req.body.preferredLanguage !== void 0) updates.preferredLanguage = req.body.preferredLanguage?.trim() || null;
      const updated = await storage.updateExpertPrivatePatient(id, doctorId, updates);
      if (!updated) return res.status(404).json({ error: "Patient not found" });
      res.json(updated);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/private-patients/:id/photo", expertAuth, upload.single("photo"), async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const ext = req.file.mimetype === "image/png" ? "png" : req.file.mimetype === "image/webp" ? "webp" : "jpg";
      const filename = `patient_photo_${id}_${Date.now()}.${ext}`;
      const photoUrl = await uploadPublicFile(filename, req.file.buffer, req.file.mimetype);
      const updated = await storage.updateExpertPrivatePatient(id, doctorId, { profilePhoto: photoUrl });
      if (!updated) return res.status(404).json({ error: "Patient not found" });
      res.json({ url: photoUrl, patient: updated });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/stamp", expertAuth, upload.single("stamp"), async (req, res) => {
    try {
      const doctorId = req.doctorId;
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const ext = req.file.mimetype === "image/png" ? "png" : req.file.mimetype === "image/webp" ? "webp" : "jpg";
      const filename = `expert_stamp_${doctorId}_${Date.now()}.${ext}`;
      const stampUrl = await uploadPublicFile(filename, req.file.buffer, req.file.mimetype);
      await storage.updateDoctor(doctorId, { stampUrl });
      res.json({ url: stampUrl });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/private-patients/:id/unlock-feature", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      const { feature } = req.body;
      if (isNaN(id) || feature !== "caseReports") return res.status(400).json({ error: "Invalid request" });
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert not linked to a user account" });
      const patient = await storage.getExpertPrivatePatientById(id, doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      if (patient.caseReportsUnlocked) return res.status(409).json({ error: "Already unlocked" });
      const COST_PAISE = 5e3;
      const wallet = await storage.getOrCreateWallet(doc.userId);
      if (wallet.balance < COST_PAISE) return res.status(402).json({ error: "Insufficient wallet balance", balance: wallet.balance });
      await storage.deductFromWallet(doc.userId, COST_PAISE, `Case Reports unlocked for ${patient.name}`);
      const updated = await storage.updateExpertPrivatePatient(id, doctorId, { caseReportsUnlocked: 1 });
      res.json({ success: true, patient: updated });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/expert/private-patients/:id", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      await storage.deleteExpertPrivatePatient(id, doctorId);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/patient/profile", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const profile = await storage.getPatientProfileByUserId(userId);
      res.json(profile ?? null);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/patient/case-reports", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const reports = await storage.getPatientCaseReportsByUserId(userId);
      res.json(reports);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/patient/documents", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const docs = await storage.getPatientDocumentsByUserId(userId);
      res.json(docs);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/patient/documents/:id/download", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const docId = parseInt(req.params.id, 10);
      if (isNaN(docId)) return res.status(400).json({ error: "Invalid id" });
      const doc = await storage.getPatientDocumentByIdForUser(docId, userId);
      if (!doc) return res.status(404).json({ error: "Document not found" });
      if (!doc.fileUrl) return res.status(409).json({ error: "Document has no file path \u2014 migration may be incomplete" });
      res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(doc.fileName)}"`);
      res.setHeader("Content-Type", doc.fileType);
      const { stream: docStream, contentType: docCT } = await streamPrivateObject(doc.fileUrl);
      if (docCT && !doc.fileType) res.setHeader("Content-Type", docCT);
      docStream.on("error", (streamErr) => {
        console.error("[patient-documents] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      docStream.pipe(res);
    } catch (err) {
      const msg = err?.message ?? String(err);
      const code = err?.code ?? err?.name ?? "";
      const isNotFound = code === "ENOENT" || code === "NoSuchKey" || msg.includes("not found") || msg.includes("NoSuchKey");
      res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : msg });
    }
  });
  app2.get("/api/prescriptions", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const rxList = await storage.getPatientPrescriptionsByUserId(userId);
      res.json(rxList);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/patient/prescriptions", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const rxList = await storage.getPatientPrescriptionsByUserId(userId);
      if (rxList.length === 0) return res.json([]);
      const ids = rxList.map((r) => r.id);
      const notifs = await storage.getPrescriptionNotificationsByIds(ids);
      const notifMap = {};
      for (const n of notifs) {
        if (!notifMap[n.prescriptionId]) notifMap[n.prescriptionId] = [];
        notifMap[n.prescriptionId].push({ sentAt: n.sentAt, sentToEmail: n.sentToEmail });
      }
      res.json(rxList.map((rx) => ({ ...rx, notificationHistory: notifMap[rx.id] ?? [] })));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.post("/api/patient/prescriptions/:id/share-email", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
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
      const { buildPrescriptionPdf: buildPrescriptionPdf2 } = await Promise.resolve().then(() => (init_prescriptionPdf(), prescriptionPdf_exports));
      const chunks = [];
      await new Promise((resolve6, reject) => {
        const { PassThrough } = __require("stream");
        const stream = new PassThrough();
        stream.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        stream.on("end", resolve6);
        stream.on("error", reject);
        buildPrescriptionPdf2(rx, stream);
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
        nextFollowUp: rx.nextFollowUp
      });
      const result = await sendMail({
        to: recipientEmail.trim(),
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        suppressAdminBcc: true,
        attachments: [{ filename: `prescription-${rxNo}.pdf`, content: pdfBuffer, contentType: "application/pdf" }]
      });
      if (result.skipped) {
        return res.status(503).json({ error: "Email service is not configured on this server." });
      }
      if (!result.ok) {
        return res.status(500).json({ error: "Failed to send email" });
      }
      await storage.logPrescriptionNotification(rx.id, recipientEmail.trim());
      res.json({ ok: true, message: "Prescription sent successfully" });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/documents", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const docs = await storage.getPatientDocumentsByPrivatePatient(privatePatientId, doctorId);
      res.json(docs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/private-patients/:id/documents", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
        id: doc.id,
        title: doc.title,
        fileName: doc.fileName,
        fileType: doc.fileType,
        createdAt: doc.createdAt
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/worksheet-shares", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid patient id" });
      const rows = await storage.getWorksheetSharesByPrivatePatient(privatePatientId, doctorId);
      res.json(rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/documents/:docId/download", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const privatePatientId = parseInt(req.params.id, 10);
      const docId = parseInt(req.params.docId, 10);
      if (isNaN(privatePatientId) || isNaN(docId)) return res.status(400).json({ error: "Invalid id" });
      const owned = await storage.isPrivatePatientOwnedByDoctor(privatePatientId, doctorId);
      if (!owned) return res.status(403).json({ error: "Patient not found" });
      const doc = await storage.getPatientDocumentByIdForDoctor(docId, privatePatientId, doctorId);
      if (!doc) return res.status(404).json({ error: "Document not found" });
      if (!doc.fileUrl) return res.status(409).json({ error: "Document has no file path \u2014 migration may be incomplete" });
      res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(doc.fileName)}"`);
      res.setHeader("Content-Type", doc.fileType);
      const { stream: docStream2, contentType: docCT2 } = await streamPrivateObject(doc.fileUrl);
      if (docCT2 && !doc.fileType) res.setHeader("Content-Type", docCT2);
      docStream2.on("error", (streamErr) => {
        console.error("[expert-patient-documents] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      docStream2.pipe(res);
    } catch (err) {
      const msg = err?.message ?? String(err);
      const code = err?.code ?? err?.name ?? "";
      const isNotFound = code === "ENOENT" || code === "NoSuchKey" || msg.includes("not found") || msg.includes("NoSuchKey");
      res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : msg });
    }
  });
  app2.delete("/api/expert/private-patients/:id/documents/:docId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
            const { deleteObject: deleteObject2 } = await Promise.resolve().then(() => (init_objectStorage(), objectStorage_exports));
            await deleteObject2(doc.fileUrl.slice(3));
          } else {
            const privateRoot = path6.join(process.cwd(), "private-docs") + path6.sep;
            const diskPath = path6.resolve(process.cwd(), doc.fileUrl.replace(/^\//, ""));
            if (diskPath.startsWith(privateRoot) && fs4.existsSync(diskPath)) fs4.unlinkSync(diskPath);
          }
        } catch {
        }
      }
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  const SESSION_NOTE_FEE_PAISE = 5e3;
  app2.get("/api/expert/private-patients/:id/session-notes", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid patient id" });
      const notes = await storage.getManualSessionNotes(id, doctorId);
      res.json(notes);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/private-patients/:id/session-notes", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const expertPrivatePatientId = parseInt(req.params.id, 10);
      if (isNaN(expertPrivatePatientId)) return res.status(400).json({ error: "Invalid patient id" });
      const doc = await storage.getDoctorById(doctorId);
      if (!doc?.userId) return res.status(400).json({ error: "Expert account not linked to a wallet" });
      const epp = await storage.getExpertPrivatePatientById(expertPrivatePatientId, doctorId);
      if (!epp) return res.status(403).json({ error: "Forbidden" });
      const wallet = await storage.getOrCreateWallet(doc.userId);
      if (wallet.balance < SESSION_NOTE_FEE_PAISE) {
        return res.status(402).json({
          error: `Insufficient wallet balance. Adding a session note costs \u20B950. Your current balance is \u20B9${Math.floor(wallet.balance / 100)}.`,
          balance: wallet.balance
        });
      }
      const { sessionDate, sessionTime, concernTargeted, subjectiveAccount, objectiveAccount, interventionUtilised, homework, nextAppointmentDate, nextAppointmentTime } = req.body ?? {};
      const note = await db.transaction(async (tx2) => {
        const walletTx = await storage.deductFromWallet(doc.userId, SESSION_NOTE_FEE_PAISE, `Session note fee`, void 0, tx2);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(walletTx.id), {
          userId: doc.userId,
          type: "payment",
          amount: SESSION_NOTE_FEE_PAISE,
          description: "Session note fee",
          newBalance: walletTx.newBalance
        }, tx2);
        return storage.createManualSessionNote(expertPrivatePatientId, doctorId, {
          sessionDate: sessionDate ?? null,
          sessionTime: sessionTime ?? null,
          concernTargeted: concernTargeted ?? null,
          subjectiveAccount: subjectiveAccount ?? null,
          objectiveAccount: objectiveAccount ?? null,
          interventionUtilised: interventionUtilised ?? null,
          homework: homework ?? null,
          nextAppointmentDate: nextAppointmentDate ?? null,
          nextAppointmentTime: nextAppointmentTime ?? null
        }, tx2);
      });
      res.status(201).json(note);
    } catch (error) {
      if ((error.message ?? "").includes("Insufficient wallet balance")) {
        return res.status(402).json({ error: "Insufficient wallet balance. Please top up your wallet." });
      }
      res.status(500).json({ error: error.message });
    }
  });
  app2.patch("/api/expert/private-patients/:id/session-notes/:noteId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const noteId = parseInt(req.params.noteId, 10);
      if (isNaN(noteId)) return res.status(400).json({ error: "Invalid note id" });
      const allowed = ["sessionDate", "sessionTime", "concernTargeted", "subjectiveAccount", "objectiveAccount", "interventionUtilised", "homework", "nextAppointmentDate", "nextAppointmentTime"];
      const data = {};
      for (const key of allowed) {
        if (key in req.body) data[key] = req.body[key];
      }
      const updated = await storage.updateManualSessionNote(noteId, doctorId, data);
      res.json(updated);
    } catch (error) {
      if ((error.message ?? "").includes("not found")) return res.status(404).json({ error: error.message });
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/expert/private-patients/:id/session-notes/:noteId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const noteId = parseInt(req.params.noteId, 10);
      if (isNaN(noteId)) return res.status(400).json({ error: "Invalid note id" });
      await storage.deleteManualSessionNote(noteId, doctorId);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/prescriptions", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const list = await storage.getPrescriptions(id, doctorId);
      if (list.length === 0) return res.json([]);
      const ids = list.map((r) => r.id);
      const notifs = await storage.getPrescriptionNotificationsByIds(ids);
      const notifMap = {};
      for (const n of notifs) {
        if (!notifMap[n.prescriptionId]) notifMap[n.prescriptionId] = [];
        notifMap[n.prescriptionId].push({ sentAt: n.sentAt, sentToEmail: n.sentToEmail });
      }
      res.json(list.map((rx) => ({ ...rx, notificationHistory: notifMap[rx.id] ?? [] })));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.post("/api/expert/private-patients/:id/prescriptions", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const RX_FEE_PAISE = 1e3;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc?.userId) return res.status(400).json({ error: "Expert account not linked to a wallet" });
      const wallet = await storage.getOrCreateWallet(doc.userId);
      if (wallet.balance < RX_FEE_PAISE) {
        return res.status(402).json({
          error: `Insufficient wallet balance. Adding a prescription costs \u20B910. Your current balance is \u20B9${Math.floor(wallet.balance / 100)}.`,
          balance: wallet.balance
        });
      }
      const {
        status,
        consultationType,
        vitals,
        chiefComplaint,
        comorbidities,
        pastTreatmentHistory,
        provisionalDiagnosis,
        medications,
        investigationsAdvised,
        therapyAdvised,
        nextFollowUp,
        expiryDate
      } = req.body;
      const expiryDateResult = validateExpiryDate(expiryDate);
      if ("error" in expiryDateResult) return res.status(400).json({ error: expiryDateResult.error });
      const patient = await storage.getExpertPrivatePatientById(privatePatientId, doctorId);
      const patientLabel = patient?.name ? `: ${patient.name}` : "";
      const rx = await storage.createPrescription({
        privatePatientId,
        doctorId,
        status: status || "draft",
        consultationType: consultationType || null,
        vitals: vitals || null,
        chiefComplaint: chiefComplaint || null,
        comorbidities: comorbidities || null,
        pastTreatmentHistory: pastTreatmentHistory || null,
        provisionalDiagnosis: provisionalDiagnosis || null,
        medications: medications || null,
        investigationsAdvised: investigationsAdvised || null,
        therapyAdvised: therapyAdvised || null,
        nextFollowUp: nextFollowUp || null,
        expiryDate: expiryDateResult.value
      });
      await storage.deductFromWallet(doc.userId, RX_FEE_PAISE, `Prescription created${patientLabel}`);
      if ((status || "draft") === "submitted") {
        notifyPrescriptionSubmitted({
          prescriptionId: rx.id,
          privatePatientId,
          doctorId,
          consultationType: rx.consultationType,
          medications: rx.medications,
          nextFollowUp: rx.nextFollowUp,
          createdAt: rx.createdAt
        });
      }
      res.status(201).json(rx);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/expert/prescriptions/:rxId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.rxId, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const rx = await storage.getPrescription(id, doctorId);
      if (!rx) return res.status(404).json({ error: "Not found" });
      res.json(rx);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.patch("/api/expert/prescriptions/:rxId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.rxId, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const {
        status,
        consultationType,
        vitals,
        chiefComplaint,
        comorbidities,
        pastTreatmentHistory,
        provisionalDiagnosis,
        medications,
        investigationsAdvised,
        therapyAdvised,
        nextFollowUp,
        expiryDate
      } = req.body;
      if (expiryDate !== void 0) {
        const expiryDateResult = validateExpiryDate(expiryDate);
        if ("error" in expiryDateResult) return res.status(400).json({ error: expiryDateResult.error });
      }
      const updated = await storage.updatePrescription(id, doctorId, {
        ...status !== void 0 && { status },
        ...consultationType !== void 0 && { consultationType },
        ...vitals !== void 0 && { vitals },
        ...chiefComplaint !== void 0 && { chiefComplaint },
        ...comorbidities !== void 0 && { comorbidities },
        ...pastTreatmentHistory !== void 0 && { pastTreatmentHistory },
        ...provisionalDiagnosis !== void 0 && { provisionalDiagnosis },
        ...medications !== void 0 && { medications },
        ...investigationsAdvised !== void 0 && { investigationsAdvised },
        ...therapyAdvised !== void 0 && { therapyAdvised },
        ...nextFollowUp !== void 0 && { nextFollowUp },
        ...expiryDate !== void 0 && { expiryDate: expiryDate ? String(expiryDate).trim() : null }
      });
      if (!updated) return res.status(404).json({ error: "Not found" });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.delete("/api/expert/prescriptions/:rxId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.rxId, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const deleted = await storage.deletePrescription(id, doctorId);
      if (!deleted) return res.status(404).json({ error: "Draft prescription not found" });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/case-reports", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const reports = await storage.getCaseReports(id, doctorId);
      res.json(reports);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/private-patients/:id/case-reports", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const { _reportId, title, reportDate, status, chiefComplaint, diagnosis, treatmentPlan, observations, followUpDate, assessmentScores, behavioralObservations, riskScreening, clinicalImpression, psychotherapyPlan } = req.body;
      if (_reportId) {
        const reportId = parseInt(_reportId, 10);
        if (isNaN(reportId)) return res.status(400).json({ error: "Invalid _reportId" });
        const report2 = await storage.updateCaseReport(reportId, doctorId, {
          ...title !== void 0 && { title: (title || "").trim() || "Report" },
          ...reportDate !== void 0 && { reportDate: reportDate.trim() },
          ...status !== void 0 && { status },
          ...assessmentScores !== void 0 && { assessmentScores },
          ...behavioralObservations !== void 0 && { behavioralObservations },
          ...riskScreening !== void 0 && { riskScreening },
          ...clinicalImpression !== void 0 && { clinicalImpression },
          ...psychotherapyPlan !== void 0 && { psychotherapyPlan }
        });
        if (!report2) return res.status(404).json({ error: "Not found" });
        return res.json(report2);
      }
      if (!reportDate?.trim()) return res.status(400).json({ error: "Report date is required" });
      const report = await storage.createCaseReport({
        privatePatientId,
        doctorId,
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
        psychotherapyPlan: psychotherapyPlan || null
      });
      res.status(201).json(report);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.patch("/api/expert/private-patients/:patientId/case-reports/:reportId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const reportId = parseInt(req.params.reportId, 10);
      if (isNaN(reportId)) return res.status(400).json({ error: "Invalid id" });
      const { title, reportDate, status, assessmentScores, behavioralObservations, riskScreening, clinicalImpression, psychotherapyPlan } = req.body;
      const report = await storage.updateCaseReport(reportId, doctorId, {
        ...title !== void 0 && { title: title.trim() || "Report" },
        ...reportDate !== void 0 && { reportDate: reportDate.trim() },
        ...status !== void 0 && { status },
        ...assessmentScores !== void 0 && { assessmentScores },
        ...behavioralObservations !== void 0 && { behavioralObservations },
        ...riskScreening !== void 0 && { riskScreening },
        ...clinicalImpression !== void 0 && { clinicalImpression },
        ...psychotherapyPlan !== void 0 && { psychotherapyPlan }
      });
      if (!report) return res.status(404).json({ error: "Not found" });
      res.json(report);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.patch("/api/expert/case-reports/:reportId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const reportId = parseInt(req.params.reportId, 10);
      if (isNaN(reportId)) return res.status(400).json({ error: "Invalid id" });
      const { title, reportDate, status, assessmentScores, behavioralObservations, riskScreening, clinicalImpression, psychotherapyPlan } = req.body;
      const report = await storage.updateCaseReport(reportId, doctorId, {
        ...title !== void 0 && { title: title.trim() || "Report" },
        ...reportDate !== void 0 && { reportDate: reportDate.trim() },
        ...status !== void 0 && { status },
        ...assessmentScores !== void 0 && { assessmentScores },
        ...behavioralObservations !== void 0 && { behavioralObservations },
        ...riskScreening !== void 0 && { riskScreening },
        ...clinicalImpression !== void 0 && { clinicalImpression },
        ...psychotherapyPlan !== void 0 && { psychotherapyPlan }
      });
      if (!report) return res.status(404).json({ error: "Not found" });
      res.json(report);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/mood", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const patient = await storage.getExpertPrivatePatientById(id, doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      if (!patient.email) return res.json([]);
      const user = await storage.getUserByEmail(patient.email.toLowerCase().trim());
      if (!user) return res.json([]);
      const entries = await storage.getMoodEntries(user.id);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/journal", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const patient = await storage.getExpertPrivatePatientById(id, doctorId);
      if (!patient) return res.status(404).json({ error: "Patient not found" });
      if (!patient.email) return res.json([]);
      const user = await storage.getUserByEmail(patient.email.toLowerCase().trim());
      if (!user) return res.json([]);
      const entries = await storage.getJournalEntries(user.id);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const patients = await storage.getDoctorReferredPatients(doctorId);
      res.json(patients);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/mood", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const entries = await storage.getMoodEntries(userId);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/journal", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const entries = await storage.getJournalEntries(userId);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/assessments", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const entries = await db.select().from(assessmentSubmissions).where(eq3(assessmentSubmissions.userId, userId)).orderBy(desc3(assessmentSubmissions.createdAt));
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/profile", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const profile = await storage.getPatientProfileByUserId(userId);
      if (!profile) return res.json(null);
      const {
        chiefComplaint,
        historyOfIllness,
        treatmentPlan,
        currentDiagnosis,
        previousHospitalizations,
        traumaHistory,
        sleepPatterns,
        appetiteChanges,
        substanceAbuseHistory,
        copingMechanisms,
        supportSystem,
        currentStressors,
        treatmentGoals,
        suicidalIdeation,
        selfHarmHistory,
        pastPsychiatricHistory,
        medicalConditions,
        allergies,
        currentMedications,
        familyHistory,
        substanceUseHistory
      } = profile;
      res.json({
        chiefComplaint,
        historyOfIllness,
        treatmentPlan,
        currentDiagnosis,
        previousHospitalizations,
        traumaHistory,
        sleepPatterns,
        appetiteChanges,
        substanceAbuseHistory,
        copingMechanisms,
        supportSystem,
        currentStressors,
        treatmentGoals,
        suicidalIdeation,
        selfHarmHistory,
        pastPsychiatricHistory,
        medicalConditions,
        allergies,
        currentMedications,
        familyHistory,
        substanceUseHistory
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/homework", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const rows = await storage.getHomeworkByUser(userId);
      res.json(rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/prescriptions", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatients = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq3(expertPrivatePatients.linkedUserId, userId));
      if (!privatePatients.length) return res.json([]);
      const ids = privatePatients.map((p) => p.id);
      const rxList = await db.select().from(prescriptions).where(drizzleSql`${prescriptions.privatePatientId} = ANY(ARRAY[${drizzleSql.join(ids.map((id) => drizzleSql`${id}`), drizzleSql`, `)}]::int[])`).orderBy(desc3(prescriptions.createdAt));
      res.json(rxList);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/documents", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatients = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq3(expertPrivatePatients.linkedUserId, userId));
      if (!privatePatients.length) return res.json([]);
      const ids = privatePatients.map((p) => p.id);
      const docs = await db.select({
        id: patientDocuments.id,
        privatePatientId: patientDocuments.privatePatientId,
        doctorId: patientDocuments.doctorId,
        title: patientDocuments.title,
        fileName: patientDocuments.fileName,
        fileType: patientDocuments.fileType,
        createdAt: patientDocuments.createdAt
      }).from(patientDocuments).where(drizzleSql`${patientDocuments.privatePatientId} = ANY(ARRAY[${drizzleSql.join(ids.map((id) => drizzleSql`${id}`), drizzleSql`, `)}]::int[])`).orderBy(desc3(patientDocuments.createdAt));
      res.json(docs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/referred-patients/:userId/prescriptions", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatient = await storage.getPatientProfileByUserId(userId);
      if (!privatePatient) return res.status(404).json({ error: "Private patient record not found for this user" });
      const RX_FEE_PAISE2 = 1e3;
      const doc2 = await storage.getDoctorById(doctorId);
      if (!doc2?.userId) return res.status(400).json({ error: "Expert account not linked to a wallet" });
      const wallet2 = await storage.getOrCreateWallet(doc2.userId);
      if (wallet2.balance < RX_FEE_PAISE2) {
        return res.status(402).json({
          error: `Insufficient wallet balance. Adding a prescription costs \u20B910. Your current balance is \u20B9${Math.floor(wallet2.balance / 100)}.`,
          balance: wallet2.balance
        });
      }
      const {
        status,
        consultationType,
        vitals,
        chiefComplaint,
        comorbidities,
        pastTreatmentHistory,
        provisionalDiagnosis,
        medications,
        investigationsAdvised,
        therapyAdvised,
        nextFollowUp,
        expiryDate
      } = req.body;
      const expiryDateResult2 = validateExpiryDate(expiryDate);
      if ("error" in expiryDateResult2) return res.status(400).json({ error: expiryDateResult2.error });
      const patientLabel2 = privatePatient.name ? `: ${privatePatient.name}` : "";
      const rx = await storage.createPrescription({
        privatePatientId: privatePatient.id,
        doctorId,
        status: status || "draft",
        consultationType: consultationType || null,
        vitals: vitals || null,
        chiefComplaint: chiefComplaint || null,
        comorbidities: comorbidities || null,
        pastTreatmentHistory: pastTreatmentHistory || null,
        provisionalDiagnosis: provisionalDiagnosis || null,
        medications: medications || null,
        investigationsAdvised: investigationsAdvised || null,
        therapyAdvised: therapyAdvised || null,
        nextFollowUp: nextFollowUp || null,
        expiryDate: expiryDateResult2.value
      });
      await storage.deductFromWallet(doc2.userId, RX_FEE_PAISE2, `Prescription created${patientLabel2}`);
      res.status(201).json(rx);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/referred-patients/:userId/documents", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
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
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/case-reports", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const allApproved = await storage.getPatientCaseReportsByUserId(userId);
      const privatePatient = await storage.getPatientProfileByUserId(userId);
      const ownReports = privatePatient ? await storage.getCaseReports(privatePatient.id, doctorId) : [];
      const ownIds = new Set(ownReports.map((r) => r.id));
      const othersApproved = allApproved.filter((r) => !ownIds.has(r.id));
      const merged = [
        ...ownReports,
        ...othersApproved
      ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      res.json(merged);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/referred-patients/:userId/case-reports", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatient = await storage.getPatientProfileByUserId(userId);
      if (!privatePatient) return res.status(404).json({ error: "Private patient record not found for this user" });
      const {
        title,
        reportDate,
        status,
        chiefComplaint,
        diagnosis,
        treatmentPlan,
        observations,
        followUpDate,
        behavioralObservations,
        riskScreening,
        clinicalImpression,
        psychotherapyPlan,
        assessmentScores
      } = req.body;
      if (!reportDate?.trim()) return res.status(400).json({ error: "Report date is required" });
      const report = await storage.createCaseReport({
        privatePatientId: privatePatient.id,
        doctorId,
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
        psychotherapyPlan: psychotherapyPlan || null
      });
      res.status(201).json(report);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.patch("/api/expert/referred-patients/:userId/case-reports/:reportId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const reportId = parseInt(req.params.reportId, 10);
      if (isNaN(reportId)) return res.status(400).json({ error: "Invalid reportId" });
      const {
        title,
        reportDate,
        status,
        chiefComplaint,
        diagnosis,
        treatmentPlan,
        observations,
        followUpDate,
        behavioralObservations,
        riskScreening,
        clinicalImpression,
        psychotherapyPlan,
        assessmentScores
      } = req.body;
      const report = await storage.updateCaseReport(reportId, doctorId, {
        ...title !== void 0 && { title: (title || "").trim() || "Report" },
        ...reportDate !== void 0 && { reportDate: reportDate.trim() },
        ...status !== void 0 && { status },
        ...chiefComplaint !== void 0 && { chiefComplaint: chiefComplaint?.trim() || null },
        ...diagnosis !== void 0 && { diagnosis: diagnosis?.trim() || null },
        ...treatmentPlan !== void 0 && { treatmentPlan: treatmentPlan?.trim() || null },
        ...observations !== void 0 && { observations: observations?.trim() || null },
        ...followUpDate !== void 0 && { followUpDate: followUpDate?.trim() || null },
        ...assessmentScores !== void 0 && { assessmentScores },
        ...behavioralObservations !== void 0 && { behavioralObservations },
        ...riskScreening !== void 0 && { riskScreening },
        ...clinicalImpression !== void 0 && { clinicalImpression },
        ...psychotherapyPlan !== void 0 && { psychotherapyPlan }
      });
      if (!report) return res.status(404).json({ error: "Report not found" });
      res.json(report);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/referred-patients/:userId/packages", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { userId } = req.params;
      const [referral] = await db.select().from(patientReferrals).where(and3(eq3(patientReferrals.patientUserId, userId), eq3(patientReferrals.doctorId, doctorId), eq3(patientReferrals.status, "active")));
      if (!referral) return res.status(403).json({ error: "No active referral for this patient" });
      const privatePatients = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq3(expertPrivatePatients.linkedUserId, userId));
      if (!privatePatients.length) return res.json([]);
      const ids = privatePatients.map((p) => p.id);
      const assignments = await db.execute(drizzleSql`
        SELECT ppa.id, ppa.package_id, ppa.created_at, ap.name, ap.description, ap.is_active
        FROM patient_package_assignments ppa
        JOIN admin_packages ap ON ap.id = ppa.package_id
        WHERE ppa.patient_id = ANY(ARRAY[${drizzleSql.join(ids.map((id) => drizzleSql`${id}`), drizzleSql`, `)}]::int[])
        ORDER BY ppa.created_at DESC
      `);
      const result = await Promise.all(assignments.rows.map(async (a) => {
        const phases = await db.execute(drizzleSql`
          SELECT ph.id, ph.name, ph.description, ph.price, ph.is_active, ph.sort_order,
                 COALESCE(ps.is_active, true) as patient_is_active, COALESCE(ps.is_locked, false) as patient_is_locked
          FROM admin_package_phases ph
          LEFT JOIN patient_package_phase_settings ps ON ps.phase_id = ph.id AND ps.assignment_id = ${a.id}
          WHERE ph.package_id = ${a.package_id}
          ORDER BY ph.sort_order
        `);
        return { id: a.id, packageId: a.package_id, packageName: a.name, packageDescription: a.description, packageIsActive: a.is_active, createdAt: a.created_at, phases: phases.rows };
      }));
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/wallet", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const wallet = await storage.getOrCreateWallet(doc.userId);
      const transactions = await storage.getTransactions(doc.userId);
      res.json({ balance: wallet.balance, transactions });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/payment/create-order", expertAuth, async (req, res) => {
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
          body: JSON.stringify({ amount, currency: "INR", receipt: "rcpt_exp_" + Date.now() })
        });
        const order = await rzpRes.json();
        if (!order.id) return res.status(502).json({ error: order?.error?.description || "Razorpay order creation failed" });
        return res.json({ orderId: order.id, amount, currency: "INR", keyId: rzpKey, mock: false });
      }
      res.json({ orderId: "mock_order_" + Date.now().toString(36), amount, currency: "INR", keyId: null, mock: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/wallet/topup", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const userId = doc.userId;
      const { orderId, paymentId, signature, amount: clientAmount } = req.body;
      if (!clientAmount || clientAmount < 1) return res.status(400).json({ error: "Invalid amount" });
      const rzpKeyId = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      let verifiedAmount = clientAmount;
      if (rzpSecret && rzpKeyId) {
        if (!orderId || !paymentId || !signature) return res.status(400).json({ error: "Missing Razorpay credentials" });
        const { createHmac: _hmac } = await import("crypto");
        const expected = _hmac("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
        if (expected !== signature) return res.status(400).json({ error: "Razorpay signature verification failed" });
        const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
        const rzpPayment = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
          headers: { Authorization: `Basic ${auth}` }
        });
        const payData = await rzpPayment.json();
        if (!payData.id || payData.status !== "captured") return res.status(400).json({ error: "Payment not captured by Razorpay" });
        if (payData.order_id !== orderId) return res.status(400).json({ error: "Payment does not belong to this order" });
        verifiedAmount = payData.amount;
      } else {
        if (orderId && !String(orderId).startsWith("mock_order_")) return res.status(400).json({ error: "Invalid order ID for demo mode" });
      }
      if (paymentId) {
        const existing = await storage.getWalletTransactionByPaymentId(paymentId);
        if (existing) {
          const wallet2 = await storage.getOrCreateWallet(userId);
          return res.json({ success: true, balance: wallet2.balance, transaction: existing, verifiedAmount, replay: true });
        }
      }
      const walletTx = await db.transaction(async (tx2) => {
        const t = await storage.addToWallet(userId, verifiedAmount, "Wallet top-up", { razorpayOrderId: orderId, razorpayPaymentId: paymentId }, tx2);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `expert-topup-${Date.now()}`), {
          userId,
          type: "topup",
          amount: verifiedAmount,
          description: "Wallet top-up",
          status: "completed",
          balanceAfter: t.newBalance
        }, tx2);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, balance: wallet.balance, transaction: walletTx, verifiedAmount });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/invoices", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const invoiceList = await storage.getInvoicesByUser(doc.userId);
      res.json(invoiceList);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/forgot-password", async (req, res) => {
    try {
      const { email } = req.body || {};
      if (!email || typeof email !== "string") {
        return res.status(400).json({ error: "Email is required" });
      }
      const normalized = email.trim().toLowerCase();
      const doc = await storage.getDoctorByEmail(normalized);
      const genericResponse = {
        message: "If an expert account exists for that email, a password reset link has been sent."
      };
      if (!doc || !doc.email || isSyntheticDoctorEmail(doc.email)) {
        return res.json(genericResponse);
      }
      const rawToken = randomBytes(32).toString("base64url");
      const hashedToken = createHash2("sha256").update(rawToken).digest("hex");
      const expiry = new Date(
        Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1e3
      );
      await storage.storeDoctorPasswordResetToken(doc.email, hashedToken, expiry);
      const resetUrl = `${getAppBaseUrl()}/reset-password?token=${rawToken}&type=expert`;
      const result = await notifyPasswordReset({
        to: doc.email,
        fullName: doc.name,
        resetUrl,
        expiresInMinutes: PASSWORD_RESET_TTL_MINUTES
      });
      if (!result.ok && !result.skipped) {
        console.error(
          `[auth] expert password reset email failed for ${doc.email}: ${result.error}`
        );
      }
      res.json(genericResponse);
    } catch (error) {
      console.error("[auth] expert forgot-password error:", error);
      res.status(500).json({ error: error.message || "Failed to send reset email" });
    }
  });
  app2.post("/api/expert/reset-password", async (req, res) => {
    try {
      const { token, newPassword } = req.body || {};
      if (!newPassword || typeof newPassword !== "string") {
        return res.status(400).json({ error: "New password is required" });
      }
      if (newPassword.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters" });
      }
      if (!token || typeof token !== "string") {
        return res.status(400).json({ error: "A reset token is required" });
      }
      const hashedToken = createHash2("sha256").update(token).digest("hex");
      const owner = await storage.getDoctorByPasswordResetToken(hashedToken);
      if (!owner || !owner.passwordResetExpiry || /* @__PURE__ */ new Date() > owner.passwordResetExpiry) {
        return res.status(400).json({ error: "This reset link is invalid or has expired" });
      }
      const updated = await db.transaction(async (tx2) => {
        const result = await storage.resetDoctorPasswordByToken(hashedToken, newPassword, tx2);
        if (result) {
          await enqueueEvent("doctor.password_changed", "doctor", String(result.id), {
            id: result.id,
            passwordHash: result._newHash,
            changedAt: (/* @__PURE__ */ new Date()).toISOString(),
            method: "password-reset",
            hashAlgorithm: "sha256-salted"
          }, tx2);
        }
        return result;
      });
      if (!updated) {
        return res.status(400).json({ error: "This reset link is invalid or has expired" });
      }
      return res.json({ message: "Password reset successfully" });
    } catch (error) {
      console.error("[auth] expert reset-password error:", error);
      res.status(500).json({ error: error.message || "Failed to reset password" });
    }
  });
  const PASSWORD_RESET_TTL_MINUTES = 30;
  app2.post("/api/auth/forgot-password", async (req, res) => {
    try {
      const { email } = req.body || {};
      if (!email || typeof email !== "string") {
        return res.status(400).json({ error: "Email is required" });
      }
      const normalized = email.trim().toLowerCase();
      const genericResponse = {
        message: "If an account exists for that email, a password reset link has been sent."
      };
      const user = await storage.getUserByEmail(normalized);
      if (user) {
        const rawToken = randomBytes(32).toString("base64url");
        const hashedToken = createHash2("sha256").update(rawToken).digest("hex");
        const expiry = new Date(
          Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1e3
        );
        await storage.storePasswordResetToken(user.email, hashedToken, expiry);
        const resetUrl = `${getAppBaseUrl()}/reset-password?token=${rawToken}`;
        const result = await notifyPasswordReset({
          to: user.email,
          fullName: user.fullName,
          resetUrl,
          expiresInMinutes: PASSWORD_RESET_TTL_MINUTES
        });
        if (!result.ok && !result.skipped) {
          console.error(
            `[auth] password reset email failed for ${user.email}: ${result.error}`
          );
        }
        return res.json(genericResponse);
      }
      const doc = await storage.getDoctorByEmail(normalized);
      if (doc && doc.email && !isSyntheticDoctorEmail(doc.email)) {
        const rawToken = randomBytes(32).toString("base64url");
        const hashedToken = createHash2("sha256").update(rawToken).digest("hex");
        const expiry = new Date(
          Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1e3
        );
        await storage.storeDoctorPasswordResetToken(doc.email, hashedToken, expiry);
        const resetUrl = `${getAppBaseUrl()}/reset-password?token=${rawToken}&type=expert`;
        const result = await notifyPasswordReset({
          to: doc.email,
          fullName: doc.name,
          resetUrl,
          expiresInMinutes: PASSWORD_RESET_TTL_MINUTES
        });
        if (!result.ok && !result.skipped) {
          console.error(
            `[auth] expert password reset email failed for ${doc.email}: ${result.error}`
          );
        }
        return res.json(genericResponse);
      }
      return res.json(genericResponse);
    } catch (error) {
      console.error("[auth] forgot-password error:", error);
      res.status(500).json({ error: error.message || "Failed to send reset email" });
    }
  });
  app2.post("/api/auth/reset-password", async (req, res) => {
    try {
      const { token, newPassword, email, code } = req.body || {};
      if (!newPassword || typeof newPassword !== "string") {
        return res.status(400).json({ error: "New password is required" });
      }
      if (newPassword.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters" });
      }
      if (token && typeof token === "string") {
        const hashedToken = createHash2("sha256").update(token).digest("hex");
        const owner = await storage.getUserByPasswordResetToken(hashedToken);
        if (!owner || !owner.passwordResetExpiry || /* @__PURE__ */ new Date() > owner.passwordResetExpiry) {
          return res.status(400).json({ error: "This reset link is invalid or has expired" });
        }
        const updated = await db.transaction(async (tx2) => {
          const result = await storage.resetPasswordByToken(hashedToken, newPassword, tx2);
          if (result) {
            await enqueueEvent("user.password_changed", "user", String(result.id), {
              id: result.id,
              passwordHash: result.password,
              changedAt: (/* @__PURE__ */ new Date()).toISOString(),
              method: "password-reset",
              hashAlgorithm: "sha256-salted"
            }, tx2);
          }
          return result;
        });
        if (!updated) {
          return res.status(400).json({ error: "This reset link is invalid or has expired" });
        }
        return res.json({ message: "Password reset successfully" });
      }
      if (email && code) {
        const hashedCode = createHash2("sha256").update(String(code)).digest("hex");
        const valid = await storage.validatePasswordResetToken(
          String(email).trim().toLowerCase(),
          hashedCode
        );
        if (!valid) {
          return res.status(400).json({ error: "Invalid or expired reset code" });
        }
        await db.transaction(async (tx2) => {
          const resetResult = await storage.resetPassword(String(email).trim().toLowerCase(), newPassword, tx2);
          if (resetResult) {
            await enqueueEvent("user.password_changed", "user", String(resetResult.id), {
              id: resetResult.id,
              passwordHash: resetResult.hash,
              changedAt: (/* @__PURE__ */ new Date()).toISOString(),
              method: "password-reset-legacy",
              hashAlgorithm: "sha256-salted"
            }, tx2);
          }
        });
        return res.json({ message: "Password reset successfully" });
      }
      return res.status(400).json({ error: "A reset token (or email + code) is required" });
    } catch (error) {
      console.error("[auth] reset-password error:", error);
      res.status(500).json({ error: error.message || "Failed to reset password" });
    }
  });
  app2.get("/api/users/:id", userAuth, async (req, res) => {
    try {
      const requesterId = req.userId;
      if (requesterId !== req.params.id) {
        return res.status(403).json({ error: "Forbidden: you can only access your own profile" });
      }
      const user = await storage.getUserById(req.params.id);
      if (!user) return res.status(404).json({ error: "User not found" });
      const { password: _, ...safeUser } = user;
      res.json(safeUser);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/users/:id", userAuth, async (req, res) => {
    try {
      const requesterId = req.userId;
      if (requesterId !== req.params.id) {
        return res.status(403).json({ error: "Forbidden: you can only update your own profile" });
      }
      const { id: _id, password: _pw, passwordResetToken: _t, passwordResetExpiry: _e, ...safeUpdates } = req.body || {};
      const user = await db.transaction(async (tx2) => {
        const u = await storage.updateUser(req.params.id, safeUpdates, tx2);
        await enqueueEvent("user.updated", "user", String(u.id), {
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          phone: u.phone ?? null,
          age: u.age ?? null,
          city: u.city ?? null,
          zipCode: u.zipCode ?? null,
          bio: u.bio ?? null,
          profileImage: u.profileImage ?? null
        }, tx2);
        return u;
      });
      const { password: _, ...safeUser } = user;
      res.json(safeUser);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/users/me/push-token", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const { token, platform } = req.body || {};
      if (typeof token !== "string" || token.length < 5) {
        return res.status(400).json({ error: "Invalid push token" });
      }
      if (!/^Expo(nent)?PushToken\[[^\]]+\]$/.test(token)) {
        return res.status(400).json({ error: "Token does not look like an Expo push token" });
      }
      const platformVal = typeof platform === "string" && platform.length <= 32 ? platform : null;
      await storage.upsertUserPushToken(userId, token, platformVal);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/users/me/push-token", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const tokenFromBody = (req.body || {}).token;
      const tokenFromQuery = req.query?.token;
      const token = typeof tokenFromBody === "string" ? tokenFromBody : typeof tokenFromQuery === "string" ? tokenFromQuery : "";
      if (!token) return res.status(400).json({ error: "Token is required" });
      const deleted = await storage.deleteUserPushTokenForUser(userId, token);
      if (!deleted) {
        console.log(
          `[push] DELETE token: no row deleted for user ${userId} \u2014 token unknown or owned by another user`
        );
      }
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/me/push-token", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { token, platform } = req.body || {};
      if (typeof token !== "string" || token.length < 5) {
        return res.status(400).json({ error: "Invalid push token" });
      }
      if (!/^Expo(nent)?PushToken\[[^\]]+\]$/.test(token)) {
        return res.status(400).json({ error: "Token does not look like an Expo push token" });
      }
      const doctor = await storage.getDoctorById(doctorId);
      if (!doctor?.userId) {
        return res.status(422).json({ error: "Expert account not linked to a user profile; push not available" });
      }
      const platformVal = typeof platform === "string" && platform.length <= 32 ? platform : null;
      await storage.upsertUserPushToken(doctor.userId, token, platformVal);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/expert/me/push-token", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const tokenFromBody = (req.body || {}).token;
      const tokenFromQuery = req.query?.token;
      const token = typeof tokenFromBody === "string" ? tokenFromBody : typeof tokenFromQuery === "string" ? tokenFromQuery : "";
      if (!token) return res.status(400).json({ error: "Token is required" });
      const doctor = await storage.getDoctorById(doctorId);
      if (doctor?.userId) {
        await storage.deleteUserPushTokenForUser(doctor.userId, token);
      }
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/mood", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const entry = await storage.createMoodEntry({ ...req.body, userId });
      res.status(201).json(entry);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/mood/:userId", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const { startDate, endDate } = req.query;
      const entries = await storage.getMoodEntries(
        tokenUserId,
        startDate ? new Date(startDate) : void 0,
        endDate ? new Date(endDate) : void 0
      );
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/mood/:id", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      const moodId = parseInt(req.params.id);
      const owner = await storage.getMoodEntryOwner(moodId);
      if (!owner) return res.status(404).json({ error: "Not found" });
      if (owner !== tokenUserId) return res.status(403).json({ error: "Forbidden" });
      await storage.deleteMoodEntry(moodId);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/journal", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const entry = await storage.createJournalEntry({ ...req.body, userId });
      res.status(201).json(entry);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/journal/:userId", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const entries = await storage.getJournalEntries(tokenUserId);
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/journal/:id", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      const journalId = parseInt(req.params.id);
      const owner = await storage.getJournalEntryOwner(journalId);
      if (!owner) return res.status(404).json({ error: "Not found" });
      if (owner !== tokenUserId) return res.status(403).json({ error: "Forbidden" });
      const { userId: _ignored, ...safeBody } = req.body || {};
      const entry = await storage.updateJournalEntry(journalId, safeBody);
      res.json(entry);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/journal/:id", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      const journalId = parseInt(req.params.id);
      const owner = await storage.getJournalEntryOwner(journalId);
      if (!owner) return res.status(404).json({ error: "Not found" });
      if (owner !== tokenUserId) return res.status(403).json({ error: "Forbidden" });
      await storage.deleteJournalEntry(journalId);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/music", async (req, res) => {
    try {
      const { category } = req.query;
      const tracks = await storage.getMusicTracks(category);
      res.json(tracks);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/music/:id/play", async (req, res) => {
    try {
      await storage.incrementPlayCount(parseInt(req.params.id));
      res.status(200).json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/favorites/toggle", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const { trackId } = req.body;
      const isFav = await storage.toggleFavorite(userId, trackId);
      res.json({ isFavorite: isFav });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/favorites/:userId", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const favIds = await storage.getFavorites(tokenUserId);
      res.json(favIds);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/assessments", async (_req, res) => {
    try {
      const templates = await storage.getActiveAssessmentTemplates();
      const parsed = templates.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        questions: JSON.parse(t.questions),
        scoringRules: JSON.parse(t.scoringRules)
      }));
      res.json(parsed);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/assessment", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const sub = await storage.createAssessment({ ...req.body, userId });
      res.status(201).json(sub);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/assessment/:userId", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      if (req.params.userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const subs = await storage.getAssessments(tokenUserId);
      res.json(subs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/assessment/wellness-email", userAuth, async (req, res) => {
    try {
      const { to, name, overallPct, overallLabel, overallEmoji, advice, categoryResults } = req.body;
      if (!to) return res.status(400).json({ error: "Email address required" });
      const content = buildWellnessEmailContent({ name, overallPct, overallLabel, overallEmoji, advice, categoryResults });
      await sendMail({ to, subject: content.subject, html: content.html, text: content.text, suppressAdminBcc: false });
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/login", async (req, res) => {
    try {
      const { username, password } = req.body;
      const valid = await storage.validateAdmin(username, password);
      if (!valid) return res.status(401).json({ error: "Invalid credentials" });
      const token = generateAdminToken(username);
      adminTokens.add(token);
      res.json({ token });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post(
    "/api/admin/forgot-password",
    async (req, res) => {
      try {
        const { email } = req.body || {};
        if (!email || typeof email !== "string") {
          return res.status(400).json({ error: "Email is required" });
        }
        const normalized = email.trim().toLowerCase();
        const admin = await storage.getAdminUserByEmail(normalized);
        const genericResponse = {
          message: "If an admin account exists for that email, a password reset link has been sent."
        };
        if (!admin || !admin.email) {
          return res.json(genericResponse);
        }
        const rawToken = randomBytes(32).toString("base64url");
        const hashedToken = createHash2("sha256").update(rawToken).digest("hex");
        const expiry = new Date(
          Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1e3
        );
        await storage.storeAdminPasswordResetToken(
          admin.email,
          hashedToken,
          expiry
        );
        const resetUrl = `${getAppBaseUrl()}/admin?reset_token=${rawToken}`;
        const result = await notifyPasswordReset({
          to: admin.email,
          fullName: admin.username,
          resetUrl,
          expiresInMinutes: PASSWORD_RESET_TTL_MINUTES
        });
        if (!result.ok && !result.skipped) {
          console.error(
            `[auth] admin password reset email failed for ${admin.email}: ${result.error}`
          );
        }
        res.json(genericResponse);
      } catch (error) {
        console.error("[auth] admin forgot-password error:", error);
        res.status(500).json({ error: error.message || "Failed to send reset email" });
      }
    }
  );
  app2.post(
    "/api/admin/reset-password",
    async (req, res) => {
      try {
        const { token, newPassword } = req.body || {};
        if (!newPassword || typeof newPassword !== "string") {
          return res.status(400).json({ error: "New password is required" });
        }
        if (newPassword.length < 6) {
          return res.status(400).json({ error: "Password must be at least 6 characters" });
        }
        if (!token || typeof token !== "string") {
          return res.status(400).json({ error: "A reset token is required" });
        }
        const hashedToken = createHash2("sha256").update(token).digest("hex");
        const owner = await storage.getAdminByPasswordResetToken(hashedToken);
        if (!owner || !owner.passwordResetExpiry || /* @__PURE__ */ new Date() > owner.passwordResetExpiry) {
          return res.status(400).json({ error: "This reset link is invalid or has expired" });
        }
        const updated = await storage.resetAdminPasswordByToken(
          hashedToken,
          newPassword
        );
        if (!updated) {
          return res.status(400).json({ error: "This reset link is invalid or has expired" });
        }
        adminTokens.clear();
        return res.json({ message: "Password reset successfully" });
      } catch (error) {
        console.error("[auth] admin reset-password error:", error);
        res.status(500).json({ error: error.message || "Failed to reset password" });
      }
    }
  );
  const adminAuth = (req, res, next) => {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token || !adminTokens.has(token) && !verifyAdminToken(token)) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    next();
  };
  app2.get("/api/admin/google-meet-setup/redirect-uri", (_req, res) => {
    const proto = _req.headers["x-forwarded-proto"] || _req.protocol;
    const host = _req.get("host") || "";
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI || `${proto}://${host}/api/admin/google-meet-setup/callback`;
    return res.send(`<!DOCTYPE html><html><head><title>Redirect URI</title>
      <style>body{font-family:sans-serif;max-width:640px;margin:60px auto;padding:0 20px}
      code{background:#f5f5f5;padding:8px 14px;border-radius:6px;font-size:15px;display:block;word-break:break-all;margin:16px 0;border:1px solid #ddd}
      button{padding:8px 18px;background:#1a73e8;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px}</style></head>
      <body><h2>Google OAuth \u2014 Redirect URI</h2>
      <p>Add <strong>exactly</strong> this URI to your Google Cloud Console OAuth client under <em>Authorised redirect URIs</em>:</p>
      <code id="u">${redirectUri}</code>
      <button onclick="navigator.clipboard.writeText(document.getElementById('u').innerText).then(()=>this.innerText='Copied!')">Copy</button>
      </body></html>`);
  });
  app2.get("/api/admin/google-meet-setup", (req, res) => {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    if (!clientId) {
      return res.status(400).send(`
        <h2 style="font-family:sans-serif">Missing GOOGLE_OAUTH_CLIENT_ID</h2>
        <p style="font-family:sans-serif">Please add <strong>GOOGLE_OAUTH_CLIENT_ID</strong> and
        <strong>GOOGLE_OAUTH_CLIENT_SECRET</strong> as Replit Secrets first, then revisit this page.</p>
      `);
    }
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const host = req.get("host") || "";
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI || `${proto}://${host}/api/admin/google-meet-setup/callback`;
    if (req.query.go === "1") {
      const state = Date.now().toString(36);
      try {
        const authUrl = buildGoogleOAuthUrl(redirectUri, state);
        return res.redirect(authUrl);
      } catch (err) {
        return res.status(500).send(`<p style="font-family:sans-serif">Error: ${err.message}</p>`);
      }
    }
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
      <h2>Google Meet \u2014 One-Time Setup</h2>
      <p style="color:#666">Before authorising, make sure this exact URI is saved in your Google Cloud Console OAuth client.</p>

      <div class="step">
        <h3>Step 1 \u2014 Add this URI to Google Cloud Console</h3>
        <p style="font-size:13px;color:#555">Go to <a href="https://console.cloud.google.com/apis/credentials" target="_blank">console.cloud.google.com/apis/credentials</a> \u2192 click your OAuth 2.0 client \u2192 <b>Authorised redirect URIs</b> \u2192 Add URI \u2192 paste this exactly:</p>
        <div class="uri-box" id="uri">${redirectUri}</div>
        <button class="copy-btn" onclick="navigator.clipboard.writeText('${redirectUri}').then(()=>this.innerText='Copied \u2713')">Copy URI</button>
        <div class="warn">\u26A0\uFE0F After saving in Google Cloud Console, wait <b>2\u20135 minutes</b> before clicking the button below.</div>
      </div>

      <div class="step">
        <h3>Step 2 \u2014 Authorise</h3>
        <p style="font-size:13px;color:#555">Once the URI is saved and the wait is done, click below:</p>
        <a class="go-btn" href="/api/admin/google-meet-setup?go=1">Authorise with Google \u2192</a>
      </div>
      </body></html>`);
  });
  app2.get("/api/admin/google-meet-setup/callback", async (req, res) => {
    const { code, error } = req.query;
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
      const proto = req.headers["x-forwarded-proto"] || req.protocol;
      const host = req.get("host") || "";
      const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI || `${proto}://${host}/api/admin/google-meet-setup/callback`;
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
        <h2>\u2705 Google authorisation successful!</h2>
        <p>Copy the refresh token below and save it as a Replit Secret:</p>
        <div class="box">
          <div class="step">1. Go to your <b>Replit project \u2192 Secrets</b></div>
          <div class="step">2. Add a new secret:<br>
            &nbsp;&nbsp;\u2022 Name: <code>GOOGLE_OAUTH_REFRESH_TOKEN</code><br>
            &nbsp;&nbsp;\u2022 Value: <code>${tokens.refresh_token}</code>
          </div>
          <div class="step">3. Restart the backend server</div>
          <div class="step">4. Google Meet links will now be generated for every online appointment \u2705</div>
        </div>
        ${alreadyConfigured ? `<p style="color:#888;font-size:13px">Note: Google credentials are already configured \u2014 this will update them.</p>` : ""}
        </body></html>
      `);
    } catch (err) {
      return res.status(500).send(`
        <h2 style="font-family:sans-serif;color:#c0392b">Token exchange failed</h2>
        <pre style="background:#fef;padding:16px;border-radius:6px">${err.message}</pre>
        <p style="font-family:sans-serif">Make sure you added the redirect URI
        <code>${req.headers["x-forwarded-proto"] || req.protocol}://${req.get("host")}/api/admin/google-meet-setup/callback</code>
        to your OAuth client's Authorised redirect URIs in Google Cloud Console.</p>
      `);
    }
  });
  app2.post("/api/admin/appointments/:id/regenerate-meet-link", adminAuth, async (req, res) => {
    const apptId = parseInt(req.params.id, 10);
    if (isNaN(apptId)) return res.status(400).json({ error: "Invalid id" });
    const appt = await storage.getAppointmentById(apptId);
    if (!appt) return res.status(404).json({ error: "Appointment not found" });
    try {
      const link = await tryCreateMeetLink(appt.appointmentDate, appt.appointmentTime);
      await storage.updateAppointment(apptId, { meetingLink: link ?? void 0 });
      return res.json({ meetingLink: link });
    } catch (err) {
      return res.status(500).json({ error: err?.message ?? "Failed to generate meet link" });
    }
  });
  app2.get("/api/settings", (_req, res) => {
    res.json(appSettings);
  });
  app2.get("/api/builtin-assessment", (_req, res) => {
    res.json(builtinAssessmentOverride);
  });
  app2.get("/api/builtin-assessment/:id", (req, res) => {
    const override = builtinAssessmentOverrides[req.params.id];
    if (!override) return res.status(404).json({ error: "Not found" });
    res.json(override);
  });
  app2.put("/api/admin/builtin-assessment", adminAuth, (req, res) => {
    const { title, questions, description, scoringRules } = req.body;
    if (typeof title === "string") builtinAssessmentOverride.title = title;
    if (Array.isArray(questions)) builtinAssessmentOverride.questions = questions;
    if (typeof description === "string") builtinAssessmentOverride.description = description;
    if (Array.isArray(scoringRules)) builtinAssessmentOverride.scoringRules = scoringRules;
    res.json(builtinAssessmentOverride);
  });
  app2.put("/api/admin/builtin-assessment/:id", adminAuth, (req, res) => {
    const override = builtinAssessmentOverrides[req.params.id];
    if (!override) return res.status(404).json({ error: "Not found" });
    const { title, questions, description, scoringRules } = req.body;
    if (typeof title === "string") override.title = title;
    if (Array.isArray(questions)) override.questions = questions;
    if (typeof description === "string") override.description = description;
    if (Array.isArray(scoringRules)) override.scoringRules = scoringRules;
    res.json(override);
  });
  app2.put("/api/admin/settings", adminAuth, (req, res) => {
    const { bookingWhatsApp } = req.body;
    if (bookingWhatsApp) {
      appSettings.bookingWhatsApp = String(bookingWhatsApp).replace(/\D/g, "");
    }
    res.json(appSettings);
  });
  app2.post("/api/admin/upload", adminAuth, upload.single("file"), (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const base64 = req.file.buffer.toString("base64");
    const url = `data:${req.file.mimetype};base64,${base64}`;
    res.json({ url });
  });
  app2.post("/api/admin/email/test", adminAuth, async (req, res) => {
    try {
      const { to, template } = req.body || {};
      if (!to || !template) return res.status(400).json({ error: "to and template are required" });
      if (typeof to !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 254) {
        return res.status(400).json({ error: "to must be a single valid email address" });
      }
      const samplePatient = "Aanya Sharma";
      const sampleExpert = "Dr. Sarah Patel";
      const baseBooking = {
        kind: "expert",
        bookingId: 9999,
        patientName: samplePatient,
        patientEmail: to,
        patientPhone: "+91 98765 43210",
        expertName: sampleExpert,
        expertEmail: "expert@example.com",
        itemName: "Psychiatrist Consultation",
        appointmentDate: new Date(Date.now() + 24 * 3600 * 1e3).toISOString().slice(0, 10),
        appointmentTime: "10:00 AM",
        mode: "Video Call",
        notes: "Sample notes from the patient.",
        paymentMethod: "wallet",
        amount: 2e3,
        discount: 200,
        finalAmount: 1800,
        transactionId: "test_tx_123"
      };
      let rendered;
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
            patientName: samplePatient,
            patientEmail: to,
            amount: 1e3,
            newBalance: 2500,
            transactionId: "pay_test123",
            orderId: "order_test123",
            paymentMethod: "razorpay"
          });
          break;
        case "wallet-admin":
          rendered = walletRechargeAdmin({
            patientName: samplePatient,
            patientEmail: to,
            amount: 1e3,
            newBalance: 2500,
            transactionId: "pay_test123",
            orderId: "order_test123",
            paymentMethod: "razorpay"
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
            expiresInMinutes: 30
          });
          break;
        default:
          return res.status(400).json({ error: `Unknown template "${template}"` });
      }
      const result = await sendMail({ to, subject: `[TEST] ${rendered.subject}`, html: rendered.html, text: rendered.text });
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  let dnsHealthCache = null;
  const DNS_HEALTH_TTL_MS = 5 * 60 * 1e3;
  app2.get("/api/admin/email/dns-health", adminAuth, async (req, res) => {
    try {
      const force = String(req.query.refresh || "") === "1";
      const now = Date.now();
      const smtpConfigured = !!(process.env.SMTP_HOST && process.env.SMTP_PORT && process.env.SMTP_USER && process.env.SMTP_PASS);
      const isProduction = process.env.NODE_ENV === "production";
      if (!force && dnsHealthCache && now - dnsHealthCache.at < DNS_HEALTH_TTL_MS) {
        return res.json({ ...dnsHealthCache.data, smtpConfigured, isProduction, cached: true });
      }
      const data = await buildDnsHealth();
      dnsHealthCache = { at: now, data };
      res.json({ ...data, smtpConfigured, isProduction, cached: false });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/storage/mode", adminAuth, (_req, res) => {
    const isProduction = process.env.NODE_ENV === "production";
    if (isCloudEnabled) {
      res.json({
        enabled: true,
        mode: "cloud",
        bucket: process.env.STORAGE_BUCKET ?? "",
        endpoint: process.env.STORAGE_ENDPOINT ?? "",
        isProduction
      });
    } else {
      res.json({ enabled: false, mode: "local", isProduction });
    }
  });
  app2.post("/api/admin/storage/health", adminAuth, async (_req, res) => {
    try {
      const result = await probeStorageHealth();
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/storage/stats", adminAuth, async (_req, res) => {
    try {
      const stats = await listStorageStats();
      res.json(stats);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/storage/purge-orphans", adminAuth, async (req, res) => {
    try {
      const dryRun = req.body?.dryRun !== false;
      if (dryRun) {
        const dbResult = await db.execute(drizzleSql`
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
        const referencedKeys = /* @__PURE__ */ new Set();
        for (const row of dbResult.rows) {
          const key = urlToStorageKey(row.url);
          if (key) referencedKeys.add(key);
        }
        const allObjects = await listAllStorageObjects();
        const orphans = allObjects.filter((obj) => !referencedKeys.has(obj.key));
        const totalBytes = orphans.reduce((sum, o) => sum + o.size, 0);
        return res.json({
          dryRun: true,
          orphanCount: orphans.length,
          totalBytes,
          orphans: orphans.map((o) => ({ key: o.key, size: o.size }))
        });
      }
      const result = await runOrphanPurge();
      res.json({
        dryRun: false,
        deletedCount: result.deletedCount,
        deletedBytes: result.deletedBytes,
        errors: result.errors
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });
  app2.get("/api/admin/storage/last-cleanup", adminAuth, async (_req, res) => {
    try {
      const ranAt = await getLastOrphanCleanupTimestamp();
      res.json({ ranAt });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });
  app2.get("/api/admin/storage/resecure-stats", adminAuth, async (_req, res) => {
    try {
      const stats = await getResecureStats();
      res.json(stats ?? null);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });
  app2.post("/api/admin/storage/migrate-preview", adminAuth, async (_req, res) => {
    try {
      const result = await previewMigration();
      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: msg });
    }
  });
  app2.post("/api/admin/storage/migrate-run", adminAuth, async (_req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    const send = (data) => {
      res.write(`data: ${JSON.stringify(data)}

`);
    };
    try {
      await runMigration((progress) => send(progress));
      send({ type: "done" });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      send({ type: "error", message: msg });
    } finally {
      res.end();
    }
  });
  app2.get("/api/admin/backups", adminAuth, async (_req, res) => {
    try {
      if (!isCloudEnabled) {
        return res.json({
          configured: false,
          retentionDays: BACKUP_RETENTION_DAYS,
          intervalHours: BACKUP_INTERVAL_HOURS,
          backups: [],
          lastBackup: null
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
          lastModified: b.lastModified.toISOString()
        })),
        lastBackup: lastBackup ? {
          key: lastBackup.key,
          filename: lastBackup.filename,
          size: lastBackup.size,
          lastModified: lastBackup.lastModified.toISOString()
        } : null
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/backups/run", adminAuth, async (_req, res) => {
    try {
      if (!isCloudEnabled) {
        return res.status(400).json({ error: "Cloud storage is not configured \u2014 backup requires S3 credentials" });
      }
      const result = await runBackup();
      return res.json(result);
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/backups/download", adminAuth, async (req, res) => {
    try {
      if (!isCloudEnabled) {
        return res.status(400).json({ error: "Cloud storage is not configured" });
      }
      const key = typeof req.query.key === "string" ? req.query.key : "";
      if (!key || !/^backups\/[\d-]+\/[\w.\-]+\.sql\.gz$/.test(key)) {
        return res.status(400).json({ error: "Invalid backup key" });
      }
      const url = await getBackupPresignedUrl(key);
      return res.json({ url });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/dashboard", adminAuth, async (_req, res) => {
    try {
      const stats = await storage.getDashboardStats();
      res.json(stats);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/dm/conversations", adminAuth, async (_req, res) => {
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
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/admin/dm/conversations/:id/messages", adminAuth, async (req, res) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid id" });
      const messages2 = await storage.getDmMessages(convId, 100);
      res.json(messages2);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/admin/users", adminAuth, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const allUsers = await storage.getAllUsers(limit != null ? { limit, offset } : void 0);
      const safeUsers = allUsers.map(({ password, ...u }) => u);
      const pushSet = await storage.getUserIdsWithPushTokens();
      res.json(safeUsers.map((u) => ({ ...u, hasPushToken: pushSet.has(u.id) })));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/users/:id", adminAuth, async (req, res) => {
    try {
      const targetId = req.params.id;
      const existing = await storage.getUserById(targetId).catch(() => null);
      const fileUrlsToDelete = [];
      const linkedPrivatePatients = await db.select({ id: expertPrivatePatients.id }).from(expertPrivatePatients).where(eq3(expertPrivatePatients.linkedUserId, targetId));
      if (linkedPrivatePatients.length > 0) {
        const privatePatientIds = linkedPrivatePatients.map((p) => p.id);
        const docs = await db.select({ fileUrl: patientDocuments.fileUrl }).from(patientDocuments).where(inArray3(patientDocuments.privatePatientId, privatePatientIds));
        for (const doc of docs) {
          if (doc.fileUrl) fileUrlsToDelete.push(doc.fileUrl);
        }
      }
      const hwSubs = await db.select({ fileUrl: homeworkSubmissions.fileUrl }).from(homeworkSubmissions).where(eq3(homeworkSubmissions.userId, targetId));
      for (const sub of hwSubs) {
        if (sub.fileUrl) fileUrlsToDelete.push(sub.fileUrl);
      }
      const hwAssignments = await db.select({ patientFileUrl: homeworkAssignments.patientFileUrl }).from(homeworkAssignments).where(eq3(homeworkAssignments.linkedUserId, targetId));
      for (const assignment of hwAssignments) {
        if (assignment.patientFileUrl) fileUrlsToDelete.push(assignment.patientFileUrl);
      }
      for (const fileUrl of fileUrlsToDelete) {
        const key = urlToStorageKey(fileUrl);
        if (key) {
          const result = await deleteObjectChecked(key);
          if (!result.ok) {
            console.error("[deleteUser] Could not delete file:", fileUrl, result.error);
          }
        }
      }
      await db.transaction(async (tx2) => {
        await enqueueEvent("user.deleted", "user", targetId, {
          id: targetId,
          email: existing?.email ?? null,
          deletedAt: (/* @__PURE__ */ new Date()).toISOString()
        }, tx2);
        await storage.deleteUser(targetId, tx2);
      });
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/moods", adminAuth, async (_req, res) => {
    try {
      const entries = await storage.getAllMoodEntries();
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/journals", adminAuth, async (_req, res) => {
    try {
      const entries = await storage.getAllJournalEntries();
      res.json(entries);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/music", adminAuth, async (_req, res) => {
    try {
      const tracks = await storage.getMusicTracks();
      res.json(tracks);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/music", adminAuth, async (req, res) => {
    try {
      const track = await storage.createMusicTrack(req.body);
      res.status(201).json(track);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/music/:id", adminAuth, async (req, res) => {
    try {
      const track = await storage.updateMusicTrack(parseInt(req.params.id), req.body);
      res.json(track);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/music/:id", adminAuth, async (req, res) => {
    try {
      await storage.deleteMusicTrack(parseInt(req.params.id));
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/assessments", adminAuth, async (_req, res) => {
    try {
      const subs = await storage.getAllAssessments();
      res.json(subs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/assessment-templates", adminAuth, async (_req, res) => {
    try {
      const templates = await storage.getAllAssessmentTemplates();
      res.json(templates);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/assessment-templates", adminAuth, async (req, res) => {
    try {
      const { name, description, questions, scoringRules } = req.body;
      if (!name || !description || !questions || !scoringRules) {
        return res.status(400).json({ error: "Name, description, questions, and scoring rules are required" });
      }
      const template = await storage.createAssessmentTemplate({
        name,
        description: description || "",
        questions: typeof questions === "string" ? questions : JSON.stringify(questions),
        scoringRules: typeof scoringRules === "string" ? scoringRules : JSON.stringify(scoringRules)
      });
      res.status(201).json(template);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/assessment-templates/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { name, description, questions, scoringRules, isActive } = req.body;
      const updateData = {};
      if (name !== void 0) updateData.name = name;
      if (description !== void 0) updateData.description = description;
      if (questions !== void 0) updateData.questions = typeof questions === "string" ? questions : JSON.stringify(questions);
      if (scoringRules !== void 0) updateData.scoringRules = typeof scoringRules === "string" ? scoringRules : JSON.stringify(scoringRules);
      if (isActive !== void 0) updateData.isActive = isActive;
      const template = await storage.updateAssessmentTemplate(id, updateData);
      res.json(template);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/assessment-templates/:id", adminAuth, async (req, res) => {
    try {
      await storage.deleteAssessmentTemplate(parseInt(req.params.id));
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/doctors", async (req, res) => {
    try {
      res.set("Cache-Control", "no-cache");
      const now = Date.now();
      if (!_doctorsCache || now - _doctorsCache.ts > DOCTORS_CACHE_TTL) {
        _doctorsCache = { data: await storage.getActiveDoctors(), ts: now };
      }
      let allDoctors = _doctorsCache.data;
      const { expertType, city, consultationMode, skill, specialty } = req.query;
      if (expertType) {
        allDoctors = allDoctors.filter((d) => d.expertType === String(expertType));
      }
      if (city) {
        allDoctors = allDoctors.filter((d) => d.city && d.city.toLowerCase().includes(String(city).toLowerCase()));
      }
      if (consultationMode) {
        allDoctors = allDoctors.filter((d) => {
          const modes = Array.isArray(d.consultationModes) ? d.consultationModes : [];
          return modes.includes(String(consultationMode));
        });
      }
      if (skill) {
        allDoctors = allDoctors.filter((d) => {
          const s = Array.isArray(d.skills) ? d.skills : [];
          return s.some((sk) => sk.toLowerCase().includes(String(skill).toLowerCase()));
        });
      }
      if (specialty) {
        allDoctors = allDoctors.filter((d) => {
          const sp = Array.isArray(d.specialties) ? d.specialties : [];
          return sp.some((s) => s.toLowerCase().includes(String(specialty).toLowerCase()));
        });
      }
      res.json(allDoctors);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/doctors/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const doc = await storage.getDoctorById(id);
      if (!doc || doc.status !== "active") return res.status(404).json({ error: "Doctor not found" });
      res.json(doc);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/doctors", adminAuth, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const docs = await storage.getAllDoctors(limit != null ? { limit, offset } : void 0);
      res.json(docs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/doctors", adminAuth, async (req, res) => {
    try {
      const { name, doctorId, expertType } = req.body;
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (!name || !doctorId || !expertType) {
        return res.status(400).json({ error: "Name, Doctor ID, and Expert Type are required" });
      }
      if (!email) {
        return res.status(400).json({ error: "Email is required so the expert can receive password-reset links" });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
      }
      const rawPassword = typeof req.body?.password === "string" ? req.body.password : "";
      if (!rawPassword) {
        return res.status(400).json({ error: "Password is required so the expert can sign in" });
      }
      if (rawPassword.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters" });
      }
      const data = { ...req.body, email, password: hashPassword(rawPassword) };
      if (typeof data.availability === "string") try {
        data.availability = JSON.parse(data.availability);
      } catch {
        data.availability = {};
      }
      if (typeof data.skills === "string") try {
        data.skills = JSON.parse(data.skills);
      } catch {
        data.skills = [];
      }
      if (typeof data.consultationModes === "string") try {
        data.consultationModes = JSON.parse(data.consultationModes);
      } catch {
        data.consultationModes = [];
      }
      if (typeof data.specialties === "string") try {
        data.specialties = JSON.parse(data.specialties);
      } catch {
        data.specialties = [];
      }
      if (typeof data.languages === "string") try {
        data.languages = JSON.parse(data.languages);
      } catch {
        data.languages = [];
      }
      if (typeof data.qualifications === "string") try {
        data.qualifications = JSON.parse(data.qualifications);
      } catch {
        data.qualifications = [];
      }
      const doc = await db.transaction(async (tx2) => {
        const d = await storage.createDoctor(data, tx2);
        await enqueueEvent("doctor.created", "doctor", String(d.id), {
          id: d.id,
          doctorId: d.doctorId,
          name: d.name,
          email: d.email,
          expertType: d.expertType,
          status: d.status ?? "active",
          photoUrl: d.photoUrl ?? null,
          area: d.area ?? null,
          city: d.city ?? null,
          pincode: d.pincode ?? null,
          experienceYears: d.experienceYears ?? 0,
          skills: d.skills ?? [],
          consultationModes: d.consultationModes ?? [],
          specialties: d.specialties ?? [],
          qualifications: d.qualifications ?? [],
          languages: d.languages ?? [],
          consultationFee: d.consultationFee ?? 0,
          availability: d.availability ?? {},
          createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : null
        }, tx2);
        if (d.userId) {
          await storage.addToWallet(String(d.userId), 1e5, "Welcome bonus \u2014 \u20B91,000 added on registration", {}, tx2);
        }
        return d;
      });
      res.status(201).json(doc);
      if (doc.email) {
        notifyWelcomeExpert({ name: doc.name, email: doc.email, password: rawPassword });
      }
    } catch (error) {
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
  app2.put("/api/admin/doctors/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });
      const data = { ...req.body };
      delete data.id;
      delete data.createdAt;
      if (typeof data.password === "string") {
        const trimmed = data.password;
        if (trimmed.length === 0) {
          delete data.password;
        } else if (trimmed.length < 6) {
          return res.status(400).json({ error: "Password must be at least 6 characters" });
        }
      } else if (data.password !== void 0) {
        return res.status(400).json({ error: "Password must be a string" });
      }
      if (data.email !== void 0) {
        const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
        if (!email) {
          return res.status(400).json({ error: "Email is required so the expert can receive password-reset links" });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return res.status(400).json({ error: "Please enter a valid email address" });
        }
        data.email = email;
      }
      if (typeof data.availability === "string") try {
        data.availability = JSON.parse(data.availability);
      } catch {
        data.availability = {};
      }
      if (typeof data.skills === "string") try {
        data.skills = JSON.parse(data.skills);
      } catch {
        data.skills = [];
      }
      if (typeof data.consultationModes === "string") try {
        data.consultationModes = JSON.parse(data.consultationModes);
      } catch {
        data.consultationModes = [];
      }
      if (typeof data.specialties === "string") try {
        data.specialties = JSON.parse(data.specialties);
      } catch {
        data.specialties = [];
      }
      if (typeof data.languages === "string") try {
        data.languages = JSON.parse(data.languages);
      } catch {
        data.languages = [];
      }
      if (typeof data.qualifications === "string") try {
        data.qualifications = JSON.parse(data.qualifications);
      } catch {
        data.qualifications = [];
      }
      const doc = await db.transaction(async (tx2) => {
        const d = await storage.updateDoctor(id, data, tx2);
        await enqueueEvent("doctor.updated", "doctor", String(id), {
          id: d.id,
          doctorId: d.doctorId,
          name: d.name,
          email: d.email,
          expertType: d.expertType,
          status: d.status ?? "active",
          photoUrl: d.photoUrl ?? null,
          area: d.area ?? null,
          city: d.city ?? null,
          pincode: d.pincode ?? null,
          experienceYears: d.experienceYears ?? 0,
          skills: d.skills ?? [],
          consultationModes: d.consultationModes ?? [],
          specialties: d.specialties ?? [],
          qualifications: d.qualifications ?? [],
          languages: d.languages ?? [],
          consultationFee: d.consultationFee ?? 0,
          availability: d.availability ?? {}
        }, tx2);
        return d;
      });
      res.json(doc);
    } catch (error) {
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
  app2.delete("/api/admin/doctors/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });
      const fileUrlsToClean = [existing.photoUrl, existing.stampUrl].filter(Boolean);
      for (const fileUrl of fileUrlsToClean) {
        const key = urlToStorageKey(fileUrl);
        if (key) {
          const result = await deleteObjectChecked(key);
          if (!result.ok) {
            console.error("[deleteDoctor] Could not delete file:", fileUrl, result.error);
          }
        }
      }
      await db.transaction(async (tx2) => {
        await storage.deleteDoctor(id, tx2);
        await enqueueEvent("doctor.deleted", "doctor", String(id), {
          id,
          doctorId: existing.doctorId,
          name: existing.name,
          email: existing.email ?? null,
          deletedAt: (/* @__PURE__ */ new Date()).toISOString()
        }, tx2);
      });
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.patch("/api/admin/doctors/:id/status", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const status = req.body?.status;
      if (status !== "active" && status !== "inactive") {
        return res.status(400).json({ error: "Status must be 'active' or 'inactive'" });
      }
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });
      const doc = await db.transaction(async (tx2) => {
        const d = await storage.setDoctorStatus(id, status, tx2);
        await enqueueEvent("doctor.status_changed", "doctor", String(id), {
          id,
          status
        }, tx2);
        return d;
      });
      res.json(doc);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/doctors/:id/duplicate", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid doctor ID" });
      const existing = await storage.getDoctorById(id);
      if (!existing) return res.status(404).json({ error: "Doctor not found" });
      const copy = await db.transaction(async (tx2) => {
        const d = await storage.duplicateDoctor(id, tx2);
        await enqueueEvent("doctor.created", "doctor", String(d.id), {
          id: d.id,
          doctorId: d.doctorId,
          name: d.name,
          email: d.email,
          expertType: d.expertType,
          status: d.status ?? "active",
          photoUrl: d.photoUrl ?? null,
          area: d.area ?? null,
          city: d.city ?? null,
          pincode: d.pincode ?? null,
          experienceYears: d.experienceYears ?? 0,
          skills: d.skills ?? [],
          consultationModes: d.consultationModes ?? [],
          specialties: d.specialties ?? [],
          qualifications: d.qualifications ?? [],
          languages: d.languages ?? [],
          consultationFee: d.consultationFee ?? 0,
          availability: d.availability ?? {},
          createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : null
        }, tx2);
        return d;
      });
      res.status(201).json(copy);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  function normalizeServicePayload(body) {
    const out = {};
    if (body.doctorId !== void 0) out.doctorId = parseInt(body.doctorId);
    if (body.name !== void 0) out.name = String(body.name).trim();
    if (body.description !== void 0) out.description = body.description ? String(body.description) : null;
    if (body.category !== void 0) out.category = body.category ? String(body.category) : null;
    if (body.durationMins !== void 0) out.durationMins = parseInt(body.durationMins) || 60;
    if (body.fee !== void 0) out.fee = parseInt(body.fee) || 0;
    if (body.consultationMode !== void 0) out.consultationMode = body.consultationMode ? String(body.consultationMode) : null;
    if (body.isActive !== void 0) out.isActive = !!body.isActive;
    return out;
  }
  app2.get("/api/admin/services", adminAuth, async (_req, res) => {
    try {
      res.json(await storage.getAllServices());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/services", adminAuth, async (req, res) => {
    try {
      const data = normalizeServicePayload(req.body);
      if (!data.doctorId || !data.name) return res.status(400).json({ error: "doctorId and name are required" });
      const row = await storage.createService(data);
      res.status(201).json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/services/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid service ID" });
      const data = normalizeServicePayload(req.body);
      delete data.id;
      delete data.createdAt;
      const row = await storage.updateService(id, data);
      if (!row) return res.status(404).json({ error: "Service not found" });
      res.json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/services/:id", adminAuth, async (req, res) => {
    try {
      await storage.deleteService(parseInt(req.params.id));
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  function normalizePackagePayload(body) {
    const out = {};
    if (body.doctorId !== void 0) out.doctorId = parseInt(body.doctorId);
    if (body.name !== void 0) out.name = String(body.name).trim();
    if (body.description !== void 0) out.description = body.description ? String(body.description) : null;
    if (body.sessions !== void 0) out.sessions = parseInt(body.sessions) || 4;
    if (body.validityDays !== void 0) out.validityDays = parseInt(body.validityDays) || 30;
    if (body.fee !== void 0) out.fee = parseInt(body.fee) || 0;
    if (body.originalFee !== void 0) {
      if (body.originalFee === null || body.originalFee === "") out.originalFee = null;
      else {
        const n = parseInt(body.originalFee);
        out.originalFee = isNaN(n) ? null : n;
      }
    }
    if (body.isActive !== void 0) out.isActive = !!body.isActive;
    return out;
  }
  app2.get("/api/admin/packages", adminAuth, async (_req, res) => {
    try {
      res.json(await storage.getAllPackages());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/packages", adminAuth, async (req, res) => {
    try {
      const data = normalizePackagePayload(req.body);
      if (!data.doctorId || !data.name) return res.status(400).json({ error: "doctorId and name are required" });
      const row = await storage.createPackage(data);
      res.status(201).json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/packages/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid package ID" });
      const data = normalizePackagePayload(req.body);
      delete data.id;
      delete data.createdAt;
      const row = await storage.updatePackage(id, data);
      if (!row) return res.status(404).json({ error: "Package not found" });
      res.json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/packages/:id", adminAuth, async (req, res) => {
    try {
      await storage.deletePackage(parseInt(req.params.id));
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  async function getAdminPackagesWithPhases() {
    const pkgs = await db.select().from(adminPackages).orderBy(desc3(adminPackages.createdAt));
    return Promise.all(pkgs.map(async (pkg) => {
      const phases = await db.select().from(adminPackagePhases).where(eq3(adminPackagePhases.packageId, pkg.id)).orderBy(adminPackagePhases.sortOrder);
      const phasesWithSessions = await Promise.all(phases.map(async (phase) => {
        const sessions = await db.select().from(adminPhaseSessionTypes).where(eq3(adminPhaseSessionTypes.phaseId, phase.id));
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
  app2.get("/api/admin/admin-packages", adminAuth, async (_req, res) => {
    try {
      res.json(await getAdminPackagesWithPhases());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/admin-packages", async (_req, res) => {
    try {
      const all = await getAdminPackagesWithPhases();
      res.json(all.filter((p) => p.isActive !== false));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/admin/admin-packages", adminAuth, async (req, res) => {
    try {
      const { name, description, visibility, expertIds } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Package name is required" });
      const vis = visibility === "specific" ? "specific" : "all";
      const [pkg] = await db.insert(adminPackages).values({ name: name.trim(), description: description?.trim() || null, visibility: vis }).returning();
      if (vis === "specific" && Array.isArray(expertIds) && expertIds.length) {
        for (const did of expertIds) {
          await db.execute(drizzleSql`
            INSERT INTO admin_package_expert_assignments(package_id, doctor_id) VALUES(${pkg.id}, ${did})
            ON CONFLICT DO NOTHING
          `);
        }
      }
      res.status(201).json({ ...pkg, phases: [], assignedExperts: [] });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.put("/api/admin/admin-packages/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { name, description, isActive, visibility, expertIds } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Package name is required" });
      const vis = visibility === "specific" ? "specific" : "all";
      const [pkg] = await db.update(adminPackages).set({ name: name.trim(), description: description?.trim() || null, isActive: isActive !== false, visibility: vis, updatedAt: /* @__PURE__ */ new Date() }).where(eq3(adminPackages.id, id)).returning();
      if (!pkg) return res.status(404).json({ error: "Package not found" });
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
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.delete("/api/admin/admin-packages/:id", adminAuth, async (req, res) => {
    try {
      await db.delete(adminPackages).where(eq3(adminPackages.id, parseInt(req.params.id)));
      res.status(204).send();
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.put("/api/admin/admin-packages/phases/:phaseId", adminAuth, async (req, res) => {
    try {
      const phaseId = parseInt(req.params.phaseId);
      const { name, description, price, isActive, sortOrder, sessions } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Phase name is required" });
      const [phase] = await db.update(adminPackagePhases).set({ name: name.trim(), description: description?.trim() || null, price: parseInt(price) || 0, isActive: isActive !== false, sortOrder: parseInt(sortOrder) || 0 }).where(eq3(adminPackagePhases.id, phaseId)).returning();
      if (!phase) return res.status(404).json({ error: "Phase not found" });
      await db.delete(adminPhaseSessionTypes).where(eq3(adminPhaseSessionTypes.phaseId, phaseId));
      if (sessions?.length) {
        await db.insert(adminPhaseSessionTypes).values(
          sessions.map((s) => ({ phaseId, sessionType: s.sessionType, sessionCount: parseInt(s.sessionCount) || 1 }))
        );
      }
      const sessionRows = await db.select().from(adminPhaseSessionTypes).where(eq3(adminPhaseSessionTypes.phaseId, phaseId));
      res.json({ ...phase, sessions: sessionRows });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.delete("/api/admin/admin-packages/phases/:phaseId", adminAuth, async (req, res) => {
    try {
      await db.delete(adminPackagePhases).where(eq3(adminPackagePhases.id, parseInt(req.params.phaseId)));
      res.status(204).send();
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.patch("/api/admin/admin-packages/phases/:phaseId/toggle", adminAuth, async (req, res) => {
    try {
      const phaseId = parseInt(req.params.phaseId);
      const [current] = await db.select().from(adminPackagePhases).where(eq3(adminPackagePhases.id, phaseId));
      if (!current) return res.status(404).json({ error: "Phase not found" });
      const [updated] = await db.update(adminPackagePhases).set({ isActive: !current.isActive }).where(eq3(adminPackagePhases.id, phaseId)).returning();
      res.json(updated);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/admin/admin-packages/:pkgId/phases", adminAuth, async (req, res) => {
    try {
      const pkgId = parseInt(req.params.pkgId);
      const { name, description, price, isActive, sortOrder, sessions } = req.body;
      if (!name?.trim()) return res.status(400).json({ error: "Phase name is required" });
      const [phase] = await db.insert(adminPackagePhases).values({ packageId: pkgId, name: name.trim(), description: description?.trim() || null, price: parseInt(price) || 0, isActive: isActive !== false, sortOrder: parseInt(sortOrder) || 0 }).returning();
      if (sessions?.length) {
        await db.insert(adminPhaseSessionTypes).values(
          sessions.map((s) => ({ phaseId: phase.id, sessionType: s.sessionType, sessionCount: parseInt(s.sessionCount) || 1 }))
        );
      }
      const sessionRows = await db.select().from(adminPhaseSessionTypes).where(eq3(adminPhaseSessionTypes.phaseId, phase.id));
      res.status(201).json({ ...phase, sessions: sessionRows });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/admin/service-categories", adminAuth, async (_req, res) => {
    try {
      const cats = await storage.getServiceCategories(true);
      const withCounts = await Promise.all(cats.map(async (c) => {
        const subs = await storage.getSubcategoriesForCategory(c.id, true);
        return { ...c, subcategoryCount: subs.length };
      }));
      res.json(withCounts);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/service-categories", adminAuth, async (req, res) => {
    try {
      const { name, description, icon, sortOrder, isActive } = req.body;
      if (!name || !String(name).trim()) return res.status(400).json({ error: "Category name is required" });
      const row = await storage.createServiceCategory({
        name: String(name).trim(),
        description: description ? String(description) : null,
        icon: icon ? String(icon) : null,
        sortOrder: sortOrder !== void 0 ? parseInt(sortOrder) || 0 : 0,
        isActive: isActive === void 0 ? true : !!isActive
      });
      res.status(201).json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/service-categories/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid category id" });
      const { name, description, icon, sortOrder, isActive } = req.body;
      const updates = {};
      if (name !== void 0) updates.name = String(name).trim();
      if (description !== void 0) updates.description = description ? String(description) : null;
      if (icon !== void 0) updates.icon = icon ? String(icon) : null;
      if (sortOrder !== void 0) updates.sortOrder = parseInt(sortOrder) || 0;
      if (isActive !== void 0) updates.isActive = !!isActive;
      const row = await storage.updateServiceCategory(id, updates);
      if (!row) return res.status(404).json({ error: "Category not found" });
      res.json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/service-categories/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid category id" });
      const result = await storage.deleteServiceCategory(id);
      if (!result.ok) return res.status(409).json({ error: result.reason || "Cannot delete" });
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/service-categories/:id/subcategories", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid category id" });
      const subs = await storage.getSubcategoriesForCategory(id, true);
      res.json(subs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  const ALLOWED_CONSULTATION_MODES = ["Online", "Video Call", "Audio Call", "Chat", "In Clinic", "At Home"];
  app2.get("/api/admin/service-subcategories/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid subcategory id" });
      const row = await storage.getServiceSubcategoryWithCategory(id);
      if (!row) return res.status(404).json({ error: "Subcategory not found" });
      res.json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/service-subcategories", adminAuth, async (req, res) => {
    try {
      const { categoryId, name, description, fee, durationMins, consultationMode, sortOrder, isActive } = req.body;
      if (!categoryId) return res.status(400).json({ error: "categoryId is required" });
      if (!name || !String(name).trim()) return res.status(400).json({ error: "Subcategory name is required" });
      if (consultationMode !== void 0 && consultationMode !== null && !ALLOWED_CONSULTATION_MODES.includes(consultationMode)) {
        return res.status(400).json({ error: `consultationMode must be one of ${ALLOWED_CONSULTATION_MODES.join(", ")}` });
      }
      const row = await storage.createServiceSubcategory({
        categoryId: parseInt(categoryId),
        name: String(name).trim(),
        description: description ? String(description) : null,
        fee: fee !== void 0 ? parseInt(fee) || 0 : 0,
        durationMins: durationMins !== void 0 ? parseInt(durationMins) || 60 : 60,
        consultationMode: consultationMode ? String(consultationMode) : "Online",
        sortOrder: sortOrder !== void 0 ? parseInt(sortOrder) || 0 : 0,
        isActive: isActive === void 0 ? true : !!isActive
      });
      res.status(201).json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/service-subcategories/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid subcategory id" });
      const { categoryId, name, description, fee, durationMins, consultationMode, sortOrder, isActive } = req.body;
      if (consultationMode !== void 0 && consultationMode !== null && !ALLOWED_CONSULTATION_MODES.includes(consultationMode)) {
        return res.status(400).json({ error: `consultationMode must be one of ${ALLOWED_CONSULTATION_MODES.join(", ")}` });
      }
      const updates = {};
      if (categoryId !== void 0) updates.categoryId = parseInt(categoryId);
      if (name !== void 0) updates.name = String(name).trim();
      if (description !== void 0) updates.description = description ? String(description) : null;
      if (fee !== void 0) updates.fee = parseInt(fee) || 0;
      if (durationMins !== void 0) updates.durationMins = parseInt(durationMins) || 60;
      if (consultationMode !== void 0) updates.consultationMode = consultationMode ? String(consultationMode) : "Online";
      if (sortOrder !== void 0) updates.sortOrder = parseInt(sortOrder) || 0;
      if (isActive !== void 0) updates.isActive = !!isActive;
      const row = await storage.updateServiceSubcategory(id, updates);
      if (!row) return res.status(404).json({ error: "Subcategory not found" });
      res.json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/service-subcategories/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid subcategory id" });
      const result = await storage.deleteServiceSubcategory(id);
      res.json({ ok: true, soft: result.soft, message: result.reason });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/appointments", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const { doctorId, serviceId, packageId, subcategoryId, appointmentDate, appointmentTime, mode, notes } = req.body;
      if (!appointmentDate || !appointmentTime || !mode) {
        return res.status(400).json({ error: "appointmentDate, appointmentTime, and mode are required" });
      }
      if (!doctorId && !serviceId && !packageId && !subcategoryId) {
        return res.status(400).json({ error: "One of doctorId, serviceId, packageId, or subcategoryId is required" });
      }
      {
        const slotMs = parseAppointmentDateTime(appointmentDate, appointmentTime);
        if (slotMs !== null && slotMs - Date.now() < 30 * 60 * 1e3) {
          return res.status(400).json({ error: "Appointments must be booked at least 30 minutes before the slot time." });
        }
      }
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
      let resolvedDoctorId = doctorId ? parseInt(doctorId) : null;
      if (!resolvedDoctorId && serviceId) {
        const svc = await storage.getServiceById(parseInt(serviceId));
        if (svc?.doctorId) resolvedDoctorId = svc.doctorId;
      }
      if (!resolvedDoctorId && packageId) {
        const pk = await storage.getPackageById(parseInt(packageId));
        if (pk?.doctorId) resolvedDoctorId = pk.doctorId;
      }
      const meetLinkFree = isOnlineMode(mode) ? await tryCreateMeetLink(appointmentDate, appointmentTime) : null;
      const appt = await db.transaction(async (tx2) => {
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
          paymentStatus: "Paid",
          // free booking — nothing to collect
          ...meetLinkFree ? { meetingLink: meetLinkFree } : {}
        }, tx2);
        await enqueueEvent("appointment.created", "appointment", String(a.id), {
          id: a.id,
          userId: a.userId,
          doctorId: a.doctorId ?? null,
          appointmentDate: a.appointmentDate,
          appointmentTime: a.appointmentTime,
          mode: a.mode,
          status: a.status,
          paymentStatus: a.paymentStatus,
          notes: a.notes ?? null,
          createdAt: a.createdAt?.toISOString?.() ?? null
        }, tx2);
        return a;
      });
      notifyBookingCreated({ appointmentId: appt.id, paymentMethod: "free" });
      res.status(201).json({ appointment: appt, bookingWhatsApp: appSettings.bookingWhatsApp });
      void storage.updateUser(userId, { portalActivated: true }).catch(() => {
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/appointments/book-and-pay", userAuth, async (req, res) => {
    let resolvedUserId;
    let resolvedCouponId;
    let couponFinalized = false;
    const releaseCouponIfReserved = async () => {
      if (resolvedUserId && resolvedCouponId && !couponFinalized) {
        try {
          await storage.releaseCouponReservation(resolvedUserId, resolvedCouponId);
        } catch {
        }
      }
    };
    try {
      const userId = req.userId;
      resolvedUserId = userId;
      const {
        doctorId,
        serviceId,
        packageId,
        subcategoryId,
        appointmentDate,
        appointmentTime,
        mode,
        notes,
        paymentMethod,
        orderId,
        paymentId,
        signature,
        couponCode
      } = req.body;
      const useWallet = req.body.useWallet !== false;
      if (!appointmentDate || !appointmentTime || !mode || !paymentMethod) {
        return res.status(400).json({ error: "Missing required booking or payment fields" });
      }
      {
        const slotMs = parseAppointmentDateTime(appointmentDate, appointmentTime);
        if (slotMs !== null && slotMs - Date.now() < 30 * 60 * 1e3) {
          return res.status(400).json({ error: "Appointments must be booked at least 30 minutes before the slot time." });
        }
      }
      if (!doctorId && !serviceId && !packageId && !subcategoryId) {
        return res.status(400).json({ error: "One of doctorId, serviceId, packageId, or subcategoryId is required" });
      }
      if (paymentMethod !== "wallet" && paymentMethod !== "razorpay") {
        return res.status(400).json({ error: "Invalid payment method. Use 'wallet' or 'razorpay'." });
      }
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
      const amount = baseFeeRupees * 100;
      let discount = 0;
      let finalAmount = amount;
      let couponId;
      if (couponCode) {
        const coupon = await storage.getCouponByCode(couponCode);
        if (coupon && coupon.isActive) {
          const notExpired = !coupon.expiryDate || coupon.expiryDate > /* @__PURE__ */ new Date();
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
          }
        }
      }
      resolvedCouponId = couponId;
      const wlt = await storage.getOrCreateWallet(userId);
      const liveBalance = wlt.balance ?? 0;
      const walletDeduction = useWallet ? Math.min(liveBalance, finalAmount) : 0;
      const expectedRzpAmount = finalAmount - walletDeduction;
      if (paymentMethod === "wallet" && expectedRzpAmount > 0) {
        await releaseCouponIfReserved();
        return res.status(400).json({ error: "Insufficient wallet balance" });
      }
      if (expectedRzpAmount > 0) {
        const rzpKeyId = process.env.RAZORPAY_KEY_ID;
        const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
        if (rzpKeyId && rzpSecret) {
          if (!orderId || !paymentId || !signature) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Missing Razorpay payment fields (orderId, paymentId, signature)" });
          }
          const expected = createHmac2("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
          if (expected !== signature) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Razorpay signature verification failed" });
          }
          const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
          const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
            headers: { Authorization: `Basic ${auth}` }
          });
          const payData = await rzpRes.json();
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
          if (orderId && !String(orderId).startsWith("mock_order_")) {
            await releaseCouponIfReserved();
            return res.status(400).json({ error: "Invalid order ID for demo mode" });
          }
        }
      }
      let resolvedDoctorIdPay = doctorId ? parseInt(doctorId) : null;
      if (!resolvedDoctorIdPay && serviceId) {
        const svc = await storage.getServiceById(parseInt(serviceId));
        if (svc?.doctorId) resolvedDoctorIdPay = svc.doctorId;
      }
      if (!resolvedDoctorIdPay && packageId) {
        const pk = await storage.getPackageById(parseInt(packageId));
        if (pk?.doctorId) resolvedDoctorIdPay = pk.doctorId;
      }
      const invoicePaymentMethod = walletDeduction > 0 && expectedRzpAmount > 0 ? "wallet+razorpay" : expectedRzpAmount > 0 ? "razorpay" : "wallet";
      const meetLinkPay = isOnlineMode(mode) ? await tryCreateMeetLink(appointmentDate, appointmentTime) : null;
      try {
        const { appt, invoice, newWalletBalance } = await db.transaction(async (tx2) => {
          const newAppt = await storage.createAppointment({
            userId,
            doctorId: resolvedDoctorIdPay,
            serviceId: serviceId ? parseInt(serviceId) : null,
            packageId: packageId ? parseInt(packageId) : null,
            subcategoryId: subcategoryId ? parseInt(subcategoryId) : null,
            appointmentDate,
            appointmentTime,
            mode,
            notes: notes || null,
            status: "Pending",
            paymentStatus: "Pending",
            ...meetLinkPay ? { meetingLink: meetLinkPay } : {}
          }, tx2);
          let walletTxRow = null;
          if (walletDeduction > 0) {
            const desc4 = expectedRzpAmount > 0 ? `Wallet portion for appointment #${newAppt.id}` : `Appointment #${newAppt.id}`;
            walletTxRow = await storage.deductFromWallet(userId, walletDeduction, desc4, newAppt.id, tx2);
          }
          const inv = await storage.createInvoice({
            userId,
            appointmentId: newAppt.id,
            amount,
            discount,
            finalAmount,
            couponCode: couponCode || void 0,
            paymentMethod: invoicePaymentMethod
          }, tx2);
          if (couponId) {
            await storage.incrementCouponUse(couponId, tx2);
            if (inv?.id) {
              await storage.attachInvoiceToCouponRedemption(userId, couponId, inv.id, tx2);
            }
          }
          await storage.updateAppointment(newAppt.id, { paymentStatus: "Paid" }, tx2);
          await enqueueEvent("appointment.created", "appointment", String(newAppt.id), {
            id: newAppt.id,
            userId: newAppt.userId,
            doctorId: newAppt.doctorId ?? null,
            appointmentDate: newAppt.appointmentDate,
            appointmentTime: newAppt.appointmentTime,
            mode: newAppt.mode,
            status: "Pending",
            paymentStatus: "Paid",
            notes: newAppt.notes ?? null,
            createdAt: newAppt.createdAt?.toISOString?.() ?? null
          }, tx2);
          if (walletDeduction > 0 && walletTxRow) {
            await enqueueEvent(
              "wallet.transaction",
              "wallet_transaction",
              String(walletTxRow.id ?? `appt-deduction-${newAppt.id}`),
              {
                userId,
                type: "payment",
                amount: walletDeduction,
                description: `Appointment #${newAppt.id}`,
                appointmentId: newAppt.id,
                status: "completed",
                balanceAfter: walletTxRow.newBalance
              },
              tx2
            );
          }
          if (inv?.id) {
            await enqueueEvent("invoice.created", "invoice", String(inv.id), {
              id: inv.id,
              userId: inv.userId,
              appointmentId: inv.appointmentId ?? null,
              invoiceNumber: inv.invoiceNumber ?? null,
              amount: inv.amount,
              discount: inv.discount ?? 0,
              finalAmount: inv.finalAmount,
              paymentMethod: inv.paymentMethod,
              couponCode: inv.couponCode ?? null,
              status: inv.status ?? "paid",
              createdAt: inv.createdAt instanceof Date ? inv.createdAt.toISOString() : null
            }, tx2);
          }
          return {
            appt: { ...newAppt, paymentStatus: "Paid" },
            invoice: inv,
            newWalletBalance: walletTxRow?.newBalance ?? null
          };
        });
        if (couponId) couponFinalized = true;
        notifyBookingCreated({
          appointmentId: appt.id,
          paymentMethod: expectedRzpAmount > 0 ? "razorpay" : "wallet",
          amount,
          discount,
          finalAmount,
          transactionId: expectedRzpAmount > 0 ? paymentId : `wallet-tx-${appt.id}`
        });
        res.status(201).json({
          success: true,
          appointment: appt,
          invoice,
          finalAmount,
          discount,
          amount,
          walletDeduction,
          razorpayAmount: expectedRzpAmount,
          walletBalance: newWalletBalance,
          bookingWhatsApp: appSettings.bookingWhatsApp
        });
        void storage.updateUser(userId, { portalActivated: true }).catch(() => {
        });
      } catch (payErr) {
        await releaseCouponIfReserved();
        res.status(500).json({ error: "Booking failed; no charge applied. " + payErr.message });
      }
    } catch (error) {
      try {
        await releaseCouponIfReserved();
      } catch {
      }
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/appointments/user/:userId", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      const { userId } = req.params;
      if (userId !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden: you can only view your own appointments" });
      }
      const appts = await storage.getAppointmentsByUser(tokenUserId);
      res.json(appts);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/appointments/:id", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment ID" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      const { status, notes, appointmentDate, appointmentTime } = req.body;
      if (existing.userId?.toString() !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden: you can only update your own appointments" });
      }
      const updates = {};
      if (status) updates.status = status;
      if (notes !== void 0) updates.notes = notes;
      if (appointmentDate) updates.appointmentDate = appointmentDate;
      if (appointmentTime) updates.appointmentTime = appointmentTime;
      const prevDate = existing.appointmentDate;
      const prevTime = existing.appointmentTime;
      const updated = await db.transaction(async (tx2) => {
        const u = await storage.updateAppointment(id, updates, tx2);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id,
          status: updates.status ?? u?.status,
          appointmentDate: updates.appointmentDate ?? u?.appointmentDate,
          appointmentTime: updates.appointmentTime ?? u?.appointmentTime,
          notes: updates.notes ?? null
        }, tx2);
        return u;
      });
      if (appointmentDate && appointmentDate !== prevDate || appointmentTime && appointmentTime !== prevTime) {
        notifyBookingRescheduled({
          appointmentId: id,
          previousAppointmentDate: prevDate,
          previousAppointmentTime: prevTime
        });
      }
      res.json(updated);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/appointments/:id", userAuth, async (req, res) => {
    try {
      const tokenUserId = req.userId;
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment ID" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      if (existing.userId?.toString() !== tokenUserId) {
        return res.status(403).json({ error: "Forbidden: you can only cancel your own appointments" });
      }
      const invoices2 = existing.paymentStatus === "Paid" && existing.userId ? await storage.getInvoicesByUser(existing.userId) : [];
      const apptInvoice = invoices2.find((inv) => inv.appointmentId === id);
      const refundAmt = apptInvoice && apptInvoice.finalAmount > 0 ? apptInvoice.finalAmount : 0;
      await db.transaction(async (tx2) => {
        await storage.updateAppointment(id, { status: "Cancelled" }, tx2);
        if (existing.paymentStatus === "Paid" && existing.userId && refundAmt > 0) {
          const refundTx = await storage.refundToWallet(
            existing.userId,
            refundAmt,
            `Refund for cancelled appointment #${id}`,
            id,
            tx2
          );
          await storage.updateAppointment(id, { paymentStatus: "Refunded" }, tx2);
          await enqueueEvent(
            "wallet.transaction",
            "wallet_transaction",
            String(refundTx?.id ?? `cancel-refund-${id}`),
            {
              userId: existing.userId,
              type: "refund",
              amount: refundAmt,
              description: `Refund for cancelled appointment #${id}`,
              appointmentId: id,
              status: "completed",
              balanceAfter: refundTx.newBalance
            },
            tx2
          );
        }
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id,
          status: "Cancelled",
          paymentStatus: existing.paymentStatus === "Paid" ? "Refunded" : existing.paymentStatus
        }, tx2);
      });
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/appointments", adminAuth, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const appts = await storage.getAllAppointments(limit != null ? { limit, offset } : void 0);
      res.json(appts);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/appointments/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid appointment ID" });
      const existing = await storage.getAppointmentById(id);
      if (!existing) return res.status(404).json({ error: "Appointment not found" });
      const prevDate = existing.appointmentDate;
      const prevTime = existing.appointmentTime;
      const updates = req.body;
      const updated = await db.transaction(async (tx2) => {
        const u = await storage.updateAppointment(id, updates, tx2);
        await enqueueEvent("appointment.updated", "appointment", String(id), {
          id,
          status: updates.status ?? u?.status,
          appointmentDate: updates.appointmentDate ?? u?.appointmentDate,
          appointmentTime: updates.appointmentTime ?? u?.appointmentTime,
          notes: updates.notes ?? null
        }, tx2);
        return u;
      });
      const newDate = updates.appointmentDate;
      const newTime = updates.appointmentTime;
      if (typeof newDate === "string" && newDate !== prevDate || typeof newTime === "string" && newTime !== prevTime) {
        notifyBookingRescheduled({
          appointmentId: id,
          previousAppointmentDate: prevDate,
          previousAppointmentTime: prevTime
        });
      }
      res.json(updated);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/appointments/:id", adminAuth, async (req, res) => {
    try {
      await storage.deleteAppointment(parseInt(req.params.id));
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/appointments", adminAuth, async (req, res) => {
    try {
      const { userId, doctorId, appointmentDate, appointmentTime, mode, notes, status } = req.body;
      if (!userId || !appointmentDate || !appointmentTime || !mode) {
        return res.status(400).json({ error: "userId, appointmentDate, appointmentTime, and mode are required" });
      }
      const appt = await db.transaction(async (tx2) => {
        const a = await storage.createAppointment({
          userId: String(userId),
          doctorId: doctorId ? parseInt(doctorId) : null,
          appointmentDate: String(appointmentDate),
          appointmentTime: String(appointmentTime),
          mode: String(mode),
          notes: notes ? String(notes) : null,
          status: status || "Confirmed",
          paymentStatus: "Paid"
        }, tx2);
        await enqueueEvent("appointment.created", "appointment", String(a.id), {
          id: a.id,
          userId: a.userId,
          doctorId: a.doctorId ?? null,
          appointmentDate: a.appointmentDate,
          appointmentTime: a.appointmentTime,
          mode: a.mode,
          status: a.status,
          paymentStatus: a.paymentStatus,
          notes: a.notes ?? null,
          createdAt: a.createdAt?.toISOString?.() ?? null
        }, tx2);
        return a;
      });
      if (/online|video|audio|chat|phone/i.test(String(mode))) {
        tryCreateMeetLink(String(appointmentDate), String(appointmentTime)).then((link) => {
          if (link) storage.updateAppointment(appt.id, { meetingLink: link }).catch(() => {
          });
        }).catch(() => {
        });
      }
      res.status(201).json(appt);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/private-patients", adminAuth, async (_req, res) => {
    try {
      const expertPatients = await storage.getAllExpertPrivatePatients();
      const selfUsers = await storage.getAllUsers();
      const selfUserIds = new Set(selfUsers.map((u) => u.id));
      const selfEmails = new Set(selfUsers.map((u) => (u.email || "").toLowerCase()).filter(Boolean));
      const isExpertName = (v) => v && v !== "self" && v !== "Self" && v !== "Imperfectly";
      const expertRegisteredUserIds = new Set(
        expertPatients.filter((p) => isExpertName(p.registeredBy) && p.linkedUserId).map((p) => p.linkedUserId)
      );
      const expertRegisteredEmails = new Set(
        expertPatients.filter((p) => isExpertName(p.registeredBy)).map((p) => (p.email || "").toLowerCase()).filter(Boolean)
      );
      const selfRows = selfUsers.filter(
        (u) => !expertRegisteredUserIds.has(u.id) && !expertRegisteredEmails.has((u.email || "").toLowerCase())
      ).map((u) => ({
        id: u.id,
        source: "self",
        name: u.fullName,
        email: u.email,
        phone: u.phone || null,
        age: u.age || null,
        gender: null,
        notes: null,
        createdAt: u.createdAt,
        registeredBy: "Imperfectly"
      }));
      const expertRows = expertPatients.filter((p) => {
        const expertNamed = isExpertName(p.registeredBy);
        if (expertNamed) return true;
        if (p.linkedUserId && selfUserIds.has(p.linkedUserId)) return false;
        const email = (p.email || "").toLowerCase();
        if (email && selfEmails.has(email)) return false;
        return true;
      }).map((p) => ({
        id: p.id,
        source: "expert",
        name: p.name,
        email: p.email || null,
        phone: p.phone || null,
        age: p.age || null,
        gender: p.gender || null,
        notes: p.notes || null,
        createdAt: p.createdAt,
        registeredBy: isExpertName(p.registeredBy) ? p.registeredBy : p.doctorName || "Unknown Expert"
      }));
      const combined = [...selfRows, ...expertRows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const activeReferrals = await db.execute(
        drizzleSql`SELECT pr.patient_user_id, d.name as doctor_name
          FROM patient_referrals pr
          JOIN doctors d ON d.id = pr.doctor_id
          WHERE pr.status = 'active'`
      );
      const referralMap = /* @__PURE__ */ new Map();
      for (const row of activeReferrals.rows ?? []) {
        const uid = row.patient_user_id;
        if (!referralMap.has(uid)) referralMap.set(uid, []);
        referralMap.get(uid).push(row.doctor_name);
      }
      const withReferrals = combined.map((p) => {
        const uid = p.source === "self" ? p.id : p.linkedUserId ?? null;
        return { ...p, referredTo: uid ? referralMap.get(uid) ?? [] : [] };
      });
      res.json(withReferrals);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/register-patient", adminAuth, async (req, res) => {
    try {
      const { firstName, lastName, email, phone, age, gender, doctorId } = req.body;
      if (!firstName?.trim()) return res.status(400).json({ error: "First name is required" });
      if (!lastName?.trim()) return res.status(400).json({ error: "Last name is required" });
      if (!email?.trim()) return res.status(400).json({ error: "Email is required" });
      if (!phone?.trim()) return res.status(400).json({ error: "Phone number is required" });
      const normalizedEmail = email.trim().toLowerCase();
      const fullName = `${firstName.trim()} ${lastName.trim()}`;
      const existing = await storage.getUserByEmail(normalizedEmail);
      if (existing) return res.status(409).json({ error: "A patient with this email already exists" });
      const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
      const rawPassword = "Imp" + Array.from(
        { length: 6 },
        () => charset[Math.floor(Math.random() * charset.length)]
      ).join("");
      const newUser = await storage.createUser({
        fullName,
        email: normalizedEmail,
        phone: phone.trim(),
        password: rawPassword,
        age: age ? parseInt(String(age), 10) : void 0,
        portalActivated: true
      });
      let privatePatient = null;
      if (doctorId) {
        const docId = parseInt(String(doctorId), 10);
        privatePatient = await storage.createExpertPrivatePatient(docId, {
          name: fullName,
          phone: phone.trim(),
          email: normalizedEmail,
          age: age ? parseInt(String(age), 10) : void 0,
          gender: gender?.trim() || void 0,
          registeredBy: "Imperfectly"
        });
        await db.execute(drizzleSql`
          UPDATE expert_private_patients
          SET linked_user_id = ${newUser.id}
          WHERE id = ${privatePatient.id} AND linked_user_id IS NULL
        `);
      }
      const doc = doctorId ? await storage.getDoctorById(parseInt(String(doctorId), 10)) : null;
      notifyExpertPatientWelcome({
        fullName,
        email: normalizedEmail,
        phone: phone.trim(),
        password: rawPassword,
        expertName: doc?.name ?? void 0
      });
      res.status(201).json({ user: newUser, privatePatient });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/patients/:id/data", adminAuth, async (req, res) => {
    try {
      const { source = "self" } = req.query;
      const rawId = req.params.id;
      let userId = null;
      let privatePatientId = null;
      let profile = null;
      if (source === "expert") {
        privatePatientId = parseInt(rawId, 10);
        if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid patient id" });
        const ppResult = await db.execute(
          drizzleSql`SELECT epp.*, d.name as doctor_name FROM expert_private_patients epp
            LEFT JOIN doctors d ON d.id = epp.doctor_id
            WHERE epp.id = ${privatePatientId} LIMIT 1`
        );
        const row = ppResult.rows?.[0] ?? null;
        if (!row) return res.status(404).json({ error: "Patient not found" });
        userId = row.linked_user_id ?? null;
        profile = {
          id: row.id,
          source: "expert",
          name: row.name,
          email: row.email,
          phone: row.phone,
          age: row.age,
          gender: row.gender,
          notes: row.notes,
          doctorName: row.doctor_name,
          createdAt: row.created_at,
          linkedUserId: userId,
          registeredBy: row.registered_by || row.doctor_name || "Unknown Expert"
        };
      } else {
        userId = rawId;
        const user = await storage.getUserById(userId);
        if (!user) return res.status(404).json({ error: "Patient not found" });
        const { password: _, ...safeUser } = user;
        profile = { ...safeUser, source: "self" };
        const eppRes = await db.execute(drizzleSql`SELECT id FROM expert_private_patients WHERE linked_user_id = ${userId} LIMIT 1`);
        const eppRow = eppRes.rows?.[0];
        if (eppRow) privatePatientId = eppRow.id;
      }
      const [moods, journals, assessments2, appointments2, homework] = await Promise.all([
        userId ? storage.getMoodEntries(userId) : Promise.resolve([]),
        userId ? storage.getJournalEntries(userId) : Promise.resolve([]),
        userId ? db.select().from(assessmentSubmissions).where(eq3(assessmentSubmissions.userId, userId)).orderBy(desc3(assessmentSubmissions.createdAt)) : Promise.resolve([]),
        userId ? storage.getAppointmentsByUser(userId) : Promise.resolve([]),
        userId ? storage.getHomeworkByUser(userId) : Promise.resolve([])
      ]);
      let prescriptionRows = [];
      if (privatePatientId) {
        const rxResult = await db.execute(
          drizzleSql`SELECT p.*, d.name as doctor_name FROM prescriptions p
            LEFT JOIN doctors d ON d.id = p.doctor_id
            WHERE p.private_patient_id = ${privatePatientId}
            ORDER BY p.created_at DESC`
        );
        prescriptionRows = rxResult.rows ?? [];
      } else if (userId) {
        const rxResult = await db.execute(
          drizzleSql`SELECT p.*, d.name as doctor_name FROM prescriptions p
            JOIN expert_private_patients epp ON epp.id = p.private_patient_id
            LEFT JOIN doctors d ON d.id = p.doctor_id
            WHERE epp.linked_user_id = ${userId}
            ORDER BY p.created_at DESC`
        );
        prescriptionRows = rxResult.rows ?? [];
      }
      let referrals = [];
      let allDoctors = [];
      if (userId) {
        [referrals, allDoctors] = await Promise.all([
          storage.getPatientReferrals(userId),
          storage.getAllDoctors()
        ]);
        const SYNTHETIC_DOMAIN = "no-email.imperfectly.local";
        allDoctors = allDoctors.filter(
          (d) => !d.email?.toLowerCase().endsWith("@" + SYNTHETIC_DOMAIN)
        );
      }
      if (privatePatientId) profile.privatePatientId = privatePatientId;
      res.json({ profile, moods, journals, assessments: assessments2, appointments: appointments2, homework, prescriptions: prescriptionRows, referrals, allDoctors });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/patients/:id/packages-tab", adminAuth, async (req, res) => {
    try {
      const rawId = req.params.id;
      const source = req.query.source || "expert";
      let privatePatientId = null;
      let userId = null;
      if (source === "expert") {
        privatePatientId = parseInt(rawId, 10);
        if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
        const r = await db.execute(drizzleSql`SELECT linked_user_id, doctor_id FROM expert_private_patients WHERE id = ${privatePatientId} LIMIT 1`);
        const row = r.rows?.[0];
        userId = row?.linked_user_id ?? null;
      } else {
        userId = rawId;
        const r = await db.execute(drizzleSql`SELECT id FROM expert_private_patients WHERE linked_user_id = ${userId} LIMIT 1`);
        const row = r.rows?.[0];
        if (row) privatePatientId = row.id;
      }
      const [avRes] = await Promise.all([
        db.execute(drizzleSql`SELECT id, name FROM admin_packages WHERE is_active = true OR is_active IS NULL ORDER BY name`)
      ]);
      const availablePackages = avRes.rows ?? [];
      let packageAssignments = [];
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
                      'sessionCount', st.session_count
                    ) ORDER BY st.id),
                    '[]'::json
                  )
                  FROM admin_phase_session_types st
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
        packageAssignments = pkgRes.rows ?? [];
      }
      let assignedTeam = [];
      if (privatePatientId) {
        const teamRes = await db.execute(drizzleSql`
          SELECT d.id, d.name, d.expert_type as specialization, d.photo_url, 'primary' as role, NULL::integer as referral_id
          FROM expert_private_patients epp JOIN doctors d ON d.id = epp.doctor_id
          WHERE epp.id = ${privatePatientId} AND epp.doctor_id IS NOT NULL
          UNION ALL
          SELECT d.id, d.name, d.expert_type as specialization, d.photo_url, 'referred' as role, pr.id as referral_id
          FROM patient_referrals pr JOIN doctors d ON d.id = pr.doctor_id
          WHERE pr.patient_user_id = ${userId || ""} AND pr.status = 'active'
        `);
        assignedTeam = teamRes.rows ?? [];
      } else if (userId) {
        const teamRes = await db.execute(drizzleSql`
          SELECT d.id, d.name, d.expert_type as specialization, d.photo_url, 'referred' as role, pr.id as referral_id
          FROM patient_referrals pr JOIN doctors d ON d.id = pr.doctor_id
          WHERE pr.patient_user_id = ${userId} AND pr.status = 'active'
        `);
        assignedTeam = teamRes.rows ?? [];
      }
      const allDoctorsRes = await db.execute(drizzleSql`SELECT id, name, expert_type FROM doctors WHERE status = 'active' OR status IS NULL ORDER BY name`);
      const allDoctors = allDoctorsRes.rows ?? [];
      res.json({ packageAssignments, availablePackages, assignedTeam, privatePatientId, patientUserId: userId, allDoctors });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/patients/:id/primary-doctor", adminAuth, async (req, res) => {
    try {
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      const { doctorId } = req.body || {};
      if (!doctorId) return res.status(400).json({ error: "doctorId is required" });
      await db.execute(drizzleSql`UPDATE expert_private_patients SET doctor_id = ${doctorId} WHERE id = ${privatePatientId}`);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/patients/:id/primary-doctor/clear", adminAuth, async (req, res) => {
    try {
      const privatePatientId = parseInt(req.params.id, 10);
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid id" });
      await db.execute(drizzleSql`UPDATE expert_private_patients SET doctor_id = NULL WHERE id = ${privatePatientId}`);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/patients/:id/packages", adminAuth, async (req, res) => {
    try {
      const { packageId, source, userId } = req.body || {};
      if (!packageId) return res.status(400).json({ error: "packageId is required" });
      let privatePatientId = parseInt(req.params.id, 10);
      if (source === "self" && userId) {
        const existing2 = await db.execute(drizzleSql`SELECT id FROM expert_private_patients WHERE linked_user_id = ${userId} LIMIT 1`);
        const existingRow = existing2.rows?.[0];
        if (existingRow) {
          privatePatientId = existingRow.id;
        } else {
          const userRow = await db.execute(drizzleSql`SELECT full_name, email, phone, age, gender FROM users WHERE id = ${userId} LIMIT 1`);
          const user = userRow.rows?.[0];
          if (!user) return res.status(404).json({ error: "User not found" });
          const created = await db.execute(drizzleSql`
            INSERT INTO expert_private_patients (name, email, phone, age, gender, linked_user_id, registered_by)
            VALUES (${user.full_name || user.email}, ${user.email}, ${user.phone || null}, ${user.age || null}, ${user.gender || null}, ${userId}, 'admin')
            RETURNING id
          `);
          privatePatientId = created.rows?.[0]?.id;
          if (!privatePatientId) return res.status(500).json({ error: "Failed to create patient record" });
        }
      }
      if (isNaN(privatePatientId)) return res.status(400).json({ error: "Invalid patient ID" });
      const existing = await db.execute(drizzleSql`SELECT id FROM patient_package_assignments WHERE patient_id = ${privatePatientId} AND package_id = ${packageId}`);
      if (existing.rows?.length) return res.status(409).json({ error: "Package already assigned to this patient" });
      const inserted = await db.execute(drizzleSql`INSERT INTO patient_package_assignments (patient_id, package_id) VALUES (${privatePatientId}, ${packageId}) RETURNING id`);
      const assignId = inserted.rows?.[0]?.id;
      if (assignId) {
        const phases = await db.execute(drizzleSql`SELECT id FROM admin_package_phases WHERE package_id = ${packageId} ORDER BY sort_order`);
        for (const ph of phases.rows ?? []) {
          await db.execute(drizzleSql`INSERT INTO patient_package_phase_settings (assignment_id, phase_id, is_active, is_locked) VALUES (${assignId}, ${ph.id}, true, false) ON CONFLICT DO NOTHING`);
        }
      }
      res.json({ id: assignId });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/patients/:id/packages/:assignmentId", adminAuth, async (req, res) => {
    try {
      const assignmentId = parseInt(req.params.assignmentId, 10);
      if (isNaN(assignmentId)) return res.status(400).json({ error: "Invalid assignment id" });
      await db.execute(drizzleSql`DELETE FROM patient_package_assignments WHERE id = ${assignmentId}`);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/patients/:id/packages/:assignmentId/phases/:phaseId/toggle", adminAuth, async (req, res) => {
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
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/patient-referrals", adminAuth, async (req, res) => {
    try {
      const { patientUserId, doctorId } = req.body || {};
      if (!patientUserId || !doctorId) return res.status(400).json({ error: "patientUserId and doctorId are required" });
      const adminId = req.adminId;
      const referral = await storage.createPatientReferral(patientUserId, doctorId, adminId);
      res.json(referral);
    } catch (error) {
      res.status(error.message?.includes("already referred") ? 409 : 500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/patient-referrals/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid referral id" });
      await storage.revokePatientReferral(id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/wallet/:userId", userAuth, async (req, res) => {
    try {
      const { userId } = req.params;
      if (req.userId !== userId) return res.status(403).json({ error: "Forbidden" });
      const wallet = await storage.getOrCreateWallet(userId);
      const transactions = await storage.getTransactions(userId);
      res.json({ balance: wallet.balance, transactions });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/payment/create-order", userAuth, async (req, res) => {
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
          body: JSON.stringify({ amount, currency: "INR", receipt: "rcpt_" + Date.now() })
        });
        const order = await rzpRes.json();
        if (!order.id) {
          return res.status(502).json({ error: order?.error?.description || "Razorpay order creation failed" });
        }
        return res.json({ orderId: order.id, amount, currency: "INR", keyId: rzpKey, mock: false });
      }
      const mockOrderId = "mock_order_" + Date.now().toString(36);
      res.json({ orderId: mockOrderId, amount, currency: "INR", keyId: null, mock: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/payment/verify", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const { orderId, paymentId, signature, amount: clientAmount } = req.body;
      if (!clientAmount || clientAmount <= 0) return res.status(400).json({ error: "Missing amount" });
      const rzpKeyId = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      let verifiedAmount = clientAmount;
      if (rzpSecret && rzpKeyId) {
        if (!orderId || !paymentId || !signature) {
          return res.status(400).json({ error: "Missing Razorpay credentials" });
        }
        const { createHmac: _hmac } = await import("crypto");
        const expected = _hmac("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
        if (expected !== signature) return res.status(400).json({ error: "Payment signature verification failed" });
        const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
        const rzpPayment = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
          headers: { Authorization: `Basic ${auth}` }
        });
        const payData = await rzpPayment.json();
        if (!payData.id || payData.status !== "captured") {
          return res.status(400).json({ error: "Payment not captured by Razorpay" });
        }
        verifiedAmount = payData.amount;
      } else {
        if (orderId && !String(orderId).startsWith("mock_order_")) {
          return res.status(400).json({ error: "Invalid order ID for demo mode" });
        }
      }
      const walletTx = await db.transaction(async (tx2) => {
        const t = await storage.addToWallet(userId, verifiedAmount, "Wallet top-up", { razorpayOrderId: orderId, razorpayPaymentId: paymentId }, tx2);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `topup-${Date.now()}`), {
          userId,
          type: "topup",
          amount: verifiedAmount,
          description: "Wallet top-up",
          status: "completed",
          balanceAfter: t.newBalance
        }, tx2);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, balance: wallet.balance, transaction: walletTx, verifiedAmount });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/payment/appointment-pay", (_req, res) => {
    res.status(410).json({
      error: "This payment method has been removed. Please pay for bookings from your wallet. Add money to your wallet via Razorpay if needed."
    });
  });
  app2.post("/api/wallet/pay", userAuth, async (req, res) => {
    let resolvedUserId;
    let resolvedCouponId;
    let couponFinalized = false;
    const releaseCouponIfReserved = async () => {
      if (resolvedUserId && resolvedCouponId && !couponFinalized) {
        try {
          await storage.releaseCouponReservation(resolvedUserId, resolvedCouponId);
        } catch {
        }
      }
    };
    try {
      const userId = req.userId;
      resolvedUserId = userId;
      const { amount, description, appointmentId, couponCode } = req.body;
      if (!amount) return res.status(400).json({ error: "Missing fields" });
      if (appointmentId) {
        const appt = await storage.getAppointmentById(Number(appointmentId));
        if (!appt) return res.status(404).json({ error: "Appointment not found" });
        if (String(appt.userId) !== String(userId)) return res.status(403).json({ error: "Forbidden" });
      }
      let discount = 0;
      let finalAmount = amount;
      let couponId;
      if (couponCode) {
        const coupon = await storage.getCouponByCode(couponCode);
        if (coupon && coupon.isActive) {
          const now = /* @__PURE__ */ new Date();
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
        const { walletTx, invoice, newBalance } = await db.transaction(async (tx2) => {
          const t = await storage.deductFromWallet(userId, finalAmount, description || "Appointment payment", appointmentId, tx2);
          const inv = await storage.createInvoice({
            userId,
            appointmentId,
            amount,
            discount,
            finalAmount,
            couponCode: couponCode || void 0,
            paymentMethod: "wallet"
          }, tx2);
          if (couponId) {
            await storage.incrementCouponUse(couponId, tx2);
            if (inv?.id) {
              await storage.attachInvoiceToCouponRedemption(userId, couponId, inv.id, tx2);
            }
          }
          if (appointmentId) await storage.updateAppointment(appointmentId, { paymentStatus: "Paid" }, tx2);
          await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `wallet-pay-${Date.now()}`), {
            userId,
            type: "payment",
            amount: finalAmount,
            description: description || "Appointment payment",
            appointmentId: appointmentId ?? null,
            status: "completed",
            balanceAfter: t.newBalance
          }, tx2);
          if (appointmentId) {
            await enqueueEvent("appointment.updated", "appointment", String(appointmentId), {
              id: appointmentId,
              paymentStatus: "Paid"
            }, tx2);
          }
          if (inv?.id) {
            await enqueueEvent("invoice.created", "invoice", String(inv.id), {
              id: inv.id,
              userId: inv.userId,
              appointmentId: inv.appointmentId ?? null,
              invoiceNumber: inv.invoiceNumber ?? null,
              amount: inv.amount,
              discount: inv.discount ?? 0,
              finalAmount: inv.finalAmount,
              paymentMethod: inv.paymentMethod,
              couponCode: inv.couponCode ?? null,
              status: inv.status ?? "paid",
              createdAt: inv.createdAt instanceof Date ? inv.createdAt.toISOString() : null
            }, tx2);
          }
          return { walletTx: t, invoice: inv, newBalance: t.newBalance };
        });
        if (couponId) couponFinalized = true;
        res.json({ success: true, balance: newBalance, invoice, discount, finalAmount, transaction: walletTx });
      } catch (innerErr) {
        await releaseCouponIfReserved();
        throw innerErr;
      }
    } catch (error) {
      try {
        await releaseCouponIfReserved();
      } catch {
      }
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/wallet/refund", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const { appointmentId } = req.body;
      if (!appointmentId) return res.status(400).json({ error: "appointmentId is required" });
      const appt = await storage.getAppointmentById(Number(appointmentId));
      if (!appt) return res.status(404).json({ error: "Appointment not found" });
      if (String(appt.userId) !== String(userId)) return res.status(403).json({ error: "Forbidden" });
      if (appt.paymentStatus !== "Paid") return res.status(400).json({ error: "Appointment is not paid" });
      if (appt.status !== "Cancelled") return res.status(400).json({ error: "Appointment must be cancelled first" });
      const invoices2 = await storage.getInvoicesByUser(userId);
      const invoice = invoices2.find((inv) => String(inv.appointmentId) === String(appointmentId));
      const refundAmt = invoice?.finalAmount ?? 0;
      if (refundAmt <= 0) return res.status(400).json({ error: "No refundable amount found" });
      const refundTx = await db.transaction(async (tx2) => {
        const t = await storage.refundToWallet(userId, refundAmt, "Refund for cancelled appointment", Number(appointmentId), tx2);
        await storage.updateAppointment(Number(appointmentId), { paymentStatus: "Refunded" }, tx2);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `refund-${Date.now()}`), {
          userId,
          type: "refund",
          amount: refundAmt,
          description: "Refund for cancelled appointment",
          appointmentId: Number(appointmentId),
          status: "completed",
          balanceAfter: t.newBalance
        }, tx2);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, refundAmount: refundAmt, walletBalance: wallet.balance });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/wallet/topup", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const { orderId, paymentId, signature, amount: clientAmount } = req.body;
      if (!clientAmount || clientAmount < 1) return res.status(400).json({ error: "Invalid amount" });
      const rzpKeyId = process.env.RAZORPAY_KEY_ID;
      const rzpSecret = process.env.RAZORPAY_KEY_SECRET;
      let verifiedAmount = clientAmount;
      if (rzpSecret && rzpKeyId) {
        if (!orderId || !paymentId || !signature) {
          return res.status(400).json({ error: "Missing Razorpay credentials (orderId, paymentId, signature)" });
        }
        const { createHmac: _hmac } = await import("crypto");
        const expected = _hmac("sha256", rzpSecret).update(`${orderId}|${paymentId}`).digest("hex");
        if (expected !== signature) return res.status(400).json({ error: "Razorpay signature verification failed" });
        const auth = Buffer.from(`${rzpKeyId}:${rzpSecret}`).toString("base64");
        const rzpPayment = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
          headers: { Authorization: `Basic ${auth}` }
        });
        const payData = await rzpPayment.json();
        if (!payData.id || payData.status !== "captured") {
          return res.status(400).json({ error: "Payment not captured by Razorpay" });
        }
        if (payData.order_id !== orderId) {
          return res.status(400).json({ error: "Payment does not belong to this order" });
        }
        verifiedAmount = payData.amount;
      } else {
        if (orderId && !String(orderId).startsWith("mock_order_")) {
          return res.status(400).json({ error: "Invalid order ID for demo mode" });
        }
      }
      if (paymentId) {
        const existing = await storage.getWalletTransactionByPaymentId(paymentId);
        if (existing) {
          const wallet2 = await storage.getOrCreateWallet(userId);
          return res.json({ success: true, balance: wallet2.balance, transaction: existing, verifiedAmount, replay: true });
        }
      }
      const walletTx = await db.transaction(async (tx2) => {
        const t = await storage.addToWallet(userId, verifiedAmount, "Wallet top-up", { razorpayOrderId: orderId, razorpayPaymentId: paymentId }, tx2);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `topup-${Date.now()}`), {
          userId,
          type: "topup",
          amount: verifiedAmount,
          description: "Wallet top-up",
          status: "completed",
          balanceAfter: t.newBalance
        }, tx2);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      notifyWalletRecharge({
        userId,
        amount: verifiedAmount,
        newBalance: wallet.balance,
        transactionId: paymentId,
        orderId,
        paymentMethod: paymentId ? "razorpay" : "wallet"
      });
      res.json({ success: true, balance: wallet.balance, transaction: walletTx, verifiedAmount });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/coupons/validate/:code", async (req, res) => {
    try {
      const coupon = await storage.getCouponByCode(req.params.code);
      if (!coupon) return res.status(404).json({ valid: false, error: "Coupon not found" });
      if (!coupon.isActive) return res.json({ valid: false, error: "Coupon is inactive" });
      if (coupon.expiryDate && new Date(coupon.expiryDate) < /* @__PURE__ */ new Date()) return res.json({ valid: false, error: "Coupon has expired" });
      if (coupon.maxUses && (coupon.usedCount ?? 0) >= coupon.maxUses) return res.json({ valid: false, error: "Coupon usage limit reached" });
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
        maxDiscountAmount: coupon.maxDiscountAmount ?? null
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/invoices/:userId", userAuth, async (req, res) => {
    try {
      const { userId } = req.params;
      if (req.userId !== userId) return res.status(403).json({ error: "Forbidden" });
      const invoiceList = await storage.getInvoicesByUser(userId);
      res.json(invoiceList);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/invoices/:invoiceId/download", async (req, res) => {
    try {
      const invoiceId = parseInt(String(req.params.invoiceId), 10);
      if (!Number.isFinite(invoiceId) || invoiceId <= 0) {
        return res.status(400).json({ error: "Invalid invoice id" });
      }
      let userId = null;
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
      const finalAmount = inv.finalAmount ?? 0;
      const method = (inv.paymentMethod || "").toLowerCase();
      let walletPaise = 0;
      let razorpayPaise = 0;
      if (method === "wallet") {
        walletPaise = finalAmount;
      } else if (method === "razorpay") {
        razorpayPaise = finalAmount;
      } else if (method === "wallet+razorpay") {
        try {
          if (inv.appointmentId) {
            const txns = await storage.getTransactions(userId);
            const walletDebit = txns.find(
              (t) => t.appointmentId === inv.appointmentId && t.type === "payment"
            );
            if (walletDebit && (walletDebit.amount ?? 0) > 0) {
              walletPaise = Math.min(walletDebit.amount, finalAmount);
              razorpayPaise = Math.max(0, finalAmount - walletPaise);
            } else {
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
      let title = "Consultation";
      let subtitle = null;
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
      const { buildInvoicePdf: buildInvoicePdf2, resolveBrandLogoPath: resolveBrandLogoPath2 } = await Promise.resolve().then(() => (init_invoicePdf(), invoicePdf_exports));
      buildInvoicePdf2({
        invoiceNumber: inv.invoiceNumber,
        bookingId: inv.appointmentId ?? null,
        issueDate: inv.createdAt instanceof Date ? inv.createdAt : new Date(inv.createdAt),
        paymentMethod: inv.paymentMethod || "",
        patient: {
          name: inv.userFullName || "Customer",
          email: inv.userEmail,
          phone: inv.userPhone
        },
        service: {
          title,
          subtitle,
          expertName: inv.doctorDisplayCode || inv.doctorName || null,
          expertType: inv.doctorType || null,
          appointmentDate: inv.appointmentDate || null,
          appointmentTime: inv.appointmentTime || null,
          mode: inv.appointmentMode || null
        },
        amounts: {
          base: inv.amount ?? 0,
          discount: inv.discount ?? 0,
          finalAmount,
          walletPaise,
          razorpayPaise,
          couponCode: inv.couponCode || null
        },
        brand: {
          name: "Imperfectly",
          address: "C-1401, Sector 2, Palam Vihar, Gurugram, Haryana 122017, India",
          email: "admin@imperfectly.co",
          phone: "+91 8448073838",
          logoPath: resolveBrandLogoPath2()
        }
      }, res);
    } catch (error) {
      if (!res.headersSent) {
        res.status(500).json({ error: error.message });
      } else {
        try {
          res.end();
        } catch {
        }
      }
    }
  });
  app2.get("/api/wallet/:userId/portal-purchases", userAuth, async (req, res) => {
    try {
      const { userId } = req.params;
      const authedUserId = req.userId;
      if (userId !== authedUserId) return res.status(403).json({ error: "Forbidden" });
      const purchases = await storage.getPortalToolPurchases(userId);
      res.json(purchases);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/wallet/portal-purchases", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const doc = await storage.getDoctorById(doctorId);
      if (!doc || !doc.userId) return res.status(404).json({ error: "Expert account not linked to a user" });
      const purchases = await storage.getPortalToolPurchases(doc.userId);
      res.json(purchases);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/wallet/portal-purchases", adminAuth, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const purchases = await storage.getAllPortalToolPurchases(limit != null ? { limit, offset } : void 0);
      res.json(purchases);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/wallet/transactions", adminAuth, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const txns = await storage.getAllTransactions(limit != null ? { limit, offset } : void 0);
      res.json(txns);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/wallet/invoices", adminAuth, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const invs = await storage.getAllInvoices(limit != null ? { limit, offset } : void 0);
      res.json(invs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/wallet/refund", adminAuth, async (req, res) => {
    try {
      const { userId, amount, description, appointmentId } = req.body;
      if (!userId || !amount) return res.status(400).json({ error: "Missing fields" });
      const walletTx = await db.transaction(async (tx2) => {
        const t = await storage.refundToWallet(userId, amount, description || "Admin manual refund", appointmentId, tx2);
        await enqueueEvent("wallet.transaction", "wallet_transaction", String(t?.id ?? `admin-refund-${Date.now()}`), {
          userId,
          type: "refund",
          amount,
          description: description || "Admin manual refund",
          appointmentId: appointmentId ?? null,
          status: "completed",
          balanceAfter: t.newBalance
        }, tx2);
        return t;
      });
      const wallet = await storage.getOrCreateWallet(userId);
      res.json({ success: true, balance: wallet.balance, transaction: walletTx });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/corporate/validate-code", userAuth, async (req, res) => {
    try {
      const { code } = req.body || {};
      if (!code || !code.trim()) return res.status(400).json({ error: "Code is required" });
      const company = await storage.getCorporateCompanyByCode(code.trim());
      if (!company) return res.status(404).json({ error: "Invalid code. Please check with your HR team and try again." });
      res.json({ id: company.id, name: company.name });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/corporate/wellness-result", userAuth, async (req, res) => {
    try {
      const { companyId, userName, userEmail, overallPct, overallLabel, categoryResults } = req.body || {};
      if (!companyId || !userName || overallPct === void 0 || !overallLabel || !categoryResults) {
        return res.status(400).json({ error: "Missing required fields" });
      }
      const userId = req.userId ?? null;
      const pct = Math.round(overallPct);
      const catResultsParsed = (() => {
        try {
          return typeof categoryResults === "string" ? JSON.parse(categoryResults) : categoryResults;
        } catch {
          return [];
        }
      })();
      const row = await storage.createCorporateWellnessResult({
        companyId: parseInt(companyId, 10),
        userId,
        userName,
        userEmail: userEmail || null,
        overallPct: pct,
        overallLabel,
        categoryResults: typeof categoryResults === "string" ? categoryResults : JSON.stringify(categoryResults)
      });
      fireAndForget((async () => {
        const meta = getWellnessOverallMeta(pct);
        const content = buildWellnessEmailContent({
          name: userName,
          overallPct: pct,
          overallLabel,
          overallEmoji: meta.emoji,
          advice: meta.advice,
          categoryResults: catResultsParsed
        });
        const sends = [];
        if (userEmail) {
          sends.push(sendMail({ to: userEmail, subject: content.subject, html: content.html, text: content.text, suppressAdminBcc: false }));
        }
        const companyRow = await storage.getCorporateCompanyById(parseInt(companyId, 10)).catch(() => null);
        const companyDisplay = companyRow?.name || `Company #${companyId}`;
        const adminSubject = `[Corporate Wellness] New submission \u2014 ${companyDisplay} \u2014 ${overallLabel} (${pct}%)`;
        const adminHtml = `<!DOCTYPE html><html><body style="font-family:sans-serif;background:#f5f5f5;padding:24px;">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:28px;box-shadow:0 2px 12px rgba(0,0,0,0.07);">
  <h2 style="margin:0 0 4px;color:#FF6B2C;">New Corporate Wellness Submission</h2>
  <p style="margin:0 0 20px;color:#6b6b6b;font-size:14px;">Received via Imperfectly</p>
  <table style="width:100%;border-collapse:collapse;">
    <tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;width:40%;">Company</td><td style="padding:8px 0;font-weight:600;color:#1a1a1a;">${companyDisplay}</td></tr>
    <tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;">Employee</td><td style="padding:8px 0;font-weight:600;color:#1a1a1a;">${userName}</td></tr>
    ${userEmail ? `<tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;">Email</td><td style="padding:8px 0;color:#1a1a1a;">${userEmail}</td></tr>` : ""}
    <tr><td style="padding:8px 0;color:#6b6b6b;font-size:14px;">Overall Score</td><td style="padding:8px 0;font-weight:700;font-size:18px;color:${pct >= 80 ? "#43A047" : pct >= 60 ? "#66BB6A" : pct >= 40 ? "#FB8C00" : "#E53935"};">${meta.emoji} ${pct}% \u2014 ${overallLabel}</td></tr>
  </table>
</div>
</body></html>`;
        const adminText = `New Corporate Wellness Submission
Company: ${companyDisplay}
Employee: ${userName}${userEmail ? `
Email: ${userEmail}` : ""}
Overall: ${pct}% \u2014 ${overallLabel}`;
        sends.push(sendMail({ to: ADMIN_BCC, subject: adminSubject, html: adminHtml, text: adminText, suppressAdminBcc: true }));
        await Promise.all(sends);
        return { ok: true };
      })(), "email:corporate-wellness");
      res.status(201).json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/corporate-companies/:id/results", adminAuth, async (req, res) => {
    try {
      const results = await storage.getCorporateWellnessResults(parseInt(req.params.id, 10));
      res.json(results);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/corporate-companies", adminAuth, async (_req, res) => {
    try {
      res.json(await storage.getCorporateCompanies());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/corporate-companies", adminAuth, async (req, res) => {
    try {
      const { name, details } = req.body || {};
      if (!name || !name.trim()) return res.status(400).json({ error: "Company name is required" });
      const company = await storage.createCorporateCompany({ name: name.trim(), details: details?.trim() || null });
      res.status(201).json(company);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/corporate-companies/:id", adminAuth, async (req, res) => {
    try {
      await storage.deleteCorporateCompany(parseInt(req.params.id, 10));
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/coupons", adminAuth, async (_req, res) => {
    try {
      res.json(await storage.getAllCoupons());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/coupons", adminAuth, async (req, res) => {
    try {
      const c = await storage.createCoupon(req.body);
      res.json(c);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/admin/coupons/:id", adminAuth, async (req, res) => {
    try {
      const c = await storage.updateCoupon(parseInt(req.params.id), req.body);
      res.json(c);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/coupons/:id", adminAuth, async (req, res) => {
    try {
      await storage.deleteCoupon(parseInt(req.params.id));
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/sync/stats", adminAuth, async (_req, res) => {
    try {
      res.json(await getSyncStats());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/admin/sync/events", adminAuth, async (req, res) => {
    try {
      const limit = Math.min(parseInt(String(req.query.limit ?? "100")), 500);
      res.json(await getRecentEvents(limit));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/admin/sync/retry-all", adminAuth, async (_req, res) => {
    try {
      const count2 = await retryFailedEvents();
      res.json({ queued: count2 });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/admin/sync/retry/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ok = await retryEvent(id);
      if (!ok) return res.status(404).json({ error: "Event not found" });
      res.json({ queued: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/admin/worksheets", adminAuth, async (_req, res) => {
    try {
      res.json(await storage.getWorksheets());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/worksheets", async (_req, res) => {
    try {
      res.json(await storage.getWorksheets());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/worksheets/:id/view", async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ws = await storage.getWorksheetById(id);
      if (!ws) return res.status(404).json({ error: "Worksheet not found" });
      const fileUrl = ws.fileUrl;
      if (fileUrl.startsWith("http://") || fileUrl.startsWith("https://")) {
        return res.redirect(302, fileUrl);
      }
      const localPath = fileUrl.startsWith("/") ? fileUrl : `/${fileUrl}`;
      const abs = __require("path").resolve(process.cwd(), localPath.replace(/^\//, ""));
      const { createReadStream: createReadStream2, existsSync: existsSync9 } = __require("fs");
      if (!existsSync9(abs)) return res.status(404).json({ error: "File not found" });
      res.set("Content-Type", ws.fileType || "application/octet-stream");
      res.set("Content-Disposition", `inline; filename="${ws.fileName}"`);
      createReadStream2(abs).pipe(res);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/worksheets/:id/download", async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ws = await storage.getWorksheetById(id);
      if (!ws) return res.status(404).json({ error: "Worksheet not found" });
      res.set("Content-Type", ws.fileType);
      res.set("Content-Disposition", `attachment; filename="${ws.fileName}"`);
      const { stream: wsStream, contentType: wsCT } = await streamPrivateObject(ws.fileUrl);
      if (wsCT && !ws.fileType) res.set("Content-Type", wsCT);
      wsStream.on("error", (streamErr) => {
        console.error("[worksheets] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      wsStream.pipe(res);
    } catch (error) {
      const msg = error?.message ?? String(error);
      const code = error?.code ?? error?.name ?? "";
      const isNotFound = code === "ENOENT" || code === "NoSuchKey" || msg.includes("not found") || msg.includes("NoSuchKey");
      res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : msg });
    }
  });
  app2.post("/api/admin/worksheets", adminAuth, async (req, res) => {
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
      const extMap = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/x-png": "png" };
      const ext = extMap[fileType] ?? "bin";
      const diskName = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const fileUrl = await uploadPublicSubdirFile("worksheets", diskName, fileBuffer, normalizedType);
      const ws = await storage.createWorksheet({ title, description: description || "", fileName, fileType: normalizedType, fileUrl });
      res.status(201).json({ id: ws.id, title: ws.title, description: ws.description, fileName: ws.fileName, fileType: ws.fileType, fileUrl: ws.fileUrl, createdAt: ws.createdAt });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/worksheets/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ws = await storage.getWorksheetById(id);
      if (ws) {
        try {
          if (ws.fileUrl.startsWith("s3:")) {
            await deleteObject(ws.fileUrl.slice(3));
          } else if (ws.fileUrl.startsWith("http://") || ws.fileUrl.startsWith("https://")) {
            const match = ws.fileUrl.match(/uploads\/worksheets\/[^?#]+/);
            if (match) await deleteObject(match[0]);
          } else {
            const resolved = await resolveDownloadUrl(ws.fileUrl);
            if (resolved.kind === "local" && fs4.existsSync(resolved.diskPath)) {
              fs4.unlinkSync(resolved.diskPath);
            }
          }
        } catch {
        }
      }
      await storage.deleteWorksheet(id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/expert/worksheets/:id/share", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const worksheetId = parseInt(req.params.id, 10);
      if (isNaN(worksheetId)) return res.status(400).json({ error: "Invalid worksheet id" });
      const { privatePatientIds } = req.body;
      if (!Array.isArray(privatePatientIds) || privatePatientIds.length === 0) {
        return res.status(400).json({ error: "privatePatientIds must be a non-empty array" });
      }
      const result = await storage.shareWorksheet(worksheetId, doctorId, privatePatientIds);
      res.json({ shared: result.sharedCount, message: `Shared with ${result.sharedCount} patient(s)` });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/patient/worksheets", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const rows = await storage.getSharedWorksheetsByUserId(userId);
      res.json(rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/portal-tools", adminAuth, async (_req, res) => {
    try {
      res.json(await storage.getAllPortalTools());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/portal-tools", adminAuth, async (req, res) => {
    try {
      const { name, description, price, currency, audience, category } = req.body || {};
      if (!name || typeof name !== "string" || !name.trim()) return res.status(400).json({ error: "name is required" });
      if (price === void 0 || price === null || isNaN(Number(price))) return res.status(400).json({ error: "price (integer paise) is required" });
      const validAudiences = ["patients", "experts", "both"];
      const aud = audience || "both";
      if (!validAudiences.includes(aud)) return res.status(400).json({ error: `audience must be one of: ${validAudiences.join(", ")}` });
      const rawContentUrl = req.body.contentUrl?.trim() || null;
      if (rawContentUrl) {
        try {
          const u = new URL(rawContentUrl);
          if (!["http:", "https:"].includes(u.protocol)) throw new Error();
        } catch {
          return res.status(400).json({ error: "contentUrl must be a valid http or https URL" });
        }
      }
      const tool = await storage.createPortalTool({
        name: name.trim(),
        description: (description || "").trim(),
        price: Math.round(Number(price)),
        currency: (currency || "INR").trim().toUpperCase(),
        audience: aud,
        category: category?.trim() || null,
        contentUrl: rawContentUrl
      });
      res.status(201).json(tool);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.patch("/api/admin/portal-tools/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const { name, description, price, currency, audience, category, isActive } = req.body || {};
      const updates = {};
      if (name !== void 0) updates.name = String(name).trim();
      if (description !== void 0) updates.description = String(description).trim();
      if (price !== void 0) {
        const parsedPrice = Math.round(Number(price));
        if (isNaN(parsedPrice)) return res.status(400).json({ error: "price must be a valid integer (paise)" });
        updates.price = parsedPrice;
      }
      if (currency !== void 0) updates.currency = String(currency).trim().toUpperCase();
      if (audience !== void 0) {
        const validAudiences = ["patients", "experts", "both"];
        const aud = String(audience);
        if (!validAudiences.includes(aud)) return res.status(400).json({ error: `audience must be one of: ${validAudiences.join(", ")}` });
        updates.audience = aud;
      }
      if (category !== void 0) updates.category = category ? String(category).trim() : null;
      if (isActive !== void 0) updates.isActive = Boolean(isActive);
      if ("contentUrl" in req.body) {
        const rawCU = req.body.contentUrl ? String(req.body.contentUrl).trim() : null;
        if (rawCU) {
          try {
            const u = new URL(rawCU);
            if (!["http:", "https:"].includes(u.protocol)) throw new Error();
          } catch {
            return res.status(400).json({ error: "contentUrl must be a valid http or https URL" });
          }
        }
        updates.contentUrl = rawCU;
      }
      const tool = await storage.updatePortalTool(id, updates);
      if (!tool) return res.status(404).json({ error: "Tool not found" });
      res.json(tool);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/admin/portal-tools/:id", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      await storage.deletePortalTool(id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/admin/portal-tools/purchases", adminAuth, async (req, res) => {
    try {
      const rawLimit = parseInt(String(req.query.limit ?? "200"));
      const rawOffset = parseInt(String(req.query.offset ?? "0"));
      const limit = isNaN(rawLimit) || rawLimit < 1 ? 200 : Math.min(rawLimit, 500);
      const offset = isNaN(rawOffset) || rawOffset < 0 ? 0 : rawOffset;
      const purchases = await storage.getAllPortalToolPurchases({ limit, offset });
      res.json(purchases);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/admin/portal-tools/purchases/:id/refund", adminAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid purchase id" });
      const result = await storage.refundPortalToolPurchase(id);
      notifyPortalToolRefund({
        buyerUserId: result.buyerUserId,
        toolName: result.toolName,
        amountRefunded: result.amountRefunded,
        newBalance: result.newBalance
      });
      res.json({ success: true, newBalance: result.newBalance });
    } catch (error) {
      if (error.message === "Purchase not found") return res.status(404).json({ error: error.message });
      if (error.message === "Purchase has already been refunded") return res.status(409).json({ error: error.message });
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/bridge/wallet-balance", async (req, res) => {
    try {
      const secret = req.headers["x-bridge-secret"];
      if (!PORTAL_BRIDGE_SECRET || secret !== PORTAL_BRIDGE_SECRET) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const userEmail = req.headers["x-user-email"];
      if (!userEmail || typeof userEmail !== "string") {
        return res.status(400).json({ error: "X-User-Email header is required" });
      }
      const user = await storage.getUserByEmail(userEmail.trim().toLowerCase());
      const doctor = !user ? await storage.getDoctorByEmail(userEmail.trim().toLowerCase()) : null;
      let userId = null;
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
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/bridge/portal-tools", async (req, res) => {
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
      let role = "patient";
      const doctor = await storage.getDoctorByEmail(normalizedEmail);
      if (doctor) role = "expert";
      const tools = await storage.getActivePortalTools(role);
      return res.json(tools);
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/bridge/portal-tools/purchase", async (req, res) => {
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
      const existingPurchase = await storage.getPortalToolPurchaseByIdempotencyKey(idempotencyKey);
      if (existingPurchase) {
        const wallet = await storage.getOrCreateWallet(existingPurchase.buyerUserId);
        return res.json({
          success: true,
          newBalance: wallet.balance,
          purchaseId: existingPurchase.id,
          idempotent: true
        });
      }
      const [user, doctor] = await Promise.all([
        storage.getUserByEmail(normalizedEmail),
        storage.getDoctorByEmail(normalizedEmail)
      ]);
      const buyerRole = doctor ? "expert" : "patient";
      let buyerUserId = null;
      if (doctor?.userId) {
        buyerUserId = doctor.userId;
      } else if (user) {
        buyerUserId = user.id;
      }
      if (!buyerUserId) {
        return res.status(404).json({ error: "Buyer user not found" });
      }
      const [tool, patientUserForEmail] = await Promise.all([
        storage.getPortalTool(Number(toolId)),
        forPatientEmail && typeof forPatientEmail === "string" ? storage.getUserByEmail(forPatientEmail.trim().toLowerCase()) : Promise.resolve(null)
      ]);
      if (!tool) return res.status(404).json({ error: "Tool not found" });
      if (!tool.isActive) return res.status(400).json({ error: "Tool is not active" });
      let forPatientId = null;
      if (forPatientEmail && typeof forPatientEmail === "string") {
        if (buyerRole !== "expert") {
          return res.status(403).json({ error: "forPatientEmail is only valid for expert buyers" });
        }
        if (!patientUserForEmail) {
          return res.status(404).json({ error: "forPatientEmail user not found" });
        }
        forPatientId = patientUserForEmail.id;
      }
      if (tool.audience === "patients" && buyerRole !== "patient") {
        return res.status(403).json({ error: "This tool is only available to patients" });
      }
      if (tool.audience === "experts" && buyerRole !== "expert") {
        return res.status(403).json({ error: "This tool is only available to experts" });
      }
      try {
        const result = await storage.purchasePortalTool({
          buyerUserId,
          toolId: tool.id,
          toolName: tool.name,
          price: tool.price,
          forPatientId,
          idempotencyKey
        });
        return res.json({ success: true, newBalance: result.newBalance, purchaseId: result.purchaseId });
      } catch (purchaseErr) {
        if (purchaseErr.message === "Insufficient wallet balance") {
          return res.status(402).json({ error: "Insufficient wallet balance \u2014 please top up in the Imperfectly app" });
        }
        if (purchaseErr.code === "23505") {
          const race = await storage.getPortalToolPurchaseByIdempotencyKey(idempotencyKey);
          if (race) {
            const wallet = await storage.getOrCreateWallet(buyerUserId);
            return res.json({ success: true, newBalance: wallet.balance, purchaseId: race.id, idempotent: true });
          }
        }
        throw purchaseErr;
      }
    } catch (error) {
      console.error("[portal-bridge] purchase error:", error?.message ?? error);
      return res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/bridge/my-purchases", async (req, res) => {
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
        storage.getDoctorByEmail(normalizedEmail)
      ]);
      let userId = null;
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
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/medical-records/:userId", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const records = await storage.getMedicalRecords(req.params.userId);
      res.json(records);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/medical-records/:userId/:id/download", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const rec = await storage.getMedicalRecordById(parseInt(req.params.id));
      if (!rec || rec.userId !== userId) return res.status(404).json({ error: "Not found" });
      const safeFilename = rec.title.replace(/[^a-z0-9._-]/gi, "_");
      res.set("Content-Type", rec.fileType);
      res.set("Content-Disposition", `attachment; filename="${safeFilename}"`);
      const { stream, contentType } = await streamPrivateObject(rec.fileUrl);
      if (contentType && !rec.fileType) res.set("Content-Type", contentType);
      stream.on("error", (streamErr) => {
        console.error("[medical-records] stream error:", streamErr.message);
        if (!res.headersSent) res.status(500).json({ error: "File read error" });
        else res.destroy();
      });
      stream.pipe(res);
    } catch (error) {
      const msg = error?.message ?? String(error);
      const code = error?.code ?? error?.name ?? "";
      const isNotFound = code === "ENOENT" || code === "NoSuchKey" || msg.includes("not found") || msg.includes("NoSuchKey") || msg.includes("ENOENT");
      console.error("[medical-records] download error:", msg);
      if (!res.headersSent) res.status(isNotFound ? 404 : 500).json({ error: isNotFound ? "File not found" : "Could not retrieve file" });
    }
  });
  app2.post("/api/medical-records/:userId", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const { title, fileType, fileData } = req.body;
      if (!title || !fileType || !fileData) return res.status(400).json({ error: "title, fileType, fileData required" });
      const rawBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
      const fileBuffer = Buffer.from(rawBase64, "base64");
      if (fileBuffer.length > 5 * 1024 * 1024) return res.status(400).json({ error: "File too large (max 5MB)" });
      const extMap = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg" };
      const ext = extMap[fileType] ?? "bin";
      const diskName = `mr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const fileUrl = await uploadPrivateFile(diskName, fileBuffer, fileType);
      const rec = await storage.createMedicalRecord({ userId, title, fileType, fileUrl });
      res.status(201).json(rec);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/medical-records/:userId/:id", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const rec = await storage.getMedicalRecordById(parseInt(req.params.id));
      if (!rec || rec.userId !== userId) return res.status(404).json({ error: "Not found" });
      const { title } = req.body;
      if (!title) return res.status(400).json({ error: "title required" });
      const updated = await storage.updateMedicalRecord(parseInt(req.params.id), userId, title);
      res.json(updated);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/medical-records/:userId/:id", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const rec = await storage.getMedicalRecordById(parseInt(req.params.id));
      if (!rec || rec.userId !== userId) return res.status(404).json({ error: "Not found" });
      try {
        if (rec.fileUrl.startsWith("s3:")) {
          await deleteObject(rec.fileUrl.slice(3));
        } else {
          const resolved = await resolveDownloadUrl(rec.fileUrl);
          if (resolved.kind === "local" && fs4.existsSync(resolved.diskPath)) {
            fs4.unlinkSync(resolved.diskPath);
          }
        }
      } catch {
      }
      await storage.deleteMedicalRecord(parseInt(req.params.id));
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/emergency-contact/:userId", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const ec = await storage.getEmergencyContact(req.params.userId);
      res.json(ec || null);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/emergency-contact/:userId", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const { name, phone, relation } = req.body;
      if (!name || !phone || !relation) return res.status(400).json({ error: "name, phone, relation required" });
      const ec = await storage.upsertEmergencyContact(userId, { name, phone, relation });
      res.json(ec);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/patient-notes/:userId", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const notes = await storage.getPatientNotes(req.params.userId);
      res.json(notes);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.post("/api/patient-notes/:userId", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const { content } = req.body;
      if (!content?.trim()) return res.status(400).json({ error: "content required" });
      const note = await storage.createPatientNote(userId, content.trim());
      res.status(201).json(note);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.put("/api/patient-notes/:userId/:id", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const notes = await storage.getPatientNotes(userId);
      const noteId = parseInt(req.params.id);
      const found = notes.find((n) => n.id === noteId);
      if (!found) return res.status(404).json({ error: "Not found" });
      if (found.type !== "patient") return res.status(403).json({ error: "Doctor notes are read-only" });
      const { content } = req.body;
      if (!content?.trim()) return res.status(400).json({ error: "content required" });
      const note = await storage.updatePatientNote(noteId, content.trim());
      res.json(note);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.delete("/api/patient-notes/:userId/:id", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      if (userId !== req.params.userId) return res.status(403).json({ error: "Forbidden" });
      const notes = await storage.getPatientNotes(userId);
      const noteId = parseInt(req.params.id);
      const found = notes.find((n) => n.id === noteId);
      if (!found) return res.status(404).json({ error: "Not found" });
      if (found.type !== "patient") return res.status(403).json({ error: "Doctor notes are read-only" });
      await storage.deletePatientNote(noteId);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/service-catalogue", async (_req, res) => {
    try {
      const data = await storage.getServiceCatalogueWithSubcategories();
      res.json(data);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/service-categories", async (_req, res) => {
    try {
      const data = await storage.getServiceCatalogueWithSubcategories();
      res.json(data);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/service-categories/:id/subcategories", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const cat = await storage.getServiceCategoryById(id);
      if (!cat || !cat.isActive) return res.status(404).json({ error: "Category not found" });
      const subs = await storage.getSubcategoriesForCategory(id, false);
      res.json(subs);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/service-categories/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const cat = await storage.getServiceCategoryById(id);
      if (!cat || !cat.isActive) return res.status(404).json({ error: "Category not found" });
      const subs = await storage.getSubcategoriesForCategory(id, false);
      res.json({ category: cat, subcategories: subs });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/service-subcategories/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const row = await storage.getServiceSubcategoryWithCategory(id);
      if (!row || !row.subcategory.isActive) return res.status(404).json({ error: "Subcategory not found" });
      res.json(row);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/services/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const result = await storage.getService(id);
      if (!result) return res.status(404).json({ error: "Service not found" });
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/packages/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const result = await storage.getPackage(id);
      if (!result) return res.status(404).json({ error: "Package not found" });
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/search", async (req, res) => {
    try {
      const { q, expertType, city, language, feeMin, feeMax, rating, mode, experience, speciality, pinCode, category, date, qualification } = req.query;
      const feeMinN = feeMin ? parseInt(feeMin) : void 0;
      const dateStr = date;
      const validDate = dateStr && !isNaN(new Date(dateStr).getTime()) ? dateStr : void 0;
      const feeMaxN = feeMax ? parseInt(feeMax) : void 0;
      const [experts, services, packages] = await Promise.all([
        storage.searchExperts({
          q,
          expertType,
          city,
          language,
          feeMin: feeMinN,
          feeMax: feeMaxN,
          rating: rating ? parseFloat(rating) : void 0,
          mode,
          experience: experience ? parseInt(experience) : void 0,
          speciality,
          pinCode,
          date: validDate,
          qualification
        }),
        storage.searchServices({ q, category, mode, feeMin: feeMinN, feeMax: feeMaxN }),
        storage.searchPackages({ q, feeMin: feeMinN, feeMax: feeMaxN })
      ]);
      res.json({ experts, services, packages });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
  app2.get("/api/expert/private-patients/:patientId/homework", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const patientId = parseInt(req.params.patientId, 10);
      if (isNaN(patientId)) return res.status(400).json({ error: "Invalid patient id" });
      const owned = await storage.isPrivatePatientOwnedByDoctor(patientId, doctorId);
      if (!owned) return res.status(403).json({ error: "Access denied" });
      const rows = await storage.getHomeworkByPrivatePatient(patientId, doctorId);
      res.json(rows);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/expert/private-patients/:patientId/homework", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const patientId = parseInt(req.params.patientId, 10);
      if (isNaN(patientId)) return res.status(400).json({ error: "Invalid patient id" });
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
        allowMultipleSubmissions: req.body.allowMultipleSubmissions === true || req.body.allowMultipleSubmissions === "true"
      });
      res.status(201).json(hw);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.patch("/api/expert/homework/:id", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const hw = await storage.markHomeworkReviewed(id, doctorId);
      if (!hw) return res.status(404).json({ error: "Not found" });
      res.json(hw);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.delete("/api/expert/homework/:id", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const [assignment, submissions] = await Promise.all([
        storage.getHomeworkAssignmentByIdForDoctor(id, doctorId),
        storage.getHomeworkSubmissionsForExpert(id, doctorId)
      ]);
      await storage.deleteHomeworkAssignment(id, doctorId);
      const fileUrls = [
        ...assignment?.patientFileUrl ? [assignment.patientFileUrl] : [],
        ...submissions.map((s) => s.fileUrl).filter(Boolean)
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
            if (resolved.kind === "local" && fs4.existsSync(resolved.diskPath)) {
              fs4.unlinkSync(resolved.diskPath);
            }
          }
        } catch {
        }
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/expert/homework/:id/submissions", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const subs = await storage.getHomeworkSubmissionsForExpert(id, doctorId);
      res.json(subs);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/homework", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const rows = await storage.getHomeworkByUser(userId);
      res.json(rows);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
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
    }
  });
  const HW_MIME_EXT = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "application/pdf": "pdf"
  };
  app2.patch("/api/homework/:id/submit", userAuth, uploadHomeworkFile.single("file"), async (req, res) => {
    try {
      const userId = req.userId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const response = (req.body.response ?? "").trim();
      if (!response) return res.status(400).json({ error: "response is required" });
      const [existing] = await db.select({ patientFileUrl: homeworkAssignments.patientFileUrl }).from(homeworkAssignments).where(and3(eq3(homeworkAssignments.id, id), eq3(homeworkAssignments.linkedUserId, userId))).limit(1);
      let fileUrl = null;
      let newlyUploadedKey = null;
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
        if (newlyUploadedKey) {
          try {
            await deleteObjectChecked(newlyUploadedKey);
          } catch {
          }
        }
        return res.status(404).json({ error: "Assignment not found or not yours" });
      }
      const oldFileUrl = existing?.patientFileUrl;
      if (oldFileUrl && fileUrl) {
        try {
          const key = urlToStorageKey(oldFileUrl);
          if (key) await deleteObjectChecked(key);
        } catch {
        }
      }
      res.json(hw);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/homework/:id/submissions", userAuth, uploadHomeworkFile.single("file"), async (req, res) => {
    try {
      const userId = req.userId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const response = (req.body.response ?? "").trim();
      if (!response) return res.status(400).json({ error: "response is required" });
      const [existing] = await db.select({ patientFileUrl: homeworkAssignments.patientFileUrl }).from(homeworkAssignments).where(and3(eq3(homeworkAssignments.id, id), eq3(homeworkAssignments.linkedUserId, userId))).limit(1);
      let fileUrl = null;
      let newlyUploadedKey = null;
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
        if (newlyUploadedKey) {
          try {
            await deleteObjectChecked(newlyUploadedKey);
          } catch {
          }
        }
        return res.status(404).json({ error: "Assignment not found, not yours, or multiple submissions not allowed" });
      }
      const oldFileUrl = existing?.patientFileUrl;
      if (oldFileUrl && fileUrl) {
        try {
          const key = urlToStorageKey(oldFileUrl);
          if (key) await deleteObjectChecked(key);
          await db.update(homeworkAssignments).set({ patientFileUrl: null }).where(eq3(homeworkAssignments.id, id));
        } catch {
        }
      }
      res.status(201).json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/homework/:id/submissions", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const subs = await storage.getHomeworkSubmissions(id, userId);
      res.json(subs);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/expert/available-packages", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
      const result = await Promise.all(pkgs.rows.map(async (pkg) => {
        const phases = await db.execute(drizzleSql`
          SELECT id, name, description, price, is_active, sort_order FROM admin_package_phases
          WHERE package_id = ${pkg.id} ORDER BY sort_order
        `);
        const phasesWithSessions = await Promise.all(phases.rows.map(async (ph) => {
          const sessions = await db.execute(drizzleSql`
            SELECT session_type, session_count FROM admin_phase_session_types WHERE phase_id = ${ph.id}
          `);
          return { ...ph, sessions: sessions.rows };
        }));
        return { ...pkg, phases: phasesWithSessions };
      }));
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/expert/private-patients/:id/packages", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
      const result = await Promise.all(assignments.rows.map(async (a) => {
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
        const phasesWithSessions = await Promise.all(phases.rows.map(async (ph) => {
          const sessions = await db.execute(drizzleSql`
            SELECT session_type, session_count FROM admin_phase_session_types WHERE phase_id = ${ph.id}
          `);
          return { ...ph, sessions: sessions.rows };
        }));
        return { id: a.id, packageId: a.package_id, packageName: a.name, packageDescription: a.description, packageIsActive: a.is_active, createdAt: a.created_at, phases: phasesWithSessions };
      }));
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/expert/private-patients/:id/packages", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.delete("/api/expert/private-patients/:id/packages/:assignmentId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const patientId = parseInt(req.params.id, 10);
      const assignmentId = parseInt(req.params.assignmentId, 10);
      const patient = await storage.getExpertPrivatePatientById(patientId, doctorId);
      if (!patient) return res.status(403).json({ error: "Access denied" });
      await db.execute(drizzleSql`
        DELETE FROM patient_package_assignments WHERE id = ${assignmentId} AND patient_id = ${patientId}
      `);
      res.status(204).send();
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.patch("/api/expert/private-patients/:id/packages/:assignmentId/phases/:phaseId", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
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
      const newActive = isActive !== void 0 ? isActive : cur.is_active;
      const newLocked = isLocked !== void 0 ? isLocked : cur.is_locked;
      await db.execute(drizzleSql`
        INSERT INTO patient_package_phase_settings (assignment_id, phase_id, is_active, is_locked)
        VALUES (${assignmentId}, ${phaseId}, ${newActive}, ${newLocked})
        ON CONFLICT (assignment_id, phase_id) DO UPDATE SET is_active = ${newActive}, is_locked = ${newLocked}
      `);
      const [updated] = (await db.execute(drizzleSql`
        SELECT * FROM patient_package_phase_settings WHERE assignment_id = ${assignmentId} AND phase_id = ${phaseId}
      `)).rows;
      res.json(updated);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/patient/my-experts", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const doctorIdSet = /* @__PURE__ */ new Set();
      const appts = await storage.getAppointmentsByUser(userId);
      for (const a of appts) if (a.doctorId) doctorIdSet.add(a.doctorId);
      const referrals = await storage.getPatientReferrals(userId);
      for (const r of referrals) if (r.status === "active" && r.doctorId) doctorIdSet.add(r.doctorId);
      const privRows = await db.execute(drizzleSql`
        SELECT doctor_id FROM expert_private_patients
        WHERE linked_user_id = ${userId}
      `);
      for (const row of privRows.rows) if (row.doctor_id) doctorIdSet.add(Number(row.doctor_id));
      const convRows = await db.execute(drizzleSql`
        SELECT doctor_id FROM dm_conversations
        WHERE patient_user_id = ${userId}
      `);
      for (const row of convRows.rows) if (row.doctor_id) doctorIdSet.add(Number(row.doctor_id));
      if (doctorIdSet.size === 0) return res.json([]);
      const ids = Array.from(doctorIdSet);
      const experts = await db.select({
        id: doctors.id,
        name: doctors.name,
        expertType: doctors.expertType,
        photoUrl: doctors.photoUrl
      }).from(doctors).where(and3(inArray3(doctors.id, ids), eq3(doctors.status, "active"))).orderBy(doctors.name);
      return res.json(experts);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/patient/packages", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      const patientResult = await db.execute(drizzleSql`
        SELECT id FROM expert_private_patients WHERE linked_user_id = ${userId} LIMIT 1
      `);
      if (!patientResult.rows.length) return res.json([]);
      const patientId = patientResult.rows[0].id;
      const assignments = await db.execute(drizzleSql`
        SELECT ppa.id, ppa.package_id, ppa.created_at,
               ap.name, ap.description, ap.is_active
        FROM patient_package_assignments ppa
        JOIN admin_packages ap ON ap.id = ppa.package_id
        WHERE ppa.patient_id = ${patientId}
        ORDER BY ppa.created_at DESC
      `);
      const result = await Promise.all(assignments.rows.map(async (a) => {
        const phases = await db.execute(drizzleSql`
          SELECT ph.id, ph.name, ph.description, ph.price, ph.is_active, ph.sort_order,
                 COALESCE(ps.is_active, true) as patient_is_active,
                 COALESCE(ps.is_locked, false) as patient_is_locked
          FROM admin_package_phases ph
          LEFT JOIN patient_package_phase_settings ps ON ps.phase_id = ph.id AND ps.assignment_id = ${a.id}
          WHERE ph.package_id = ${a.package_id}
          ORDER BY ph.sort_order
        `);
        const phasesWithSessions = await Promise.all(phases.rows.map(async (ph) => {
          const sessions = await db.execute(drizzleSql`
            SELECT session_type, session_count FROM admin_phase_session_types WHERE phase_id = ${ph.id}
          `);
          return { ...ph, sessions: sessions.rows };
        }));
        return { id: a.id, packageId: a.package_id, packageName: a.name, packageDescription: a.description, packageIsActive: a.is_active, createdAt: a.created_at, phases: phasesWithSessions };
      }));
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  const adminTemplatePath = path6.resolve(process.cwd(), "server", "templates", "admin.html");
  if (fs4.existsSync(adminTemplatePath)) {
    app2.get("/admin", (_req, res) => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.send(fs4.readFileSync(adminTemplatePath, "utf-8"));
    });
  }
  const { dmEmitToRoom: dmEmitToRoom2, isDmRecipientActiveInRoom: isDmRecipientActiveInRoom2 } = await Promise.resolve().then(() => (init_dm_emitter(), dm_emitter_exports));
  function eitherAuth(req, res, next) {
    const authHeader = req.headers["authorization"] || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    const userId = verifyUserToken(token);
    if (userId) {
      req.userId = userId;
      return next();
    }
    const doctorId = verifyExpertToken(token);
    if (doctorId) {
      req.doctorId = doctorId;
      return next();
    }
    return res.status(401).json({ error: "Unauthorized" });
  }
  async function patientHasDoctorRelationship(patientUserId, doctorId) {
    const appts = await storage.getAppointmentsByUser(patientUserId);
    if (appts.some((a) => a.doctorId === doctorId)) return true;
    const referrals = await storage.getPatientReferrals(patientUserId);
    if (referrals.some((r) => r.doctorId === doctorId && r.status === "active")) return true;
    const privRows = await db.execute(drizzleSql`
      SELECT 1 FROM expert_private_patients
      WHERE doctor_id = ${doctorId} AND linked_user_id = ${patientUserId} LIMIT 1
    `);
    if (privRows.rows.length > 0) return true;
    return false;
  }
  async function expertHasPatientRelationship(doctorId, patientUserId) {
    const appts = await storage.getAppointmentsByUser(patientUserId);
    if (appts.some((a) => a.doctorId === doctorId)) return true;
    const referrals = await storage.getPatientReferrals(patientUserId);
    if (referrals.some((r) => r.doctorId === doctorId && r.status === "active")) return true;
    const privRows = await db.execute(drizzleSql`
      SELECT 1 FROM expert_private_patients
      WHERE doctor_id = ${doctorId} AND linked_user_id = ${patientUserId} LIMIT 1
    `);
    if (privRows.rows.length > 0) return true;
    return false;
  }
  async function resolveConvRole(req, conv) {
    const authHeader = req.headers["authorization"] || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    const uid = verifyUserToken(token);
    if (uid && conv.patientUserId === uid) return "patient";
    const did = verifyExpertToken(token);
    if (did && conv.doctorId === did) return "expert";
    return null;
  }
  app2.post("/api/dm/conversations/start", eitherAuth, async (req, res) => {
    try {
      const callerUserId = req.userId;
      const callerDoctorId = req.doctorId;
      if (callerUserId) {
        const { doctorId } = req.body || {};
        if (!doctorId) return res.status(400).json({ error: "doctorId required" });
        const hasRel = await patientHasDoctorRelationship(callerUserId, Number(doctorId));
        if (!hasRel) return res.status(403).json({ error: "You can only message experts you have a connection with." });
        const conv = await storage.getOrCreateDmConversation(callerUserId, Number(doctorId));
        return res.json(conv);
      }
      if (callerDoctorId) {
        const { patientUserId } = req.body || {};
        if (!patientUserId) return res.status(400).json({ error: "patientUserId required" });
        const hasRel = await expertHasPatientRelationship(callerDoctorId, patientUserId);
        if (!hasRel) return res.status(403).json({ error: "You can only message patients you have a connection with." });
        const conv = await storage.getOrCreateDmConversation(patientUserId, callerDoctorId);
        return res.json(conv);
      }
      return res.status(401).json({ error: "Unauthorized" });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/dm/conversations", eitherAuth, async (req, res) => {
    try {
      const callerUserId = req.userId;
      const callerDoctorId = req.doctorId;
      if (callerUserId) {
        return res.json(await storage.getPatientDmConversations(callerUserId));
      }
      if (callerDoctorId) {
        return res.json(await storage.getExpertDmConversations(callerDoctorId));
      }
      return res.status(401).json({ error: "Unauthorized" });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/expert/dm/conversations", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      res.json(await storage.getExpertDmConversations(doctorId));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/expert/dm/conversations", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      const { patientUserId } = req.body || {};
      if (!patientUserId) return res.status(400).json({ error: "patientUserId required" });
      const hasRel = await expertHasPatientRelationship(doctorId, String(patientUserId));
      if (!hasRel) return res.status(403).json({ error: "You can only message patients you have a connection with." });
      const conv = await storage.getOrCreateDmConversation(String(patientUserId), doctorId);
      return res.json(conv);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/expert/dm/unread", expertAuth, async (req, res) => {
    try {
      const doctorId = req.doctorId;
      res.json({ unread: await storage.getTotalExpertUnreadCount(doctorId) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/dm/unread", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      res.json({ unread: await storage.getPatientTotalUnreadCount(userId) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/dm/read-all", userAuth, async (req, res) => {
    try {
      const userId = req.userId;
      await storage.markAllPatientMessagesRead(userId);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.get("/api/dm/conversations/:id/messages", eitherAuth, async (req, res) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid conversation id" });
      const conv = await storage.getDmConversationById(convId);
      if (!conv) return res.status(404).json({ error: "Conversation not found" });
      const role = await resolveConvRole(req, conv);
      if (!role) return res.status(403).json({ error: "Forbidden" });
      const before = req.query.before ? parseInt(req.query.before, 10) : void 0;
      const limit = req.query.limit ? Math.min(parseInt(req.query.limit, 10), 100) : 50;
      res.json(await storage.getDmMessages(convId, limit, before));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/dm/conversations/:id/messages", eitherAuth, async (req, res) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid conversation id" });
      const conv = await storage.getDmConversationById(convId);
      if (!conv) return res.status(404).json({ error: "Conversation not found" });
      const role = await resolveConvRole(req, conv);
      if (!role) return res.status(403).json({ error: "Forbidden" });
      const { content, fileUrl, fileName, fileMimeType } = req.body || {};
      if (!content?.trim() && !fileUrl) return res.status(400).json({ error: "content or fileUrl required" });
      const senderId = role === "patient" ? req.userId : String(req.doctorId);
      const recipientRole = role === "patient" ? "expert" : "patient";
      const recipientActorId = role === "patient" ? String(conv.doctorId) : conv.patientUserId;
      const skipPush = isDmRecipientActiveInRoom2(convId, recipientRole, recipientActorId);
      const msg = await createDmMessageAndNotify({
        conversationId: convId,
        senderRole: role,
        senderId,
        content: content?.trim() || null,
        fileUrl: fileUrl || null,
        fileName: fileName || null,
        fileMimeType: fileMimeType || null,
        skipPush
      });
      dmEmitToRoom2(`conv:${convId}`, "new_message", msg);
      const expertDoctorId = role === "patient" ? conv.doctorId : Number(senderId);
      const unread = await storage.getTotalExpertUnreadCount(expertDoctorId);
      dmEmitToRoom2(`expert:${expertDoctorId}`, "unread_count", { unread });
      if (role === "expert") {
        const patientUnread = await storage.getPatientTotalUnreadCount(conv.patientUserId);
        dmEmitToRoom2(`patient:${conv.patientUserId}`, "unread_count", { unread: patientUnread });
      }
      res.status(201).json(msg);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app2.post("/api/dm/conversations/:id/read", eitherAuth, async (req, res) => {
    try {
      const convId = parseInt(req.params.id, 10);
      if (isNaN(convId)) return res.status(400).json({ error: "Invalid id" });
      const conv = await storage.getDmConversationById(convId);
      if (!conv) return res.status(404).json({ error: "Not found" });
      const role = await resolveConvRole(req, conv);
      if (!role) return res.status(403).json({ error: "Forbidden" });
      await storage.markDmMessagesRead(convId, role);
      dmEmitToRoom2(`conv:${convId}`, "messages_read", { conversationId: convId, role });
      const unread = await storage.getTotalExpertUnreadCount(conv.doctorId);
      dmEmitToRoom2(`expert:${conv.doctorId}`, "unread_count", { unread });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  const DM_ALLOWED_MIMES = /* @__PURE__ */ new Set([
    // Images
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/heic",
    "image/heif",
    // Documents (non-executable)
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain",
    "text/csv"
  ]);
  const DM_ALLOWED_EXTENSIONS = /* @__PURE__ */ new Set([
    ".jpg",
    ".jpeg",
    ".png",
    ".gif",
    ".webp",
    ".heic",
    ".heif",
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".ppt",
    ".pptx",
    ".txt",
    ".csv"
  ]);
  const dmUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
  app2.post("/api/dm/attachment", eitherAuth, dmUpload.single("file"), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file" });
      const ext = path6.extname(req.file.originalname).toLowerCase();
      if (!DM_ALLOWED_MIMES.has(req.file.mimetype) || !DM_ALLOWED_EXTENSIONS.has(ext)) {
        return res.status(415).json({
          error: "File type not allowed. Accepted: images, PDF, Word, Excel, PowerPoint, plain text."
        });
      }
      const filename = `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
      const fileUrl = await uploadPublicSubdirFile("dm-attachments", filename, req.file.buffer, req.file.mimetype);
      res.json({ fileUrl, fileName: req.file.originalname, fileMimeType: req.file.mimetype });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  const httpServer = createServer(app2);
  return httpServer;
}

// app.json
var app_default = {
  expo: {
    name: "Imperfectly",
    slug: "imperfectly",
    version: "1.0.0",
    orientation: "portrait",
    icon: "./assets/images/icon.png",
    scheme: "imperfectly",
    userInterfaceStyle: "automatic",
    newArchEnabled: true,
    splash: {
      image: "./assets/images/splash-icon.png",
      resizeMode: "contain",
      backgroundColor: "#ffffff"
    },
    ios: {
      supportsTablet: false,
      bundleIdentifier: "com.myapp",
      associatedDomains: [
        "applinks:imperfectly.co"
      ]
    },
    android: {
      package: "com.myapp",
      adaptiveIcon: {
        backgroundColor: "#FFFFFF",
        foregroundImage: "./assets/images/android-icon-foreground.png",
        backgroundImage: "./assets/images/android-icon-background.png",
        monochromeImage: "./assets/images/android-icon-monochrome.png"
      },
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [
            {
              scheme: "https",
              host: "imperfectly.co",
              pathPrefix: "/reset-password"
            }
          ],
          category: [
            "BROWSABLE",
            "DEFAULT"
          ]
        }
      ]
    },
    web: {
      favicon: "./assets/images/favicon.png",
      output: "single",
      bundler: "metro"
    },
    plugins: [
      [
        "expo-router",
        {
          origin: "https://replit.com/"
        }
      ],
      "expo-font",
      "expo-web-browser",
      [
        "expo-notifications",
        {
          icon: "./assets/images/icon.png",
          color: "#ffffff"
        }
      ],
      "@react-native-community/datetimepicker"
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true
    }
  }
};

// server/wellKnown.ts
var APP_JSON = app_default;
var IOS_BUNDLE_ID = APP_JSON.expo?.ios?.bundleIdentifier ?? "com.myapp";
var ANDROID_PACKAGE = APP_JSON.expo?.android?.package ?? "com.myapp";
var APPLE_TEAM_ID = (process.env.APPLE_TEAM_ID || "TEAMID").trim();
var ANDROID_FINGERPRINTS = (process.env.ANDROID_SHA256_CERT_FINGERPRINTS || "").split(",").map((s) => s.trim()).filter(Boolean);
var HANDLED_PATHS = ["/reset-password", "/reset-password*"];
function buildAppleAppSiteAssociation() {
  return {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: [`${APPLE_TEAM_ID}.${IOS_BUNDLE_ID}`],
          // Modern (iOS 13+) format. We also include `paths` for backwards
          // compatibility with older iOS versions that ignore `components`.
          components: HANDLED_PATHS.map((p) => ({
            "/": p,
            comment: "Imperfectly password reset deep link"
          })),
          paths: HANDLED_PATHS
        }
      ]
    },
    // Empty webcredentials section keeps the file extensible for future
    // shared-web-credentials (autofill) support without another deploy.
    webcredentials: {
      apps: [`${APPLE_TEAM_ID}.${IOS_BUNDLE_ID}`]
    }
  };
}
function buildAndroidAssetLinks() {
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: ANDROID_FINGERPRINTS
      }
    }
  ];
}
function sendJson(res, body) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(JSON.stringify(body, null, 2));
}
function setupWellKnown(app2) {
  app2.get(
    "/.well-known/apple-app-site-association",
    (_req, res) => {
      sendJson(res, buildAppleAppSiteAssociation());
    }
  );
  app2.get(
    "/apple-app-site-association",
    (_req, res) => {
      sendJson(res, buildAppleAppSiteAssociation());
    }
  );
  app2.get(
    "/.well-known/assetlinks.json",
    (_req, res) => {
      sendJson(res, buildAndroidAssetLinks());
    }
  );
}

// server/email/cron.ts
import cron from "node-cron";
function parseAppointmentDateTime2(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const t = timeStr.trim();
  let hours = 0;
  let minutes = 0;
  const ampmMatch = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const h24Match = t.match(/^(\d{1,2}):(\d{2})$/);
  if (ampmMatch) {
    hours = parseInt(ampmMatch[1], 10);
    minutes = parseInt(ampmMatch[2], 10);
    const ampm = ampmMatch[3].toUpperCase();
    if (ampm === "PM" && hours < 12) hours += 12;
    if (ampm === "AM" && hours === 12) hours = 0;
  } else if (h24Match) {
    hours = parseInt(h24Match[1], 10);
    minutes = parseInt(h24Match[2], 10);
  } else {
    return null;
  }
  const [y, m, d] = dateStr.split("-").map((s) => parseInt(s, 10));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, hours, minutes, 0, 0);
}
async function runReminderTick() {
  try {
    const candidates = await storage.getAppointmentsNeedingReminder();
    if (candidates.length === 0) return;
    const now = Date.now();
    const windowStart = now + 23 * 3600 * 1e3;
    const windowEnd = now + 25 * 3600 * 1e3;
    for (const appt of candidates) {
      const when = parseAppointmentDateTime2(appt.appointmentDate, appt.appointmentTime);
      if (!when) continue;
      const ts = when.getTime();
      if (ts < windowStart || ts > windowEnd) continue;
      const won = await storage.claimAppointmentForReminder(appt.id);
      if (!won) continue;
      const fresh = await storage.getAppointmentById(appt.id);
      if (!fresh) {
        console.log(`[email:reminder] skipping appt #${appt.id} \u2014 appointment no longer exists`);
        continue;
      }
      if (fresh.status !== "Pending" && fresh.status !== "Confirmed") {
        console.log(`[email:reminder] skipping appt #${appt.id} \u2014 status=${fresh.status}`);
        continue;
      }
      if (fresh.appointmentDate !== appt.appointmentDate || fresh.appointmentTime !== appt.appointmentTime) {
        console.log(
          `[email:reminder] skipping appt #${appt.id} \u2014 rescheduled from ${appt.appointmentDate} ${appt.appointmentTime} to ${fresh.appointmentDate} ${fresh.appointmentTime}`
        );
        try {
          await storage.releaseAppointmentReminderClaim(appt.id);
        } catch (err) {
          console.error(`[email:reminder] failed to release claim for #${appt.id}:`, err?.message || err);
        }
        continue;
      }
      let result;
      try {
        result = await sendReminderForAppointment(appt.id, {
          appointmentDate: appt.appointmentDate,
          appointmentTime: appt.appointmentTime
        });
      } catch (err) {
        console.error(`[email:reminder] failed for appointment #${appt.id}:`, err?.message || err);
        result = { ok: false, reason: "send_failed" };
      }
      if (!result.ok) {
        const shouldRelease = result.reason === "send_failed" || result.reason === "rescheduled";
        if (shouldRelease) {
          try {
            await storage.releaseAppointmentReminderClaim(appt.id);
          } catch (err) {
            console.error(`[email:reminder] failed to release claim for #${appt.id}:`, err?.message || err);
          }
        }
      }
    }
  } catch (err) {
    console.error("[email:reminder] tick error:", err?.message || err);
  }
}
async function runStartingSoonReminderTick() {
  try {
    const candidates = await storage.getAppointmentsNeedingStartingSoonReminder();
    if (candidates.length === 0) return;
    const now = Date.now();
    const windowStart = now + 45 * 60 * 1e3;
    const windowEnd = now + 75 * 60 * 1e3;
    for (const appt of candidates) {
      const when = parseAppointmentDateTime2(appt.appointmentDate, appt.appointmentTime);
      if (!when) continue;
      const ts = when.getTime();
      if (ts < windowStart || ts > windowEnd) continue;
      const won = await storage.claimAppointmentForStartingSoonReminder(appt.id);
      if (!won) continue;
      const fresh = await storage.getAppointmentById(appt.id);
      if (!fresh) {
        console.log(`[email:starting-soon] skipping appt #${appt.id} \u2014 appointment no longer exists`);
        continue;
      }
      if (fresh.status !== "Pending" && fresh.status !== "Confirmed") {
        console.log(`[email:starting-soon] skipping appt #${appt.id} \u2014 status=${fresh.status}`);
        continue;
      }
      if (fresh.appointmentDate !== appt.appointmentDate || fresh.appointmentTime !== appt.appointmentTime) {
        console.log(
          `[email:starting-soon] skipping appt #${appt.id} \u2014 rescheduled from ${appt.appointmentDate} ${appt.appointmentTime} to ${fresh.appointmentDate} ${fresh.appointmentTime}`
        );
        try {
          await storage.releaseAppointmentStartingSoonReminderClaim(appt.id);
        } catch (err) {
          console.error(`[email:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
        }
        continue;
      }
      let result;
      try {
        result = await sendStartingSoonReminderForAppointment(appt.id, {
          appointmentDate: appt.appointmentDate,
          appointmentTime: appt.appointmentTime
        });
      } catch (err) {
        console.error(`[email:starting-soon] failed for appointment #${appt.id}:`, err?.message || err);
        result = { ok: false, reason: "send_failed" };
      }
      if (!result.ok) {
        const shouldRelease = result.reason === "send_failed" || result.reason === "rescheduled";
        if (shouldRelease) {
          try {
            await storage.releaseAppointmentStartingSoonReminderClaim(appt.id);
          } catch (err) {
            console.error(`[email:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
          }
        }
      }
    }
  } catch (err) {
    console.error("[email:starting-soon] tick error:", err?.message || err);
  }
}
async function runStartingSoonPushTick() {
  try {
    const candidates = await storage.getAppointmentsNeedingStartingSoonPush();
    if (candidates.length === 0) return;
    const now = Date.now();
    const windowStart = now + 45 * 60 * 1e3;
    const windowEnd = now + 75 * 60 * 1e3;
    for (const appt of candidates) {
      const when = parseAppointmentDateTime2(appt.appointmentDate, appt.appointmentTime);
      if (!when) continue;
      const ts = when.getTime();
      if (ts < windowStart || ts > windowEnd) continue;
      const won = await storage.claimAppointmentForStartingSoonPush(appt.id);
      if (!won) continue;
      const fresh = await storage.getAppointmentById(appt.id);
      if (!fresh) {
        console.log(`[push:starting-soon] skipping appt #${appt.id} \u2014 appointment no longer exists`);
        continue;
      }
      if (fresh.status !== "Pending" && fresh.status !== "Confirmed") {
        console.log(`[push:starting-soon] skipping appt #${appt.id} \u2014 status=${fresh.status}`);
        continue;
      }
      if (fresh.appointmentDate !== appt.appointmentDate || fresh.appointmentTime !== appt.appointmentTime) {
        console.log(
          `[push:starting-soon] skipping appt #${appt.id} \u2014 rescheduled from ${appt.appointmentDate} ${appt.appointmentTime} to ${fresh.appointmentDate} ${fresh.appointmentTime}`
        );
        try {
          await storage.releaseAppointmentStartingSoonPushClaim(appt.id);
        } catch (err) {
          console.error(`[push:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
        }
        continue;
      }
      let result;
      try {
        result = await sendStartingSoonPushForAppointment(appt.id, {
          appointmentDate: appt.appointmentDate,
          appointmentTime: appt.appointmentTime
        });
      } catch (err) {
        console.error(`[push:starting-soon] failed for appointment #${appt.id}:`, err?.message || err);
        result = { ok: false, reason: "send_failed" };
      }
      if (!result.ok) {
        const shouldRelease = result.reason === "send_failed" || result.reason === "rescheduled";
        if (shouldRelease) {
          try {
            await storage.releaseAppointmentStartingSoonPushClaim(appt.id);
          } catch (err) {
            console.error(`[push:starting-soon] failed to release claim for #${appt.id}:`, err?.message || err);
          }
        }
      }
    }
  } catch (err) {
    console.error("[push:starting-soon] tick error:", err?.message || err);
  }
}
async function runPasswordResetCleanupTick() {
  try {
    const cleared = await storage.cleanupExpiredPasswordResetTokens();
    if (cleared > 0) {
      console.log(`[email:cleanup] cleared ${cleared} expired password reset token(s)`);
    }
  } catch (err) {
    console.error("[email:cleanup] tick error:", err?.message || err);
  }
}
var lastDnsAlert = null;
var DNS_ALERT_MIN_INTERVAL_MS = 23 * 60 * 60 * 1e3;
async function runDnsHealthAlertTick() {
  try {
    const health = await buildDnsHealth();
    const failed = health.checks.filter((c) => !c.ok);
    if (failed.length === 0) {
      lastDnsAlert = null;
      return;
    }
    const failedKey = failed.map((c) => `${c.type}:${c.name}`).sort().join("|");
    const now = Date.now();
    if (lastDnsAlert && lastDnsAlert.failedKey === failedKey && now - lastDnsAlert.sentAt < DNS_ALERT_MIN_INTERVAL_MS) {
      console.log(
        `[email:dns-alert] suppressing duplicate alert for ${health.domain} (${failed.length} failing, debounced)`
      );
      return;
    }
    const passed = health.checks.filter((c) => c.ok);
    const tpl = dnsHealthAlert({
      domain: health.domain,
      checkedAt: health.checkedAt,
      failed,
      passed
    });
    const result = await sendMail({
      to: FROM_ADDRESS,
      bcc: ADMIN_BCC,
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
      suppressAdminBcc: true
    });
    if (result.ok || result.skipped) {
      lastDnsAlert = { sentAt: now, failedKey };
      console.log(
        `[email:dns-alert] alerted on ${failed.length} failing record(s) for ${health.domain}`
      );
    } else {
      console.error(
        `[email:dns-alert] failed to send alert for ${health.domain}: ${result.error}`
      );
    }
  } catch (err) {
    console.error("[email:dns-alert] tick error:", err?.message || err);
  }
}
var EXPIRY_REMINDER_DAYS = 3;
async function runPrescriptionExpiryReminderTick() {
  try {
    const candidates = await storage.getPrescriptionsExpiringSoon(EXPIRY_REMINDER_DAYS);
    if (candidates.length === 0) return;
    for (const rx of candidates) {
      if (!rx.linkedUserId || !rx.expiryDate) continue;
      const claimed = await storage.markPrescriptionExpiryReminderSent(rx.id);
      if (!claimed) {
        console.log(`[push:prescription-expiry] skipping prescription #${rx.id} \u2014 already claimed by another tick`);
        continue;
      }
      const result = await notifyPrescriptionExpiringSoon({
        prescriptionId: rx.id,
        linkedUserId: rx.linkedUserId,
        patientName: rx.patientName ?? "Patient",
        expiryDate: rx.expiryDate,
        doctorName: rx.doctorName ?? "Your Expert"
      }).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[push:prescription-expiry] unexpected error for prescription #${rx.id}: ${msg}`);
        return { ok: false };
      });
      if (!result.ok && !result.skipped) {
        console.error(`[push:prescription-expiry] failed for prescription #${rx.id} (patient ${rx.linkedUserId})`);
      }
    }
  } catch (err) {
    console.error("[push:prescription-expiry] tick error:", err?.message || err);
  }
}
var SYNC_STUCK_THRESHOLD_MS = 2 * 60 * 60 * 1e3;
var SYNC_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1e3;
var lastSyncAlert = null;
var syncAlertStateLoaded = false;
async function runSyncStuckAlertTick() {
  try {
    if (!syncAlertStateLoaded) {
      const loaded = await getSyncAlertState();
      if (loaded.ok) {
        lastSyncAlert = loaded.state;
        syncAlertStateLoaded = true;
      }
    }
    const counts = await getStuckEventCounts(SYNC_STUCK_THRESHOLD_MS);
    if (counts.total === 0) {
      if (lastSyncAlert !== null) {
        lastSyncAlert = null;
        await setSyncAlertState(null);
      }
      return;
    }
    const now = Date.now();
    if (lastSyncAlert && lastSyncAlert.totalKey === counts.total && now - lastSyncAlert.sentAt < SYNC_ALERT_COOLDOWN_MS) {
      console.log(
        `[sync-alert] suppressing duplicate alert (${counts.total} stuck, debounced)`
      );
      return;
    }
    const checkedAt = (/* @__PURE__ */ new Date()).toUTCString();
    const adminSyncUrl = `${getAppBaseUrl()}/admin#sync`;
    const tpl = syncStuckAlert({
      pendingCount: counts.pending,
      failedCount: counts.failed,
      totalCount: counts.total,
      adminSyncUrl,
      checkedAt
    });
    const result = await sendMail({
      to: FROM_ADDRESS,
      bcc: ADMIN_BCC,
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
      suppressAdminBcc: true
    });
    if (result.ok || result.skipped) {
      const newState = { sentAt: now, totalKey: counts.total };
      lastSyncAlert = newState;
      await setSyncAlertState(newState);
      console.log(
        `[sync-alert] alerted on ${counts.total} stuck event(s) (pending=${counts.pending}, failed=${counts.failed})`
      );
    } else {
      console.error(`[sync-alert] failed to send alert: ${result.error}`);
    }
  } catch (err) {
    console.error("[sync-alert] tick error:", err?.message || err);
  }
}
function fmtBytes(bytes) {
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + " GB";
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + " MB";
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + " KB";
  return bytes + " B";
}
async function runOrphanCleanupTick() {
  console.log("[orphan-cleanup] weekly scan starting\u2026");
  try {
    const result = await runOrphanPurge();
    await recordAutoCleanupTimestamp(result.ranAt);
    const summary = result.deletedCount === 0 ? "No orphaned files found \u2014 storage is already clean." : `Deleted ${result.deletedCount} orphaned file${result.deletedCount !== 1 ? "s" : ""} (${fmtBytes(result.deletedBytes)} freed).`;
    console.log(`[orphan-cleanup] ${summary}`);
    if (result.errors.length > 0) {
      console.warn(`[orphan-cleanup] ${result.errors.length} deletion error(s):`, result.errors);
    }
    if (ADMIN_BCC && ADMIN_BCC.length > 0) {
      const errorBlock = result.errors.length > 0 ? `<p style="color:#E53935;font-size:13px;margin:8px 0 0"><strong>${result.errors.length} deletion error(s):</strong><br>${result.errors.map((e) => `\u2022 ${e}`).join("<br>")}</p>` : "";
      const html = `
        <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
          <h2 style="font-size:18px;color:#333;margin:0 0 12px">Weekly orphan storage cleanup</h2>
          <p style="font-size:14px;color:#555;margin:0 0 8px">${summary}</p>
          ${result.deletedCount > 0 ? `<p style="font-size:13px;color:#777;margin:0">Ran at: ${result.ranAt}</p>` : ""}
          ${errorBlock}
        </div>`;
      const text2 = `Weekly orphan storage cleanup

${summary}` + (result.deletedCount > 0 ? `
Ran at: ${result.ranAt}` : "") + (result.errors.length > 0 ? `

Errors:
${result.errors.map((e) => `  \u2022 ${e}`).join("\n")}` : "");
      await sendMail({
        to: FROM_ADDRESS,
        bcc: ADMIN_BCC,
        subject: `[Imperfectly] Weekly storage cleanup \u2014 ${summary}`,
        html,
        text: text2,
        suppressAdminBcc: true
      }).catch((err) => {
        console.error("[orphan-cleanup] failed to send summary email:", err instanceof Error ? err.message : String(err));
      });
    }
  } catch (err) {
    console.error("[orphan-cleanup] tick error:", err?.message || err);
  }
}
function startReminderCron() {
  cron.schedule("*/30 * * * *", () => {
    void runReminderTick();
  });
  setTimeout(() => {
    void runReminderTick();
  }, 5e3);
  console.log("[email:reminder] cron scheduled (every 30 min)");
  cron.schedule("*/15 * * * *", () => {
    void runStartingSoonReminderTick();
    void runStartingSoonPushTick();
  });
  setTimeout(() => {
    void runStartingSoonReminderTick();
    void runStartingSoonPushTick();
  }, 7e3);
  console.log("[email:starting-soon] cron scheduled (every 15 min)");
  console.log("[push:starting-soon] cron scheduled (every 15 min)");
  cron.schedule("17 * * * *", () => {
    void runPasswordResetCleanupTick();
  });
  setTimeout(() => {
    void runPasswordResetCleanupTick();
  }, 1e4);
  console.log("[email:cleanup] password-reset cleanup scheduled (hourly)");
  cron.schedule("15 9 * * *", () => {
    void runDnsHealthAlertTick();
  });
  console.log("[email:dns-alert] DNS health alert scheduled (daily 09:15 UTC)");
  cron.schedule("45 * * * *", () => {
    void runSyncStuckAlertTick();
  });
  console.log("[sync-alert] stuck-events alert scheduled (hourly)");
  cron.schedule("0 8 * * *", () => {
    void runPrescriptionExpiryReminderTick();
  });
  console.log("[push:prescription-expiry] expiry reminder cron scheduled (daily 08:00 UTC)");
  cron.schedule("0 2 * * 0", () => {
    void runOrphanCleanupTick();
  }, { timezone: "UTC" });
  console.log("[orphan-cleanup] weekly orphan cleanup scheduled (Sundays 02:00 UTC)");
}

// server/index.ts
init_objectStorage();
import { sql as sql8 } from "drizzle-orm";
import * as fs6 from "fs";
import * as path8 from "path";

// server/lib/autoMigrateToCloud.ts
import * as fs5 from "fs";
import * as path7 from "path";
import { S3Client as S3Client4, PutObjectCommand as PutObjectCommand4 } from "@aws-sdk/client-s3";
init_objectStorage();
import { sql as sql7 } from "drizzle-orm";
var ENDPOINT3 = process.env.STORAGE_ENDPOINT;
var BUCKET3 = process.env.STORAGE_BUCKET;
var ACCESS_KEY3 = process.env.STORAGE_KEY;
var SECRET_KEY3 = process.env.STORAGE_SECRET;
var REGION3 = process.env.STORAGE_REGION ?? "auto";
var PUBLIC_URL2 = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");
var SETTINGS_KEY = "cloud_migration_complete";
function buildPublicUrl2(key) {
  if (PUBLIC_URL2) return `${PUBLIC_URL2}/${key}`;
  return `${ENDPOINT3}/${BUCKET3}/${key}`;
}
function guessMime2(filename) {
  const ext = path7.extname(filename).toLowerCase();
  const map = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".pdf": "application/pdf",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  };
  return map[ext] ?? "application/octet-stream";
}
async function uploadToS3(s32, key, buffer, contentType) {
  await s32.send(
    new PutObjectCommand4({
      Bucket: BUCKET3,
      Key: key,
      Body: buffer,
      ContentType: contentType
    })
  );
}
async function migrateLocalFile(s32, localUrl, isPrivate) {
  const rel = localUrl.replace(/^\//, "");
  const diskPath = path7.resolve(process.cwd(), rel);
  if (!fs5.existsSync(diskPath)) {
    console.warn(`[cloud-migrate]   \u26A0  file not found on disk: ${diskPath}`);
    return null;
  }
  const filename = path7.basename(diskPath);
  const relFromUploads = rel.startsWith("uploads/") ? rel.slice("uploads/".length) : filename;
  const key = isPrivate ? `private-docs/${filename}` : `uploads/${relFromUploads}`;
  const buffer = fs5.readFileSync(diskPath);
  const mime = guessMime2(filename);
  await uploadToS3(s32, key, buffer, mime);
  return isPrivate ? `s3:${key}` : buildPublicUrl2(key);
}
async function isMigrationComplete() {
  try {
    const result = await db.execute(sql7`
      SELECT value FROM system_settings WHERE key = ${SETTINGS_KEY}
    `);
    return result.rows.length > 0;
  } catch {
    return false;
  }
}
async function markMigrationComplete(migratedCount) {
  await db.execute(sql7`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES (
      ${SETTINGS_KEY},
      ${JSON.stringify({ migratedAt: (/* @__PURE__ */ new Date()).toISOString(), count: migratedCount })}::jsonb,
      NOW()
    )
    ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value,
          updated_at = NOW()
  `);
}
async function hasLocalRefs() {
  const tables = [
    { tbl: "worksheets", col: "file_url", extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "medical_records", col: "file_url", extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "patient_documents", col: "file_url", extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "expert_private_patients", col: "profile_photo", extraExclude: "" },
    { tbl: "doctors", col: "stamp_url", extraExclude: "" },
    { tbl: "homework_assignments", col: "patient_file_url", extraExclude: "" },
    { tbl: "homework_submissions", col: "file_url", extraExclude: "" },
    { tbl: "music_tracks", col: "thumbnail_url", extraExclude: "" },
    { tbl: "music_tracks", col: "file_url", extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "portal_tools", col: "file_url", extraExclude: "AND file_url NOT LIKE 's3:%'" }
  ];
  for (const { tbl, col, extraExclude } of tables) {
    try {
      const result = await db.execute(
        sql7.raw(
          `SELECT 1 FROM ${tbl} WHERE ${col} IS NOT NULL AND ${col} NOT LIKE 'http%' ${extraExclude} LIMIT 1`
        )
      );
      if (result.rows.length > 0) return true;
    } catch {
    }
  }
  return false;
}
async function migrateTable(s32, label, querySql, updateFn, isPrivate, counters) {
  let result;
  try {
    result = await db.execute(sql7.raw(querySql));
  } catch {
    return;
  }
  const rows = result.rows;
  if (rows.length === 0) return;
  console.log(`[cloud-migrate] ${label}: ${rows.length} row(s) to migrate`);
  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(s32, row.file_url, isPrivate);
      if (!newUrl) {
        counters.skipped++;
        continue;
      }
      await updateFn(row.id, newUrl);
      console.log(`[cloud-migrate]   \u2713  ${label} #${row.id}: migrated`);
      counters.migrated++;
    } catch (err) {
      console.error(`[cloud-migrate]   \u2717  ${label} #${row.id}:`, err?.message ?? err);
      counters.failed++;
    }
  }
}
async function runMigration2(s32) {
  const counters = { migrated: 0, skipped: 0, failed: 0 };
  await migrateTable(
    s32,
    "worksheets.file_url",
    `SELECT id, file_url FROM worksheets WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql7`UPDATE worksheets SET file_url = ${url} WHERE id = ${id}`).then(() => void 0),
    false,
    counters
  );
  await migrateTable(
    s32,
    "medical_records.file_url",
    `SELECT id, file_url FROM medical_records WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql7`UPDATE medical_records SET file_url = ${url} WHERE id = ${id}`).then(() => void 0),
    true,
    counters
  );
  await migrateTable(
    s32,
    "patient_documents.file_url",
    `SELECT id, file_url FROM patient_documents WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql7`UPDATE patient_documents SET file_url = ${url} WHERE id = ${id}`).then(() => void 0),
    true,
    counters
  );
  {
    try {
      const result = await db.execute(sql7`
        SELECT id, profile_photo AS file_url FROM expert_private_patients
        WHERE profile_photo IS NOT NULL AND profile_photo NOT LIKE 'http%'
      `);
      const rows = result.rows;
      if (rows.length > 0) {
        console.log(`[cloud-migrate] expert_private_patients.profile_photo: ${rows.length} row(s) to migrate`);
        for (const row of rows) {
          try {
            const newUrl = await migrateLocalFile(s32, row.file_url, false);
            if (!newUrl) {
              counters.skipped++;
              continue;
            }
            await db.execute(sql7`UPDATE expert_private_patients SET profile_photo = ${newUrl} WHERE id = ${row.id}`);
            counters.migrated++;
          } catch (err) {
            console.error(`[cloud-migrate]   \u2717  expert_private_patients #${row.id}:`, err?.message ?? err);
            counters.failed++;
          }
        }
      }
    } catch {
    }
  }
  await migrateTable(
    s32,
    "doctors.stamp_url",
    `SELECT id, stamp_url AS file_url FROM doctors WHERE stamp_url IS NOT NULL AND stamp_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql7`UPDATE doctors SET stamp_url = ${url} WHERE id = ${id}`).then(() => void 0),
    false,
    counters
  );
  await migrateTable(
    s32,
    "homework_assignments.patient_file_url",
    `SELECT id, patient_file_url AS file_url FROM homework_assignments WHERE patient_file_url IS NOT NULL AND patient_file_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql7`UPDATE homework_assignments SET patient_file_url = ${url} WHERE id = ${id}`).then(() => void 0),
    false,
    counters
  );
  await migrateTable(
    s32,
    "homework_submissions.file_url",
    `SELECT id, file_url FROM homework_submissions WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql7`UPDATE homework_submissions SET file_url = ${url} WHERE id = ${id}`).then(() => void 0),
    false,
    counters
  );
  await migrateTable(
    s32,
    "music_tracks.thumbnail_url",
    `SELECT id, thumbnail_url AS file_url FROM music_tracks WHERE thumbnail_url IS NOT NULL AND thumbnail_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql7`UPDATE music_tracks SET thumbnail_url = ${url} WHERE id = ${id}`).then(() => void 0),
    false,
    counters
  );
  await migrateTable(
    s32,
    "music_tracks.file_url",
    `SELECT id, file_url FROM music_tracks WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql7`UPDATE music_tracks SET file_url = ${url} WHERE id = ${id}`).then(() => void 0),
    false,
    counters
  );
  await migrateTable(
    s32,
    "portal_tools.file_url",
    `SELECT id, file_url FROM portal_tools WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql7`UPDATE portal_tools SET file_url = ${url} WHERE id = ${id}`).then(() => void 0),
    true,
    counters
  );
  console.log(
    `[cloud-migrate] Summary \u2014 migrated: ${counters.migrated}, skipped (missing file): ${counters.skipped}, failed: ${counters.failed}`
  );
  return counters;
}
function scheduleAutoMigrationIfNeeded() {
  if (!isCloudEnabled) return;
  (async () => {
    try {
      if (await isMigrationComplete()) {
        console.log("[cloud-migrate] Migration flag found \u2014 skipping auto-migration");
        return;
      }
      const localRefsExist = await hasLocalRefs();
      if (!localRefsExist) {
        console.log("[cloud-migrate] No local file refs found \u2014 marking migration complete");
        await markMigrationComplete(0);
        return;
      }
      console.log("[cloud-migrate] Local file refs detected \u2014 starting background migration to cloud storage");
      const s32 = new S3Client4({
        endpoint: ENDPOINT3,
        region: REGION3,
        credentials: { accessKeyId: ACCESS_KEY3, secretAccessKey: SECRET_KEY3 },
        forcePathStyle: true
      });
      const { migrated, skipped, failed } = await runMigration2(s32);
      if (failed > 0) {
        console.warn(
          `[cloud-migrate] ${failed} row(s) failed to migrate. The flag will NOT be set \u2014 migration will be retried on next boot.`
        );
        return;
      }
      const stillHasLocalRefs = await hasLocalRefs();
      if (stillHasLocalRefs) {
        console.warn(
          "[cloud-migrate] Local file refs still detected after migration run. The flag will NOT be set \u2014 migration will be retried on next boot."
        );
        return;
      }
      await markMigrationComplete(migrated + skipped);
      console.log("[cloud-migrate] Auto-migration complete \u2713");
    } catch (err) {
      console.error("[cloud-migrate] Auto-migration failed (server continues normally):", err?.message ?? err);
    }
  })();
}

// server/lib/backupScheduler.ts
import cron2 from "node-cron";
init_objectStorage();
function buildCronExpression(intervalHours) {
  const h = Math.max(1, Math.round(intervalHours));
  if (h === 1) return "0 * * * *";
  return `0 */${h} * * *`;
}
async function sendBackupFailureAlert(error) {
  try {
    const subject = `[Imperfectly] Scheduled DB Backup Failed`;
    const html = `<!DOCTYPE html><html>
<head><meta charset="UTF-8"/></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f5;padding:24px;">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.07);">
  <div style="background:#D32F2F;padding:24px 28px;">
    <h1 style="margin:0;color:#fff;font-size:20px;font-weight:700;">\u26A0 Database Backup Failed</h1>
  </div>
  <div style="padding:24px 28px;">
    <p style="color:#374151;font-size:14px;line-height:1.6;margin-top:0;">
      The scheduled database backup for <strong>Imperfectly</strong> failed at
      <strong>${(/* @__PURE__ */ new Date()).toUTCString()}</strong>.
    </p>
    <div style="background:#FFF5F5;border-left:4px solid #D32F2F;border-radius:6px;padding:14px 16px;margin:16px 0;">
      <code style="font-size:12px;color:#B71C1C;word-break:break-all;">${error.message}</code>
    </div>
    <p style="color:#6b7280;font-size:13px;line-height:1.6;">
      Please check the server logs and verify that the S3 credentials and database connection are correct.
      You can also trigger a manual backup from the admin panel \u2192 <strong>Backups</strong> tab.
    </p>
  </div>
  <div style="background:#f9fafb;padding:14px 28px;border-top:1px solid #f0f0f0;text-align:center;">
    <p style="margin:0;font-size:12px;color:#9ca3af;">Sent by <strong style="color:#FF6B22;">Imperfectly</strong> admin alerts</p>
  </div>
</div>
</body></html>`;
    const text2 = `Database Backup Failed

Time: ${(/* @__PURE__ */ new Date()).toUTCString()}
Error: ${error.message}

Please check the server logs and verify S3 credentials and database connection.`;
    await sendMail({
      to: ADMIN_BCC[0] ?? "admin@imperfectly.co",
      bcc: ADMIN_BCC.slice(1),
      subject,
      html,
      text: text2,
      suppressAdminBcc: true
    });
  } catch (alertErr) {
    console.error("[backup] Failed to send failure alert email:", alertErr?.message ?? alertErr);
  }
}
function startBackupScheduler() {
  if (!isCloudEnabled) {
    console.log("[backup] Cloud storage not configured \u2014 backup scheduler disabled");
    return;
  }
  const expr = buildCronExpression(BACKUP_INTERVAL_HOURS);
  console.log(
    `[backup] Scheduler started (every ${BACKUP_INTERVAL_HOURS}h, cron="${expr}", retention=${process.env.BACKUP_RETENTION_DAYS ?? 30} days)`
  );
  cron2.schedule(expr, async () => {
    console.log("[backup] Scheduled backup starting\u2026");
    try {
      const result = await runBackup();
      console.log(
        `[backup] Scheduled backup complete \u2014 ${(result.size / 1024 / 1024).toFixed(2)} MB, pruned ${result.pruned} old file(s)`
      );
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      console.error("[backup] Scheduled backup FAILED:", error.message);
      await sendBackupFailureAlert(error);
    }
  });
}

// server/index.ts
init_dm_emitter();
import { createHmac as createHmac3 } from "crypto";
var _SOCKET_SESSION_SECRET = process.env.SESSION_SECRET || "dev-only-secret-do-not-use-in-prod";
var SOCKET_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1e3;
function verifyUserToken2(token) {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(":");
    if (parts.length !== 3) return null;
    const [userId, ts, sig] = parts;
    if (!userId || userId === "e") return null;
    const expected = createHmac3("sha256", _SOCKET_SESSION_SECRET).update(`${userId}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > SOCKET_TOKEN_MAX_AGE_MS) return null;
    return userId;
  } catch {
    return null;
  }
}
function verifyExpertToken2(token) {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(":");
    if (parts.length !== 4) return null;
    const [prefix, doctorIdStr, ts, sig] = parts;
    if (prefix !== "e") return null;
    const expected = createHmac3("sha256", _SOCKET_SESSION_SECRET).update(`${prefix}:${doctorIdStr}:${ts}`).digest("hex");
    if (expected !== sig) return null;
    const issuedAt = parseInt(ts, 36);
    if (Date.now() - issuedAt > SOCKET_TOKEN_MAX_AGE_MS) return null;
    return parseInt(doctorIdStr, 10);
  } catch {
    return null;
  }
}
var app = express();
var log2 = console.log;
function setupCors(app2) {
  app2.use((req, res, next) => {
    const origins = /* @__PURE__ */ new Set();
    if (process.env.REPLIT_DEV_DOMAIN) {
      origins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
    }
    if (process.env.REPLIT_DOMAINS) {
      process.env.REPLIT_DOMAINS.split(",").forEach((d) => {
        origins.add(`https://${d.trim()}`);
      });
    }
    const origin = req.header("origin");
    const isLocalhost = origin?.startsWith("http://localhost:") || origin?.startsWith("http://127.0.0.1:");
    if (origin && (origins.has(origin) || isLocalhost)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, PATCH, DELETE, OPTIONS"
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
function setupBodyParsing(app2) {
  app2.use(
    express.json({
      limit: "50mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app2.use(express.urlencoded({ extended: false, limit: "50mb" }));
}
function setupRequestLogging(app2) {
  app2.use((req, res, next) => {
    const start = Date.now();
    const path9 = req.path;
    let capturedJsonResponse = void 0;
    const isSensitivePath = /\/download$|\/medical-records\/|\/patient-notes\/|\/emergency-contact\//.test(path9);
    const originalResJson = res.json;
    res.json = function(bodyJson, ...args) {
      if (!isSensitivePath) capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };
    res.on("finish", () => {
      if (!path9.startsWith("/api")) return;
      const duration = Date.now() - start;
      let logLine = `${req.method} ${path9} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "\u2026";
      }
      log2(logLine);
    });
    next();
  });
}
function getAppName() {
  try {
    const appJsonPath = path8.resolve(process.cwd(), "app.json");
    const appJsonContent = fs6.readFileSync(appJsonPath, "utf-8");
    const appJson = JSON.parse(appJsonContent);
    return appJson.expo?.name || "App Landing Page";
  } catch {
    return "App Landing Page";
  }
}
function serveExpoManifest(platform, res) {
  const manifestPath = path8.resolve(
    process.cwd(),
    "static-build",
    platform,
    "manifest.json"
  );
  if (!fs6.existsSync(manifestPath)) {
    return res.status(404).json({ error: `Manifest not found for platform: ${platform}` });
  }
  res.setHeader("expo-protocol-version", "1");
  res.setHeader("expo-sfv-version", "0");
  res.setHeader("content-type", "application/json");
  const manifest = fs6.readFileSync(manifestPath, "utf-8");
  res.send(manifest);
}
function serveLandingPage({
  req,
  res,
  landingPageTemplate,
  appName
}) {
  const forwardedProto = req.header("x-forwarded-proto");
  const protocol = forwardedProto || req.protocol || "https";
  const forwardedHost = req.header("x-forwarded-host");
  const host = forwardedHost || req.get("host");
  const baseUrl = `${protocol}://${host}`;
  const expsUrl = `${host}`;
  log2(`baseUrl`, baseUrl);
  log2(`expsUrl`, expsUrl);
  const html = landingPageTemplate.replace(/BASE_URL_PLACEHOLDER/g, baseUrl).replace(/EXPS_URL_PLACEHOLDER/g, expsUrl).replace(/APP_NAME_PLACEHOLDER/g, appName);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(200).send(html);
}
function configureExpoAndLanding(app2) {
  const templatePath = path8.resolve(
    process.cwd(),
    "server",
    "templates",
    "landing-page.html"
  );
  const landingPageTemplate = fs6.readFileSync(templatePath, "utf-8");
  const appName = getAppName();
  log2("Serving static Expo files with dynamic manifest routing");
  const webBuildPath = path8.resolve(process.cwd(), "dist");
  const hasWebBuild = fs6.existsSync(webBuildPath) && fs6.existsSync(path8.join(webBuildPath, "index.html"));
  if (hasWebBuild) {
    log2("Serving Expo web build from dist/");
  }
  app2.use((req, res, next) => {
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
        appName
      });
    }
    next();
  });
  app2.use("/assets", express.static(path8.resolve(process.cwd(), "assets")));
  const DM_IMAGE_MIMES = /* @__PURE__ */ new Set(["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"]);
  app2.use("/uploads/dm-attachments", (req, res, next) => {
    const ext = path8.extname(req.path).toLowerCase();
    const imageExts = /* @__PURE__ */ new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif"]);
    if (!imageExts.has(ext)) {
      res.setHeader("Content-Disposition", `attachment`);
    }
    next();
  });
  app2.use("/uploads", express.static(path8.resolve(process.cwd(), "uploads")));
  app2.use(express.static(path8.resolve(process.cwd(), "static-build")));
  if (hasWebBuild) {
    app2.use(express.static(webBuildPath));
    app2.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api") || req.path.startsWith("/admin")) {
        return next();
      }
      res.sendFile(path8.join(webBuildPath, "index.html"));
    });
  }
  log2("Expo routing: Checking expo-platform header on / and /manifest");
}
function setupErrorHandler(app2) {
  app2.use((err, _req, res, next) => {
    const error = err;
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
  app.use("/uploads", express.static(path8.resolve(process.cwd(), "uploads")));
  setupRequestLogging(app);
  setupWellKnown(app);
  configureExpoAndLanding(app);
  try {
    await db.execute(sql8`
      ALTER TABLE worksheets ADD COLUMN IF NOT EXISTS file_url TEXT
    `);
    const wsColCheck = await db.execute(sql8`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'worksheets' AND column_name = 'file_data' LIMIT 1
    `);
    if (wsColCheck.rows.length > 0) {
      const pending = await db.execute(sql8`
        SELECT id, file_name, file_type, file_data FROM worksheets
        WHERE file_url IS NULL AND file_data IS NOT NULL
      `);
      const rows = pending.rows;
      let failCount = 0;
      if (rows.length > 0) {
        log2(`[migrate] backfilling ${rows.length} worksheets rows to disk`);
        const wsDir = path8.join(process.cwd(), "uploads", "worksheets");
        fs6.mkdirSync(wsDir, { recursive: true });
        for (const row of rows) {
          try {
            const ext = String(row.file_name ?? "bin").split(".").pop() ?? "bin";
            const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 10);
            const diskName = `ws_migrated_${row.id}.${safeExt}`;
            const raw = row.file_data ?? "";
            const rawBase64 = raw.includes(",") ? raw.split(",")[1] : raw;
            const fileBuffer = Buffer.from(rawBase64, "base64");
            const fileUrl = await uploadPublicSubdirFile("worksheets", diskName, fileBuffer, row.file_type ?? "application/octet-stream");
            await db.execute(sql8`UPDATE worksheets SET file_url = ${fileUrl} WHERE id = ${row.id}`);
          } catch (rowErr) {
            failCount++;
            log2(`[migrate] failed to migrate worksheet row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
          }
        }
        log2("[migrate] worksheets backfill complete");
      }
      if (failCount === 0) {
        const remaining = await db.execute(sql8`SELECT COUNT(*) AS cnt FROM worksheets WHERE file_url IS NULL`);
        const cnt = Number(remaining.rows[0].cnt ?? 0);
        if (cnt === 0) {
          await db.execute(sql8`ALTER TABLE worksheets DROP COLUMN IF EXISTS file_data`);
          await db.execute(sql8`ALTER TABLE worksheets ALTER COLUMN file_url SET NOT NULL`);
          log2("[migrate] worksheets.file_data dropped; file_url set NOT NULL");
        } else {
          log2(`[migrate] WARNING: ${cnt} worksheet rows still have no file_url \u2014 skipping file_data drop`);
        }
      } else {
        log2(`[migrate] WARNING: ${failCount} worksheet rows failed backfill \u2014 retaining file_data column for retry`);
      }
    }
    log2("[migrate] worksheets.file_url ready");
  } catch (e) {
    log2("[migrate] worksheets migration error:", e instanceof Error ? e.message : e);
  }
  try {
    await db.execute(sql8`
      ALTER TABLE medical_records ADD COLUMN IF NOT EXISTS file_url TEXT
    `);
    const mrColCheck = await db.execute(sql8`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'medical_records' AND column_name = 'file_data' LIMIT 1
    `);
    if (mrColCheck.rows.length > 0) {
      const pending = await db.execute(sql8`
        SELECT id, user_id, file_type, file_data FROM medical_records
        WHERE file_url IS NULL AND file_data IS NOT NULL
      `);
      const rows = pending.rows;
      let failCount = 0;
      if (rows.length > 0) {
        log2(`[migrate] backfilling ${rows.length} medical_records rows to private storage`);
        const privateDir = path8.join(process.cwd(), "private-docs");
        if (!isCloudEnabled) fs6.mkdirSync(privateDir, { recursive: true });
        for (const row of rows) {
          try {
            const extMap = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg" };
            const ext = extMap[row.file_type] ?? "bin";
            const diskName = `mr_migrated_${row.id}.${ext}`;
            const raw = row.file_data ?? "";
            const rawBase64 = raw.includes(",") ? raw.split(",")[1] : raw;
            const fileBuffer = Buffer.from(rawBase64, "base64");
            const fileUrl = await uploadPrivateFile(diskName, fileBuffer, row.file_type ?? "application/octet-stream");
            await db.execute(sql8`UPDATE medical_records SET file_url = ${fileUrl} WHERE id = ${row.id}`);
          } catch (rowErr) {
            failCount++;
            log2(`[migrate] failed to migrate medical_record row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
          }
        }
        log2("[migrate] medical_records backfill complete");
      }
      if (failCount === 0) {
        const remaining = await db.execute(sql8`SELECT COUNT(*) AS cnt FROM medical_records WHERE file_url IS NULL`);
        const cnt = Number(remaining.rows[0].cnt ?? 0);
        if (cnt === 0) {
          await db.execute(sql8`ALTER TABLE medical_records DROP COLUMN IF EXISTS file_data`);
          await db.execute(sql8`ALTER TABLE medical_records ALTER COLUMN file_url SET NOT NULL`);
          log2("[migrate] medical_records.file_data dropped; file_url set NOT NULL");
        } else {
          log2(`[migrate] WARNING: ${cnt} medical_record rows still have no file_url \u2014 skipping file_data drop`);
        }
      } else {
        log2(`[migrate] WARNING: ${failCount} medical_record rows failed backfill \u2014 retaining file_data column for retry`);
      }
    }
    const publicMrResult = await db.execute(sql8`
      SELECT id, file_url, file_type FROM medical_records
      WHERE file_url LIKE '/uploads/medical-records/%' OR file_url LIKE 'uploads/medical-records/%'
    `);
    const publicMrRows = publicMrResult.rows;
    if (publicMrRows.length > 0) {
      log2(`[migrate] relocating ${publicMrRows.length} medical_records from public to private storage`);
      if (!isCloudEnabled) {
        const privateDir = path8.join(process.cwd(), "private-docs");
        fs6.mkdirSync(privateDir, { recursive: true });
      }
      for (const row of publicMrRows) {
        try {
          const oldRelative = row.file_url.replace(/^\//, "");
          const oldPath = path8.join(process.cwd(), oldRelative);
          const diskName = path8.basename(oldPath);
          let newUrl;
          if (fs6.existsSync(oldPath)) {
            const fileBuffer = fs6.readFileSync(oldPath);
            newUrl = await uploadPrivateFile(diskName, fileBuffer, row.file_type ?? "application/octet-stream");
            fs6.unlinkSync(oldPath);
          } else {
            log2(`[migrate] skipping missing public medical_record file for row ${row.id}: ${oldPath}`);
            continue;
          }
          await db.execute(sql8`UPDATE medical_records SET file_url = ${newUrl} WHERE id = ${row.id}`);
        } catch (rowErr) {
          log2(`[migrate] failed to relocate medical_record row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
        }
      }
      log2("[migrate] medical_records public\u2192private relocation complete");
    }
    log2("[migrate] medical_records.file_url ready");
  } catch (e) {
    log2("[migrate] medical_records migration error:", e instanceof Error ? e.message : e);
  }
  startMedicalRecordResecureJob();
  try {
    await db.execute(sql8`
      ALTER TABLE patient_documents
        ADD COLUMN IF NOT EXISTS file_url TEXT
    `);
    const colCheckResult = await db.execute(sql8`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'patient_documents' AND column_name = 'file_data'
      LIMIT 1
    `);
    const fileDataExists = colCheckResult.rows.length > 0;
    if (fileDataExists) {
      const pendingResult = await db.execute(sql8`
        SELECT id, doctor_id, private_patient_id, file_name, file_data
        FROM patient_documents
        WHERE file_url IS NULL AND file_data IS NOT NULL
      `);
      const pendingRows = pendingResult.rows;
      let failCount = 0;
      if (pendingRows.length > 0) {
        log2(`[migrate] backfilling ${pendingRows.length} patient_documents rows to ${isCloudEnabled ? "cloud storage" : "disk"}`);
        if (!isCloudEnabled) {
          const privateDir = path8.join(process.cwd(), "private-docs");
          fs6.mkdirSync(privateDir, { recursive: true });
        }
        for (const row of pendingRows) {
          try {
            const ext = String(row.file_name ?? "bin").split(".").pop() ?? "bin";
            const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 10);
            const diskName = `doc_${row.doctor_id}_${row.private_patient_id}_${row.id}.${safeExt}`;
            const raw = row.file_data ?? "";
            const rawBase64 = raw.includes(",") ? raw.split(",")[1] : raw;
            const fileBuffer = Buffer.from(rawBase64, "base64");
            const fileUrl = await uploadPrivateFile(diskName, fileBuffer, "application/octet-stream");
            await db.execute(sql8`
              UPDATE patient_documents SET file_url = ${fileUrl} WHERE id = ${row.id}
            `);
          } catch (rowErr) {
            failCount++;
            log2(`[migrate] failed to migrate document row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
          }
        }
        log2("[migrate] patient_documents backfill complete");
      }
      if (failCount === 0) {
        const remainingResult = await db.execute(sql8`
          SELECT COUNT(*) AS cnt FROM patient_documents WHERE file_url IS NULL
        `);
        const remainingCount = Number(remainingResult.rows[0].cnt ?? 0);
        if (remainingCount === 0) {
          await db.execute(sql8`ALTER TABLE patient_documents DROP COLUMN IF EXISTS file_data`);
          await db.execute(sql8`ALTER TABLE patient_documents ALTER COLUMN file_url SET NOT NULL`);
          log2("[migrate] patient_documents.file_data dropped; file_url set NOT NULL");
        } else {
          log2(`[migrate] WARNING: ${remainingCount} rows still have no file_url \u2014 skipping file_data drop`);
        }
      } else {
        log2(`[migrate] WARNING: ${failCount} rows failed backfill \u2014 retaining file_data column for retry`);
      }
    }
    const publicResult = await db.execute(sql8`
      SELECT id, file_url FROM patient_documents
      WHERE file_url LIKE '/uploads/documents/%' OR file_url LIKE 'uploads/documents/%'
    `);
    const publicRows = publicResult.rows;
    if (publicRows.length > 0) {
      log2(`[migrate] relocating ${publicRows.length} patient_documents files to ${isCloudEnabled ? "cloud storage" : "private-docs/"}`);
      if (!isCloudEnabled) {
        const privateDir = path8.join(process.cwd(), "private-docs");
        fs6.mkdirSync(privateDir, { recursive: true });
      }
      for (const row of publicRows) {
        try {
          const oldRelative = row.file_url.replace(/^\//, "");
          const oldPath = path8.join(process.cwd(), oldRelative);
          const diskName = path8.basename(oldPath);
          let newUrl;
          if (isCloudEnabled) {
            if (fs6.existsSync(oldPath)) {
              const fileBuffer = fs6.readFileSync(oldPath);
              newUrl = await uploadPrivateFile(diskName, fileBuffer, "application/octet-stream");
            } else {
              log2(`[migrate] skipping missing file for doc row ${row.id}: ${oldPath}`);
              continue;
            }
          } else {
            const privateDir = path8.join(process.cwd(), "private-docs");
            const newPath = path8.join(privateDir, diskName);
            if (fs6.existsSync(oldPath)) fs6.renameSync(oldPath, newPath);
            newUrl = `private-docs/${diskName}`;
          }
          await db.execute(sql8`UPDATE patient_documents SET file_url = ${newUrl} WHERE id = ${row.id}`);
        } catch (rowErr) {
          log2(`[migrate] failed to relocate doc row ${row.id}:`, rowErr instanceof Error ? rowErr.message : rowErr);
        }
      }
      log2("[migrate] relocation complete");
    }
    log2("[migrate] patient_documents.file_url ready");
  } catch (e) {
    log2("[migrate] patient_documents migration error:", e instanceof Error ? e.message : e);
  }
  const server = await registerRoutes(app);
  setupErrorHandler(app);
  const allowedOrigins = /* @__PURE__ */ new Set();
  if (process.env.REPLIT_DEV_DOMAIN) allowedOrigins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
  if (process.env.REPLIT_DOMAINS) {
    process.env.REPLIT_DOMAINS.split(",").forEach((d) => allowedOrigins.add(`https://${d.trim()}`));
  }
  const io = new SocketIOServer(server, {
    cors: {
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.has(origin) || origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:")) {
          cb(null, true);
        } else {
          cb(null, true);
        }
      },
      methods: ["GET", "POST"],
      credentials: true
    },
    path: "/socket.io"
  });
  setDmIo(io);
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Unauthorized"));
    try {
      const userId = verifyUserToken2(token);
      if (userId) {
        socket.role = "patient";
        socket.actorId = userId;
        return next();
      }
    } catch {
    }
    try {
      const doctorId = verifyExpertToken2(token);
      if (doctorId) {
        socket.role = "expert";
        socket.actorId = String(doctorId);
        return next();
      }
    } catch {
    }
    next(new Error("Unauthorized"));
  });
  async function assertConvMembership(role, actorId, conversationId) {
    const conv = await storage.getDmConversationById(conversationId);
    if (!conv) return false;
    if (role === "patient" && conv.patientUserId !== actorId) return false;
    if (role === "expert" && conv.doctorId !== Number(actorId)) return false;
    return true;
  }
  io.on("connection", (socket) => {
    const role = socket.role;
    const actorId = socket.actorId;
    log2(`[socket] ${role} ${actorId} connected`);
    if (role === "expert") socket.join(`expert:${actorId}`);
    if (role === "patient") socket.join(`patient:${actorId}`);
    socket.on("join_conversation", async (conversationId) => {
      try {
        const allowed = await assertConvMembership(role, actorId, conversationId);
        if (!allowed) {
          socket.emit("error", { message: "Forbidden: not a participant" });
          return;
        }
        socket.join(`conv:${conversationId}`);
      } catch {
      }
    });
    socket.on("send_message", async (payload) => {
      try {
        const { conversationId, content, fileUrl, fileName, fileMimeType } = payload;
        if (!conversationId || !content?.trim() && !fileUrl) return;
        const allowed = await assertConvMembership(role, actorId, conversationId);
        if (!allowed) return;
        const conv = await storage.getDmConversationById(conversationId);
        if (!conv) return;
        const recipientRole = role === "patient" ? "expert" : "patient";
        const recipientActorId = role === "patient" ? String(conv.doctorId) : conv.patientUserId;
        const recipientIsActive = isDmRecipientActiveInRoom(
          conversationId,
          recipientRole,
          recipientActorId
        );
        const msg = await createDmMessageAndNotify({
          conversationId,
          senderRole: role,
          senderId: actorId,
          content: content?.trim() || null,
          fileUrl: fileUrl || null,
          fileName: fileName || null,
          fileMimeType: fileMimeType || null,
          skipPush: recipientIsActive
        });
        io.to(`conv:${conversationId}`).emit("new_message", msg);
        const expertDoctorId = role === "patient" ? conv.doctorId : Number(actorId);
        const unread = await storage.getTotalExpertUnreadCount(expertDoctorId);
        io.to(`expert:${expertDoctorId}`).emit("unread_count", { unread });
        if (role === "expert") {
          const patientUnread = await storage.getPatientTotalUnreadCount(conv.patientUserId);
          io.to(`patient:${conv.patientUserId}`).emit("unread_count", { unread: patientUnread });
        }
      } catch (e) {
        log2("[socket] send_message error:", e.message);
      }
    });
    socket.on("mark_read", async (conversationId) => {
      try {
        const allowed = await assertConvMembership(role, actorId, conversationId);
        if (!allowed) return;
        await storage.markDmMessagesRead(conversationId, role);
        socket.to(`conv:${conversationId}`).emit("messages_read", { conversationId, role });
        const conv = await storage.getDmConversationById(conversationId);
        if (conv) {
          const unread = await storage.getTotalExpertUnreadCount(conv.doctorId);
          io.to(`expert:${conv.doctorId}`).emit("unread_count", { unread });
        }
      } catch {
      }
    });
    socket.on("disconnect", () => {
      log2(`[socket] ${role} ${actorId} disconnected`);
    });
  });
  log2("[socket.io] DM server ready");
  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true
    },
    async () => {
      log2(`express server serving on port ${port}`);
      try {
        await db.execute(sql8`
          CREATE TABLE IF NOT EXISTS system_settings (
            key TEXT PRIMARY KEY,
            value JSONB NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        log2("[system] system_settings table ready");
      } catch (e) {
        log2("[system] system_settings table bootstrap error:", e?.message ?? e);
      }
      startReminderCron();
      try {
        await db.execute(sql8`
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
        log2("[sync] outbound_events table ready");
      } catch (e) {
        log2("[sync] outbound_events table bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          ALTER TABLE expert_private_patients
            ADD COLUMN IF NOT EXISTS linked_user_id VARCHAR
              REFERENCES users(id) ON DELETE SET NULL
        `);
        log2("[system] expert_private_patients.linked_user_id ready");
      } catch (e) {
        log2("[system] expert_private_patients.linked_user_id bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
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
        log2("[system] expert_private_patients MH History extended fields ready");
      } catch (e) {
        log2("[system] expert_private_patients MH History extended fields bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          ALTER TABLE expert_private_patients
            ADD COLUMN IF NOT EXISTS suicidal_ideation TEXT,
            ADD COLUMN IF NOT EXISTS self_harm_history TEXT
        `);
        log2("[system] expert_private_patients suicidal_ideation/self_harm_history ready");
      } catch (e) {
        log2("[system] expert_private_patients suicidal/self-harm bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          CREATE INDEX IF NOT EXISTS idx_doctors_status       ON doctors (status);
          CREATE INDEX IF NOT EXISTS idx_doctors_created_at   ON doctors (created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_mood_user            ON mood_entries (user_id);
          CREATE INDEX IF NOT EXISTS idx_journal_user         ON journal_entries (user_id);
          CREATE INDEX IF NOT EXISTS idx_appointments_user    ON appointments (user_id);
          CREATE INDEX IF NOT EXISTS idx_appointments_doctor  ON appointments (doctor_id);
        `);
        log2("[system] performance indexes ready");
      } catch (e) {
        log2("[system] performance index bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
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
        log2("[system] appointment_notes table ready");
      } catch (e) {
        log2("[system] appointment_notes bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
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
        log2("[system] manual_session_notes table ready");
      } catch (e) {
        log2("[system] manual_session_notes bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          CREATE TABLE IF NOT EXISTS admin_packages (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        await db.execute(sql8`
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
        await db.execute(sql8`
          CREATE TABLE IF NOT EXISTS admin_phase_session_types (
            id SERIAL PRIMARY KEY,
            phase_id INTEGER NOT NULL REFERENCES admin_package_phases(id) ON DELETE CASCADE,
            session_type TEXT NOT NULL,
            session_count INTEGER NOT NULL DEFAULT 1
          )
        `);
        log2("[system] admin_packages tables ready");
      } catch (e) {
        log2("[system] admin_packages bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          CREATE TABLE IF NOT EXISTS patient_package_assignments (
            id SERIAL PRIMARY KEY,
            patient_id INTEGER NOT NULL REFERENCES expert_private_patients(id) ON DELETE CASCADE,
            package_id INTEGER NOT NULL REFERENCES admin_packages(id) ON DELETE CASCADE,
            assigned_by_doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(patient_id, package_id)
          )
        `);
        await db.execute(sql8`
          CREATE TABLE IF NOT EXISTS patient_package_phase_settings (
            id SERIAL PRIMARY KEY,
            assignment_id INTEGER NOT NULL REFERENCES patient_package_assignments(id) ON DELETE CASCADE,
            phase_id INTEGER NOT NULL REFERENCES admin_package_phases(id) ON DELETE CASCADE,
            is_active BOOLEAN DEFAULT TRUE,
            is_locked BOOLEAN DEFAULT FALSE,
            UNIQUE(assignment_id, phase_id)
          )
        `);
        await db.execute(sql8`
          ALTER TABLE admin_packages ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'all'
        `);
        await db.execute(sql8`
          CREATE TABLE IF NOT EXISTS admin_package_expert_assignments (
            id SERIAL PRIMARY KEY,
            package_id INTEGER NOT NULL REFERENCES admin_packages(id) ON DELETE CASCADE,
            doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            UNIQUE(package_id, doctor_id)
          )
        `);
        log2("[system] patient_package_assignment tables ready");
      } catch (e) {
        log2("[system] patient_package_assignment bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          ALTER TABLE expert_private_patients
            ADD COLUMN IF NOT EXISTS registered_by TEXT
        `);
        await db.execute(sql8`
          UPDATE expert_private_patients
          SET registered_by = 'Imperfectly'
          WHERE registered_by IS NULL
            AND linked_user_id IS NOT NULL
        `);
        await db.execute(sql8`
          UPDATE expert_private_patients
          SET registered_by = 'Imperfectly'
          WHERE registered_by = 'admin'
        `);
        await db.execute(sql8`
          UPDATE expert_private_patients epp
          SET registered_by = d.name
          FROM doctors d
          WHERE epp.doctor_id = d.id
            AND (epp.registered_by IS NULL
              OR epp.registered_by IN ('self', 'Self'))
        `);
        log2("[system] expert_private_patients.registered_by column ready");
      } catch (e) {
        log2("[system] expert_private_patients.registered_by migration error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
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
        log2("[system] patient_referrals table ready");
      } catch (e) {
        log2("[system] patient_referrals bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          CREATE TABLE IF NOT EXISTS dm_conversations (
            id SERIAL PRIMARY KEY,
            patient_user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
            last_message_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(patient_user_id, doctor_id)
          )
        `);
        await db.execute(sql8`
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
        await db.execute(sql8`
          CREATE INDEX IF NOT EXISTS idx_dm_messages_conv ON dm_messages(conversation_id, created_at DESC)
        `);
        log2("[system] dm_conversations + dm_messages tables ready");
      } catch (e) {
        log2("[system] dm tables bootstrap error:", e?.message ?? e);
      }
      try {
        await db.execute(sql8`
          ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS expiry_date TEXT
        `);
        await db.execute(sql8`
          ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS expiry_reminder_sent_at TIMESTAMP
        `);
        log2("[system] prescriptions.expiry_date + expiry_reminder_sent_at ready");
      } catch (e) {
        log2("[system] prescriptions expiry columns migration error:", e?.message ?? e);
      }
      if (process.env.NODE_ENV === "production" && !isCloudEnabled) {
        console.warn(
          "[WARN] Cloud object storage is NOT configured. Uploaded files (worksheets, medical records, thumbnails) are stored on the local container disk and will be LOST on the next server restart. Set STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_KEY and STORAGE_SECRET to enable durable cloud storage (S3/R2/MinIO). Run `npx tsx scripts/migrate-to-cloud.ts` after enabling to migrate existing files."
        );
      }
      scheduleAutoMigrationIfNeeded();
      startBackupScheduler();
      if (process.env.NODE_ENV === "production" && !process.env.PORTAL_SYNC_SECRET && !process.env.PORTAL_BRIDGE_SECRET && process.env.PORTAL_SYNC_ENABLED !== "false") {
        console.error(
          "[FATAL] PORTAL_SYNC_SECRET is not set in production. Portal sync events will accumulate but never be delivered. Set PORTAL_SYNC_SECRET, or set PORTAL_SYNC_ENABLED=false to explicitly disable sync."
        );
        process.exit(1);
      }
      startSyncDispatcher();
    }
  );
})();
