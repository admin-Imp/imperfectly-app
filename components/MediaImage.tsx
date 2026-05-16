/**
 * MediaImage
 *
 * Drop-in replacement for React Native's <Image> component that automatically
 * retries with the local /uploads/* fallback when the primary (bucket/CDN) URL
 * fails to load (network error, 4xx, or 5xx response from the bucket).
 *
 * Fallback chain:
 *   1. Primary URL (cloud bucket or existing /uploads/ path).
 *   2. On error: local /uploads/<subdir>/<filename> served by Express.
 *   3. On second error: renders nothing (transparent placeholder with same dimensions).
 *
 * Usage:
 *   <MediaImage source={{ uri: resolveMediaUrl(item.photoUrl) }} style={styles.photo} />
 *
 * Props are identical to React Native Image props — just swap <Image> for <MediaImage>.
 *
 * State synchronisation:
 *   The component tracks the incoming primary URI and resets fallback state whenever
 *   it changes. This correctly handles:
 *     - Initial render with null/undefined (data still loading) → URI arrives later
 *     - Profile/stamp URL updates after a successful upload
 *     - Any other case where the parent re-renders with a different URI
 */

import React, { useEffect, useState } from "react";
import { Image, ImageProps } from "react-native";
import { localFallbackUrl } from "@/lib/media";

type MediaImageProps = ImageProps;

function extractUri(source: ImageProps["source"]): string | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  return (source as { uri?: string }).uri ?? null;
}

export function MediaImage({ source, onError, ...props }: MediaImageProps) {
  const primaryUri = extractUri(source);

  const [currentUri, setCurrentUri] = useState<string | null>(primaryUri);
  const [triedFallback, setTriedFallback] = useState(false);

  useEffect(() => {
    setCurrentUri(primaryUri);
    setTriedFallback(false);
  }, [primaryUri]);

  const handleError = (e: Parameters<NonNullable<ImageProps["onError"]>>[0]) => {
    if (!triedFallback && currentUri) {
      const fallback = localFallbackUrl(currentUri);
      if (fallback && fallback !== currentUri) {
        setTriedFallback(true);
        setCurrentUri(fallback);
        return;
      }
    }
    onError?.(e);
  };

  if (!currentUri) {
    return (
      <Image
        {...props}
        source={source}
        onError={onError}
      />
    );
  }

  return (
    <Image
      {...props}
      source={{ uri: currentUri }}
      onError={handleError}
    />
  );
}

export default MediaImage;
