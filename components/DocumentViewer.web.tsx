import React, { useEffect, useRef } from "react";
import { getApiUrl } from "@/lib/query-client";
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  Dimensions,
  Alert,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Sharing from "expo-sharing";
import Colors from "@/constants/colors";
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

function PdfWebViewer({ uri }: { uri: string }) {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
  }, [uri]);

  const encodedUri = encodeURIComponent(uri);

  let pdfjsBase = "";
  try { pdfjsBase = getApiUrl().replace(/\/$/, ""); } catch { pdfjsBase = ""; }
  const pdfjsSrc = pdfjsBase ? `${pdfjsBase}/pdfjs/pdf.min.js` : "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
  const pdfjsWorkerSrc = pdfjsBase ? `${pdfjsBase}/pdfjs/pdf.worker.min.js` : "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5"/>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#fff;font-family:sans-serif}
  #loading{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#fff;gap:12px;z-index:10}
  #loading .spinner{width:40px;height:40px;border:3px solid #eee;border-top-color:#FF6B22;border-radius:50%;animation:spin 0.7s linear infinite}
  #loading p{font-size:14px;color:#555}
  @keyframes spin{to{transform:rotate(360deg)}}
  #error{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#111;gap:12px;padding:32px;display:none}
  #error svg{opacity:.6}
  #error h2{font-size:18px;color:#ccc;font-weight:600}
  #error p{font-size:14px;color:#888;text-align:center;line-height:1.5}
  #viewer{padding:16px;display:flex;flex-direction:column;gap:16px;align-items:center}
  canvas{max-width:100%;box-shadow:0 2px 8px rgba(0,0,0,0.15);display:block}
</style>
</head>
<body>
<div id="loading"><div class="spinner"></div><p>Loading PDF\u2026</p></div>
<div id="error">
  <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#666" stroke-width="1.5">
    <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
  </svg>
  <h2>Could not load PDF</h2>
  <p id="errMsg">An error occurred while loading the document.</p>
</div>
<div id="viewer"></div>
<script src="${pdfjsSrc}"></script>
<script>
(async function(){
  const url = decodeURIComponent("${encodedUri}");
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "${pdfjsWorkerSrc}";
    const loadingTask = pdfjsLib.getDocument({ url, withCredentials: false });
    const pdf = await loadingTask.promise;
    const viewer = document.getElementById("viewer");
    const dpr = window.devicePixelRatio || 1;
    const viewportWidth = window.innerWidth - 32;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const unscaled = page.getViewport({ scale: 1 });
      const scale = viewportWidth / unscaled.width;
      const viewport = page.getViewport({ scale: scale * dpr });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = (viewport.width / dpr) + "px";
      canvas.style.height = (viewport.height / dpr) + "px";
      viewer.appendChild(canvas);
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport }).promise;
    }
    document.getElementById("loading").style.display = "none";
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage("loaded");
  } catch(e) {
    document.getElementById("loading").style.display = "none";
    document.getElementById("errMsg").textContent = e && e.message ? e.message : String(e);
    document.getElementById("error").style.display = "flex";
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage("error:" + (e && e.message ? e.message : String(e)));
  }
})();
</script>
</body>
</html>`;

  function handleMessage(event: { nativeEvent: { data: string } }) {
    const data = event.nativeEvent.data;
    if (data === "loaded") {
      setLoading(false);
      setError(null);
    } else if (data.startsWith("error:")) {
      setLoading(false);
      setError(data.slice(6) || "Could not load PDF");
    }
  }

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
        <WebView
          source={{ html }}
          style={[styles.webView, loading ? { opacity: 0 } : {}]}
          originWhitelist={["*"]}
          scrollEnabled
          onMessage={handleMessage}
          javaScriptEnabled
          domStorageEnabled
        />
      )}
    </View>
  );
}

function ZoomableImage({ uri, onLoadEnd }: { uri: string; onLoadEnd: () => void }) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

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
      }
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
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Could not share this file.";
      Alert.alert("Share failed", message);
    }
  }

  const headerTop = insets.top + 67;

  const showPdf = isPdf(doc.fileType);
  const showUnsupported = !isImage(doc.fileType) && !isPdf(doc.fileType);

  return (
    <Modal
      visible={!!doc}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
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

          {showPdf && <PdfWebViewer uri={doc.uri} />}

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
  pdfWrapper: {
    flex: 1,
    backgroundColor: "#fff",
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
