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
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as fs from "fs";
import * as path from "path";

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

  const probeKey = `_health-probe-${Date.now()}.txt`;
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

// ── Private helpers ───────────────────────────────────────────────────────────

function buildPublicUrl(key: string): string {
  if (PUBLIC_URL) return `${PUBLIC_URL}/${key}`;
  // Fallback: path-style URL  (works for AWS; R2 prefers PUBLIC_URL to be set)
  return `${ENDPOINT}/${BUCKET}/${key}`;
}
