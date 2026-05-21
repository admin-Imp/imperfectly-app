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
 * The optional `loadingElement` prop replaces the default shimmer while the image loads.
 *
 * State synchronisation:
 *   The component tracks the incoming primary URI and resets fallback state whenever
 *   it changes. This correctly handles:
 *     - Initial render with null/undefined (data still loading) → URI arrives later
 *     - Profile/stamp URL updates after a successful upload
 *     - Any other case where the parent re-renders with a different URI
 */

import React, { useEffect, useRef, useState } from "react";
import { Animated, Image, ImageProps, StyleSheet, View } from "react-native";
import { localFallbackUrl } from "@/lib/media";

type MediaImageProps = ImageProps & {
  fallbackElement?: React.ReactElement;
  loadingElement?: React.ReactElement;
};

function extractUri(source: ImageProps["source"]): string | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  return (source as { uri?: string }).uri ?? null;
}

function Shimmer() {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0, duration: 800, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);

  const opacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0.3, 0.65] });

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.shimmer, { opacity }]}
    />
  );
}

export function MediaImage({
  source,
  onError,
  onLoad,
  fallbackElement,
  loadingElement,
  style,
  ...props
}: MediaImageProps) {
  const primaryUri = extractUri(source);

  const [currentUri, setCurrentUri] = useState<string | null>(primaryUri);
  const [triedFallback, setTriedFallback] = useState(false);
  const [allFailed, setAllFailed] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    setCurrentUri(primaryUri);
    setTriedFallback(false);
    setAllFailed(false);
    setIsLoading(true);
  }, [primaryUri]);

  const handleError = (e: Parameters<NonNullable<ImageProps["onError"]>>[0]) => {
    if (!triedFallback && currentUri) {
      const fallback = localFallbackUrl(currentUri);
      if (fallback && fallback !== currentUri) {
        setTriedFallback(true);
        setCurrentUri(fallback);
        setIsLoading(true);
        return;
      }
    }
    setAllFailed(true);
    setIsLoading(false);
    onError?.(e);
  };

  const handleLoad = (e: Parameters<NonNullable<ImageProps["onLoad"]>>[0]) => {
    setIsLoading(false);
    onLoad?.(e);
  };

  if (allFailed) {
    return fallbackElement ?? null;
  }

  const imageSource = currentUri ? { uri: currentUri } : source;

  return (
    <View style={[styles.container, style as object]}>
      <Image
        {...props}
        style={StyleSheet.absoluteFill}
        source={imageSource}
        onError={handleError}
        onLoad={handleLoad}
      />
      {isLoading && (
        loadingElement
          ? <View style={StyleSheet.absoluteFill}>{loadingElement}</View>
          : <Shimmer />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: "hidden",
    backgroundColor: "transparent",
  },
  shimmer: {
    backgroundColor: "#C8C8C8",
  },
});

export default MediaImage;
