import React, { useEffect, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  StatusBar,
  Dimensions,
  Alert,
  AppState,
  AppStateStatus,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Sharing from "expo-sharing";
import Colors from "@/constants/colors";
// react-native-pdf uses native-only internals — only require on native to keep
// the web bundle clean. ZoomablePdf is only rendered when Platform.OS !== "web"
// so this is always safe.
const Pdf: React.ComponentType<any> | null =
  Platform.OS !== "web" ? require("react-native-pdf").default : null;
import { WebView } from "react-native-webview";
import {
  Gesture,
  GestureDetector,
} from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  clamp,
  runOnJS,
} from "react-native-reanimated";

type ZoomState = { scale: number; translateX: number; translateY: number };
const zoomCache = new Map<string, ZoomState>();

let _listenersRegistered = false;
if (!_listenersRegistered) {
  _listenersRegistered = true;
  AppState.addEventListener("change", (state: AppStateStatus) => {
    if (state === "background" || state === "inactive") {
      zoomCache.clear();
    }
  });
  if (Platform.OS === "ios") {
    AppState.addEventListener("memoryWarning" as AppStateStatus, () => {
      zoomCache.clear();
    });
  }
}

export type ViewerDoc = {
  uri: string;
  fileType: string;
  title: string;
  fileName: string;
};

type Props = {
  doc: ViewerDoc | null;
  onClose: () => void;
};

const SCREEN_WIDTH = Dimensions.get("window").width;
const SCREEN_HEIGHT = Dimensions.get("window").height;

const MIN_SCALE = 1;
const MAX_SCALE = 5;

function isImage(fileType: string) {
  return fileType.startsWith("image/");
}

function isPdf(fileType: string) {
  return fileType === "application/pdf";
}

function ZoomablePdf({ uri }: { uri: string }) {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
  }, [uri]);

  return (
    <View style={styles.pdfWrapper}>
      {loading && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.loadingText}>Loading PDF…</Text>
        </View>
      )}
      {error ? (
        <View style={styles.unsupportedContainer}>
          <Ionicons name="alert-circle-outline" size={64} color="#666" />
          <Text style={styles.unsupportedTitle}>Could not load PDF</Text>
          <Text style={styles.unsupportedSub}>{error}</Text>
        </View>
      ) : (
        <Pdf
          source={{ uri, cache: true }}
          style={styles.pdf}
          trustAllCerts={false}
          enablePaging={false}
          onLoadComplete={() => setLoading(false)}
          onError={(err) => {
            setLoading(false);
            setError(err instanceof Error ? err.message : String(err));
          }}
        />
      )}
      {!loading && !error && (
        <Text style={styles.zoomHintDark}>Pinch to zoom · Drag to pan</Text>
      )}
    </View>
  );
}

function ZoomableImage({ uri, onLoadEnd }: { uri: string; onLoadEnd: () => void }) {
  const cached = zoomCache.get(uri);
  const scale = useSharedValue(cached?.scale ?? 1);
  const savedScale = useSharedValue(cached?.scale ?? 1);
  const translateX = useSharedValue(cached?.translateX ?? 0);
  const translateY = useSharedValue(cached?.translateY ?? 0);
  const savedTranslateX = useSharedValue(cached?.translateX ?? 0);
  const savedTranslateY = useSharedValue(cached?.translateY ?? 0);

  const uriRef = useRef(uri);
  uriRef.current = uri;

  function persistCache() {
    zoomCache.set(uriRef.current, {
      scale: savedScale.value,
      translateX: savedTranslateX.value,
      translateY: savedTranslateY.value,
    });
  }

  function getMaxPan(currentScale: number) {
    const maxX = (SCREEN_WIDTH * (currentScale - 1)) / 2;
    const maxY = (SCREEN_HEIGHT * 0.8 * (currentScale - 1)) / 2;
    return { maxX, maxY };
  }

  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = clamp(savedScale.value * e.scale, MIN_SCALE, MAX_SCALE);
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= MIN_SCALE) {
        translateX.value = withSpring(0, { damping: 15 });
        translateY.value = withSpring(0, { damping: 15 });
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
      } else {
        const { maxX, maxY } = getMaxPan(scale.value);
        const clampedX = clamp(translateX.value, -maxX, maxX);
        const clampedY = clamp(translateY.value, -maxY, maxY);
        if (clampedX !== translateX.value) {
          translateX.value = withSpring(clampedX, { damping: 15 });
        }
        if (clampedY !== translateY.value) {
          translateY.value = withSpring(clampedY, { damping: 15 });
        }
        savedTranslateX.value = clampedX;
        savedTranslateY.value = clampedY;
      }
      runOnJS(persistCache)();
    });

  const panGesture = Gesture.Pan()
    .averageTouches(true)
    .onUpdate((e) => {
      if (scale.value <= MIN_SCALE) return;
      const { maxX, maxY } = getMaxPan(scale.value);
      translateX.value = clamp(savedTranslateX.value + e.translationX, -maxX, maxX);
      translateY.value = clamp(savedTranslateY.value + e.translationY, -maxY, maxY);
    })
    .onEnd(() => {
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
      runOnJS(persistCache)();
    });

  const doubleTapGesture = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      scale.value = withSpring(MIN_SCALE, { damping: 15 });
      savedScale.value = MIN_SCALE;
      translateX.value = withSpring(0, { damping: 15 });
      translateY.value = withSpring(0, { damping: 15 });
      savedTranslateX.value = 0;
      savedTranslateY.value = 0;
      runOnJS(persistCache)();
    });

  const composed = Gesture.Simultaneous(
    Gesture.Simultaneous(pinchGesture, panGesture),
    doubleTapGesture
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: scale.value },
      { translateX: translateX.value },
      { translateY: translateY.value },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <View style={styles.zoomContainer}>
        <Animated.Image
          source={{ uri }}
          style={[styles.image, animatedStyle]}
          resizeMode="contain"
          onLoadEnd={onLoadEnd}
        />
      </View>
    </GestureDetector>
  );
}

export default function DocumentViewer({ doc, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [imageLoading, setImageLoading] = React.useState(true);

  useEffect(() => {
    if (doc?.uri) {
      setImageLoading(true);
    }
  }, [doc?.uri]);

  if (!doc) return null;

  interface NavigatorShare {
    share?: (data: { title?: string; files?: File[]; url?: string }) => Promise<void>;
    canShare?: (data?: { files?: File[] }) => boolean;
  }

  async function handleShare() {
    if (!doc) return;
    try {
      if (Platform.OS === "web") {
        const nav = navigator as Navigator & NavigatorShare;
        if (nav.share) {
          const resp = await fetch(doc.uri);
          const blob = await resp.blob();
          const file = new File([blob], doc.fileName, { type: doc.fileType });
          const canShare = !nav.canShare || nav.canShare({ files: [file] });
          if (canShare) {
            await nav.share({ files: [file], title: doc.title });
            return;
          }
        }
        const a = document.createElement("a");
        a.href = doc.uri;
        a.download = doc.fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(doc.uri, {
          mimeType: doc.fileType,
          UTI: doc.fileType,
          dialogTitle: doc.title,
        });
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Could not share this file.";
      Alert.alert("Share failed", message);
    }
  }

  const headerTop = insets.top + (Platform.OS === "web" ? 67 : 0);

  const showPdf = isPdf(doc.fileType) && Platform.OS !== "web";
  const showPdfWeb = isPdf(doc.fileType) && Platform.OS === "web";
  const showUnsupported =
    !isImage(doc.fileType) && !isPdf(doc.fileType);

  return (
    <Modal
      visible={!!doc}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      {Platform.OS !== "web" && (
        <StatusBar barStyle="light-content" backgroundColor="#000" />
      )}
      <View style={styles.container}>
        <View style={[styles.header, { paddingTop: headerTop + 12 }]}>
          <TouchableOpacity
            onPress={onClose}
            hitSlop={{ top: 10, right: 10, bottom: 10, left: 10 }}
            style={styles.headerBtn}
          >
            <Ionicons name="close" size={24} color="#fff" />
          </TouchableOpacity>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {doc.title}
          </Text>
          <TouchableOpacity
            onPress={handleShare}
            hitSlop={{ top: 10, right: 10, bottom: 10, left: 10 }}
            style={styles.headerBtn}
          >
            <Ionicons name="share-outline" size={22} color="#fff" />
          </TouchableOpacity>
        </View>

        <View style={styles.content}>
          {isImage(doc.fileType) && (
            <View style={styles.imageWrapper}>
              {imageLoading && (
                <ActivityIndicator
                  size="large"
                  color={Colors.primary}
                  style={StyleSheet.absoluteFillObject}
                />
              )}
              <ZoomableImage
                key={doc.uri}
                uri={doc.uri}
                onLoadEnd={() => setImageLoading(false)}
              />
              {!imageLoading && (
                <Text style={styles.zoomHint}>Pinch to zoom · Double-tap to reset</Text>
              )}
            </View>
          )}

          {showPdf && <ZoomablePdf uri={doc.uri} />}

          {showPdfWeb && (
            <WebView
              source={{ uri: doc.uri }}
              style={styles.webView}
              originWhitelist={["*"]}
              scalesPageToFit
              startInLoadingState
              renderLoading={() => (
                <View style={styles.loadingOverlay}>
                  <ActivityIndicator size="large" color={Colors.primary} />
                  <Text style={styles.loadingText}>Loading PDF…</Text>
                </View>
              )}
            />
          )}

          {showUnsupported && (
            <View style={styles.unsupportedContainer}>
              <Ionicons name="document-outline" size={64} color="#666" />
              <Text style={styles.unsupportedTitle}>Preview not available</Text>
              <Text style={styles.unsupportedSub}>
                Use the share button above to open this file in another app.
              </Text>
              <TouchableOpacity style={styles.shareBtn} onPress={handleShare}>
                <Ionicons name="share-outline" size={18} color="#fff" />
                <Text style={styles.shareBtnText}>Share / Open</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#111",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: "#1a1a1a",
    borderBottomWidth: 1,
    borderBottomColor: "#333",
  },
  headerBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: "#fff",
    textAlign: "center",
    marginHorizontal: 8,
  },
  content: {
    flex: 1,
  },
  imageWrapper: {
    flex: 1,
    backgroundColor: "#111",
  },
  pdfWrapper: {
    flex: 1,
    backgroundColor: "#fff",
  },
  pdf: {
    flex: 1,
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    backgroundColor: "#fff",
  },
  zoomContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  image: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT * 0.8,
  },
  zoomHint: {
    position: "absolute",
    bottom: 16,
    alignSelf: "center",
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: "rgba(255,255,255,0.45)",
  },
  zoomHintDark: {
    position: "absolute",
    bottom: 16,
    alignSelf: "center",
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: "rgba(0,0,0,0.35)",
  },
  webView: {
    flex: 1,
    backgroundColor: "#fff",
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fff",
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: "#555",
  },
  unsupportedContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 12,
  },
  unsupportedTitle: {
    fontSize: 18,
    fontFamily: "Inter_600SemiBold",
    color: "#ccc",
    marginTop: 8,
  },
  unsupportedSub: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: "#888",
    textAlign: "center",
    lineHeight: 20,
  },
  shareBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
    backgroundColor: Colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
  },
  shareBtnText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: "#fff",
  },
});
