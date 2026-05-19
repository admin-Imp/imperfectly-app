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
 *   3. On second error: renders `fallbackElement` if provided, otherwise null.
 *
 * Usage:
 *   <MediaImage
 *     source={{ uri: resolveMediaUrl(item.photoUrl) }}
 *     style={styles.photo}
 *     fallbackElement={<View style={styles.avatar}><Text>{initials}</Text></View>}
 *   />
 *
 * Props are identical to React Native Image props — just swap <Image> for <MediaImage>.
 * The optional `fallbackElement` prop renders when both URLs fail.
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

type MediaImageProps = ImageProps & {
  fallbackElement?: React.ReactElement;
};

function extractUri(source: ImageProps["source"]): string | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  return (source as { uri?: string }).uri ?? null;
}

export function MediaImage({ source, onError, fallbackElement, ...props }: MediaImageProps) {
  const primaryUri = extractUri(source);

  const [currentUri, setCurrentUri] = useState<string | null>(primaryUri);
  const [triedFallback, setTriedFallback] = useState(false);
  const [allFailed, setAllFailed] = useState(false);

  useEffect(() => {
    setCurrentUri(primaryUri);
    setTriedFallback(false);
    setAllFailed(false);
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
    setAllFailed(true);
    onError?.(e);
  };

  if (allFailed) {
    return fallbackElement ?? null;
  }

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
