import { db } from "../db";
import { sql } from "drizzle-orm";
import {
  listAllStorageObjects,
  urlToStorageKey,
  deleteObjectChecked,
} from "../lib/objectStorage";

// ── System-settings keys ───────────────────────────────────────────────────────
// Distinct key for the *scheduled* auto-cleanup so manual admin-panel purges
// don't overwrite it — the Storage panel shows "Last auto-cleanup", not
// "last time anyone pressed Delete orphans".
const AUTO_CLEANUP_KEY = "orphan_cleanup_last_auto_run";

// Rolling history of the last 10 runs (scheduled + manual).
const CLEANUP_HISTORY_KEY = "orphan_cleanup_history";
const HISTORY_MAX = 10;

// Admin-configurable schedule stored in system_settings.
const CLEANUP_SCHEDULE_KEY = "orphan_cleanup_schedule";

export type OrphanCleanupSchedule = "daily" | "weekly" | "monthly" | "disabled";

export async function getOrphanCleanupSchedule(): Promise<OrphanCleanupSchedule> {
  try {
    const result = await db.execute(
      sql`SELECT value FROM system_settings WHERE key = ${CLEANUP_SCHEDULE_KEY} LIMIT 1`,
    );
    if (result.rows.length === 0) return "weekly";
    const val = result.rows[0].value as { schedule: OrphanCleanupSchedule } | null;
    const s = val?.schedule;
    if (s === "daily" || s === "weekly" || s === "monthly" || s === "disabled") return s;
    return "weekly";
  } catch (e: any) {
    console.error("[orphan-cleanup] failed to read cleanup schedule:", e?.message ?? e);
    return "weekly";
  }
}

export async function setOrphanCleanupSchedule(schedule: OrphanCleanupSchedule): Promise<void> {
  await db.execute(sql`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES (${CLEANUP_SCHEDULE_KEY}, ${JSON.stringify({ schedule })}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT (key) DO UPDATE
      SET value      = EXCLUDED.value,
          updated_at = CURRENT_TIMESTAMP
  `);
}

export interface OrphanCleanupResult {
  deletedCount: number;
  deletedBytes: number;
  errors: string[];
  ranAt: string;
}

export interface OrphanCleanupHistoryEntry {
  ranAt: string;
  deletedCount: number;
  deletedBytes: number;
  errorCount: number;
  source: "scheduled" | "manual";
}

// ── Persist / retrieve the scheduled-run timestamp ────────────────────────────

export async function getLastOrphanCleanupTimestamp(): Promise<string | null> {
  try {
    const result = await db.execute(
      sql`SELECT value FROM system_settings WHERE key = ${AUTO_CLEANUP_KEY} LIMIT 1`,
    );
    if (result.rows.length === 0) return null;
    const val = result.rows[0].value as { ranAt: string } | null;
    return val?.ranAt ?? null;
  } catch (e: any) {
    console.error("[orphan-cleanup] failed to read last-run timestamp:", e?.message ?? e);
    return null;
  }
}

// Called only from the scheduled cron tick — never from the manual admin route.
export async function recordAutoCleanupTimestamp(ranAt: string): Promise<void> {
  try {
    await db.execute(sql`
      INSERT INTO system_settings (key, value, updated_at)
      VALUES (${AUTO_CLEANUP_KEY}, ${JSON.stringify({ ranAt })}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (key) DO UPDATE
        SET value      = EXCLUDED.value,
            updated_at = CURRENT_TIMESTAMP
    `);
  } catch (e: any) {
    console.error("[orphan-cleanup] failed to persist last-run timestamp:", e?.message ?? e);
  }
}

// ── Cleanup history (last 10 runs, scheduled + manual) ───────────────────────

export async function getCleanupHistory(): Promise<OrphanCleanupHistoryEntry[]> {
  try {
    const result = await db.execute(
      sql`SELECT value FROM system_settings WHERE key = ${CLEANUP_HISTORY_KEY} LIMIT 1`,
    );
    if (result.rows.length === 0) return [];
    const val = result.rows[0].value;
    if (!Array.isArray(val)) return [];
    return val as OrphanCleanupHistoryEntry[];
  } catch (e: any) {
    console.error("[orphan-cleanup] failed to read cleanup history:", e?.message ?? e);
    return [];
  }
}

export async function appendCleanupHistoryEntry(
  entry: OrphanCleanupHistoryEntry,
): Promise<void> {
  try {
    const current = await getCleanupHistory();
    const updated = [entry, ...current].slice(0, HISTORY_MAX);
    await db.execute(sql`
      INSERT INTO system_settings (key, value, updated_at)
      VALUES (${CLEANUP_HISTORY_KEY}, ${JSON.stringify(updated)}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (key) DO UPDATE
        SET value      = EXCLUDED.value,
            updated_at = CURRENT_TIMESTAMP
    `);
  } catch (e: any) {
    console.error("[orphan-cleanup] failed to append cleanup history entry:", e?.message ?? e);
  }
}

// ── Core purge logic ──────────────────────────────────────────────────────────
//
// Shared by both the manual admin-panel route and the scheduled weekly cron.
//
// MAINTENANCE: when adding a new text column that stores a file URL/path to any
// table in shared/schema.ts, add a corresponding SELECT here so those files are
// never incorrectly classified as orphans.

export async function runOrphanPurge(): Promise<OrphanCleanupResult> {
  // 1. Collect all stored file references from the DB
  const dbResult = await db.execute<{ url: string | null }>(sql`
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

  // 2. Build a Set of normalised storage keys referenced by the DB
  const referencedKeys = new Set<string>();
  for (const row of dbResult.rows) {
    const key = urlToStorageKey(row.url);
    if (key) referencedKeys.add(key);
  }

  // 3. List every object currently in storage
  const allObjects = await listAllStorageObjects();

  // 4. Find orphans (objects not referenced by the DB)
  const orphans = allObjects.filter((obj) => !referencedKeys.has(obj.key));

  // 5. Delete orphans
  let deletedCount = 0;
  let deletedBytes = 0;
  const errors: string[] = [];

  for (const obj of orphans) {
    const result = await deleteObjectChecked(obj.key);
    if (result.ok) {
      deletedCount++;
      deletedBytes += obj.size;
    } else {
      errors.push(`${obj.key}: ${result.error}`);
    }
  }

  const ranAt = new Date().toISOString();
  return { deletedCount, deletedBytes, errors, ranAt };
}
