/**
 * migrationRunner.ts
 *
 * Shared migration logic used by both the CLI script and the admin panel API
 * endpoints. Extracted so the web UI can trigger dry-run previews and live
 * migrations without needing terminal access.
 */

import * as fs from "fs";
import * as path from "path";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { db } from "../db";
import { sql } from "drizzle-orm";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface TablePreview {
  label: string;
  toMigrate: number;
  missingOnDisk: number;
}

export interface MigrationPreviewResult {
  tables: TablePreview[];
  totalToMigrate: number;
  totalMissingOnDisk: number;
  cloudConfigured: boolean;
}

export interface MigrationProgress {
  type: "progress" | "summary" | "error";
  message?: string;
  migrated?: number;
  skipped?: number;
  failed?: number;
  remaining?: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function isCloudConfigured(): boolean {
  return !!(
    process.env.STORAGE_ENDPOINT &&
    process.env.STORAGE_BUCKET &&
    process.env.STORAGE_KEY &&
    process.env.STORAGE_SECRET
  );
}

function publicUrlForKey(key: string): string {
  const PUBLIC_URL = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");
  const ENDPOINT = process.env.STORAGE_ENDPOINT;
  const BUCKET = process.env.STORAGE_BUCKET;
  if (PUBLIC_URL) return `${PUBLIC_URL}/${key}`;
  if (ENDPOINT && BUCKET) return `${ENDPOINT}/${BUCKET}/${key}`;
  return `<STORAGE_PUBLIC_URL>/${key}`;
}

function guessMime(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".pdf": "application/pdf",
  };
  return map[ext] ?? "application/octet-stream";
}

function fileExistsOnDisk(localUrl: string): boolean {
  const rel = localUrl.replace(/^\//, "");
  const diskPath = path.resolve(process.cwd(), rel);
  return fs.existsSync(diskPath);
}

// ── Dry-run preview ───────────────────────────────────────────────────────────

/**
 * Scans the DB to count how many rows would be migrated per table.
 * Does NOT touch S3 or write anything. S3 credentials not required.
 */
export async function previewMigration(): Promise<MigrationPreviewResult> {
  interface CountRow { id: number; file_url: string; }

  const tables: TablePreview[] = [];

  // 1. patient_documents
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM patient_documents
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 's3:%'
        AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as CountRow[];
    const missing = rows.filter(r => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "patient_documents.file_url", toMigrate: rows.length, missingOnDisk: missing });
  }

  // 2. expert_private_patients.profile_photo
  {
    const result = await db.execute(sql`
      SELECT id, profile_photo AS file_url FROM expert_private_patients
      WHERE profile_photo IS NOT NULL
        AND profile_photo NOT LIKE 'http%'
    `);
    const rows = result.rows as CountRow[];
    const missing = rows.filter(r => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "expert_private_patients.profile_photo", toMigrate: rows.length, missingOnDisk: missing });
  }

  // 3. doctors.stamp_url
  {
    const result = await db.execute(sql`
      SELECT id, stamp_url AS file_url FROM doctors
      WHERE stamp_url IS NOT NULL
        AND stamp_url NOT LIKE 'http%'
    `);
    const rows = result.rows as CountRow[];
    const missing = rows.filter(r => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "doctors.stamp_url", toMigrate: rows.length, missingOnDisk: missing });
  }

  // 4a. homework_assignments.patient_file_url
  {
    const result = await db.execute(sql`
      SELECT id, patient_file_url AS file_url FROM homework_assignments
      WHERE patient_file_url IS NOT NULL
        AND patient_file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as CountRow[];
    const missing = rows.filter(r => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "homework_assignments.patient_file_url", toMigrate: rows.length, missingOnDisk: missing });
  }

  // 4b. homework_submissions.file_url
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM homework_submissions
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as CountRow[];
    const missing = rows.filter(r => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "homework_submissions.file_url", toMigrate: rows.length, missingOnDisk: missing });
  }

  // 5. dm_messages.file_url
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM dm_messages
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 'http%'
    `).catch(() => ({ rows: [] }));
    const rows = result.rows as CountRow[];
    const missing = rows.filter(r => !fileExistsOnDisk(r.file_url)).length;
    tables.push({ label: "dm_messages.file_url", toMigrate: rows.length, missingOnDisk: missing });
  }

  const totalToMigrate = tables.reduce((s, t) => s + t.toMigrate, 0);
  const totalMissingOnDisk = tables.reduce((s, t) => s + t.missingOnDisk, 0);

  return {
    tables,
    totalToMigrate,
    totalMissingOnDisk,
    cloudConfigured: isCloudConfigured(),
  };
}

// ── Live migration ────────────────────────────────────────────────────────────

/**
 * Runs the real migration: uploads local files to S3 and rewrites DB URLs.
 * Calls `onProgress` with each update so callers can stream to the client.
 * When `tableFilter` is supplied only the matching table/column is processed.
 * Returns summary counts.
 */
export async function runMigration(
  onProgress: (p: MigrationProgress) => void,
  tableFilter?: string,
): Promise<{ migrated: number; skipped: number; failed: number; remaining: number }> {
  if (!isCloudConfigured()) {
    throw new Error(
      "Cloud storage is not configured. Set STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_KEY, and STORAGE_SECRET.",
    );
  }

  const ENDPOINT = process.env.STORAGE_ENDPOINT!;
  const BUCKET = process.env.STORAGE_BUCKET!;
  const ACCESS_KEY = process.env.STORAGE_KEY!;
  const SECRET_KEY = process.env.STORAGE_SECRET!;
  const REGION = process.env.STORAGE_REGION ?? "auto";

  const s3 = new S3Client({
    endpoint: ENDPOINT,
    region: REGION,
    credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
    forcePathStyle: true,
  });

  let totalMigrated = 0;
  let totalSkipped = 0;
  let totalFailed = 0;

  async function migrateFile(
    localUrl: string,
    isPrivate: boolean,
  ): Promise<string | null> {
    const rel = localUrl.replace(/^\//, "");
    const diskPath = path.resolve(process.cwd(), rel);

    if (!fs.existsSync(diskPath)) {
      return null;
    }

    const filename = path.basename(diskPath);
    const relFromUploads = rel.startsWith("uploads/") ? rel.slice("uploads/".length) : filename;
    const key = isPrivate ? `private-docs/${filename}` : `uploads/${relFromUploads}`;

    const buffer = fs.readFileSync(diskPath);
    const mime = guessMime(filename);
    await s3.send(
      new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: buffer, ContentType: mime }),
    );

    return isPrivate ? `s3:${key}` : publicUrlForKey(key);
  }

  const shouldRun = (label: string) => !tableFilter || tableFilter === label;

  // 1. patient_documents
  if (shouldRun("patient_documents.file_url")) {
    onProgress({ type: "progress", message: "Scanning patient_documents…" });
    interface Row { id: number; file_url: string; }
    const result = await db.execute(sql`
      SELECT id, file_url FROM patient_documents
      WHERE file_url IS NOT NULL AND file_url NOT LIKE 's3:%' AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as Row[];
    onProgress({ type: "progress", message: `patient_documents: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, true);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  ⚠ doc ${row.id}: file not found on disk — skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql`UPDATE patient_documents SET file_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  ✓ doc ${row.id}: migrated` });
        totalMigrated++;
      } catch (err: any) {
        onProgress({ type: "progress", message: `  ✗ doc ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }

  // 2. expert_private_patients.profile_photo
  if (shouldRun("expert_private_patients.profile_photo")) {
    onProgress({ type: "progress", message: "Scanning expert_private_patients…" });
    interface Row { id: number; file_url: string; }
    const result = await db.execute(sql`
      SELECT id, profile_photo AS file_url FROM expert_private_patients
      WHERE profile_photo IS NOT NULL AND profile_photo NOT LIKE 'http%'
    `);
    const rows = result.rows as Row[];
    onProgress({ type: "progress", message: `expert_private_patients: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  ⚠ patient ${row.id}: file not found on disk — skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql`UPDATE expert_private_patients SET profile_photo = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  ✓ patient ${row.id}: migrated` });
        totalMigrated++;
      } catch (err: any) {
        onProgress({ type: "progress", message: `  ✗ patient ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }

  // 3. doctors.stamp_url
  if (shouldRun("doctors.stamp_url")) {
    onProgress({ type: "progress", message: "Scanning doctors (stamp_url)…" });
    interface Row { id: number; file_url: string; }
    const result = await db.execute(sql`
      SELECT id, stamp_url AS file_url FROM doctors
      WHERE stamp_url IS NOT NULL AND stamp_url NOT LIKE 'http%'
    `);
    const rows = result.rows as Row[];
    onProgress({ type: "progress", message: `doctors.stamp_url: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  ⚠ doctor ${row.id}: file not found on disk — skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql`UPDATE doctors SET stamp_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  ✓ doctor ${row.id}: migrated` });
        totalMigrated++;
      } catch (err: any) {
        onProgress({ type: "progress", message: `  ✗ doctor ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }

  // 4a. homework_assignments.patient_file_url
  if (shouldRun("homework_assignments.patient_file_url")) {
    onProgress({ type: "progress", message: "Scanning homework_assignments…" });
    interface Row { id: number; file_url: string; }
    const result = await db.execute(sql`
      SELECT id, patient_file_url AS file_url FROM homework_assignments
      WHERE patient_file_url IS NOT NULL AND patient_file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as Row[];
    onProgress({ type: "progress", message: `homework_assignments: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  ⚠ assignment ${row.id}: file not found on disk — skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql`UPDATE homework_assignments SET patient_file_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  ✓ assignment ${row.id}: migrated` });
        totalMigrated++;
      } catch (err: any) {
        onProgress({ type: "progress", message: `  ✗ assignment ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }

  // 4b. homework_submissions.file_url
  if (shouldRun("homework_submissions.file_url")) {
    onProgress({ type: "progress", message: "Scanning homework_submissions…" });
    interface Row { id: number; file_url: string; }
    const result = await db.execute(sql`
      SELECT id, file_url FROM homework_submissions
      WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as Row[];
    onProgress({ type: "progress", message: `homework_submissions: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  ⚠ submission ${row.id}: file not found on disk — skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql`UPDATE homework_submissions SET file_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  ✓ submission ${row.id}: migrated` });
        totalMigrated++;
      } catch (err: any) {
        onProgress({ type: "progress", message: `  ✗ submission ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }

  // 5. dm_messages.file_url
  if (shouldRun("dm_messages.file_url")) {
    onProgress({ type: "progress", message: "Scanning dm_messages…" });
    interface Row { id: number; file_url: string; }
    let result: { rows: unknown[] };
    try {
      result = await db.execute(sql`
        SELECT id, file_url FROM dm_messages
        WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'
      `);
    } catch {
      result = { rows: [] };
    }
    const rows = result.rows as Row[];
    onProgress({ type: "progress", message: `dm_messages: ${rows.length} row(s) to migrate` });
    for (const row of rows) {
      try {
        const newUrl = await migrateFile(row.file_url, false);
        if (!newUrl) {
          onProgress({ type: "progress", message: `  ⚠ dm_message ${row.id}: file not found on disk — skipped` });
          totalSkipped++;
          continue;
        }
        await db.execute(sql`UPDATE dm_messages SET file_url = ${newUrl} WHERE id = ${row.id}`);
        onProgress({ type: "progress", message: `  ✓ dm_message ${row.id}: migrated` });
        totalMigrated++;
      } catch (err: any) {
        onProgress({ type: "progress", message: `  ✗ dm_message ${row.id}: ${err.message ?? String(err)}` });
        totalFailed++;
      }
    }
  }

  // Count remaining local refs
  interface CntRow { cnt: string | number; }
  let remaining = 0;
  const remainChecks = [
    db.execute(sql`SELECT COUNT(*) AS cnt FROM patient_documents WHERE file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
    db.execute(sql`SELECT COUNT(*) AS cnt FROM expert_private_patients WHERE profile_photo IS NOT NULL AND profile_photo NOT LIKE 'http%'`),
    db.execute(sql`SELECT COUNT(*) AS cnt FROM doctors WHERE stamp_url IS NOT NULL AND stamp_url NOT LIKE 'http%'`),
    db.execute(sql`SELECT COUNT(*) AS cnt FROM homework_assignments WHERE patient_file_url IS NOT NULL AND patient_file_url NOT LIKE 'http%'`),
    db.execute(sql`SELECT COUNT(*) AS cnt FROM homework_submissions WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`),
    db.execute(sql`SELECT COUNT(*) AS cnt FROM dm_messages WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`).catch(() => ({ rows: [{ cnt: 0 }] })),
  ];
  for (const q of remainChecks) {
    const r = await q;
    remaining += Number((r.rows[0] as CntRow).cnt ?? 0);
  }

  onProgress({
    type: "summary",
    migrated: totalMigrated,
    skipped: totalSkipped,
    failed: totalFailed,
    remaining,
  });

  // Persist a log entry so admins can see when the last run happened
  try {
    await logMigrationRun({ migrated: totalMigrated, skipped: totalSkipped, failed: totalFailed, remaining });
  } catch (_err) {
    // Non-fatal — don't break the migration result if logging fails
  }

  return { migrated: totalMigrated, skipped: totalSkipped, failed: totalFailed, remaining };
}

// ── Preflight check ───────────────────────────────────────────────────────────

export interface PreflightMissingEntry {
  id: number;
  column: string;
  dbValue: string;
  diskPath: string;
}

export interface PreflightTableResult {
  table: string;
  totalRows: number;
  missingFiles: PreflightMissingEntry[];
}

export interface PreflightResult {
  totalRows: number;
  totalMissing: number;
  allClear: boolean;
  tables: PreflightTableResult[];
}

/**
 * Scans all candidate DB rows (same set as the CLI --preflight flag) and
 * checks whether their local files exist on disk.
 * Returns a structured summary — no S3 credentials required, no DB writes.
 */
export async function runPreflightCheck(): Promise<PreflightResult> {
  const tables: PreflightTableResult[] = [];

  function checkDiskPath(localUrl: string): string | null {
    const rel = localUrl.replace(/^\//, "");
    const diskPath = path.resolve(process.cwd(), rel);
    return fs.existsSync(diskPath) ? null : diskPath;
  }

  // 1. patient_documents
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM patient_documents
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 's3:%'
        AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as { id: number; file_url: string }[];
    const missing: PreflightMissingEntry[] = [];
    for (const row of rows) {
      const diskPath = checkDiskPath(row.file_url);
      if (diskPath) missing.push({ id: row.id, column: "file_url", dbValue: row.file_url, diskPath });
    }
    tables.push({ table: "patient_documents", totalRows: rows.length, missingFiles: missing });
  }

  // 2. expert_private_patients.profile_photo
  {
    const result = await db.execute(sql`
      SELECT id, profile_photo FROM expert_private_patients
      WHERE profile_photo IS NOT NULL
        AND profile_photo NOT LIKE 'http%'
    `);
    const rows = result.rows as { id: number; profile_photo: string }[];
    const missing: PreflightMissingEntry[] = [];
    for (const row of rows) {
      const diskPath = checkDiskPath(row.profile_photo);
      if (diskPath) missing.push({ id: row.id, column: "profile_photo", dbValue: row.profile_photo, diskPath });
    }
    tables.push({ table: "expert_private_patients", totalRows: rows.length, missingFiles: missing });
  }

  // 3. doctors.stamp_url
  {
    const result = await db.execute(sql`
      SELECT id, stamp_url FROM doctors
      WHERE stamp_url IS NOT NULL
        AND stamp_url NOT LIKE 'http%'
    `);
    const rows = result.rows as { id: number; stamp_url: string }[];
    const missing: PreflightMissingEntry[] = [];
    for (const row of rows) {
      const diskPath = checkDiskPath(row.stamp_url);
      if (diskPath) missing.push({ id: row.id, column: "stamp_url", dbValue: row.stamp_url, diskPath });
    }
    tables.push({ table: "doctors", totalRows: rows.length, missingFiles: missing });
  }

  // 4a. homework_assignments.patient_file_url
  {
    const result = await db.execute(sql`
      SELECT id, patient_file_url AS file_url FROM homework_assignments
      WHERE patient_file_url IS NOT NULL
        AND patient_file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as { id: number; file_url: string }[];
    const missing: PreflightMissingEntry[] = [];
    for (const row of rows) {
      const diskPath = checkDiskPath(row.file_url);
      if (diskPath) missing.push({ id: row.id, column: "patient_file_url", dbValue: row.file_url, diskPath });
    }
    tables.push({ table: "homework_assignments", totalRows: rows.length, missingFiles: missing });
  }

  // 4b. homework_submissions.file_url
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM homework_submissions
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 'http%'
    `);
    const rows = result.rows as { id: number; file_url: string }[];
    const missing: PreflightMissingEntry[] = [];
    for (const row of rows) {
      const diskPath = checkDiskPath(row.file_url);
      if (diskPath) missing.push({ id: row.id, column: "file_url", dbValue: row.file_url, diskPath });
    }
    tables.push({ table: "homework_submissions", totalRows: rows.length, missingFiles: missing });
  }

  // 5. dm_messages.file_url
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM dm_messages
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 'http%'
    `).catch(() => ({ rows: [] }));
    const rows = result.rows as { id: number; file_url: string }[];
    const missing: PreflightMissingEntry[] = [];
    for (const row of rows) {
      const diskPath = checkDiskPath(row.file_url);
      if (diskPath) missing.push({ id: row.id, column: "file_url", dbValue: row.file_url, diskPath });
    }
    tables.push({ table: "dm_messages", totalRows: rows.length, missingFiles: missing });
  }

  const totalRows = tables.reduce((s, t) => s + t.totalRows, 0);
  const totalMissing = tables.reduce((s, t) => s + t.missingFiles.length, 0);

  return { totalRows, totalMissing, allClear: totalMissing === 0, tables };
}

// ── Migration history ─────────────────────────────────────────────────────────

export interface MigrationLogEntry {
  id: number;
  ranAt: string;
  migrated: number;
  skipped: number;
  failed: number;
  remaining: number;
}

/**
 * Inserts one row into storage_migration_log after a live run completes.
 */
export async function logMigrationRun(counts: {
  migrated: number;
  skipped: number;
  failed: number;
  remaining: number;
}): Promise<void> {
  await db.execute(sql`
    INSERT INTO storage_migration_log (migrated, skipped, failed, remaining)
    VALUES (${counts.migrated}, ${counts.skipped}, ${counts.failed}, ${counts.remaining})
  `);
}

/**
 * Returns the last `limit` migration log entries, newest first.
 */
export async function getMigrationHistory(limit = 10): Promise<MigrationLogEntry[]> {
  const result = await db.execute(sql`
    SELECT id, ran_at, migrated, skipped, failed, remaining
    FROM storage_migration_log
    ORDER BY ran_at DESC
    LIMIT ${limit}
  `);
  return (result.rows as any[]).map((r) => ({
    id: Number(r.id),
    ranAt: r.ran_at instanceof Date ? r.ran_at.toISOString() : String(r.ran_at),
    migrated: Number(r.migrated),
    skipped: Number(r.skipped),
    failed: Number(r.failed),
    remaining: Number(r.remaining),
  }));
}
