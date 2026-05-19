/**
 * media.ts
 *
 * Shared utilities for resolving media URLs in the mobile app.
 *
 * When cloud object storage is enabled, public files are stored as full
 * https:// URLs pointing at the bucket/CDN. If the bucket is temporarily
 * unreachable, the app falls back to the same file served from the local
 * Express /uploads/* static route (which mirrors the same directory).
 *
 * Fallback behaviour (see components/MediaImage.tsx):
 *   1. Render the primary URL (bucket or local).
 *   2. On error (network failure, 4xx, 5xx), locate the /uploads/ anchor in
 *      the cloud URL and retry via <apiBase>/uploads/[subdir/]<filename>,
 *      preserving any subdirectory structure (worksheets, dm-attachments, etc.).
 *   3. If the fallback also fails, show nothing (transparent placeholder).
 */

import { getApiUrl } from "@/lib/query-client";

/**
 * Resolve a stored media URL into an absolute URL suitable for React Native's
 * Image component.
 *
 * - Full https:// URLs are returned as-is (cloud/CDN).
 * - Relative /uploads/… paths are prefixed with the API base URL.
 * - null / undefined → null.
 */
export function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("data:") ||
    url.startsWith("blob:")
  ) {
    return url;
  }
  try {
    return getApiUrl().replace(/\/$/, "") + (url.startsWith("/") ? url : `/${url}`);
  } catch {
    return url;
  }
}

/**
 * Given a cloud/CDN URL that failed to load, return a fallback URL that
 * attempts to serve the same file from the Express /uploads/* static route.
 *
 * Finds the `/uploads/` anchor in the URL path and extracts everything from
 * that point onwards to build the local fallback path. This correctly handles:
 *   - Flat files:          …/uploads/abc.png          → /uploads/abc.png
 *   - Subdir files:        …/uploads/worksheets/x.pdf → /uploads/worksheets/x.pdf
 *   - DM attachments:      …/uploads/dm-attachments/y.jpg → /uploads/dm-attachments/y.jpg
 *   - Homework files:      …/uploads/homework/z.mp4   → /uploads/homework/z.mp4
 *   - Path-style S3 URLs:  endpoint/bucket/uploads/…  → /uploads/… (bucket prefix ignored)
 *   - CDN-prefixed URLs:   cdn.example.com/media/uploads/… → /uploads/…
 *
 * Returns null when:
 *   - The URL is not an https:// or http:// URL (already local — no fallback needed).
 *   - No `/uploads/` segment can be found in the URL path.
 */
export function localFallbackUrl(primaryUrl: string | null | undefined): string | null {
  if (!primaryUrl) return null;

  if (!primaryUrl.startsWith("https://") && !primaryUrl.startsWith("http://")) {
    return null;
  }

  try {
    const parsed = new URL(primaryUrl);
    const pathname = parsed.pathname;

    // Locate the /uploads/ anchor and extract the relative path from there.
    // This is robust regardless of how many path segments appear before it
    // (e.g. bucket name in path-style S3 URLs, CDN route prefixes, etc.).
    const uploadsIdx = pathname.indexOf("/uploads/");
    if (uploadsIdx !== -1) {
      const relativePath = pathname.slice(uploadsIdx); // "/uploads/..."
      const base = getApiUrl().replace(/\/$/, "");
      return `${base}${relativePath}`;
    }

    // No /uploads/ anchor found — cannot build a meaningful local fallback.
    return null;
  } catch {
    return null;
  }
}
