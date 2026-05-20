/**
 * resecureMedicalRecords.ts
 *
 * Periodic job that finds any medical_records rows whose file_url is still a
 * public https:// URL (left over from a previous version that used
 * uploadPublicFile) and re-uploads them to private storage, then updates the
 * DB row and best-effort deletes the original public object from the bucket.
 *
 * Runs once immediately on startup, then every hour.
 *
 * Local-disk mode note: public https:// URLs in medical_records can only exist
 * when cloud storage was (or is) enabled, because uploadPublicFile() in local
 * mode writes to /uploads/ and returns a relative path, never a full URL.
 * If cloud storage is later disabled but rows with https:// URLs remain, this
 * job skips them and logs a warning — re-securing requires cloud credentials.
 */

import { db } from "../db";
import { sql } from "drizzle-orm";
import {
  streamPrivateObject,
  uploadPrivateFile,
  deleteObject,
  urlToStorageKey,
  isCloudEnabled,
} from "../lib/objectStorage";
import type { Readable } from "stream";

// ── System-settings key ────────────────────────────────────────────────────────
const RESECURE_STATS_KEY = "resecure_medical_records_last_run";

export interface ResecureStats {
  ranAt: string;
  checked: number;
  secured: number;
  failed: number;
  skipped: number;
}

export async function getResecureStats(): Promise<ResecureStats | null> {
  try {
    const result = await db.execute(
      sql`SELECT value FROM system_settings WHERE key = ${RESECURE_STATS_KEY} LIMIT 1`,
    );
    if (result.rows.length === 0) return null;
    return result.rows[0].value as ResecureStats;
  } catch (e: any) {
    console.error("[resecure-medical-records] failed to read stats:", e?.message ?? e);
    return null;
  }
}

async function persistResecureStats(stats: ResecureStats): Promise<void> {
  try {
    await db.execute(sql`
      INSERT INTO system_settings (key, value, updated_at)
      VALUES (${RESECURE_STATS_KEY}, ${JSON.stringify(stats)}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (key) DO UPDATE
        SET value      = EXCLUDED.value,
            updated_at = CURRENT_TIMESTAMP
    `);
  } catch (e: any) {
    console.error("[resecure-medical-records] failed to persist stats:", e?.message ?? e);
  }
}

const log = (...args: unknown[]) =>
  console.log("[resecure-medical-records]", ...args);

interface MrPublicRow {
  id: number;
  file_url: string;
  file_type: string | null;
}

// Prevents concurrent sweeps if a run ever exceeds the hourly interval.
let isRunning = false;

async function collectStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    stream.on("data", (chunk: Buffer | string) =>
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
    );
    stream.on("end", resolve);
    stream.on("error", reject);
  });
  return Buffer.concat(chunks);
}

function mimeToExt(mime: string): string {
  const map: Record<string, string> = {
    "application/pdf": "pdf",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
  };
  return map[mime] ?? mime.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
}

export async function resecurePublicMedicalRecords(): Promise<{
  checked: number;
  secured: number;
  failed: number;
  skipped: number;
}> {
  if (isRunning) {
    log("previous sweep still in progress — skipping this tick");
    return { checked: 0, secured: 0, failed: 0, skipped: 0 };
  }

  isRunning = true;
  let checked = 0;
  let secured = 0;
  let failed = 0;
  let skipped = 0;

  try {
    const result = await db.execute(sql`
      SELECT id, file_url, file_type FROM medical_records
      WHERE file_url LIKE 'http://%' OR file_url LIKE 'https://%'
    `);
    const rows = result.rows as MrPublicRow[];
    checked = rows.length;

    if (rows.length === 0) {
      log("no public-URL medical records found — nothing to do");
    } else if (!isCloudEnabled) {
      // Public https:// rows should only exist when cloud storage was previously
      // configured. Without cloud credentials we cannot safely fetch from unknown
      // hosts (streamPrivateObject is fail-closed) or re-upload to private storage.
      log(
        `WARNING: ${rows.length} medical record(s) have public URLs but cloud ` +
          "storage is not configured — cannot re-secure without STORAGE_* env vars. " +
          "Configure cloud storage and restart to process these rows.",
      );
      skipped = rows.length;
    } else {
      log(
        `found ${rows.length} medical record(s) with public URL(s) — re-securing`,
      );

      for (const row of rows) {
        try {
          const { stream, contentType } = await streamPrivateObject(row.file_url);
          const fileBuffer = await collectStream(stream);

          const ct =
            contentType ?? row.file_type ?? "application/octet-stream";
          const ext = mimeToExt(ct);
          const diskName = `mr_resecured_${row.id}_${Date.now()}.${ext}`;

          const newUrl = await uploadPrivateFile(diskName, fileBuffer, ct);
          await db.execute(
            sql`UPDATE medical_records SET file_url = ${newUrl} WHERE id = ${row.id}`,
          );

          log(
            `secured medical_record id=${row.id}: ${row.file_url} → ${newUrl}`,
          );
          secured++;

          // Best-effort: remove the original public object from the bucket so the
          // file is no longer publicly reachable via a direct URL.
          const storageKey = urlToStorageKey(row.file_url);
          if (storageKey) {
            await deleteObject(storageKey);
            log(`deleted old public object key=${storageKey}`);
          } else {
            log(
              `could not derive storage key for ${row.file_url} — skipping bucket deletion`,
            );
          }
        } catch (rowErr: unknown) {
          failed++;
          log(
            `failed to re-secure medical_record id=${row.id}:`,
            rowErr instanceof Error ? rowErr.message : rowErr,
          );
        }
      }

      log(`sweep complete — secured=${secured} failed=${failed} skipped=${skipped}`);
    }

    // Always persist stats after a real sweep (even "nothing to do") so the
    // admin panel can show the last-sweep timestamp and counts.
    await persistResecureStats({
      ranAt: new Date().toISOString(),
      checked,
      secured,
      failed,
      skipped,
    });
  } catch (e: unknown) {
    log("sweep error:", e instanceof Error ? e.message : e);
  } finally {
    isRunning = false;
  }

  return { checked, secured, failed, skipped };
}

const INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Start the periodic re-secure job.
 * Fires an immediate sweep at startup, then repeats every hour.
 * The interval is unref'd so it never prevents the process from exiting cleanly.
 * A single-run lock prevents overlapping sweeps if a run exceeds the interval.
 */
export function startMedicalRecordResecureJob(): void {
  log("starting (immediate sweep + hourly schedule)");

  void resecurePublicMedicalRecords();

  const timer = setInterval(
    () => void resecurePublicMedicalRecords(),
    INTERVAL_MS,
  );
  timer.unref();
}
