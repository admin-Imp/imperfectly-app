/**
 * migrate-to-cloud.ts
 *
 * One-shot migration script: uploads all locally stored files to an
 * S3-compatible bucket and rewrites every DB URL reference so the server
 * never looks for those files on local disk again.
 *
 * Run ONCE after setting the four required STORAGE_* env vars on the server:
 *
 *   STORAGE_ENDPOINT=... STORAGE_BUCKET=... STORAGE_KEY=... STORAGE_SECRET=... \
 *     npx tsx scripts/migrate-to-cloud.ts
 *
 * Tables covered:
 *   worksheets.file_url                       (public → uploads/worksheets/)
 *   medical_records.file_url                  (private → s3:private-docs/)
 *   patient_documents.file_url                (private → s3:private-docs/)
 *   expert_private_patients.profile_photo     (public  → uploads/...)
 *   doctors.stamp_url                         (public  → uploads/...)
 *   homework_assignments.patient_file_url     (public  → uploads/homework/)
 *   homework_submissions.file_url             (public  → uploads/homework/)
 *   dm_messages.file_url                      (public  → uploads/dm-attachments/)
 *   music_tracks.file_url                     (public  → uploads/...)
 *   music_tracks.thumbnail_url               (public  → uploads/...)
 *
 * Safe to re-run: rows that already contain an https:// or s3: URL are skipped.
 * Pass --allow-remaining to suppress the non-zero exit code when some local refs
 * cannot be resolved (e.g. the file was manually deleted from disk).
 */

import * as fs from "fs";
import * as path from "path";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { db } from "../server/db";
import { sql } from "drizzle-orm";

// ── Validate env ──────────────────────────────────────────────────────────────

const ENDPOINT   = process.env.STORAGE_ENDPOINT;
const BUCKET     = process.env.STORAGE_BUCKET;
const ACCESS_KEY = process.env.STORAGE_KEY;
const SECRET_KEY = process.env.STORAGE_SECRET;
const REGION     = process.env.STORAGE_REGION ?? "auto";
const PUBLIC_URL = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");
const ALLOW_REMAINING = process.argv.includes("--allow-remaining");

if (!ENDPOINT || !BUCKET || !ACCESS_KEY || !SECRET_KEY) {
  console.error(
    "ERROR: STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_KEY and STORAGE_SECRET " +
    "must all be set before running this script.",
  );
  process.exit(1);
}

const s3 = new S3Client({
  endpoint: ENDPOINT,
  region: REGION,
  credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
  forcePathStyle: true,
});

let totalMigrated = 0;
let totalSkipped  = 0;
let totalFailed   = 0;

// ── Helpers ───────────────────────────────────────────────────────────────────

function publicUrlForKey(key: string): string {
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

async function uploadToS3(key: string, buffer: Buffer, contentType: string): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET!,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    }),
  );
}

/**
 * Upload a locally-stored file to S3 and return the new URL.
 *
 * @param localUrl  The value currently stored in the DB (e.g. "/uploads/worksheets/foo.pdf"
 *                  or "private-docs/bar.pdf").
 * @param isPrivate When true the object is stored under "private-docs/" prefix and
 *                  the returned URL is "s3:<key>" (presigned at download time).
 *                  When false the object is stored under "uploads/" and the returned
 *                  URL is the public bucket/CDN URL.
 * @returns The new URL to store in the DB, or null if the file is missing on disk.
 */
async function migrateLocalFile(
  localUrl: string,
  isPrivate: boolean,
): Promise<string | null> {
  const rel = localUrl.replace(/^\//, "");
  const diskPath = path.resolve(process.cwd(), rel);

  if (!fs.existsSync(diskPath)) {
    console.warn(`  ⚠  file not found on disk: ${diskPath}`);
    return null;
  }

  const filename = path.basename(diskPath);
  // Preserve sub-directory structure inside uploads/ (e.g. uploads/worksheets/foo.pdf)
  const relFromUploads = rel.startsWith("uploads/") ? rel.slice("uploads/".length) : filename;
  const key = isPrivate ? `private-docs/${filename}` : `uploads/${relFromUploads}`;

  const buffer = fs.readFileSync(diskPath);
  const mime = guessMime(filename);
  await uploadToS3(key, buffer, mime);

  return isPrivate ? `s3:${key}` : publicUrlForKey(key);
}

// ── Per-table migration steps ─────────────────────────────────────────────────

async function migrateWorksheets(): Promise<void> {
  interface Row { id: number; file_url: string; }
  const result = await db.execute(sql`
    SELECT id, file_url FROM worksheets
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 'http%'
      AND file_url NOT LIKE 's3:%'
  `);
  const rows = result.rows as Row[];
  console.log(`\n[1/8] worksheets.file_url: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.file_url, false);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE worksheets SET file_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓  worksheet ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  worksheet ${row.id}:`, err);
      totalFailed++;
    }
  }
}

async function migrateMedicalRecords(): Promise<void> {
  interface Row { id: number; file_url: string; }
  const result = await db.execute(sql`
    SELECT id, file_url FROM medical_records
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 'http%'
      AND file_url NOT LIKE 's3:%'
  `);
  const rows = result.rows as Row[];
  console.log(`\n[2/8] medical_records.file_url: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      // Medical records are private regardless of whether they currently sit in
      // private-docs/ or the legacy uploads/medical-records/ path.
      const newUrl = await migrateLocalFile(row.file_url, true);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE medical_records SET file_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓  medical_record ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  medical_record ${row.id}:`, err);
      totalFailed++;
    }
  }
}

async function migratePatientDocuments(): Promise<void> {
  interface Row { id: number; file_url: string; }
  const result = await db.execute(sql`
    SELECT id, file_url FROM patient_documents
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 'http%'
      AND file_url NOT LIKE 's3:%'
  `);
  const rows = result.rows as Row[];
  console.log(`\n[3/8] patient_documents.file_url: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.file_url, true);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE patient_documents SET file_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓  doc ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  doc ${row.id}:`, err);
      totalFailed++;
    }
  }
}

async function migratePatientPhotos(): Promise<void> {
  interface Row { id: number; profile_photo: string; }
  const result = await db.execute(sql`
    SELECT id, profile_photo FROM expert_private_patients
    WHERE profile_photo IS NOT NULL
      AND profile_photo NOT LIKE 'http%'
  `);
  const rows = result.rows as Row[];
  console.log(`\n[4/8] expert_private_patients.profile_photo: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.profile_photo, false);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE expert_private_patients SET profile_photo = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓  patient ${row.id}: ${row.profile_photo} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  patient ${row.id}:`, err);
      totalFailed++;
    }
  }
}

async function migrateStamps(): Promise<void> {
  interface Row { id: number; stamp_url: string; }
  const result = await db.execute(sql`
    SELECT id, stamp_url FROM doctors
    WHERE stamp_url IS NOT NULL
      AND stamp_url NOT LIKE 'http%'
  `);
  const rows = result.rows as Row[];
  console.log(`\n[5/8] doctors.stamp_url: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.stamp_url, false);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE doctors SET stamp_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓  doctor ${row.id}: ${row.stamp_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  doctor ${row.id}:`, err);
      totalFailed++;
    }
  }
}

async function migrateHomeworkFiles(): Promise<void> {
  interface HwRow { id: number; file_url: string; table_name: string; col_name: string; }

  const assignResult = await db.execute(sql`
    SELECT id, patient_file_url AS file_url FROM homework_assignments
    WHERE patient_file_url IS NOT NULL
      AND patient_file_url NOT LIKE 'http%'
  `);
  const subResult = await db.execute(sql`
    SELECT id, file_url FROM homework_submissions
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 'http%'
  `);

  const rows: HwRow[] = [
    ...(assignResult.rows as { id: number; file_url: string }[]).map(r => ({
      ...r, table_name: "homework_assignments", col_name: "patient_file_url",
    })),
    ...(subResult.rows as { id: number; file_url: string }[]).map(r => ({
      ...r, table_name: "homework_submissions", col_name: "file_url",
    })),
  ];
  console.log(`\n[6/8] homework file URLs: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.file_url, false);
      if (!newUrl) { totalSkipped++; continue; }
      if (row.table_name === "homework_assignments") {
        await db.execute(sql`UPDATE homework_assignments SET patient_file_url = ${newUrl} WHERE id = ${row.id}`);
      } else {
        await db.execute(sql`UPDATE homework_submissions SET file_url = ${newUrl} WHERE id = ${row.id}`);
      }
      console.log(`  ✓  ${row.table_name} ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  ${row.table_name} ${row.id}:`, err);
      totalFailed++;
    }
  }
}

async function migrateMusicFiles(): Promise<void> {
  // thumbnail_url
  {
    interface Row { id: number; thumbnail_url: string; }
    const result = await db.execute(sql`
      SELECT id, thumbnail_url FROM music_tracks
      WHERE thumbnail_url IS NOT NULL
        AND thumbnail_url NOT LIKE 'http%'
    `);
    const rows = result.rows as Row[];
    console.log(`\n[7/8] music_tracks.thumbnail_url: ${rows.length} row(s) to migrate`);

    for (const row of rows) {
      try {
        const newUrl = await migrateLocalFile(row.thumbnail_url, false);
        if (!newUrl) { totalSkipped++; continue; }
        await db.execute(sql`UPDATE music_tracks SET thumbnail_url = ${newUrl} WHERE id = ${row.id}`);
        console.log(`  ✓  track ${row.id} thumbnail: ${row.thumbnail_url} → ${newUrl}`);
        totalMigrated++;
      } catch (err) {
        console.error(`  ✗  track ${row.id} thumbnail:`, err);
        totalFailed++;
      }
    }
  }

  // file_url (the actual audio file stored locally)
  {
    interface Row { id: number; file_url: string; }
    const result = await db.execute(sql`
      SELECT id, file_url FROM music_tracks
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 'http%'
        AND file_url NOT LIKE 's3:%'
    `).catch(() => ({ rows: [] }));
    const rows = result.rows as Row[];
    console.log(`       music_tracks.file_url: ${rows.length} row(s) to migrate`);

    for (const row of rows) {
      try {
        const newUrl = await migrateLocalFile(row.file_url, false);
        if (!newUrl) { totalSkipped++; continue; }
        await db.execute(sql`UPDATE music_tracks SET file_url = ${newUrl} WHERE id = ${row.id}`);
        console.log(`  ✓  track ${row.id} file: ${row.file_url} → ${newUrl}`);
        totalMigrated++;
      } catch (err) {
        console.error(`  ✗  track ${row.id} file:`, err);
        totalFailed++;
      }
    }
  }
}

async function migrateDmAttachments(): Promise<void> {
  interface Row { id: number; file_url: string; }
  const result = await db.execute(sql`
    SELECT id, file_url FROM dm_messages
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 'http%'
  `).catch(() => ({ rows: [] }));
  const rows = result.rows as Row[];
  console.log(`\n[8/9] dm_messages.file_url: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.file_url, false);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE dm_messages SET file_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓  dm_message ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  dm_message ${row.id}:`, err);
      totalFailed++;
    }
  }
}

async function migratePortalToolFiles(): Promise<void> {
  interface Row { id: number; file_url: string; }
  const result = await db.execute(sql`
    SELECT id, file_url FROM portal_tools
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 'http%'
      AND file_url NOT LIKE 's3:%'
  `).catch(() => ({ rows: [] }));
  const rows = result.rows as Row[];
  console.log(`\n[9/9] portal_tools.file_url: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.file_url, true);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE portal_tools SET file_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓  portal_tool ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗  portal_tool ${row.id}:`, err);
      totalFailed++;
    }
  }
}

// ── Validation ────────────────────────────────────────────────────────────────

async function validateNoRemainingLocalRefs(): Promise<number> {
  interface CountRow { cnt: string | number; }
  const checks = [
    {
      label: "worksheets.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM worksheets WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
    },
    {
      label: "medical_records.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM medical_records WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
    },
    {
      label: "patient_documents.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM patient_documents WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
    },
    {
      label: "expert_private_patients.profile_photo",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM expert_private_patients WHERE profile_photo IS NOT NULL AND profile_photo NOT LIKE 'http%'`),
    },
    {
      label: "doctors.stamp_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM doctors WHERE stamp_url IS NOT NULL AND stamp_url NOT LIKE 'http%'`),
    },
    {
      label: "homework_assignments.patient_file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM homework_assignments WHERE patient_file_url IS NOT NULL AND patient_file_url NOT LIKE 'http%'`),
    },
    {
      label: "homework_submissions.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM homework_submissions WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`),
    },
    {
      label: "dm_messages.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM dm_messages WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%'`),
    },
    {
      label: "music_tracks.thumbnail_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM music_tracks WHERE thumbnail_url IS NOT NULL AND thumbnail_url NOT LIKE 'http%'`),
    },
    {
      label: "music_tracks.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM music_tracks WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
    },
    {
      label: "portal_tools.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM portal_tools WHERE file_url IS NOT NULL AND file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
    },
  ];

  console.log("\n── Validation: remaining local refs ─────────────────────────");
  let totalRemaining = 0;
  for (const { label, query } of checks) {
    try {
      const result = await query;
      const cnt = Number((result.rows[0] as CountRow).cnt ?? 0);
      const status = cnt === 0 ? "✓" : "✗";
      console.log(`  ${status}  ${label}: ${cnt} remaining local ref(s)`);
      totalRemaining += cnt;
    } catch {
      console.log(`  -  ${label}: table not found (skipped)`);
    }
  }
  return totalRemaining;
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  console.log(`[migrate] Starting full local→cloud migration`);
  console.log(`[migrate] Bucket : ${BUCKET}`);
  console.log(`[migrate] Endpoint: ${ENDPOINT}`);
  if (PUBLIC_URL) console.log(`[migrate] Public URL: ${PUBLIC_URL}`);

  await migrateWorksheets();
  await migrateMedicalRecords();
  await migratePatientDocuments();
  await migratePatientPhotos();
  await migrateStamps();
  await migrateHomeworkFiles();
  await migrateDmAttachments();
  await migrateMusicFiles();
  await migratePortalToolFiles();

  console.log(`\n── Summary ───────────────────────────────────────────────────`);
  console.log(`  Migrated : ${totalMigrated}`);
  console.log(`  Skipped  : ${totalSkipped} (file missing on disk — DB ref not updated)`);
  console.log(`  Failed   : ${totalFailed}`);

  const remaining = await validateNoRemainingLocalRefs();

  if (remaining > 0 && !ALLOW_REMAINING) {
    console.error(
      `\n[migrate] ERROR: ${remaining} DB row(s) still reference local paths. ` +
      "Review the errors above. Re-run with --allow-remaining to suppress this exit code.",
    );
    process.exit(1);
  } else if (remaining > 0) {
    console.warn(`\n[migrate] WARNING: ${remaining} local ref(s) remain (--allow-remaining set).`);
  } else {
    console.log("\n[migrate] All done — no local refs remaining. ✓");
  }

  process.exit(totalFailed > 0 ? 1 : 0);
})();
