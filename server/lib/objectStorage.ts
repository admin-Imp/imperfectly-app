/**
 * objectStorage.ts
 *
 * Thin abstraction over S3-compatible object storage (AWS S3, Cloudflare R2,
 * MinIO, etc.).  Falls back to local disk when the env vars are not set so
 * development and existing deployments continue to work without any changes.
 *
 * Required env vars (all four must be set to enable cloud mode):
 *   STORAGE_ENDPOINT  – e.g. https://<accountid>.r2.cloudflarestorage.com
 *   STORAGE_BUCKET    – bucket name
 *   STORAGE_KEY       – access key id
 *   STORAGE_SECRET    – secret access key
 *
 * Optional:
 *   STORAGE_REGION    – defaults to "auto" (works for R2 and most S3)
 *   STORAGE_PUBLIC_URL – public base URL for public objects (CDN or bucket URL).
 *                        If omitted, public objects get a path-style S3 URL.
 *
 * File-URL conventions stored in the DB:
 *   - Public objects  → full https:// URL (served directly by bucket/CDN)
 *   - Private objects → "s3:<object-key>"  (presigned at download time)
 *   - Local public    → "/uploads/<filename>"
 *   - Local private   → "private-docs/<filename>"
 */

import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as fs from "fs";
import * as path from "path";
import type { Readable } from "stream";
import { db } from "../db";
import { storageSnapshots } from "@shared/schema";
import { desc, lte } from "drizzle-orm";

// ── Configuration ────────────────────────────────────────────────────────────

const ENDPOINT   = process.env.STORAGE_ENDPOINT;
const BUCKET     = process.env.STORAGE_BUCKET;
const ACCESS_KEY = process.env.STORAGE_KEY;
const SECRET_KEY = process.env.STORAGE_SECRET;
const REGION     = process.env.STORAGE_REGION ?? "auto";
const PUBLIC_URL = process.env.STORAGE_PUBLIC_URL?.replace(/\/$/, "");

export const isCloudEnabled = !!(ENDPOINT && BUCKET && ACCESS_KEY && SECRET_KEY);

let s3: S3Client | null = null;
if (isCloudEnabled) {
  s3 = new S3Client({
    endpoint: ENDPOINT!,
    region: REGION,
    credentials: { accessKeyId: ACCESS_KEY!, secretAccessKey: SECRET_KEY! },
    // Force path-style so R2 / MinIO work correctly
    forcePathStyle: true,
  });
  console.log(`[storage] Cloud object storage enabled (bucket: ${BUCKET})`);
} else {
  console.log("[storage] Cloud object storage not configured — using local disk");
}

// ── Public helpers ────────────────────────────────────────────────────────────

/**
 * Upload a file to cloud storage (public read access).
 * Returns the public URL.
 *
 * In local-disk mode writes to `uploads/<filename>` and returns `/uploads/<filename>`.
 */
export async function uploadPublicFile(
  filename: string,
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  if (isCloudEnabled) {
    const key = `uploads/${filename}`;
    await s3!.send(
      new PutObjectCommand({
        Bucket: BUCKET!,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
    return buildPublicUrl(key);
  }

  // Local fallback
  const dir = path.join(process.cwd(), "uploads");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  return `/uploads/${filename}`;
}

/**
 * Upload a file to cloud storage with private access.
 * Returns an opaque "s3:<key>" string to store in the DB.
 *
 * In local-disk mode writes to `private-docs/<filename>` and returns `private-docs/<filename>`.
 */
export async function uploadPrivateFile(
  filename: string,
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  if (isCloudEnabled) {
    const key = `private-docs/${filename}`;
    await s3!.send(
      new PutObjectCommand({
        Bucket: BUCKET!,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
    return `s3:${key}`;
  }

  // Local fallback
  const dir = path.join(process.cwd(), "private-docs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  return `private-docs/${filename}`;
}

/**
 * Upload a file to cloud storage under a subfolder of uploads (e.g. homework).
 * Returns the public URL / local path.
 */
export async function uploadPublicSubdirFile(
  subdir: string,
  filename: string,
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  if (isCloudEnabled) {
    const key = `uploads/${subdir}/${filename}`;
    await s3!.send(
      new PutObjectCommand({
        Bucket: BUCKET!,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
    return buildPublicUrl(key);
  }

  // Local fallback
  const dir = path.join(process.cwd(), "uploads", subdir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  return `/uploads/${subdir}/${filename}`;
}

/**
 * Resolve a stored fileUrl for serving/downloading.
 *
 * - If the url starts with "s3:", generate a presigned URL (1 hour TTL).
 * - If the url starts with "http", return it as-is (already a public URL).
 * - Otherwise treat it as a local disk path and return null so the caller
 *   can use res.sendFile().
 */
export async function resolveDownloadUrl(
  fileUrl: string,
  expiresInSeconds = 3600,
): Promise<{ kind: "presigned"; url: string } | { kind: "local"; diskPath: string } | { kind: "redirect"; url: string }> {
  if (fileUrl.startsWith("s3:")) {
    const key = fileUrl.slice(3); // strip "s3:"
    const url = await getSignedUrl(
      s3!,
      new GetObjectCommand({ Bucket: BUCKET!, Key: key }),
      { expiresIn: expiresInSeconds },
    );
    return { kind: "presigned", url };
  }

  if (fileUrl.startsWith("http://") || fileUrl.startsWith("https://")) {
    return { kind: "redirect", url: fileUrl };
  }

  // Local disk path (private-docs/<name> or /uploads/...)
  const diskPath = path.resolve(process.cwd(), fileUrl.replace(/^\//, ""));
  return { kind: "local", diskPath };
}

/**
 * Stream a private file directly to a Node.js response without exposing any
 * signed or public URL to the client.
 *
 * - "s3:<key>" → fetches from S3 and returns a Readable stream + contentType.
 * - "private-docs/<name>" or similar local path → returns a fs.ReadStream.
 * - "http(s)://..." → fetches the remote resource server-side and pipes it
 *   through (handles any legacy public-URL rows that weren't yet migrated).
 *
 * Throws if the object is not found.
 */
export async function streamPrivateObject(
  fileUrl: string,
): Promise<{ stream: Readable; contentType: string | undefined }> {
  if (fileUrl.startsWith("s3:")) {
    const key = fileUrl.slice(3);
    const response = await s3!.send(
      new GetObjectCommand({ Bucket: BUCKET!, Key: key }),
    );
    return {
      stream: response.Body as Readable,
      contentType: response.ContentType,
    };
  }

  if (fileUrl.startsWith("http://") || fileUrl.startsWith("https://")) {
    // Legacy rows: file was previously stored at a public cloud/CDN URL.
    // Guard against SSRF by only allowing URLs whose hostname matches the
    // configured storage endpoint or public CDN URL.
    const allowedHosts = new Set<string>();
    for (const base of [ENDPOINT, PUBLIC_URL]) {
      if (base) {
        try { allowedHosts.add(new URL(base).hostname); } catch { /* skip */ }
      }
    }
    let targetHostname: string;
    try { targetHostname = new URL(fileUrl).hostname; } catch {
      throw new Error("Invalid file URL");
    }
    // Fail-closed: if no storage domain is configured, reject all remote fetches
    // rather than permitting arbitrary hosts.
    if (allowedHosts.size === 0 || !allowedHosts.has(targetHostname)) {
      throw new Error("File URL hostname is not in the allowed storage domain list");
    }

    // Fetch server-side so the client never receives the raw URL.
    const FETCH_TIMEOUT_MS = 15_000;
    const { default: httpModule } = await import(
      fileUrl.startsWith("https://") ? "https" : "http"
    );
    type IncomingMessage = import("http").IncomingMessage;
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = httpModule.get(fileUrl, resolve);
      req.on("error", reject);
      req.setTimeout(FETCH_TIMEOUT_MS, () => {
        req.destroy(new Error("Remote file fetch timed out"));
      });
    });
    if (!response.statusCode || response.statusCode === 404) {
      response.resume();
      throw Object.assign(new Error("Remote file not found"), { code: "ENOENT" });
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      response.resume(); // drain so the socket is freed
      throw new Error(`Remote file unavailable (status ${response.statusCode})`);
    }
    return { stream: response as Readable, contentType: response.headers["content-type"] };
  }

  // Local disk (private-docs/<name>)
  const diskPath = path.resolve(process.cwd(), fileUrl.replace(/^\//, ""));
  if (!fs.existsSync(diskPath)) {
    throw new Error(`File not found on disk: ${diskPath}`);
  }
  return { stream: fs.createReadStream(diskPath), contentType: undefined };
}

/**
 * Delete an object from the bucket (best-effort, non-throwing).
 * Key must be the raw S3 key (without the "s3:" prefix).
 */
export async function deleteObject(key: string): Promise<void> {
  if (!isCloudEnabled || !s3) return;
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET!, Key: key }));
  } catch (err) {
    console.error("[storage] Failed to delete object:", key, err);
  }
}

/**
 * Delete an object from the bucket and return whether it succeeded.
 * Unlike deleteObject this function surfaces errors to the caller instead of
 * swallowing them, so deletion accounting is always accurate.
 *
 * Cloud mode: deletes from S3/R2.
 * Local mode: deletes from disk.
 */
export async function deleteObjectChecked(
  key: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (isCloudEnabled && s3) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET!, Key: key }));
    } else {
      const diskPath = path.resolve(process.cwd(), key);
      if (!fs.existsSync(diskPath)) {
        return { ok: false, error: `File not found on disk: ${diskPath}` };
      }
      fs.unlinkSync(diskPath);
    }
    return { ok: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[storage] deleteObjectChecked failed for key:", key, err);
    return { ok: false, error: msg };
  }
}

/**
 * Probe the bucket by writing and immediately deleting a tiny sentinel object.
 * Returns a structured result so the admin panel can surface it cleanly.
 */
export async function probeStorageHealth(): Promise<{
  enabled: boolean;
  mode: "cloud" | "local";
  bucket?: string;
  endpoint?: string;
  ok: boolean;
  detail?: string;
}> {
  if (!isCloudEnabled) {
    return { enabled: false, mode: "local", ok: true };
  }

  const probeKey = `_internal/_health-probe-${Date.now()}.txt`;
  try {
    await s3!.send(
      new PutObjectCommand({
        Bucket: BUCKET!,
        Key: probeKey,
        Body: Buffer.from("ok"),
        ContentType: "text/plain",
      }),
    );
    await s3!.send(new DeleteObjectCommand({ Bucket: BUCKET!, Key: probeKey }));
    return {
      enabled: true,
      mode: "cloud",
      bucket: BUCKET!,
      endpoint: ENDPOINT!,
      ok: true,
    };
  } catch (err: any) {
    return {
      enabled: true,
      mode: "cloud",
      bucket: BUCKET!,
      endpoint: ENDPOINT!,
      ok: false,
      detail: err?.message ?? String(err),
    };
  }
}

export type PrefixStats = Record<string, { count: number; bytes: number }>;

/**
 * Return the total object count and aggregate size (in bytes) for the storage
 * backend currently in use, plus a per-folder (top-level prefix) breakdown.
 *
 * Cloud mode: pages through ListObjectsV2 to accumulate counts/sizes.
 * Local mode: walks the `uploads/` and `private-docs/` directories.
 */
export async function listStorageStats(): Promise<{
  mode: "cloud" | "local";
  objectCount: number;
  totalBytes: number;
  byPrefix: PrefixStats;
}> {
  if (isCloudEnabled) {
    let objectCount = 0;
    let totalBytes = 0;
    const byPrefix: PrefixStats = {};
    let continuationToken: string | undefined;

    do {
      const cmd = new ListObjectsV2Command({
        Bucket: BUCKET!,
        ContinuationToken: continuationToken,
      });
      const page = await s3!.send(cmd);
      for (const obj of page.Contents ?? []) {
        objectCount++;
        const size = obj.Size ?? 0;
        totalBytes += size;

        // Derive top-level prefix (first path segment + "/")
        const key = obj.Key ?? "";
        const slashIdx = key.indexOf("/");
        const prefix = slashIdx >= 0 ? key.slice(0, slashIdx + 1) : "(root)/";
        if (!byPrefix[prefix]) byPrefix[prefix] = { count: 0, bytes: 0 };
        byPrefix[prefix].count++;
        byPrefix[prefix].bytes += size;
      }
      continuationToken = page.NextContinuationToken;
    } while (continuationToken);

    return { mode: "cloud", objectCount, totalBytes, byPrefix };
  }

  // Local disk — walk uploads/ and private-docs/
  const roots = [
    { dir: path.join(process.cwd(), "uploads"), prefix: "uploads/" },
    { dir: path.join(process.cwd(), "private-docs"), prefix: "private-docs/" },
  ];

  let objectCount = 0;
  let totalBytes = 0;
  const byPrefix: PrefixStats = {};

  // For uploads/, track one level of subdirectory (e.g. uploads/homework/,
  // uploads/dm-attachments/) so the admin panel can surface which upload types
  // are at risk when cloud storage is not configured.
  function walkDir(dir: string, prefix: string, subDir?: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // Only descend one level of subdirectory tracking for uploads/
        if (!subDir && prefix === "uploads/") {
          walkDir(fullPath, prefix, entry.name);
        } else {
          walkDir(fullPath, prefix, subDir);
        }
      } else if (entry.isFile()) {
        const size = fs.statSync(fullPath).size;
        objectCount++;
        totalBytes += size;
        const effectivePrefix = subDir ? `${prefix}${subDir}/` : prefix;
        if (!byPrefix[effectivePrefix]) byPrefix[effectivePrefix] = { count: 0, bytes: 0 };
        byPrefix[effectivePrefix].count++;
        byPrefix[effectivePrefix].bytes += size;
      }
    }
  }

  for (const { dir, prefix } of roots) walkDir(dir, prefix);

  return { mode: "local", objectCount, totalBytes, byPrefix };
}

/**
 * List every object currently in storage, with its key and size in bytes.
 *
 * Cloud mode: pages through ListObjectsV2.
 * Local mode: walks `uploads/` and `private-docs/`, returning paths like
 *   `uploads/foo.png` and `private-docs/bar.pdf`.
 */
export async function listAllStorageObjects(): Promise<Array<{ key: string; size: number }>> {
  if (isCloudEnabled) {
    const objects: Array<{ key: string; size: number }> = [];
    let continuationToken: string | undefined;

    do {
      const cmd = new ListObjectsV2Command({
        Bucket: BUCKET!,
        ContinuationToken: continuationToken,
      });
      const page = await s3!.send(cmd);
      for (const obj of page.Contents ?? []) {
        if (obj.Key && !obj.Key.startsWith("_internal/")) {
          objects.push({ key: obj.Key, size: obj.Size ?? 0 });
        }
      }
      continuationToken = page.NextContinuationToken;
    } while (continuationToken);

    return objects;
  }

  // Local disk
  const objects: Array<{ key: string; size: number }> = [];
  const roots = [
    { dir: path.join(process.cwd(), "uploads"), prefix: "uploads" },
    { dir: path.join(process.cwd(), "private-docs"), prefix: "private-docs" },
  ];

  function walkDir(dir: string, prefix: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const relKey = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walkDir(fullPath, relKey);
      } else if (entry.isFile()) {
        objects.push({ key: relKey, size: fs.statSync(fullPath).size });
      }
    }
  }

  for (const { dir, prefix } of roots) walkDir(dir, prefix);
  return objects;
}

/**
 * Convert a stored file URL / path (as found in DB columns) to a normalised
 * storage key that can be compared against the results of listAllStorageObjects().
 *
 * Returns null when the value is not a recognisable storage reference (e.g. an
 * external URL that was pasted in manually, a Meet link, an icon name, etc.).
 */
export function urlToStorageKey(url: string | null | undefined): string | null {
  if (!url) return null;

  // Private cloud objects: "s3:private-docs/..."
  if (url.startsWith("s3:")) return url.slice(3);

  // Local disk paths: "/uploads/..." or "private-docs/..."
  if (url.startsWith("/uploads/")) return url.slice(1); // "uploads/..."
  if (url.startsWith("private-docs/")) return url;

  // Cloud public URLs — try to strip the known public base URL first
  if (url.startsWith("http://") || url.startsWith("https://")) {
    // Try PUBLIC_URL prefix (e.g. https://cdn.example.com/uploads/foo.png)
    if (PUBLIC_URL && url.startsWith(PUBLIC_URL + "/")) {
      return url.slice(PUBLIC_URL.length + 1); // "uploads/..."
    }

    // Try path-style URL: https://ENDPOINT/BUCKET/uploads/foo.png
    if (ENDPOINT && BUCKET) {
      const pathStyleBase = `${ENDPOINT}/${BUCKET}/`;
      if (url.startsWith(pathStyleBase)) {
        return url.slice(pathStyleBase.length);
      }
    }

    // Couldn't map to a known storage key — treat as external/unmanaged URL
    return null;
  }

  return null;
}

// ── Storage Snapshots ─────────────────────────────────────────────────────────

/**
 * Capture today's storage stats and upsert them into `storage_snapshots`.
 * Silently skips when a row for today's date already exists (idempotent).
 * Prunes snapshots older than 90 days after inserting.
 */
export async function captureStorageSnapshot(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const stats = await listStorageStats();

  await db
    .insert(storageSnapshots)
    .values({
      snapshotDate: today,
      totalBytes: stats.totalBytes,
      objectCount: stats.objectCount,
      byPrefix: stats.byPrefix as Record<string, unknown>,
    })
    .onConflictDoNothing();

  // Prune to keep at most 90 daily rows. Cutoff = today − 90 days;
  // delete rows with date <= cutoff (i.e. 91+ days old), leaving today
  // through (today − 89 days) = exactly 90 rows at most.
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  await db.delete(storageSnapshots).where(lte(storageSnapshots.snapshotDate, cutoffStr));
}

/**
 * Return the last N days of storage snapshots, oldest-first, for chart rendering.
 */
export async function getStorageHistory(days = 90): Promise<Array<{
  snapshotDate: string;
  totalBytes: number;
  objectCount: number;
  byPrefix: unknown;
}>> {
  const rows = await db
    .select()
    .from(storageSnapshots)
    .orderBy(desc(storageSnapshots.snapshotDate))
    .limit(days);
  return rows.reverse();
}

// ── Private helpers ───────────────────────────────────────────────────────────

function buildPublicUrl(key: string): string {
  if (PUBLIC_URL) return `${PUBLIC_URL}/${key}`;
  // Fallback: path-style URL  (works for AWS; R2 prefers PUBLIC_URL to be set)
  return `${ENDPOINT}/${BUCKET}/${key}`;
}
