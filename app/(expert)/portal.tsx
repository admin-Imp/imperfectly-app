import React, { useCallback, useState, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert, Platform, Modal, TextInput,
  FlatList, KeyboardAvoidingView, Image,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getApiUrl, apiRequest } from "@/lib/query-client";
import Colors from "@/constants/colors";

type WorksheetItem = {
  id: number;
  title: string;
  description: string;
  fileName: string;
  fileType: string;
  fileUrl: string;
  createdAt: string;
};

type PrivatePatient = {
  id: number;
  name: string;
  linkedUserId: string | null;
  email?: string | null;
  phone?: string | null;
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

function initials(name: string): string {
  return name
    .split(" ")
    .map((w) => w[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function ViewerContent({ ws }: { ws: WorksheetItem }) {
  const viewUrl = new URL(`/api/worksheets/${ws.id}/view`, getApiUrl()).toString();
  const isImage = ws.fileType.startsWith("image/");
  const [imgError, setImgError] = useState(false);

  if (isImage && !imgError) {
    return (
      <View style={{ flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}>
        <Image
          source={{ uri: viewUrl }}
          style={{ width: "100%", height: "100%" }}
          resizeMode="contain"
          onError={() => setImgError(true)}
        />
      </View>
    );
  }

  if (imgError) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#fff", gap: 12 }}>
        <Ionicons name="alert-circle-outline" size={40} color="#999" />
        <Text style={{ fontSize: 14, color: "#666", fontFamily: "Inter_400Regular" }}>Could not load file</Text>
      </View>
    );
  }

  if (Platform.OS === "web") {
    return (
      <View style={{ flex: 1, backgroundColor: "#fff" }}>
        <iframe
          src={viewUrl}
          style={{ width: "100%", height: "100%", border: "none", display: "block" } as any}
          title={ws.title}
        />
      </View>
    );
  }

  return (
    <WebView
      source={{ uri: viewUrl }}
      style={{ flex: 1, backgroundColor: "#fff" }}
      startInLoadingState
      renderLoading={() => (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "#fff" }}>
          <ActivityIndicator color={Colors.primary} size="large" />
          <Text style={{ marginTop: 12, fontSize: 13, color: "#888", fontFamily: "Inter_400Regular" }}>Loading…</Text>
        </View>
      )}
    />
  );
}

export default function ToolsScreen() {
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();

  const { data: worksheets = [], isLoading } = useQuery<WorksheetItem[]>({
    queryKey: ["/api/worksheets"],
  });

  const { data: patients = [] } = useQuery<PrivatePatient[]>({
    queryKey: ["/api/expert/private-patients"],
  });

  // Viewer state
  const [viewingWs, setViewingWs] = useState<WorksheetItem | null>(null);

  // Share modal state
  const [shareWs, setShareWs] = useState<WorksheetItem | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [sharing, setSharing] = useState(false);
  const [shareSuccess, setShareSuccess] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter((p) => p.name.toLowerCase().includes(q));
  }, [patients, search]);

  const openShare = useCallback((ws: WorksheetItem) => {
    setShareWs(ws);
    setSearch("");
    setSelected(new Set());
    setShareSuccess(false);
  }, []);

  const closeShare = useCallback(() => {
    setShareWs(null);
    setShareSuccess(false);
  }, []);

  const togglePatient = useCallback((id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleShare = useCallback(async () => {
    if (!shareWs || selected.size === 0) return;
    setSharing(true);
    try {
      await apiRequest("POST", `/api/expert/worksheets/${shareWs.id}/share`, {
        privatePatientIds: Array.from(selected),
      });
      setShareSuccess(true);
      qc.invalidateQueries({ queryKey: ["/api/patient/worksheets"] });
    } catch (e: any) {
      Alert.alert("Error", e?.message ?? "Could not share worksheet. Please try again.");
    } finally {
      setSharing(false);
    }
  }, [shareWs, selected, qc]);

  const handleView = useCallback((ws: WorksheetItem) => {
    setViewingWs(ws);
  }, []);

  return (
    <>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.pageHeader, { paddingTop: Platform.OS === "web" ? 79 : insets.top + 12 }]}>
          <Text style={styles.pageTitle}>Tools</Text>
        </View>

        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleRow}>
            <View style={styles.sectionIconWrap}>
              <Ionicons name="layers-outline" size={16} color={Colors.primary} />
            </View>
            <Text style={styles.sectionTitle}>Worksheets</Text>
          </View>
          <Text style={styles.sectionDesc}>
            Therapeutic worksheets to assign or share with patients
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
                <View key={ws.id} style={styles.card}>
                  <View style={styles.cardTop}>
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
                  </View>
                  <View style={styles.cardActions}>
                    <TouchableOpacity
                      style={styles.actionBtnOutline}
                      activeOpacity={0.75}
                      onPress={() => handleView(ws)}
                    >
                      <Ionicons name="eye-outline" size={15} color={Colors.primary} />
                      <Text style={styles.actionBtnOutlineText}>View</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.actionBtnFill}
                      activeOpacity={0.75}
                      onPress={() => openShare(ws)}
                    >
                      <Ionicons name="share-social-outline" size={15} color="#fff" />
                      <Text style={styles.actionBtnFillText}>Share</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* ── Inline document viewer ── */}
      <Modal
        visible={!!viewingWs}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setViewingWs(null)}
      >
        <View style={{ flex: 1, backgroundColor: "#111" }}>
          {/* Header */}
          <View style={[styles.viewerHeader, { paddingTop: insets.top || 20 }]}>
            <TouchableOpacity
              style={styles.viewerBack}
              onPress={() => setViewingWs(null)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="arrow-back" size={22} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.viewerTitle} numberOfLines={1}>
              {viewingWs?.title ?? "Document"}
            </Text>
            <View style={{ width: 40 }} />
          </View>

          {/* Content */}
          {viewingWs && (
            <ViewerContent ws={viewingWs} />
          )}
        </View>
      </Modal>

      {/* Share modal */}
      <Modal
        visible={!!shareWs}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeShare}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={[styles.modalContainer, { paddingTop: insets.top || 20 }]}>
            {/* Modal header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Share Worksheet</Text>
                {shareWs && (
                  <Text style={styles.modalSubtitle} numberOfLines={1}>{shareWs.title}</Text>
                )}
              </View>
              <TouchableOpacity onPress={closeShare} style={styles.modalClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={22} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>

            {shareSuccess ? (
              <View style={styles.successWrap}>
                <View style={styles.successCircle}>
                  <Ionicons name="checkmark" size={36} color="#fff" />
                </View>
                <Text style={styles.successTitle}>Shared successfully!</Text>
                <Text style={styles.successSub}>
                  The worksheet has been shared with {selected.size} patient{selected.size !== 1 ? "s" : ""}.
                  {"\n"}They'll see it in their Tools tab.
                </Text>
                <TouchableOpacity style={styles.successDoneBtn} onPress={closeShare}>
                  <Text style={styles.actionBtnFillText}>Done</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                {/* Search */}
                <View style={styles.searchWrap}>
                  <Ionicons name="search-outline" size={17} color={Colors.textLight} style={{ marginRight: 8 }} />
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Search patients…"
                    placeholderTextColor={Colors.textLight}
                    value={search}
                    onChangeText={setSearch}
                    returnKeyType="search"
                  />
                  {search.length > 0 && (
                    <TouchableOpacity onPress={() => setSearch("")} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Ionicons name="close-circle" size={17} color={Colors.textLight} />
                    </TouchableOpacity>
                  )}
                </View>

                {patients.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <Ionicons name="people-outline" size={36} color="#ccc" />
                    <Text style={styles.emptyText}>No patients yet</Text>
                    <Text style={styles.emptySub}>Add patients to share worksheets with them</Text>
                  </View>
                ) : (
                  <FlatList
                    data={filtered}
                    keyExtractor={(p) => String(p.id)}
                    contentContainerStyle={{ paddingBottom: 16 }}
                    style={{ flex: 1 }}
                    keyboardShouldPersistTaps="handled"
                    renderItem={({ item: p }) => {
                      const isSelected = selected.has(p.id);
                      const hasApp = !!p.linkedUserId;
                      return (
                        <TouchableOpacity
                          style={[styles.patientRow, isSelected && styles.patientRowSelected]}
                          activeOpacity={0.7}
                          onPress={() => togglePatient(p.id)}
                        >
                          <View style={[styles.avatar, isSelected && styles.avatarSelected]}>
                            <Text style={[styles.avatarText, isSelected && { color: "#fff" }]}>
                              {initials(p.name)}
                            </Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.patientName}>{p.name}</Text>
                            {!hasApp && (
                              <Text style={styles.noAppBadge}>No app account</Text>
                            )}
                          </View>
                          <View style={[styles.checkbox, isSelected && styles.checkboxSelected]}>
                            {isSelected && <Ionicons name="checkmark" size={14} color="#fff" />}
                          </View>
                        </TouchableOpacity>
                      );
                    }}
                    ListEmptyComponent={
                      <View style={{ alignItems: "center", paddingTop: 32 }}>
                        <Text style={styles.emptyText}>No patients match "{search}"</Text>
                      </View>
                    }
                  />
                )}

                {/* Bottom action */}
                <View style={[styles.modalFooter, { paddingBottom: insets.bottom + 16 }]}>
                  {selected.size > 0 && (
                    <Text style={styles.selCount}>{selected.size} patient{selected.size !== 1 ? "s" : ""} selected</Text>
                  )}
                  <TouchableOpacity
                    style={[styles.shareSubmitBtn, (selected.size === 0 || sharing) && styles.shareSubmitBtnDisabled]}
                    activeOpacity={0.8}
                    onPress={handleShare}
                    disabled={selected.size === 0 || sharing}
                  >
                    {sharing ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <>
                        <Ionicons name="share-social-outline" size={18} color="#fff" />
                        <Text style={styles.shareSubmitBtnText}>
                          {selected.size === 0 ? "Select patients" : `Share with ${selected.size} patient${selected.size !== 1 ? "s" : ""}`}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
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
  emptySub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", paddingHorizontal: 24 },

  list: { gap: 12 },
  card: {
    backgroundColor: "#fff", borderRadius: 16, padding: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
    gap: 14,
  },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: 14 },
  iconWrap: {
    width: 46, height: 46, borderRadius: 12,
    alignItems: "center", justifyContent: "center", flexShrink: 0,
  },
  cardBody: { flex: 1, gap: 3 },
  cardTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  cardDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 17 },
  cardMeta: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight },

  cardActions: { flexDirection: "row", gap: 10 },
  actionBtnOutline: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 6, paddingVertical: 10, borderRadius: 10,
    borderWidth: 1.5, borderColor: Colors.primary,
  },
  actionBtnOutlineText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  actionBtnFill: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 6, paddingVertical: 10, borderRadius: 10,
    backgroundColor: Colors.primary,
  },
  actionBtnFillText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Modal
  modalContainer: { flex: 1, backgroundColor: "#fff" },
  modalHeader: {
    flexDirection: "row", alignItems: "flex-start",
    paddingHorizontal: 20, paddingVertical: 16,
    borderBottomWidth: 1, borderBottomColor: "#f0f0f0",
  },
  modalTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  modalSubtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  modalClose: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: "#f5f5f5", alignItems: "center", justifyContent: "center", marginLeft: 12,
  },

  searchWrap: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: "#F5F5F5", borderRadius: 12,
    marginHorizontal: 16, marginVertical: 12, paddingHorizontal: 14, paddingVertical: 10,
  },
  searchInput: {
    flex: 1, fontSize: 15, fontFamily: "Inter_400Regular",
    color: Colors.textPrimary,
  },

  patientRow: {
    flexDirection: "row", alignItems: "center", gap: 14,
    marginHorizontal: 16, paddingVertical: 12, paddingHorizontal: 14,
    borderRadius: 12, marginBottom: 6,
    backgroundColor: "#FAFAFA",
  },
  patientRowSelected: { backgroundColor: Colors.primary + "10" },
  avatar: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: "#EEE", alignItems: "center", justifyContent: "center",
  },
  avatarSelected: { backgroundColor: Colors.primary },
  avatarText: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textSecondary },
  patientName: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  noAppBadge: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 },
  checkbox: {
    width: 22, height: 22, borderRadius: 6,
    borderWidth: 2, borderColor: "#DDD",
    alignItems: "center", justifyContent: "center",
  },
  checkboxSelected: { backgroundColor: Colors.primary, borderColor: Colors.primary },

  modalFooter: {
    paddingHorizontal: 16, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: "#f0f0f0",
    gap: 10,
  },
  selCount: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, textAlign: "center" },
  shareSubmitBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 8, backgroundColor: Colors.primary,
    paddingVertical: 14, borderRadius: 14,
  },
  shareSubmitBtnDisabled: { backgroundColor: "#CCC" },
  shareSubmitBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },

  successWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 16 },
  successCircle: {
    width: 72, height: 72, borderRadius: 36,
    backgroundColor: "#4CAF50", alignItems: "center", justifyContent: "center",
    marginBottom: 8,
  },
  successTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  successSub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22 },
  successDoneBtn: {
    alignSelf: "stretch", alignItems: "center", justifyContent: "center",
    paddingVertical: 14, borderRadius: 12, backgroundColor: Colors.primary, marginTop: 8,
  },

  // Viewer
  viewerHeader: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 12, paddingBottom: 12,
    backgroundColor: "#1a1a1a",
  },
  viewerBack: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: "center", justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  viewerTitle: {
    flex: 1, textAlign: "center",
    fontSize: 16, fontFamily: "Inter_600SemiBold", color: "#fff",
    marginHorizontal: 8,
  },
});
