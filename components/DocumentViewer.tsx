import React, { useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Platform,
  StatusBar,
  Dimensions,
  ScrollView,
  Alert,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Sharing from "expo-sharing";
import Colors from "@/constants/colors";
import { WebView } from "react-native-webview";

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

  const showPdfNative = isPdf(doc.fileType) && Platform.OS === "ios";
  const showPdfAndroidFallback = isPdf(doc.fileType) && Platform.OS === "android";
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
            <ScrollView
              contentContainerStyle={styles.imageContainer}
              maximumZoomScale={4}
              minimumZoomScale={1}
              centerContent
            >
              {imageLoading && (
                <ActivityIndicator
                  size="large"
                  color={Colors.primary}
                  style={StyleSheet.absoluteFillObject}
                />
              )}
              <Image
                source={{ uri: doc.uri }}
                style={styles.image}
                resizeMode="contain"
                onLoadEnd={() => setImageLoading(false)}
              />
            </ScrollView>
          )}

          {showPdfNative && (
            <WebView
              source={{ uri: doc.uri }}
              style={styles.webView}
              originWhitelist={["file://"]}
              allowFileAccess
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

          {showPdfAndroidFallback && (
            <View style={styles.unsupportedContainer}>
              <Ionicons name="document-text-outline" size={64} color="#666" />
              <Text style={styles.unsupportedTitle}>PDF document</Text>
              <Text style={styles.unsupportedSub}>
                Tap below to open this PDF in your preferred viewer app.
              </Text>
              <TouchableOpacity style={styles.shareBtn} onPress={handleShare}>
                <Ionicons name="open-outline" size={18} color="#fff" />
                <Text style={styles.shareBtnText}>Open in external app</Text>
              </TouchableOpacity>
            </View>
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
  imageContainer: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: SCREEN_HEIGHT * 0.7,
  },
  image: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT * 0.8,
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
