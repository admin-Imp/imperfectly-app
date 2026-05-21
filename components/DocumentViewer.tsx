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
  TextInput,
  KeyboardAvoidingView,
  Pressable,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Sharing from "expo-sharing";
import Colors from "@/constants/colors";
import Pdf from "react-native-pdf";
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
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getApiUrl } from "@/lib/query-client";

const MIN_SCALE = 1;
const MAX_SCALE = 5;

type ZoomState = { scale: number; translateX: number; translateY: number };
const zoomCache = new Map<string, ZoomState>();

const ZOOM_STORAGE_KEY = "@imperfectly/zoom_cache_v1";
const ZOOM_CACHE_MAX = 50;

const PAGE_STORAGE_KEY = "@imperfectly/pdf_page_cache_v1";
const PAGE_CACHE_MAX = 20;

type PersistedPageState = { page: number };
const persistedPageCache = new Map<string, PersistedPageState>();

function lruPageSet(uri: string, state: PersistedPageState) {
  if (persistedPageCache.has(uri)) {
    persistedPageCache.delete(uri);
  }
  persistedPageCache.set(uri, state);
  if (persistedPageCache.size > PAGE_CACHE_MAX) {
    const firstKey = persistedPageCache.keys().next().value;
    if (firstKey !== undefined) persistedPageCache.delete(firstKey);
  }
}

async function savePageCache() {
  try {
    const entries = Array.from(persistedPageCache.entries());
    await AsyncStorage.setItem(PAGE_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage errors silently
  }
}

function isValidPageState(v: unknown): v is PersistedPageState {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return typeof s.page === "number" && s.page >= 1 && isFinite(s.page as number);
}

async function loadPageCache() {
  try {
    const raw = await AsyncStorage.getItem(PAGE_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const entries = parsed as [string, unknown][];
        const capped = entries.slice(-PAGE_CACHE_MAX);
        for (const entry of capped) {
          if (
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            isValidPageState(entry[1])
          ) {
            lruPageSet(entry[0], entry[1]);
          }
        }
      }
    }
  } catch {
    // ignore storage errors silently
  }
}

const pageCacheReady: Promise<void> = loadPageCache();

function lruZoomSet(uri: string, state: ZoomState) {
  if (zoomCache.has(uri)) {
    zoomCache.delete(uri);
  }
  zoomCache.set(uri, state);
  if (zoomCache.size > ZOOM_CACHE_MAX) {
    const firstKey = zoomCache.keys().next().value;
    if (firstKey !== undefined) zoomCache.delete(firstKey);
  }
}

async function saveZoomCache() {
  try {
    const entries = Array.from(zoomCache.entries());
    await AsyncStorage.setItem(ZOOM_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage errors silently
  }
}

function isValidZoomState(v: unknown): v is ZoomState {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.scale === "number" &&
    typeof s.translateX === "number" &&
    typeof s.translateY === "number" &&
    s.scale >= MIN_SCALE &&
    s.scale <= MAX_SCALE &&
    isFinite(s.translateX as number) &&
    isFinite(s.translateY as number)
  );
}

async function loadZoomCache() {
  try {
    const raw = await AsyncStorage.getItem(ZOOM_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const entries = parsed as [string, unknown][];
        // Slice to last ZOOM_CACHE_MAX to honour the cap even on corrupt/oversized stored data
        const capped = entries.slice(-ZOOM_CACHE_MAX);
        for (const entry of capped) {
          if (
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            isValidZoomState(entry[1])
          ) {
            lruZoomSet(entry[0], entry[1]);
          }
        }
      }
    }
  } catch {
    // ignore storage errors silently
  }
}

const zoomCacheReady: Promise<void> = loadZoomCache();

type PdfState = { page: number; scale: number };
const pdfCache = new Map<string, PdfState>();
const PDF_CACHE_MAX = 50;

function lruPdfSet(uri: string, state: PdfState) {
  if (pdfCache.has(uri)) {
    pdfCache.delete(uri);
  }
  pdfCache.set(uri, state);
  if (pdfCache.size > PDF_CACHE_MAX) {
    const firstKey = pdfCache.keys().next().value;
    if (firstKey !== undefined) pdfCache.delete(firstKey);
  }
}

const PDF_STATE_STORAGE_KEY = "@imperfectly/pdf_state_cache_v1";

async function savePdfStateCache() {
  try {
    const entries = Array.from(pdfCache.entries());
    await AsyncStorage.setItem(PDF_STATE_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage errors silently
  }
}

function isValidPdfState(v: unknown): v is PdfState {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.page === "number" &&
    typeof s.scale === "number" &&
    s.page >= 1 &&
    isFinite(s.page as number) &&
    isFinite(s.scale as number) &&
    (s.scale as number) > 0
  );
}

async function loadPdfStateCache() {
  try {
    const raw = await AsyncStorage.getItem(PDF_STATE_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const capped = (parsed as [string, unknown][]).slice(-PDF_CACHE_MAX);
        for (const entry of capped) {
          if (
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            isValidPdfState(entry[1])
          ) {
            lruPdfSet(entry[0], entry[1]);
          }
        }
      }
    }
  } catch {
    // ignore storage errors silently
  }
}

const pdfCacheReady: Promise<void> = loadPdfStateCache();

type PdfWebState = { scrollY: number };
const pdfWebCache = new Map<string, PdfWebState>();
const PDF_WEB_CACHE_MAX = 50;

function lruPdfWebSet(uri: string, state: PdfWebState) {
  if (pdfWebCache.has(uri)) {
    pdfWebCache.delete(uri);
  }
  pdfWebCache.set(uri, state);
  if (pdfWebCache.size > PDF_WEB_CACHE_MAX) {
    const firstKey = pdfWebCache.keys().next().value;
    if (firstKey !== undefined) pdfWebCache.delete(firstKey);
  }
}

const PDF_WEB_STORAGE_KEY = "@imperfectly/pdf_web_cache_v1";

async function savePdfWebStateCache() {
  try {
    const entries = Array.from(pdfWebCache.entries());
    await AsyncStorage.setItem(PDF_WEB_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage errors silently
  }
}

function isValidPdfWebState(v: unknown): v is PdfWebState {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return typeof s.scrollY === "number" && isFinite(s.scrollY as number);
}

async function loadPdfWebStateCache() {
  try {
    const raw = await AsyncStorage.getItem(PDF_WEB_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const capped = (parsed as [string, unknown][]).slice(-PDF_WEB_CACHE_MAX);
        for (const entry of capped) {
          if (
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            isValidPdfWebState(entry[1])
          ) {
            lruPdfWebSet(entry[0], entry[1]);
          }
        }
      }
    }
  } catch {
    // ignore storage errors silently
  }
}

const pdfWebCacheReady: Promise<void> = loadPdfWebStateCache();

let _listenersRegistered = false;
if (!_listenersRegistered) {
  _listenersRegistered = true;
  AppState.addEventListener("change", (state: AppStateStatus) => {
    if (state === "background" || state === "inactive") {
      savePdfStateCache();
      savePdfWebStateCache();
    }
  });
  if (Platform.OS === "ios") {
    AppState.addEventListener("memoryWarning" as AppStateStatus, () => {
      zoomCache.clear();
      pdfCache.clear();
      pdfWebCache.clear();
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

function isImage(fileType: string) {
  return fileType.startsWith("image/");
}

function isPdf(fileType: string) {
  return fileType === "application/pdf";
}

function ZoomablePdf({ uri }: { uri: string }) {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const cachedPdf = pdfCache.get(uri);
  const [currentPage, setCurrentPage] = React.useState(cachedPdf?.page ?? 1);
  const [totalPages, setTotalPages] = React.useState(0);
  const [targetPage, setTargetPage] = React.useState(cachedPdf?.page ?? 1);
  const [scale, setScale] = React.useState(cachedPdf?.scale ?? 1);
  const [jumpVisible, setJumpVisible] = React.useState(false);
  const [inputValue, setInputValue] = React.useState("");
  const [inputError, setInputError] = React.useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);

  const uriRef = useRef(uri);
  uriRef.current = uri;

  useEffect(() => {
    setLoading(true);
    setError(null);
    setTotalPages(0);

    // Wait for AsyncStorage to be loaded before reading cached state so the
    // first document opened after a cold launch still gets its persisted state.
    pdfCacheReady.then(() => {
      const fromStorage = pdfCache.get(uri);
      if (fromStorage) {
        setCurrentPage(fromStorage.page);
        setTargetPage(fromStorage.page);
        setScale(fromStorage.scale ?? 1);
      } else {
        // Fall back to page-only persisted cache for backward compat
        pageCacheReady.then(() => {
          const persisted = persistedPageCache.get(uri);
          if (persisted && persisted.page > 1) {
            setCurrentPage(persisted.page);
            setTargetPage(persisted.page);
          } else {
            setCurrentPage(1);
            setTargetPage(1);
          }
          setScale(1);
        });
      }
    });
  }, [uri]);

  function openJump() {
    setInputValue(String(currentPage));
    setInputError(null);
    setJumpVisible(true);
    setTimeout(() => inputRef.current?.focus(), 100);
  }

  function confirmJump() {
    const parsed = parseInt(inputValue, 10);
    if (isNaN(parsed) || parsed < 1 || parsed > totalPages) {
      setInputError(`Enter a number between 1 and ${totalPages}`);
      return;
    }
    setTargetPage(parsed);
    setJumpVisible(false);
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
        <Pdf
          source={{ uri, cache: true }}
          style={styles.pdf}
          trustAllCerts={false}
          enablePaging={false}
          page={targetPage}
          scale={scale}
          onLoadComplete={(numberOfPages) => {
            setLoading(false);
            setTotalPages(numberOfPages);
          }}
          onPageChanged={(page) => {
            setCurrentPage(page);
            lruPdfSet(uriRef.current, {
              page,
              scale: pdfCache.get(uriRef.current)?.scale ?? 1,
            });
            lruPageSet(uriRef.current, { page });
            savePageCache();
            savePdfStateCache();
          }}
          onScaleChanged={(s) => {
            setScale(s);
            lruPdfSet(uriRef.current, {
              page: pdfCache.get(uriRef.current)?.page ?? 1,
              scale: s,
            });
            savePdfStateCache();
          }}
          onError={(err) => {
            setLoading(false);
            setError(err instanceof Error ? err.message : String(err));
          }}
        />
      )}

      {!loading && !error && totalPages > 1 && (
        <View style={styles.pageNavRow}>
          <TouchableOpacity
            style={[styles.pageNavBtn, currentPage <= 1 && styles.pageNavBtnDisabled]}
            onPress={() => { if (currentPage > 1) setTargetPage(currentPage - 1); }}
            disabled={currentPage <= 1}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons
              name="chevron-back"
              size={18}
              color={currentPage <= 1 ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.9)"}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.pageIndicator}
            onPress={openJump}
            activeOpacity={0.8}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="document-text-outline" size={13} color="rgba(255,255,255,0.85)" />
            <Text style={styles.pageIndicatorText}>
              Page {currentPage} of {totalPages}
            </Text>
            <Ionicons name="create-outline" size={13} color="rgba(255,255,255,0.85)" />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.pageNavBtn, currentPage >= totalPages && styles.pageNavBtnDisabled]}
            onPress={() => { if (currentPage < totalPages) setTargetPage(currentPage + 1); }}
            disabled={currentPage >= totalPages}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons
              name="chevron-forward"
              size={18}
              color={currentPage >= totalPages ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.9)"}
            />
          </TouchableOpacity>
        </View>
      )}

      {!loading && !error && (
        <Text style={styles.zoomHintDark}>Pinch to zoom · Drag to pan</Text>
      )}

      <Modal
        visible={jumpVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setJumpVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.jumpOverlay}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable style={StyleSheet.absoluteFillObject} onPress={() => setJumpVisible(false)} />
          <View style={styles.jumpCard}>
            <Text style={styles.jumpTitle}>Go to page</Text>
            <Text style={styles.jumpSub}>Enter a page number (1 – {totalPages})</Text>
            <TextInput
              ref={inputRef}
              style={[styles.jumpInput, inputError ? styles.jumpInputError : null]}
              value={inputValue}
              onChangeText={(v) => { setInputValue(v); setInputError(null); }}
              keyboardType="number-pad"
              returnKeyType="go"
              onSubmitEditing={confirmJump}
              selectTextOnFocus
              maxLength={6}
            />
            {inputError ? (
              <Text style={styles.jumpErrorText}>{inputError}</Text>
            ) : null}
            <View style={styles.jumpActions}>
              <TouchableOpacity
                style={styles.jumpCancel}
                onPress={() => setJumpVisible(false)}
              >
                <Text style={styles.jumpCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.jumpConfirm} onPress={confirmJump}>
                <Text style={styles.jumpConfirmText}>Go</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function ZoomableImage({ uri, onLoadEnd }: { uri: string; onLoadEnd: () => void }) {
  // Initialise with defaults; apply persisted state once the async load settles
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  const uriRef = useRef(uri);
  uriRef.current = uri;

  // Wait for the cache to be loaded from AsyncStorage before reading it so the
  // first document opened after a cold launch still gets its restored zoom state.
  useEffect(() => {
    let cancelled = false;
    zoomCacheReady.then(() => {
      if (cancelled) return;
      const cached = zoomCache.get(uri);
      if (cached) {
        scale.value = cached.scale;
        savedScale.value = cached.scale;
        translateX.value = cached.translateX;
        translateY.value = cached.translateY;
        savedTranslateX.value = cached.translateX;
        savedTranslateY.value = cached.translateY;
      }
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri]);

  function persistCache() {
    lruZoomSet(uriRef.current, {
      scale: savedScale.value,
      translateX: savedTranslateX.value,
      translateY: savedTranslateY.value,
    });
    saveZoomCache();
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

function PdfWebViewer({ uri }: { uri: string }) {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(0);
  const [jumpVisible, setJumpVisible] = React.useState(false);
  const [inputValue, setInputValue] = React.useState("");
  const [inputError, setInputError] = React.useState<string | null>(null);
  const [webCacheReady, setWebCacheReady] = React.useState(false);
  const [savedScrollY, setSavedScrollY] = React.useState(0);
  const inputRef = useRef<TextInput>(null);
  const webViewRef = useRef<InstanceType<typeof WebView>>(null);
  const uriRef = useRef(uri);
  uriRef.current = uri;

  useEffect(() => {
    setLoading(true);
    setError(null);
    setCurrentPage(1);
    setTotalPages(0);
    setWebCacheReady(false);
    setSavedScrollY(0);
    // Wait for AsyncStorage cache to load before building the HTML so the
    // saved scroll position is injected correctly on first render.
    pdfWebCacheReady.then(() => {
      const cached = pdfWebCache.get(uri);
      setSavedScrollY(cached?.scrollY ?? 0);
      setWebCacheReady(true);
    });
  }, [uri]);

  function openJump() {
    setInputValue(String(currentPage));
    setInputError(null);
    setJumpVisible(true);
    setTimeout(() => inputRef.current?.focus(), 100);
  }

  function confirmJump() {
    const parsed = parseInt(inputValue, 10);
    if (isNaN(parsed) || parsed < 1 || parsed > totalPages) {
      setInputError(`Enter a number between 1 and ${totalPages}`);
      return;
    }
    setJumpVisible(false);
    webViewRef.current?.injectJavaScript(`(function(){window.__gotoPage&&window.__gotoPage(${parsed});})();true;`);
  }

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
  const savedScrollY = ${savedScrollY};
  const canvasTops = [];
  let scrollTimer = null;
  let lastReportedPage = 0;
  function currentVisiblePage() {
    const mid = window.scrollY + window.innerHeight / 2;
    let best = 0;
    for (let i = 0; i < canvasTops.length; i++) {
      if (canvasTops[i] <= mid) best = i;
      else break;
    }
    return best + 1;
  }
  function reportPage() {
    const p = currentVisiblePage();
    if (p !== lastReportedPage) {
      lastReportedPage = p;
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage("page:" + p);
    }
  }
  function onScroll() {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function() {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage("scroll:" + Math.round(window.scrollY));
      reportPage();
    }, 150);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  window.__gotoPage = function(pageNum) {
    const idx = pageNum - 1;
    if (idx >= 0 && idx < canvasTops.length) {
      window.scrollTo({ top: canvasTops[idx], behavior: "smooth" });
    }
  };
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
    const allCanvas = viewer.querySelectorAll("canvas");
    allCanvas.forEach(function(c) { canvasTops.push(c.getBoundingClientRect().top + window.scrollY); });
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage("totalPages:" + pdf.numPages);
    if (savedScrollY > 0) {
      requestAnimationFrame(function() { window.scrollTo(0, savedScrollY); });
    }
    reportPage();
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
    } else if (data.startsWith("totalPages:")) {
      const n = parseInt(data.slice(11), 10);
      if (!isNaN(n)) setTotalPages(n);
    } else if (data.startsWith("page:")) {
      const p = parseInt(data.slice(5), 10);
      if (!isNaN(p)) setCurrentPage(p);
    } else if (data.startsWith("scroll:")) {
      const scrollY = parseInt(data.slice(7), 10);
      if (!isNaN(scrollY)) {
        lruPdfWebSet(uriRef.current, { scrollY });
        savePdfWebStateCache();
      }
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
      ) : webCacheReady ? (
        <WebView
          ref={webViewRef}
          source={{ html }}
          style={[styles.webView, loading ? { opacity: 0 } : {}]}
          originWhitelist={["*"]}
          scrollEnabled
          onMessage={handleMessage}
          javaScriptEnabled
          domStorageEnabled
        />
      ) : null}

      {!loading && !error && totalPages > 1 && (
        <TouchableOpacity
          style={styles.webPageIndicator}
          onPress={openJump}
          activeOpacity={0.8}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="document-text-outline" size={13} color="rgba(255,255,255,0.85)" />
          <Text style={styles.pageIndicatorText}>
            Page {currentPage} of {totalPages}
          </Text>
          <Ionicons name="create-outline" size={13} color="rgba(255,255,255,0.85)" />
        </TouchableOpacity>
      )}

      <Modal
        visible={jumpVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setJumpVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.jumpOverlay}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable style={StyleSheet.absoluteFillObject} onPress={() => setJumpVisible(false)} />
          <View style={styles.jumpCard}>
            <Text style={styles.jumpTitle}>Go to page</Text>
            <Text style={styles.jumpSub}>Enter a page number (1 – {totalPages})</Text>
            <TextInput
              ref={inputRef}
              style={[styles.jumpInput, inputError ? styles.jumpInputError : null]}
              value={inputValue}
              onChangeText={(v) => { setInputValue(v); setInputError(null); }}
              keyboardType="number-pad"
              returnKeyType="go"
              onSubmitEditing={confirmJump}
              selectTextOnFocus
              maxLength={6}
            />
            {inputError ? (
              <Text style={styles.jumpErrorText}>{inputError}</Text>
            ) : null}
            <View style={styles.jumpActions}>
              <TouchableOpacity
                style={styles.jumpCancel}
                onPress={() => setJumpVisible(false)}
              >
                <Text style={styles.jumpCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.jumpConfirm} onPress={confirmJump}>
                <Text style={styles.jumpConfirmText}>Go</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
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

          {showPdfWeb && <PdfWebViewer uri={doc.uri} />}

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
  pageNavRow: {
    position: "absolute",
    bottom: 40,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pageNavBtn: {
    backgroundColor: "rgba(0,0,0,0.55)",
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  pageNavBtnDisabled: {
    backgroundColor: "rgba(0,0,0,0.3)",
  },
  pageIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  webPageIndicator: {
    position: "absolute",
    bottom: 40,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  pageIndicatorText: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: "rgba(255,255,255,0.9)",
  },
  jumpOverlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  jumpCard: {
    width: 280,
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 24,
    alignItems: "center",
    gap: 8,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 8,
  },
  jumpTitle: {
    fontSize: 17,
    fontFamily: "Inter_700Bold",
    color: "#111",
  },
  jumpSub: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: "#666",
    marginBottom: 4,
  },
  jumpInput: {
    width: "100%",
    borderWidth: 1.5,
    borderColor: Colors.primary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 20,
    fontFamily: "Inter_600SemiBold",
    color: "#111",
    textAlign: "center",
    marginBottom: 8,
  },
  jumpActions: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
  },
  jumpCancel: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "#ddd",
    alignItems: "center",
  },
  jumpCancelText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: "#555",
  },
  jumpConfirm: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: Colors.primary,
    alignItems: "center",
  },
  jumpConfirmText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: "#fff",
  },
  jumpInputError: {
    borderColor: "#e53e3e",
  },
  jumpErrorText: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: "#e53e3e",
    textAlign: "center",
    marginTop: -4,
    marginBottom: 4,
  },
});
