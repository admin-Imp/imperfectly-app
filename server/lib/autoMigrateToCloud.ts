/**
 * autoMigrateToCloud.ts
 *
 * Automatically migrates locally-stored file references in the DB to cloud
 * object storage on server startup when cloud storage is first enabled.
 *
 * How it works:
 *   1. Checks `system_settings` for `cloud_migration_complete` flag.
 *   2. If not set, scans key tables for any remaining local-path rows.
 *   3. If local refs exist, runs the full migration in the background.
 *   4. Writes the flag after a successful (or empty) migration so subsequent
 *      boots skip the check entirely.
 *
 * Failures are logged but never block server startup.
 */

import * as fs from "fs";
import * as path from "path";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { db } from "../db";
import { sql } from "drizzle-orm";
import { isCloudEnabled } from "./objectStorage";

const ENDPOINT   = process.env.STORAGE_ENDPOINT;
const BUCKET     = process.env.STORAGE_BUCKET;
const ACCESS_KEY = process.env.STORAGE_KEY;
const SECRET_KEY = process.env.STORAGE_SECRET;
const REGION     = process.env.STORAGE_REGION ?? "auto";
const PUBLIC_URL = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");

const SETTINGS_KEY = "cloud_migration_complete";

// ── Helpers ───────────────────────────────────────────────────────────────────

function buildPublicUrl(key: string): string {
  if (PUBLIC_URL) return `${PUBLIC_URL}/${key}`;
  return `${ENDPOINT}/${BUCKET}/${key}`;
}

function guessMime(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    ".jpg":  "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png":  "image/png",
    ".webp": "image/webp",
    ".gif":  "image/gif",
    ".pdf":  "application/pdf",
    ".mp3":  "audio/mpeg",
    ".mp4":  "video/mp4",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
  return map[ext] ?? "application/octet-stream";
}

async function uploadToS3(
  s3: S3Client,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET!,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    }),
  );
}

async function migrateLocalFile(
  s3: S3Client,
  localUrl: string,
  isPrivate: boolean,
): Promise<string | null> {
  const rel = localUrl.replace(/^\//, "");
  const diskPath = path.resolve(process.cwd(), rel);

  if (!fs.existsSync(diskPath)) {
    console.warn(`[cloud-migrate]   ⚠  file not found on disk: ${diskPath}`);
    return null;
  }

  const filename = path.basename(diskPath);
  const relFromUploads = rel.startsWith("uploads/") ? rel.slice("uploads/".length) : filename;
  const key = isPrivate ? `private-docs/${filename}` : `uploads/${relFromUploads}`;

  const buffer = fs.readFileSync(diskPath);
  const mime = guessMime(filename);
  await uploadToS3(s3, key, buffer, mime);

  return isPrivate ? `s3:${key}` : buildPublicUrl(key);
}

// ── Check whether migration has already run ───────────────────────────────────

async function isMigrationComplete(): Promise<boolean> {
  try {
    const result = await db.execute(sql`
      SELECT value FROM system_settings WHERE key = ${SETTINGS_KEY}
    `);
    return result.rows.length > 0;
  } catch {
    return false;
  }
}

async function markMigrationComplete(migratedCount: number): Promise<void> {
  await db.execute(sql`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES (
      ${SETTINGS_KEY},
      ${JSON.stringify({ migratedAt: new Date().toISOString(), count: migratedCount })}::jsonb,
      NOW()
    )
    ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value,
          updated_at = NOW()
  `);
}

// ── Quick probe: are there any local-path rows left? ─────────────────────────

async function hasLocalRefs(): Promise<boolean> {
  const tables = [
    { tbl: "worksheets",                  col: "file_url",          extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "medical_records",             col: "file_url",          extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "patient_documents",           col: "file_url",          extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "expert_private_patients",     col: "profile_photo",     extraExclude: "" },
    { tbl: "doctors",                     col: "stamp_url",         extraExclude: "" },
    { tbl: "homework_assignments",        col: "patient_file_url",  extraExclude: "" },
    { tbl: "homework_submissions",        col: "file_url",          extraExclude: "" },
    { tbl: "dm_messages",                col: "file_url",          extraExclude: "" },
    { tbl: "music_tracks",               col: "thumbnail_url",     extraExclude: "" },
    { tbl: "music_tracks",               col: "file_url",          extraExclude: "AND file_url NOT LIKE 's3:%'" },
    { tbl: "portal_tools",               col: "file_url",          extraExclude: "AND file_url NOT LIKE 's3:%'" },
  ];

  for (const { tbl, col, extraExclude } of tables) {
    try {
      const result = await db.execute(
        sql.raw(
          `SELECT 1 FROM ${tbl} WHERE ${col} IS NOT NULL AND ${col} NOT LIKE 'http%' ${extraExclude} LIMIT 1`,
        ),
      );
      if (result.rows.length > 0) return true;
    } catch {
      // Table may not exist yet — skip
    }
  }
  return false;
}

// ── Per-table migration steps ─────────────────────────────────────────────────

async function migrateTable(
  s3: S3Client,
  label: string,
  querySql: string,
  updateFn: (id: number, newUrl: string) => Promise<void>,
  isPrivate: boolean,
  counters: { migrated: number; skipped: number; failed: number },
): Promise<void> {
  interface Row { id: number; file_url: string }
  let result: { rows: unknown[] };
  try {
    result = await db.execute(sql.raw(querySql));
  } catch {
    return; // Table doesn't exist — skip silently
  }
  const rows = result.rows as Row[];
  if (rows.length === 0) return;
  console.log(`[cloud-migrate] ${label}: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(s3, row.file_url, isPrivate);
      if (!newUrl) { counters.skipped++; continue; }
      await updateFn(row.id, newUrl);
      console.log(`[cloud-migrate]   ✓  ${label} #${row.id}: migrated`);
      counters.migrated++;
    } catch (err: any) {
      console.error(`[cloud-migrate]   ✗  ${label} #${row.id}:`, err?.message ?? err);
      counters.failed++;
    }
  }
}

async function runMigration(s3: S3Client): Promise<{ migrated: number; skipped: number; failed: number }> {
  const counters = { migrated: 0, skipped: 0, failed: 0 };

  await migrateTable(
    s3,
    "worksheets.file_url",
    `SELECT id, file_url FROM worksheets WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql`UPDATE worksheets SET file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    false,
    counters,
  );

  await migrateTable(
    s3,
    "medical_records.file_url",
    `SELECT id, file_url FROM medical_records WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql`UPDATE medical_records SET file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    true,
    counters,
  );

  await migrateTable(
    s3,
    "patient_documents.file_url",
    `SELECT id, file_url FROM patient_documents WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql`UPDATE patient_documents SET file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    true,
    counters,
  );

  // expert_private_patients.profile_photo
  {
    interface Row { id: number; file_url: string }
    try {
      const result = await db.execute(sql`
        SELECT id, profile_photo AS file_url FROM expert_private_patients
        WHERE profile_photo IS NOT NULL AND profile_photo NOT LIKE 'http%'
      `);
      const rows = result.rows as Row[];
      if (rows.length > 0) {
        console.log(`[cloud-migrate] expert_private_patients.profile_photo: ${rows.length} row(s) to migrate`);
        for (const row of rows) {
          try {
            const newUrl = await migrateLocalFile(s3, row.file_url, false);
            if (!newUrl) { counters.skipped++; continue; }
            await db.execute(sql`UPDATE expert_private_patients SET profile_photo = ${newUrl} WHERE id = ${row.id}`);
            counters.migrated++;
          } catch (err: any) {
            console.error(`[cloud-migrate]   ✗  expert_private_patients #${row.id}:`, err?.message ?? err);
            counters.failed++;
          }
        }
      }
    } catch { /* Table may not exist */ }
  }

  await migrateTable(
    s3,
    "doctors.stamp_url",
    `SELECT id, stamp_url AS file_url FROM doctors WHERE stamp_url IS NOT NULL AND stamp_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql`UPDATE doctors SET stamp_url = ${url} WHERE id = ${id}`).then(() => undefined),
    false,
    counters,
  );

  // homework_assignments.patient_file_url
  await migrateTable(
    s3,
    "homework_assignments.patient_file_url",
    `SELECT id, patient_file_url AS file_url FROM homework_assignments WHERE patient_file_url IS NOT NULL AND patient_file_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql`UPDATE homework_assignments SET patient_file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    false,
    counters,
  );

  await migrateTable(
    s3,
    "homework_submissions.file_url",
    `SELECT id, file_url FROM homework_submissions WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql`UPDATE homework_submissions SET file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    false,
    counters,
  );

  await migrateTable(
    s3,
    "dm_messages.file_url",
    `SELECT id, file_url FROM dm_messages WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql`UPDATE dm_messages SET file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    false,
    counters,
  );

  await migrateTable(
    s3,
    "music_tracks.thumbnail_url",
    `SELECT id, thumbnail_url AS file_url FROM music_tracks WHERE thumbnail_url IS NOT NULL AND thumbnail_url NOT LIKE 'http%'`,
    (id, url) => db.execute(sql`UPDATE music_tracks SET thumbnail_url = ${url} WHERE id = ${id}`).then(() => undefined),
    false,
    counters,
  );

  await migrateTable(
    s3,
    "music_tracks.file_url",
    `SELECT id, file_url FROM music_tracks WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql`UPDATE music_tracks SET file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    false,
    counters,
  );

  await migrateTable(
    s3,
    "portal_tools.file_url",
    `SELECT id, file_url FROM portal_tools WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`,
    (id, url) => db.execute(sql`UPDATE portal_tools SET file_url = ${url} WHERE id = ${id}`).then(() => undefined),
    true,
    counters,
  );

  console.log(
    `[cloud-migrate] Summary — migrated: ${counters.migrated}, skipped (missing file): ${counters.skipped}, failed: ${counters.failed}`,
  );

  return counters;
}

// ── Public entry point ────────────────────────────────────────────────────────

/**
 * Called once during server startup.  Returns immediately; migration runs in
 * the background so it never delays the server becoming ready.
 *
 * Prerequisites:
 *   - Cloud storage must be enabled (STORAGE_* vars set).
 *   - `system_settings` table must already exist (bootstrapped earlier in startup).
 */
export function scheduleAutoMigrationIfNeeded(): void {
  if (!isCloudEnabled) return;

  // Fire-and-forget — intentionally not awaited so startup is not delayed.
  (async () => {
    try {
      if (await isMigrationComplete()) {
        console.log("[cloud-migrate] Migration flag found — skipping auto-migration");
        return;
      }

      const localRefsExist = await hasLocalRefs();
      if (!localRefsExist) {
        console.log("[cloud-migrate] No local file refs found — marking migration complete");
        await markMigrationComplete(0);
        return;
      }

      console.log("[cloud-migrate] Local file refs detected — starting background migration to cloud storage");

      const s3 = new S3Client({
        endpoint: ENDPOINT!,
        region: REGION,
        credentials: { accessKeyId: ACCESS_KEY!, secretAccessKey: SECRET_KEY! },
        forcePathStyle: true,
      });

      const { migrated, skipped, failed } = await runMigration(s3);

      if (failed > 0) {
        // Some rows could not be migrated — do NOT set the completion flag so
        // the next boot will retry them automatically.
        console.warn(
          `[cloud-migrate] ${failed} row(s) failed to migrate. ` +
          "The flag will NOT be set — migration will be retried on next boot.",
        );
        return;
      }

      // Final sanity-check: confirm no local refs remain before locking the flag.
      const stillHasLocalRefs = await hasLocalRefs();
      if (stillHasLocalRefs) {
        console.warn(
          "[cloud-migrate] Local file refs still detected after migration run. " +
          "The flag will NOT be set — migration will be retried on next boot.",
        );
        return;
      }

      await markMigrationComplete(migrated + skipped);
      console.log("[cloud-migrate] Auto-migration complete ✓");
    } catch (err: any) {
      console.error("[cloud-migrate] Auto-migration failed (server continues normally):", err?.message ?? err);
    }
  })();
}
