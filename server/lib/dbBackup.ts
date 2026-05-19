/**
 * dbBackup.ts
 *
 * Automated PostgreSQL backup engine.
 *
 * - Shells out to pg_dump (available in the Nix environment)
 * - Gzips the dump in-process via Node streams
 * - Uploads the compressed archive to S3 under `backups/YYYY-MM-DD/HH-MM-SS.sql.gz`
 * - After a successful upload, sweeps old backups beyond the retention window
 *
 * Env vars:
 *   BACKUP_RETENTION_DAYS  – how many days of backups to keep (default: 30)
 *   BACKUP_INTERVAL_HOURS  – scheduler cadence in hours (default: 1)
 *   DATABASE_URL           – PostgreSQL connection string (required)
 *
 * The module exports nothing useful when cloud storage is not configured —
 * callers must check isCloudEnabled before scheduling.
 */

import { spawn } from "child_process";
import * as fs from "fs";
import * as zlib from "zlib";
import * as path from "path";
import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  GetObjectCommand,
  type ObjectIdentifier,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isCloudEnabled } from "./objectStorage";

// ── Config ────────────────────────────────────────────────────────────────────

const ENDPOINT   = process.env.STORAGE_ENDPOINT!;
const BUCKET     = process.env.STORAGE_BUCKET!;
const ACCESS_KEY = process.env.STORAGE_KEY!;
const SECRET_KEY = process.env.STORAGE_SECRET!;
const REGION     = process.env.STORAGE_REGION ?? "auto";

export const BACKUP_RETENTION_DAYS = parseInt(process.env.BACKUP_RETENTION_DAYS ?? "30", 10);
export const BACKUP_INTERVAL_HOURS = parseInt(process.env.BACKUP_INTERVAL_HOURS ?? "1", 10);

// pg_dump binary resolution — checked once at module load so startup is fast.
// Priority:
//   1. PG_DUMP_BIN env var (explicit override)
//   2. Known Nix store path for PostgreSQL 16.10 (Replit default)
//   3. "pg_dump" resolved via PATH (works in Docker, RDS bastion, CI, etc.)
function resolvePgDumpBin(): string {
  if (process.env.PG_DUMP_BIN) return process.env.PG_DUMP_BIN;
  const nixPath = "/nix/store/bgwr5i8jf8jpg75rr53rz3fqv5k8yrwp-postgresql-16.10/bin/pg_dump";
  if (fs.existsSync(nixPath)) return nixPath;
  return "pg_dump"; // resolved via PATH at spawn time
}

const PG_DUMP_BIN = resolvePgDumpBin();

// ── S3 client (lazy — only built when cloud is enabled) ───────────────────────

function getS3(): S3Client {
  return new S3Client({
    endpoint: ENDPOINT,
    region: REGION,
    credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
    forcePathStyle: true,
  });
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface BackupMeta {
  key: string;
  filename: string;
  size: number;
  lastModified: Date;
}

export interface BackupResult {
  ok: true;
  key: string;
  filename: string;
  size: number;
  timestamp: string;
  pruned: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Build the S3 key for a new backup: `backups/YYYY-MM-DD/HH-MM-SS.sql.gz` */
function buildBackupKey(): string {
  const now = new Date();
  const datePart = now.toISOString().slice(0, 10); // YYYY-MM-DD
  const timePart = now.toISOString().slice(11, 19).replace(/:/g, "-"); // HH-MM-SS
  return `backups/${datePart}/${timePart}.sql.gz`;
}

/**
 * Run pg_dump and collect the output into a gzip-compressed Buffer.
 * Uses the DATABASE_URL env var for connection parameters.
 * Throws on non-zero exit or pg_dump error output.
 *
 * Completion guarantee: resolves only after BOTH pg_dump has exited with
 * code 0 AND the gzip stream has emitted its `finish` event (meaning all
 * compressed bytes have been flushed into `chunks`). This prevents the
 * edge-timing issue where `close` fires before gzip flushes its last block.
 */
function dumpAndCompress(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      return reject(new Error("DATABASE_URL is not set — cannot run pg_dump"));
    }

    // pg_dump writes the dump to stdout; we gzip it in-process.
    const child = spawn(PG_DUMP_BIN, [
      "--no-password",
      "--format=plain",
      "--encoding=UTF8",
      dbUrl,
    ], {
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const gzip = zlib.createGzip({ level: 9 });
    const chunks: Buffer[] = [];
    let stderrOutput = "";

    // Track both completion signals independently; resolve only once both fire.
    let exitCode: number | null = null;
    let gzipFinished = false;
    let settled = false;

    function trySettle() {
      if (settled) return;
      if (exitCode === null || !gzipFinished) return; // still waiting for the other signal
      settled = true;
      if (exitCode !== 0) {
        reject(new Error(`pg_dump exited with code ${exitCode}: ${stderrOutput.slice(0, 500)}`));
      } else {
        resolve(Buffer.concat(chunks));
      }
    }

    child.stderr.on("data", (d: Buffer) => { stderrOutput += d.toString(); });

    child.stdout.pipe(gzip);

    gzip.on("data", (chunk: Buffer) => chunks.push(chunk));

    // `finish` fires after all data has been flushed through the compressor.
    gzip.on("finish", () => {
      gzipFinished = true;
      trySettle();
    });

    // `close` fires after the child process and all its stdio streams have ended.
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

// ── Retention sweep ───────────────────────────────────────────────────────────

/**
 * Delete all backup objects older than BACKUP_RETENTION_DAYS.
 * Returns the number of objects deleted.
 */
async function pruneOldBackups(s3: S3Client): Promise<number> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - BACKUP_RETENTION_DAYS);

  const toDelete: ObjectIdentifier[] = [];
  let continuationToken: string | undefined;

  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: BUCKET,
        Prefix: "backups/",
        ContinuationToken: continuationToken,
      }),
    );
    for (const obj of page.Contents ?? []) {
      if (obj.Key && obj.LastModified && obj.LastModified < cutoff) {
        toDelete.push({ Key: obj.Key });
      }
    }
    continuationToken = page.NextContinuationToken;
  } while (continuationToken);

  if (toDelete.length === 0) return 0;

  // S3 DeleteObjects supports up to 1000 keys per call
  for (let i = 0; i < toDelete.length; i += 1000) {
    const batch = toDelete.slice(i, i + 1000);
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: BUCKET,
        Delete: { Objects: batch, Quiet: true },
      }),
    );
  }

  return toDelete.length;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Run a full backup cycle:
 *   1. pg_dump → gzip → upload to S3
 *   2. Sweep old backups beyond the retention window
 *
 * Throws on failure. Caller (scheduler or admin endpoint) is responsible for
 * catching and logging/alerting.
 */
export async function runBackup(): Promise<BackupResult> {
  if (!isCloudEnabled) {
    throw new Error("Cloud storage is not configured — backup requires S3 credentials");
  }

  const s3 = getS3();
  const key = buildBackupKey();

  console.log(`[backup] Starting backup → ${key}`);
  const compressed = await dumpAndCompress();
  const size = compressed.length;

  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: compressed,
      ContentType: "application/gzip",
      ContentEncoding: "gzip",
    }),
  );

  console.log(`[backup] Uploaded ${(size / 1024 / 1024).toFixed(2)} MB → s3://${BUCKET}/${key}`);

  const pruned = await pruneOldBackups(s3);
  if (pruned > 0) {
    console.log(`[backup] Pruned ${pruned} backup(s) older than ${BACKUP_RETENTION_DAYS} days`);
  }

  const filename = path.basename(key);
  return {
    ok: true,
    key,
    filename,
    size,
    timestamp: new Date().toISOString(),
    pruned,
  };
}

/**
 * List the most recent backup objects (up to `limit`, default 50).
 * Returns empty array when cloud storage is not configured.
 */
export async function listBackups(limit = 50): Promise<BackupMeta[]> {
  if (!isCloudEnabled) return [];

  const s3 = getS3();
  const objects: BackupMeta[] = [];
  let continuationToken: string | undefined;

  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: BUCKET,
        Prefix: "backups/",
        ContinuationToken: continuationToken,
      }),
    );
    for (const obj of page.Contents ?? []) {
      if (obj.Key && obj.Size !== undefined && obj.LastModified) {
        objects.push({
          key: obj.Key,
          filename: path.basename(obj.Key),
          size: obj.Size,
          lastModified: obj.LastModified,
        });
      }
    }
    continuationToken = page.NextContinuationToken;
  } while (continuationToken);

  // Sort newest first, then cap
  objects.sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
  return objects.slice(0, limit);
}

/**
 * Generate a 15-minute presigned download URL for a backup object.
 * `key` is the full S3 object key (e.g. `backups/2025-01-01/00-00-00.sql.gz`).
 */
export async function getBackupPresignedUrl(key: string): Promise<string> {
  if (!isCloudEnabled) throw new Error("Cloud storage not configured");
  const s3 = getS3();
  return getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: BUCKET, Key: key }),
    { expiresIn: 15 * 60 },
  );
}
