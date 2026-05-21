import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/query-client", () => ({
  getApiUrl: () => "https://api.example.com",
}));

import { resolveMediaUrl, localFallbackUrl } from "./media";

describe("resolveMediaUrl", () => {
  it("returns null for null input", () => {
    expect(resolveMediaUrl(null)).toBeNull();
  });

  it("returns null for undefined input", () => {
    expect(resolveMediaUrl(undefined)).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(resolveMediaUrl("")).toBeNull();
  });

  it("returns https:// URLs as-is", () => {
    const url = "https://cdn.example.com/uploads/photo.png";
    expect(resolveMediaUrl(url)).toBe(url);
  });

  it("returns http:// URLs as-is", () => {
    const url = "http://cdn.example.com/uploads/photo.png";
    expect(resolveMediaUrl(url)).toBe(url);
  });

  it("returns data: URLs as-is", () => {
    const url = "data:image/png;base64,abc123";
    expect(resolveMediaUrl(url)).toBe(url);
  });

  it("returns blob: URLs as-is", () => {
    const url = "blob:https://app.example.com/some-uuid";
    expect(resolveMediaUrl(url)).toBe(url);
  });

  it("prefixes relative /uploads/… paths with the API base URL", () => {
    expect(resolveMediaUrl("/uploads/photo.png")).toBe(
      "https://api.example.com/uploads/photo.png"
    );
  });

  it("prefixes relative /uploads/ subdir paths correctly", () => {
    expect(resolveMediaUrl("/uploads/worksheets/doc.pdf")).toBe(
      "https://api.example.com/uploads/worksheets/doc.pdf"
    );
  });

  it("handles paths without a leading slash by adding one", () => {
    expect(resolveMediaUrl("uploads/photo.png")).toBe(
      "https://api.example.com/uploads/photo.png"
    );
  });

  it("strips trailing slash from API base before joining", () => {
    expect(resolveMediaUrl("/uploads/img.jpg")).toBe(
      "https://api.example.com/uploads/img.jpg"
    );
  });
});

describe("localFallbackUrl", () => {
  it("returns null for null input", () => {
    expect(localFallbackUrl(null)).toBeNull();
  });

  it("returns null for undefined input", () => {
    expect(localFallbackUrl(undefined)).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(localFallbackUrl("")).toBeNull();
  });

  it("returns null for a relative path (already local, no fallback needed)", () => {
    expect(localFallbackUrl("/uploads/photo.png")).toBeNull();
  });

  it("returns null for a path-only string without a protocol", () => {
    expect(localFallbackUrl("uploads/photo.png")).toBeNull();
  });

  it("handles a flat file in /uploads/", () => {
    expect(
      localFallbackUrl("https://bucket.cdn.example.com/uploads/photo.png")
    ).toBe("https://api.example.com/uploads/photo.png");
  });

  it("handles a one-level subdir inside /uploads/", () => {
    expect(
      localFallbackUrl(
        "https://bucket.cdn.example.com/uploads/worksheets/doc.pdf"
      )
    ).toBe("https://api.example.com/uploads/worksheets/doc.pdf");
  });

  it("handles a deeper nested subdir inside /uploads/", () => {
    expect(
      localFallbackUrl(
        "https://bucket.cdn.example.com/uploads/dm-attachments/2024/img.jpg"
      )
    ).toBe(
      "https://api.example.com/uploads/dm-attachments/2024/img.jpg"
    );
  });

  it("handles a path-style S3 URL where the bucket name precedes /uploads/", () => {
    expect(
      localFallbackUrl(
        "https://s3.amazonaws.com/my-bucket/uploads/homework/task.mp4"
      )
    ).toBe("https://api.example.com/uploads/homework/task.mp4");
  });

  it("handles a CDN URL with an extra route prefix before /uploads/", () => {
    expect(
      localFallbackUrl(
        "https://cdn.example.com/media/static/uploads/thumbnails/img.png"
      )
    ).toBe("https://api.example.com/uploads/thumbnails/img.png");
  });

  it("handles a Cloudflare R2 path-style URL", () => {
    expect(
      localFallbackUrl(
        "https://abc123.r2.cloudflarestorage.com/my-bucket/uploads/avatar.jpg"
      )
    ).toBe("https://api.example.com/uploads/avatar.jpg");
  });

  it("returns null when the URL contains no /uploads/ segment", () => {
    expect(
      localFallbackUrl("https://cdn.example.com/avatars/user-123.jpg")
    ).toBeNull();
  });

  it("returns null for a future avatars/<filename> prefix without /uploads/", () => {
    expect(
      localFallbackUrl("https://cdn.example.com/avatars/photo.png")
    ).toBeNull();
  });

  it("returns null for an http:// URL with no /uploads/ segment", () => {
    expect(
      localFallbackUrl("http://cdn.example.com/assets/image.jpg")
    ).toBeNull();
  });

  it("handles http:// (non-https) URLs that do contain /uploads/", () => {
    expect(
      localFallbackUrl("http://cdn.example.com/uploads/file.pdf")
    ).toBe("https://api.example.com/uploads/file.pdf");
  });

  it("preserves the full subpath including filename for DM attachments", () => {
    expect(
      localFallbackUrl(
        "https://bucket.example.com/uploads/dm-attachments/voice-note.m4a"
      )
    ).toBe("https://api.example.com/uploads/dm-attachments/voice-note.m4a");
  });
});
