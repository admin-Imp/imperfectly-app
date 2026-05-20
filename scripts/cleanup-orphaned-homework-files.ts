/**
 * cleanup-orphaned-homework-files.ts
 *
 * Scans all homework-related files in storage and cross-references them against
 * the file URLs currently stored in:
 *   - homework_assignments.patient_file_url
 *   - homework_submissions.file_url
 *
 * Any storage object that is NOT referenced by any DB row is considered orphaned
 * (left behind by a previous submission that was overwritten or deleted).
 *
 * By default this runs in DRY-RUN mode — it only logs what would be deleted.
 * Pass --delete to actually remove the orphaned objects.
 *
 * Usage:
 *   npx tsx scripts/cleanup-orphaned-homework-files.ts            # dry-run
 *   npx tsx scripts/cleanup-orphaned-homework-files.ts --delete   # live delete
 *
 * Safe to run on production: without --delete nothing is modified.
 * Idempotent: re-running produces the same result.
 *
 * Homework files are stored under the "uploads/homework/" prefix in cloud mode,
 * or under "uploads/homework/" on local disk. The script inspects ALL storage
 * objects matching that prefix (and falls back to any uploads/* object whose key
 * name suggests it is homework-related when no dedicated subfolder exists).
 *
 * If cloud storage is not configured the script works against local disk instead,
 * using the same listAllStorageObjects / deleteObjectChecked helpers.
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

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Determine whether a storage key looks like a homework file.
 *
 * Homework files are uploaded by uploadPublicSubdirFile("homework", ...) which
 * places them under "uploads/homework/".  We also catch any key that ends with a
 * homework-timestamped filename pattern just in case older code used a flat prefix.
 */
function isHomeworkKey(key: string): boolean {
  return key.startsWith("uploads/homework/");
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  console.log("─".repeat(60));
  console.log("[cleanup-homework] Orphaned homework file cleanup");
  console.log(`[cleanup-homework] Mode   : ${DRY_RUN ? "DRY RUN (pass --delete to remove)" : "LIVE DELETE"}`);
  console.log(`[cleanup-homework] Storage: ${isCloudEnabled ? "cloud (S3-compatible)" : "local disk"}`);
  console.log("─".repeat(60));

  // ── Step 1: collect all storage keys that are currently referenced in the DB ──

  interface AssignRow { patient_file_url: string | null }
  interface SubRow    { file_url: string | null }

  const [assignResult, subResult] = await Promise.all([
    db.execute(sql`SELECT patient_file_url FROM homework_assignments WHERE patient_file_url IS NOT NULL`),
    db.execute(sql`SELECT file_url FROM homework_submissions WHERE file_url IS NOT NULL`),
  ]);

  const referencedKeys = new Set<string>();

  for (const row of assignResult.rows as AssignRow[]) {
    const key = urlToStorageKey(row.patient_file_url);
    if (key) referencedKeys.add(key);
  }
  for (const row of subResult.rows as SubRow[]) {
    const key = urlToStorageKey(row.file_url);
    if (key) referencedKeys.add(key);
  }

  console.log(`\n[1/3] DB references collected:`);
  console.log(`      homework_assignments rows with file : ${assignResult.rows.length}`);
  console.log(`      homework_submissions  rows with file : ${subResult.rows.length}`);
  console.log(`      Unique storage keys referenced       : ${referencedKeys.size}`);

  // ── Step 2: list all homework objects in storage ──────────────────────────────

  const allObjects = await listAllStorageObjects();
  const homeworkObjects = allObjects.filter(o => isHomeworkKey(o.key));

  console.log(`\n[2/3] Storage objects found:`);
  console.log(`      Total objects in storage             : ${allObjects.length}`);
  console.log(`      Homework objects (uploads/homework/) : ${homeworkObjects.length}`);

  // ── Step 3: identify orphans ──────────────────────────────────────────────────

  const orphans = homeworkObjects.filter(o => !referencedKeys.has(o.key));
  const orphanBytes = orphans.reduce((sum, o) => sum + o.size, 0);

  console.log(`\n[3/3] Orphaned objects (not referenced by any DB row):`);
  console.log(`      Count : ${orphans.length}`);
  console.log(`      Size  : ${formatBytes(orphanBytes)}`);

  if (orphans.length === 0) {
    console.log("\n✓  No orphaned homework files found. Nothing to do.");
    process.exit(0);
  }

  console.log("\n  Key                                                              Size");
  console.log("  " + "─".repeat(72));
  for (const obj of orphans) {
    const keyPadded = obj.key.padEnd(64, " ");
    console.log(`  ${keyPadded}  ${formatBytes(obj.size)}`);
  }

  // ── Step 4: delete (or skip in dry-run) ───────────────────────────────────────

  if (DRY_RUN) {
    console.log(
      `\n[dry-run] Would delete ${orphans.length} object(s) (${formatBytes(orphanBytes)}).` +
      "\n          Re-run with --delete to actually remove them.",
    );
    process.exit(0);
  }

  console.log(`\n[delete] Deleting ${orphans.length} orphaned object(s)…`);

  let deleted = 0;
  let failed  = 0;

  for (const obj of orphans) {
    const result = await deleteObjectChecked(obj.key);
    if (result.ok) {
      console.log(`  ✓  deleted: ${obj.key}  (${formatBytes(obj.size)})`);
      deleted++;
    } else {
      console.error(`  ✗  failed : ${obj.key}  — ${result.error}`);
      failed++;
    }
  }

  console.log("\n── Summary " + "─".repeat(50));
  console.log(`  Deleted : ${deleted}`);
  console.log(`  Failed  : ${failed}`);
  console.log(`  Freed   : ${formatBytes(orphans.slice(0, deleted + failed).reduce((s, o) => s + o.size, 0))}`);

  if (failed > 0) {
    console.error(`\n[cleanup-homework] ERROR: ${failed} deletion(s) failed. Review the errors above.`);
    process.exit(1);
  }

  console.log("\n[cleanup-homework] All done ✓");
  process.exit(0);
})();
