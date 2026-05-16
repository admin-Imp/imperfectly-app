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
 *   2. On error (network failure, 4xx, 5xx), extract the filename from the
 *      cloud URL and retry via <apiBase>/uploads/<filename>.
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
 * Extracts only the final path segment (filename) to avoid directory traversal
 * and because the local uploads/ folder is flat per file type.
 *
 * Returns null when:
 *   - The URL is not an https:// bucket URL (already local — no fallback needed).
 *   - The filename cannot be determined.
 */
export function localFallbackUrl(primaryUrl: string | null | undefined): string | null {
  if (!primaryUrl) return null;

  if (!primaryUrl.startsWith("https://") && !primaryUrl.startsWith("http://")) {
    return null;
  }

  try {
    const parsed = new URL(primaryUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length === 0) return null;

    const filename = segments[segments.length - 1];
    if (!filename) return null;

    const subdir = segments.length >= 2 ? segments[segments.length - 2] : null;

    const base = getApiUrl().replace(/\/$/, "");

    if (subdir && subdir !== "uploads") {
      return `${base}/uploads/${subdir}/${filename}`;
    }
    return `${base}/uploads/${filename}`;
  } catch {
    return null;
  }
}
