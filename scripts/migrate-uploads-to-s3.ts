/**
 * migrate-uploads-to-s3.ts
 *
 * One-shot script to migrate existing local files to an S3-compatible bucket
 * AND update all DB references so URLs point to the bucket.
 * Run ONCE after configuring the STORAGE_* env vars on the server.
 *
 * Usage:
 *   STORAGE_ENDPOINT=... STORAGE_BUCKET=... STORAGE_KEY=... STORAGE_SECRET=... \
 *     npx tsx scripts/migrate-uploads-to-s3.ts
 *
 * What it does:
 *   1. Scans patient_documents rows with local private-docs/ paths, uploads each
 *      file to the bucket under private-docs/ prefix, and rewrites file_url to
 *      "s3:<key>" format so download routes generate presigned URLs.
 *   2. Scans expert_private_patients.profile_photo for /uploads/ paths, uploads
 *      to bucket, and rewrites the column to the public bucket URL.
 *   3. Scans doctors.stamp_url for /uploads/ paths, uploads and rewrites.
 *   4. Scans homework_assignments.patient_file_url and
 *      homework_submissions.file_url for /uploads/ paths, uploads and rewrites.
 *   5. Prints a final summary of remaining /uploads/ or private-docs/ DB refs
 *      and exits with a non-zero code if any are found (unless --allow-remaining
 *      is passed).
 *
 * Safe to re-run: rows that already contain an https:// or s3: URL are skipped.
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
    "ERROR: Set STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_KEY, STORAGE_SECRET before running this script.",
  );
  process.exit(1);
}

const s3 = new S3Client({
  endpoint: ENDPOINT,
  region: REGION,
  credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
  forcePathStyle: true,
});

function publicUrlForKey(key: string): string {
  if (PUBLIC_URL) return `${PUBLIC_URL}/${key}`;
  return `${ENDPOINT}/${BUCKET}/${key}`;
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

let totalMigrated = 0;
let totalSkipped = 0;
let totalFailed = 0;

// ── Helper: migrate a single file ref ────────────────────────────────────────

/**
 * Upload a local file (relative to cwd) to the S3 bucket and return the new URL.
 * For private=true, returns "s3:<key>". For private=false, returns the public URL.
 * Returns null if the file does not exist on disk.
 */
async function migrateLocalFile(
  localUrl: string,
  isPrivate: boolean,
): Promise<string | null> {
  const rel = localUrl.replace(/^\//, "");
  const diskPath = path.resolve(process.cwd(), rel);

  if (!fs.existsSync(diskPath)) {
    console.warn(`  ⚠ file not found on disk: ${diskPath}`);
    return null;
  }

  const filename = path.basename(diskPath);
  const subdir = isPrivate ? "private-docs" : "uploads";
  // Preserve sub-directory structure for uploads (e.g., uploads/homework/hw_1.pdf)
  const relFromUploads = rel.startsWith("uploads/") ? rel.slice("uploads/".length) : filename;
  const key = isPrivate ? `private-docs/${filename}` : `uploads/${relFromUploads}`;

  const buffer = fs.readFileSync(diskPath);
  const mime = guessMime(filename);
  await uploadToS3(key, buffer, mime);

  return isPrivate ? `s3:${key}` : publicUrlForKey(key);
}

// ── 1. Private patient documents ──────────────────────────────────────────────

async function migratePrivateDocs(): Promise<void> {
  interface DocRow { id: number; file_url: string; }
  const result = await db.execute(sql`
    SELECT id, file_url FROM patient_documents
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 's3:%'
      AND file_url NOT LIKE 'http%'
  `);
  const rows = result.rows as DocRow[];
  console.log(`\n[1/4] patient_documents: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.file_url, true);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE patient_documents SET file_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓ doc ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗ doc ${row.id}:`, err);
      totalFailed++;
    }
  }
}

// ── 2. Patient profile photos (expert_private_patients.profile_photo) ─────────

async function migratePatientPhotos(): Promise<void> {
  interface PhotoRow { id: number; profile_photo: string; }
  const result = await db.execute(sql`
    SELECT id, profile_photo FROM expert_private_patients
    WHERE profile_photo IS NOT NULL
      AND profile_photo NOT LIKE 'http%'
  `);
  const rows = result.rows as PhotoRow[];
  console.log(`\n[2/4] expert_private_patients.profile_photo: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.profile_photo, false);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE expert_private_patients SET profile_photo = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓ patient ${row.id}: ${row.profile_photo} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗ patient ${row.id}:`, err);
      totalFailed++;
    }
  }
}

// ── 3. Expert stamps (doctors.stamp_url) ──────────────────────────────────────

async function migrateStamps(): Promise<void> {
  interface StampRow { id: number; stamp_url: string; }
  const result = await db.execute(sql`
    SELECT id, stamp_url FROM doctors
    WHERE stamp_url IS NOT NULL
      AND stamp_url NOT LIKE 'http%'
  `);
  const rows = result.rows as StampRow[];
  console.log(`\n[3/4] doctors.stamp_url: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.stamp_url, false);
      if (!newUrl) { totalSkipped++; continue; }
      await db.execute(sql`UPDATE doctors SET stamp_url = ${newUrl} WHERE id = ${row.id}`);
      console.log(`  ✓ doctor ${row.id}: ${row.stamp_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗ doctor ${row.id}:`, err);
      totalFailed++;
    }
  }
}

// ── 4. Homework file URLs ─────────────────────────────────────────────────────

async function migrateHomeworkFiles(): Promise<void> {
  interface HwRow { id: number; file_url: string; table_name: string; col_name: string; }

  // homework_assignments.patient_file_url
  const assignResult = await db.execute(sql`
    SELECT id, patient_file_url AS file_url FROM homework_assignments
    WHERE patient_file_url IS NOT NULL
      AND patient_file_url NOT LIKE 'http%'
  `);
  // homework_submissions.file_url
  const subResult = await db.execute(sql`
    SELECT id, file_url FROM homework_submissions
    WHERE file_url IS NOT NULL
      AND file_url NOT LIKE 'http%'
  `);

  const assignRows = (assignResult.rows as { id: number; file_url: string }[])
    .map(r => ({ ...r, table_name: "homework_assignments", col_name: "patient_file_url" }));
  const subRows = (subResult.rows as { id: number; file_url: string }[])
    .map(r => ({ ...r, table_name: "homework_submissions", col_name: "file_url" }));
  const rows: HwRow[] = [...assignRows, ...subRows];

  console.log(`\n[4/4] homework file URLs: ${rows.length} row(s) to migrate`);

  for (const row of rows) {
    try {
      const newUrl = await migrateLocalFile(row.file_url, false);
      if (!newUrl) { totalSkipped++; continue; }
      if (row.table_name === "homework_assignments") {
        await db.execute(sql`UPDATE homework_assignments SET patient_file_url = ${newUrl} WHERE id = ${row.id}`);
      } else {
        await db.execute(sql`UPDATE homework_submissions SET file_url = ${newUrl} WHERE id = ${row.id}`);
      }
      console.log(`  ✓ ${row.table_name} ${row.id}: ${row.file_url} → ${newUrl}`);
      totalMigrated++;
    } catch (err) {
      console.error(`  ✗ ${row.table_name} ${row.id}:`, err);
      totalFailed++;
    }
  }
}

// ── 5. Validation: count remaining local refs ─────────────────────────────────

async function validateNoRemainingLocalRefs(): Promise<number> {
  interface CountRow { cnt: string | number; }
  const checks: { label: string; query: ReturnType<typeof db.execute> }[] = [
    {
      label: "patient_documents.file_url",
      query: db.execute(sql`SELECT COUNT(*) AS cnt FROM patient_documents WHERE file_url NOT LIKE 'http%' AND file_url NOT LIKE 's3:%'`),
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
  ];

  console.log("\n── Validation: remaining local refs ─────────────────────────");
  let totalRemaining = 0;
  for (const { label, query } of checks) {
    const result = await query;
    const cnt = Number((result.rows[0] as CountRow).cnt ?? 0);
    const status = cnt === 0 ? "✓" : "✗";
    console.log(`  ${status} ${label}: ${cnt} remaining local ref(s)`);
    totalRemaining += cnt;
  }
  return totalRemaining;
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  console.log(`[migrate] Starting upload migration to bucket: ${BUCKET} (${ENDPOINT})`);

  await migratePrivateDocs();
  await migratePatientPhotos();
  await migrateStamps();
  await migrateHomeworkFiles();

  console.log(`\n── Summary ───────────────────────────────────────────────────`);
  console.log(`  Migrated : ${totalMigrated}`);
  console.log(`  Skipped  : ${totalSkipped} (file missing on disk)`);
  console.log(`  Failed   : ${totalFailed}`);

  const remaining = await validateNoRemainingLocalRefs();

  if (remaining > 0 && !ALLOW_REMAINING) {
    console.error(
      `\n[migrate] ERROR: ${remaining} DB row(s) still reference local paths.`,
      "Fix the errors above or re-run with --allow-remaining to suppress this exit code.",
    );
    process.exit(1);
  } else if (remaining > 0) {
    console.warn(`\n[migrate] WARNING: ${remaining} local ref(s) remain (--allow-remaining set).`);
  } else {
    console.log("\n[migrate] All done — no local refs remaining.");
  }

  process.exit(totalFailed > 0 ? 1 : 0);
})();
