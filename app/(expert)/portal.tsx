import React, { useCallback } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert, Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { getApiUrl } from "@/lib/query-client";
import Colors from "@/constants/colors";

type WorksheetItem = {
  id: number;
  title: string;
  description: string;
  fileName: string;
  fileType: string;
  createdAt: string;
};

function fileIcon(fileType: string): string {
  if (fileType === "application/pdf") return "document-text-outline";
  if (fileType.startsWith("image/")) return "image-outline";
  return "document-outline";
}

function fileColor(fileType: string): string {
  if (fileType === "application/pdf") return "#E53935";
  if (fileType.startsWith("image/")) return "#1E88E5";
  return "#FF6B22";
}

export default function ToolsScreen() {
  const insets = useSafeAreaInsets();

  const { data: worksheets = [], isLoading } = useQuery<WorksheetItem[]>({
    queryKey: ["/api/worksheets"],
  });

  const handleOpen = useCallback(async (ws: WorksheetItem) => {
    try {
      const url = new URL(`/api/worksheets/${ws.id}/download`, getApiUrl()).toString();

      if (Platform.OS === "web") {
        const a = document.createElement("a");
        a.href = url;
        a.download = ws.fileName;
        a.target = "_blank";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }

      const ext = ws.fileName.split(".").pop() ?? "pdf";
      const localPath = `${FileSystem.cacheDirectory}worksheet_${ws.id}.${ext}`;
      const { uri } = await FileSystem.downloadAsync(url, localPath);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: ws.fileType, UTI: ws.fileType });
      } else {
        Alert.alert("Download saved", `File saved to: ${uri}`);
      }
    } catch {
      Alert.alert("Error", "Could not open the worksheet. Please try again.");
    }
  }, []);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Page header */}
      <View style={[styles.pageHeader, { paddingTop: insets.top + 16 }]}>
        <Text style={styles.pageTitle}>Tools</Text>
      </View>

      {/* Worksheets section */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitleRow}>
          <View style={styles.sectionIconWrap}>
            <Ionicons name="layers-outline" size={16} color={Colors.primary} />
          </View>
          <Text style={styles.sectionTitle}>Worksheets</Text>
        </View>
        <Text style={styles.sectionDesc}>
          Therapeutic worksheets to assign or use during sessions
        </Text>
      </View>

      {isLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 32 }} />
      ) : worksheets.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="layers-outline" size={40} color="#ccc" />
          <Text style={styles.emptyText}>No worksheets yet</Text>
          <Text style={styles.emptySub}>Worksheets added by admin will appear here</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {worksheets.map((ws) => {
            const color = fileColor(ws.fileType);
            return (
              <TouchableOpacity
                key={ws.id}
                style={styles.card}
                activeOpacity={0.82}
                onPress={() => handleOpen(ws)}
              >
                <View style={[styles.iconWrap, { backgroundColor: color + "15" }]}>
                  <Ionicons name={fileIcon(ws.fileType) as any} size={22} color={color} />
                </View>
                <View style={styles.cardBody}>
                  <Text style={styles.cardTitle} numberOfLines={1}>{ws.title}</Text>
                  {!!ws.description && (
                    <Text style={styles.cardDesc} numberOfLines={2}>{ws.description}</Text>
                  )}
                  <Text style={styles.cardMeta}>
                    {ws.fileName} · {new Date(ws.createdAt).toLocaleDateString()}
                  </Text>
                </View>
                <Ionicons name="download-outline" size={20} color={Colors.textSecondary} />
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F7F3F0" },
  content: { paddingHorizontal: 16 },

  pageHeader: { marginBottom: 24 },
  pageTitle: { fontSize: 26, fontFamily: "Inter_700Bold", color: Colors.textPrimary },

  sectionHeader: { marginBottom: 16 },
  sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  sectionIconWrap: {
    width: 28, height: 28, borderRadius: 8,
    backgroundColor: Colors.primary + "15",
    alignItems: "center", justifyContent: "center",
  },
  sectionTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  sectionDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 19 },

  emptyWrap: { alignItems: "center", paddingTop: 48, gap: 8 },
  emptyText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  emptySub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center" },

  list: { gap: 10 },
  card: {
    flexDirection: "row", alignItems: "center", gap: 14,
    backgroundColor: "#fff", borderRadius: 16, padding: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
  },
  iconWrap: {
    width: 46, height: 46, borderRadius: 12,
    alignItems: "center", justifyContent: "center",
    flexShrink: 0,
  },
  cardBody: { flex: 1, gap: 3 },
  cardTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  cardDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 17 },
  cardMeta: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight },
});
