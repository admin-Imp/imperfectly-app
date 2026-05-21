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
 *   # Preview what would be migrated without touching anything:
 *   npx tsx scripts/migrate-uploads-to-s3.ts --dry-run
 *
 *   # Inspect for missing files without running the migration (standalone mode):
 *   npx tsx scripts/migrate-uploads-to-s3.ts --preflight
 *
 *   # Preflight-only but continue even if files are missing:
 *   npx tsx scripts/migrate-uploads-to-s3.ts --preflight --allow-missing
 *
 *   # Migrate even when some source files are missing on disk:
 *   npx tsx scripts/migrate-uploads-to-s3.ts --allow-missing
 *
 *   # Dry run combined with --allow-remaining (both flags work together):
 *   npx tsx scripts/migrate-uploads-to-s3.ts --dry-run --allow-remaining
 *
 * Automatic preflight (live migration only):
 *   Every non-dry-run execution automatically runs the preflight scan before
 *   any S3 uploads or DB writes. If missing files are found the migration is
 *   aborted immediately with a clear message. Pass --allow-missing to skip the
 *   abort and continue despite missing files.
 *
 * Preflight mode (--preflight):
 *   Standalone inspection run: scans every candidate DB row and checks whether
 *   its local file exists on disk. Prints a consolidated list of missing files
 *   grouped by table, then exits with a non-zero code if any are missing.
 *   No S3 credentials required.
 *   Pass --allow-missing to suppress the non-zero exit when files are absent.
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
 *
 * Dry-run mode (--dry-run):
 *   Reads the DB and checks disk — but makes NO S3 uploads and NO DB writes.
 *   S3 credentials are not required in this mode. Useful for previewing the
 *   migration before committing to it on production.
 */

import * as fs from "fs";
import * as path from "path";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { db } from "../server/db";
import { sql } from "drizzle-orm";

// ── Flags ──────────────────────────────────────────────────────────────────────

const DRY_RUN       = process.argv.includes("--dry-run");
const ALLOW_REMAINING = process.argv.includes("--allow-remaining");
const PREFLIGHT     = process.argv.includes("--preflight");
const ALLOW_MISSING = process.argv.includes("--allow-missing");

if (PREFLIGHT) {
  console.log("[migrate] PREFLIGHT mode — scanning for missing files. No uploads or DB writes will occur.");
  console.log();
}

if (DRY_RUN) {
  console.log("[migrate] DRY RUN mode — no S3 uploads or DB writes will be made.");
  console.log(
    "          For accurate public-URL previews, set STORAGE_PUBLIC_URL (or STORAGE_ENDPOINT + STORAGE_BUCKET).",
  );
  console.log();
}

// ── Validate env ──────────────────────────────────────────────────────────────

const ENDPOINT   = process.env.STORAGE_ENDPOINT;
const BUCKET     = process.env.STORAGE_BUCKET;
const ACCESS_KEY = process.env.STORAGE_KEY;
const SECRET_KEY = process.env.STORAGE_SECRET;
const REGION     = process.env.STORAGE_REGION ?? "auto";
const PUBLIC_URL = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");

if (!DRY_RUN && !PREFLIGHT && (!ENDPOINT || !BUCKET || !ACCESS_KEY || !SECRET_KEY)) {
  console.error(
    "ERROR: Set STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_KEY, STORAGE_SECRET before running this script.",
  );
  process.exit(1);
}

// S3 client is only created when we actually need it (not in dry-run or preflight mode)
const s3: S3Client | null = DRY_RUN || PREFLIGHT
  ? null
  : new S3Client({
      endpoint: ENDPOINT!,
      region: REGION,
      credentials: { accessKeyId: ACCESS_KEY!, secretAccessKey: SECRET_KEY! },
      forcePathStyle: true,
    });

function publicUrlForKey(key: string): string {
  if (PUBLIC_URL) return `${PUBLIC_URL}/${key}`;
  if (ENDPOINT && BUCKET) return `${ENDPOINT}/${BUCKET}/${key}`;
  // Dry-run without storage env vars — show a descriptive placeholder so the
  // preview output is still readable rather than "undefined/undefined/<key>".
  return `<STORAGE_PUBLIC_URL>/${key}`;
}

async function uploadToS3(key: string, buffer: Buffer, contentType: string): Promise<void> {
  if (DRY_RUN) return; // no-op in dry-run
  await s3!.send(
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

// ── Preflight: check all candidate rows for missing files ─────────────────────

interface MissingEntry { id: number; column: string; path: string; diskPath: string; }
type MissingByTable = Record<string, MissingEntry[]>;

function checkFileMissing(localUrl: string): string | null {
  const rel = localUrl.replace(/^\//, "");
  const diskPath = path.resolve(process.cwd(), rel);
  return fs.existsSync(diskPath) ? null : diskPath;
}

/**
 * Scans all candidate DB rows and checks whether their local files exist on
 * disk. Returns the total number of missing files (0 = all clear).
 * Prints a grouped report to stderr when files are missing.
 */
async function runPreflight(): Promise<number> {
  const missing: MissingByTable = {};

  function record(table: string, id: number, column: string, localPath: string, diskPath: string) {
    if (!missing[table]) missing[table] = [];
    missing[table].push({ id, column, path: localPath, diskPath });
  }

  // patient_documents
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM patient_documents
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 's3:%'
        AND file_url NOT LIKE 'http%'
    `);
    for (const row of result.rows as { id: number; file_url: string }[]) {
      const miss = checkFileMissing(row.file_url);
      if (miss) record("patient_documents", row.id, "file_url", row.file_url, miss);
    }
  }

  // expert_private_patients.profile_photo
  {
    const result = await db.execute(sql`
      SELECT id, profile_photo FROM expert_private_patients
      WHERE profile_photo IS NOT NULL
        AND profile_photo NOT LIKE 'http%'
    `);
    for (const row of result.rows as { id: number; profile_photo: string }[]) {
      const miss = checkFileMissing(row.profile_photo);
      if (miss) record("expert_private_patients", row.id, "profile_photo", row.profile_photo, miss);
    }
  }

  // doctors.stamp_url
  {
    const result = await db.execute(sql`
      SELECT id, stamp_url FROM doctors
      WHERE stamp_url IS NOT NULL
        AND stamp_url NOT LIKE 'http%'
    `);
    for (const row of result.rows as { id: number; stamp_url: string }[]) {
      const miss = checkFileMissing(row.stamp_url);
      if (miss) record("doctors", row.id, "stamp_url", row.stamp_url, miss);
    }
  }

  // homework_assignments.patient_file_url
  {
    const result = await db.execute(sql`
      SELECT id, patient_file_url AS file_url FROM homework_assignments
      WHERE patient_file_url IS NOT NULL
        AND patient_file_url NOT LIKE 'http%'
    `);
    for (const row of result.rows as { id: number; file_url: string }[]) {
      const miss = checkFileMissing(row.file_url);
      if (miss) record("homework_assignments", row.id, "patient_file_url", row.file_url, miss);
    }
  }

  // homework_submissions.file_url
  {
    const result = await db.execute(sql`
      SELECT id, file_url FROM homework_submissions
      WHERE file_url IS NOT NULL
        AND file_url NOT LIKE 'http%'
    `);
    for (const row of result.rows as { id: number; file_url: string }[]) {
      const miss = checkFileMissing(row.file_url);
      if (miss) record("homework_submissions", row.id, "file_url", row.file_url, miss);
    }
  }

  // ── Report ──────────────────────────────────────────────────────────────────

  const tables = Object.keys(missing);
  const totalMissing = tables.reduce((sum, t) => sum + missing[t].length, 0);

  if (totalMissing === 0) {
    console.log("[preflight] All candidate files found on disk. Safe to run migration.");
    return 0;
  }

  console.error(`[preflight] ${totalMissing} file(s) missing on disk, grouped by table:\n`);
  for (const table of tables) {
    console.error(`  Table: ${table} (${missing[table].length} missing)`);
    for (const entry of missing[table]) {
      console.error(`    row id=${entry.id}  column=${entry.column}`);
      console.error(`      DB value : ${entry.path}`);
      console.error(`      Disk path: ${entry.diskPath}`);
    }
    console.error();
  }

  return totalMissing;
}

// ── Helper: migrate a single file ref ────────────────────────────────────────

/**
 * In live mode: upload a local file to the S3 bucket and return the new URL.
 * In dry-run mode: verify the file exists on disk, print what would happen,
 *   and return the would-be URL without performing any upload.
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
  const relFromUploads = rel.startsWith("uploads/") ? rel.slice("uploads/".length) : filename;
  const key = isPrivate ? `private-docs/${filename}` : `uploads/${relFromUploads}`;

  if (!DRY_RUN) {
    const buffer = fs.readFileSync(diskPath);
    const mime = guessMime(filename);
    await uploadToS3(key, buffer, mime);
  }

  return isPrivate ? `s3:${key}` : publicUrlForKey(key);
}

const dryTag = DRY_RUN ? " [DRY RUN]" : "";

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
      if (!DRY_RUN) {
        await db.execute(sql`UPDATE patient_documents SET file_url = ${newUrl} WHERE id = ${row.id}`);
      }
      console.log(`  ✓${dryTag} doc ${row.id}: ${row.file_url} → ${newUrl}`);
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
      if (!DRY_RUN) {
        await db.execute(sql`UPDATE expert_private_patients SET profile_photo = ${newUrl} WHERE id = ${row.id}`);
      }
      console.log(`  ✓${dryTag} patient ${row.id}: ${row.profile_photo} → ${newUrl}`);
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
      if (!DRY_RUN) {
        await db.execute(sql`UPDATE doctors SET stamp_url = ${newUrl} WHERE id = ${row.id}`);
      }
      console.log(`  ✓${dryTag} doctor ${row.id}: ${row.stamp_url} → ${newUrl}`);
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
      if (!DRY_RUN) {
        if (row.table_name === "homework_assignments") {
          await db.execute(sql`UPDATE homework_assignments SET patient_file_url = ${newUrl} WHERE id = ${row.id}`);
        } else {
          await db.execute(sql`UPDATE homework_submissions SET file_url = ${newUrl} WHERE id = ${row.id}`);
        }
      }
      console.log(`  ✓${dryTag} ${row.table_name} ${row.id}: ${row.file_url} → ${newUrl}`);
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

  const sectionLabel = DRY_RUN
    ? "── Validation: local refs that would remain after migration ─"
    : "── Validation: remaining local refs ─────────────────────────";
  console.log(`\n${sectionLabel}`);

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
  // --preflight: scan all rows for missing files then stop — no uploads or writes.
  if (PREFLIGHT) {
    const missing = await runPreflight();
    if (missing === 0) {
      process.exit(0);
    }
    if (ALLOW_MISSING) {
      console.warn("[preflight] --allow-missing set — continuing despite missing files.");
      process.exit(0);
    }
    console.error(
      "[preflight] Aborting. Investigate the missing files above before running the migration.",
    );
    console.error("            Re-run with --allow-missing to skip this check.");
    process.exit(1);
  }

  if (DRY_RUN) {
    console.log(`[migrate] DRY RUN — scanning DB for rows that would be migrated (no writes will happen)`);
  } else {
    console.log(`[migrate] Starting upload migration to bucket: ${BUCKET} (${ENDPOINT})`);

    // Automatic preflight: run before any S3 uploads or DB writes so admins
    // can't accidentally skip the check and start a migration that fails halfway.
    console.log(`\n[migrate] Running preflight check…`);
    const missing = await runPreflight();
    if (missing > 0) {
      if (ALLOW_MISSING) {
        console.warn("[preflight] --allow-missing set — continuing despite missing files.");
      } else {
        console.error(
          "\n[migrate] Aborting before any uploads or DB writes.",
          "Fix the missing files above or re-run with --allow-missing to skip this check.",
        );
        process.exit(1);
      }
    }
    console.log();
  }

  await migratePrivateDocs();
  await migratePatientPhotos();
  await migrateStamps();
  await migrateHomeworkFiles();

  console.log(`\n── Summary ───────────────────────────────────────────────────`);
  if (DRY_RUN) {
    console.log(`  Would migrate : ${totalMigrated}`);
    console.log(`  Would skip    : ${totalSkipped} (file missing on disk)`);
    console.log(`  Would fail    : ${totalFailed}`);
  } else {
    console.log(`  Migrated : ${totalMigrated}`);
    console.log(`  Skipped  : ${totalSkipped} (file missing on disk)`);
    console.log(`  Failed   : ${totalFailed}`);
  }

  // In dry-run mode the validation shows what WOULD remain (nothing was migrated yet).
  const remaining = await validateNoRemainingLocalRefs();

  if (DRY_RUN) {
    console.log(`\n[migrate] DRY RUN — no changes made.`);
    console.log(
      `          Re-run without --dry-run to apply the migration${ALLOW_REMAINING ? " (--allow-remaining also set)" : ""}.`,
    );
    process.exit(0);
  }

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
