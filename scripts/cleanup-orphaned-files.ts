/**
 * cleanup-orphaned-files.ts
 *
 * Comprehensive orphan-file audit covering every table in the DB that stores a
 * file URL or path in cloud / local storage.  Cross-references all live storage
 * objects against the URLs currently recorded in each table and flags (or deletes)
 * any object that no DB row references — i.e. files left behind after rows were
 * overwritten or deleted without cleaning up the backing object.
 *
 * Tables & columns scanned:
 *   homework_assignments.patient_file_url  → prefix uploads/homework/
 *   homework_submissions.file_url          → prefix uploads/homework/
 *   worksheets.file_url                    → prefix uploads/worksheets/
 *   medical_records.file_url               → prefix private-docs/
 *   patient_documents.file_url             → prefix private-docs/
 *   portal_tools.content_url               → prefix private-docs/
 *
 * By default this runs in DRY-RUN mode — it only logs what would be deleted.
 * Pass --delete to actually remove the orphaned objects.
 *
 * Usage:
 *   npx tsx scripts/cleanup-orphaned-files.ts            # dry-run (all prefixes)
 *   npx tsx scripts/cleanup-orphaned-files.ts --delete   # live delete (all prefixes)
 *
 * Safe to run on production: without --delete nothing is modified.
 * Idempotent: re-running produces the same result.
 */

import { db } from "../server/db";
import { sql } from "drizzle-orm";
import {
  listAllStorageObjects,
  urlToStorageKey,
  deleteObjectChecked,
  isCloudEnabled,
} from "../server/lib/objectStorage";

// ── CLI flags ─────────────────────────────────────────────────────────────────

const DRY_RUN = !process.argv.includes("--delete");

// ── Types ─────────────────────────────────────────────────────────────────────

interface StorageObject {
  key: string;
  size: number;
}

interface SectionResult {
  prefix: string;
  description: string;
  totalObjects: number;
  orphanCount: number;
  orphanBytes: number;
  deleted: number;
  failed: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function hr(char = "─", len = 60): string {
  return char.repeat(len);
}

/**
 * Collect every storage key referenced by a list of raw DB URL values.
 * Unrecognised / external URLs are silently skipped.
 */
function collectKeys(rows: Array<{ url: string | null }>): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    const key = urlToStorageKey(row.url);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * Execute a single SQL query that returns one `url` column and collect the
 * storage keys it yields.
 */
async function keysFromQuery(query: ReturnType<typeof sql>): Promise<Set<string>> {
  const result = await db.execute(query);
  return collectKeys(result.rows as Array<{ url: string | null }>);
}

/**
 * Process one prefix section: find orphans, log them, and optionally delete.
 */
async function processSection(
  prefix: string,
  description: string,
  referencedKeys: Set<string>,
  allObjects: StorageObject[],
): Promise<SectionResult> {
  const prefixObjects = allObjects.filter(o => o.key.startsWith(prefix));
  const orphans = prefixObjects.filter(o => !referencedKeys.has(o.key));
  const orphanBytes = orphans.reduce((sum, o) => sum + o.size, 0);

  console.log(`\n${hr()}`);
  console.log(`PREFIX : ${prefix}`);
  console.log(`TABLES : ${description}`);
  console.log(hr());
  console.log(`  Objects in storage  : ${prefixObjects.length}`);
  console.log(`  DB references       : ${referencedKeys.size}`);
  console.log(`  Orphaned objects    : ${orphans.length}  (${formatBytes(orphanBytes)})`);

  if (orphans.length === 0) {
    console.log("  ✓  No orphans — nothing to do.");
    return { prefix, description, totalObjects: prefixObjects.length, orphanCount: 0, orphanBytes: 0, deleted: 0, failed: 0 };
  }

  console.log(`\n  ${"Key".padEnd(64)}  Size`);
  console.log("  " + hr("─", 72));
  for (const obj of orphans) {
    console.log(`  ${obj.key.padEnd(64)}  ${formatBytes(obj.size)}`);
  }

  let deleted = 0;
  let failed = 0;

  if (DRY_RUN) {
    console.log(
      `\n  [dry-run] Would delete ${orphans.length} object(s) (${formatBytes(orphanBytes)}).` +
      "\n            Re-run with --delete to actually remove them.",
    );
  } else {
    console.log(`\n  [delete] Deleting ${orphans.length} orphaned object(s)…`);
    for (const obj of orphans) {
      const result = await deleteObjectChecked(obj.key);
      if (result.ok) {
        console.log(`  ✓  deleted: ${obj.key}  (${formatBytes(obj.size)})`);
        deleted++;
      } else {
        console.error(`  ✗  failed : ${obj.key}  — ${(result as { ok: false; error: string }).error}`);
        failed++;
      }
    }
  }

  return { prefix, description, totalObjects: prefixObjects.length, orphanCount: orphans.length, orphanBytes, deleted, failed };
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  console.log(hr("═"));
  console.log("  Orphaned file cleanup — all file-bearing tables");
  console.log(`  Mode   : ${DRY_RUN ? "DRY RUN (pass --delete to remove)" : "LIVE DELETE"}`);
  console.log(`  Storage: ${isCloudEnabled ? "cloud (S3-compatible)" : "local disk"}`);
  console.log(hr("═"));

  // ── Step 1: fetch all storage objects once (shared across all sections) ──────

  console.log("\n[1/3] Listing all storage objects…");
  const allObjects = await listAllStorageObjects();
  console.log(`      Total objects in storage: ${allObjects.length}`);

  // ── Step 2: collect DB references per section ────────────────────────────────

  console.log("\n[2/3] Collecting DB references…");

  const [
    hwAssignKeys,
    hwSubKeys,
    worksheetKeys,
    medicalRecordKeys,
    patientDocKeys,
    portalToolKeys,
  ] = await Promise.all([
    // homework_assignments.patient_file_url
    keysFromQuery(
      sql`SELECT patient_file_url AS url FROM homework_assignments WHERE patient_file_url IS NOT NULL`
    ),
    // homework_submissions.file_url
    keysFromQuery(
      sql`SELECT file_url AS url FROM homework_submissions WHERE file_url IS NOT NULL`
    ),
    // worksheets.file_url
    keysFromQuery(
      sql`SELECT file_url AS url FROM worksheets WHERE file_url IS NOT NULL`
    ),
    // medical_records.file_url
    keysFromQuery(
      sql`SELECT file_url AS url FROM medical_records WHERE file_url IS NOT NULL`
    ),
    // patient_documents.file_url
    keysFromQuery(
      sql`SELECT file_url AS url FROM patient_documents WHERE file_url IS NOT NULL`
    ),
    // portal_tools.content_url  (holds private-docs paths when a file is uploaded)
    keysFromQuery(
      sql`SELECT content_url AS url FROM portal_tools WHERE content_url IS NOT NULL`
    ),
  ]);

  console.log(`      homework_assignments rows with file : ${hwAssignKeys.size}`);
  console.log(`      homework_submissions  rows with file : ${hwSubKeys.size}`);
  console.log(`      worksheets           rows with file : ${worksheetKeys.size}`);
  console.log(`      medical_records      rows with file : ${medicalRecordKeys.size}`);
  console.log(`      patient_documents    rows with file : ${patientDocKeys.size}`);
  console.log(`      portal_tools         rows with file : ${portalToolKeys.size}`);

  // Merge homework keys into a single set (both columns share the same prefix)
  const homeworkKeys = new Set([...hwAssignKeys, ...hwSubKeys]);

  // Merge all private-docs consumers into a single set
  const privateDocsKeys = new Set([...medicalRecordKeys, ...patientDocKeys, ...portalToolKeys]);

  // ── Step 3: process each prefix section ──────────────────────────────────────

  console.log("\n[3/3] Scanning each prefix for orphans…");

  const sections: Array<[string, string, Set<string>]> = [
    [
      "uploads/homework/",
      "homework_assignments.patient_file_url, homework_submissions.file_url",
      homeworkKeys,
    ],
    [
      "uploads/worksheets/",
      "worksheets.file_url",
      worksheetKeys,
    ],
    [
      "private-docs/",
      "medical_records.file_url, patient_documents.file_url, portal_tools.content_url",
      privateDocsKeys,
    ],
  ];

  const results: SectionResult[] = [];
  for (const [prefix, description, keys] of sections) {
    const result = await processSection(prefix, description, keys, allObjects);
    results.push(result);
  }

  // ── Final summary ─────────────────────────────────────────────────────────────

  console.log(`\n${hr("═")}`);
  console.log("  SUMMARY");
  console.log(hr("═"));

  let grandOrphans = 0;
  let grandBytes = 0;
  let grandDeleted = 0;
  let grandFailed = 0;

  for (const r of results) {
    grandOrphans += r.orphanCount;
    grandBytes += r.orphanBytes;
    grandDeleted += r.deleted;
    grandFailed += r.failed;

    const status = r.orphanCount === 0
      ? "✓ clean"
      : DRY_RUN
        ? `${r.orphanCount} orphan(s)  ${formatBytes(r.orphanBytes)} would be freed`
        : `${r.deleted} deleted, ${r.failed} failed  ${formatBytes(r.orphanBytes)} freed`;

    console.log(`  ${r.prefix.padEnd(26)} ${status}`);
  }

  console.log(hr("─"));

  if (grandOrphans === 0) {
    console.log("  All prefixes are clean — no orphaned files found.");
  } else if (DRY_RUN) {
    console.log(`  Total orphans : ${grandOrphans}  (${formatBytes(grandBytes)} would be freed)`);
    console.log("  Re-run with --delete to actually remove them.");
  } else {
    console.log(`  Total deleted : ${grandDeleted}`);
    console.log(`  Total failed  : ${grandFailed}`);
    console.log(`  Total freed   : ${formatBytes(grandBytes)}`);
  }

  console.log(hr("═"));

  if (grandFailed > 0) {
    console.error("\n[cleanup] ERROR: some deletions failed. Review the errors above.");
    process.exit(1);
  }

  console.log("\n[cleanup] Done ✓");
  process.exit(0);
})();
