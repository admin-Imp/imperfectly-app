import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  Platform, ActivityIndicator, Image, Modal, Pressable,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatDistanceToNow } from "date-fns";
import { io, Socket } from "socket.io-client";
import Colors from "@/constants/colors";
import { apiRequest, getApiUrl, queryClient } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";
import { getAuthToken } from "@/lib/auth-token";
import { useAuth } from "@/contexts/AuthContext";
import { MediaImage } from "@/components/MediaImage";
import { resolveMediaUrl } from "@/lib/media";


type ConvItem = {
  id: number;
  patientUserId: string;
  doctorId: number;
  lastMessageAt: string;
  patient: { id: string; fullName: string; profileImage: string | null };
  lastMessage: {
    id: number;
    content: string | null;
    fileUrl: string | null;
    senderRole: string;
    createdAt: string;
  } | null;
  unreadCount: number;
};

type PatientRow = {
  id: number;
  name: string;
  linkedUserId?: string | null;
  profileImage?: string | null;
};

export default function ExpertMessagesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { expert } = useAuth();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const socketRef = useRef<Socket | null>(null);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const { data: conversations = [], isLoading, refetch } = useQuery<ConvItem[]>({
    queryKey: ["/api/expert/dm/conversations"],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", "/api/expert/dm/conversations", undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    refetchInterval: 15_000,
  });

  useFocusEffect(useCallback(() => {
    queryClient.setQueryData(["/api/expert/dm/unread"], { unread: 0 });
    refetch();
  }, [refetch]));

  const { data: privatePatients = [] } = useQuery<any[]>({
    queryKey: ["/api/expert/private-patients"],
    enabled: pickerVisible,
  });

  const { data: referredPatients = [] } = useQuery<any[]>({
    queryKey: ["/api/expert/referred-patients"],
    enabled: pickerVisible,
  });

  const allPatients: PatientRow[] = React.useMemo(() => {
    const seen = new Set<string>();
    const rows: PatientRow[] = [];
    for (const p of [...privatePatients, ...referredPatients]) {
      const uid = p.linkedUserId ?? p.patientUserId ?? null;
      if (!uid) continue;
      if (seen.has(uid)) continue;
      seen.add(uid);
      rows.push({
        id: p.id,
        name: p.name ?? p.fullName ?? "Patient",
        linkedUserId: uid,
        profileImage: p.profileImage ?? p.photoUrl ?? null,
      });
    }
    return rows;
  }, [privatePatients, referredPatients]);

  const startMutation = useMutation({
    mutationFn: async (patientUserId: string) => {
      const res = await apiRequest("POST", "/api/dm/conversations/start", { patientUserId });
      return res.json() as Promise<{ id: number }>;
    },
    onSuccess: (conv, patientUserId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/expert/dm/conversations"] });
      setProcessingId(null);
      setPickerVisible(false);
      const patient = allPatients.find(p => p.linkedUserId === patientUserId);
      router.push({ pathname: "/dm/[id]", params: { id: String(conv.id), name: patient?.name ?? "Patient" } });
    },
    onError: () => setProcessingId(null),
  });

  useEffect(() => {
    const token = getAuthToken();
    if (!token) return;
    const baseUrl = getApiUrl().replace(/\/$/, "");
    const socket = io(baseUrl, {
      auth: { token },
      path: "/socket.io",
      transports: ["websocket"],
    });
    socketRef.current = socket;
    socket.on("unread_count", () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expert/dm/conversations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/expert/dm/unread"] });
    });
    socket.on("new_message", () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expert/dm/conversations"] });
    });
    return () => { socket.disconnect(); socketRef.current = null; };
  }, []);

  const openChat = (conv: ConvItem) => {
    router.push({ pathname: "/dm/[id]", params: { id: String(conv.id), name: conv.patient.fullName } });
  };

  const renderItem = ({ item }: { item: ConvItem }) => {
    const lastText = item.lastMessage?.content
      ? item.lastMessage.content
      : item.lastMessage?.fileUrl
        ? "📎 Attachment"
        : "No messages yet";
    const timeAgo = item.lastMessageAt
      ? formatDistanceToNow(new Date(item.lastMessageAt), { addSuffix: true })
      : "";

    const patientInitials = (item.patient.fullName || "P")
      .split(" ").filter(Boolean).slice(0, 2).map((p: string) => p[0]).join("").toUpperCase();

    return (
      <TouchableOpacity style={styles.convItem} onPress={() => openChat(item)} activeOpacity={0.75}>
        <View style={styles.avatar}>
          {item.patient.profileImage ? (
            <MediaImage
              source={{ uri: resolveMediaUrl(item.patient.profileImage) ?? "" }}
              style={styles.avatarImg}
              fallbackElement={
                <View style={styles.avatar}>
                  <Text style={styles.avatarInitials}>{patientInitials}</Text>
                </View>
              }
            />
          ) : (
            <Ionicons name="person" size={22} color={Colors.primary} />
          )}
        </View>
        <View style={styles.convContent}>
          <View style={styles.convHeader}>
            <Text style={styles.convName} numberOfLines={1}>{item.patient.fullName}</Text>
            <Text style={styles.convTime}>{timeAgo}</Text>
          </View>
          <View style={styles.convPreviewRow}>
            <Text style={[styles.convPreview, item.unreadCount > 0 && styles.convPreviewBold]} numberOfLines={1}>
              {lastText}
            </Text>
            {item.unreadCount > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{item.unreadCount > 99 ? "99+" : item.unreadCount}</Text>
              </View>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: (Platform.OS === "web" ? webTopInset : insets.top) + 12 }]}>
        <Text style={styles.topBarTitle}>Messages</Text>
        <TouchableOpacity style={styles.composeBtn} onPress={() => setPickerVisible(true)}>
          <Ionicons name="create-outline" size={22} color={Colors.primary} />
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={Colors.primary} />
        </View>
      ) : (
        <FlatList
          data={conversations}
          keyExtractor={c => String(c.id)}
          renderItem={renderItem}
          onRefresh={refetch}
          refreshing={isLoading}
          contentContainerStyle={conversations.length === 0 ? styles.emptyContainer : undefined}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Ionicons name="chatbubbles-outline" size={56} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No conversations yet</Text>
              <Text style={styles.emptySubtitle}>Tap the compose icon to message one of your patients.</Text>
              <TouchableOpacity style={styles.startBtn} onPress={() => setPickerVisible(true)}>
                <Ionicons name="add" size={18} color="#fff" />
                <Text style={styles.startBtnText}>New Conversation</Text>
              </TouchableOpacity>
            </View>
          }
        />
      )}

      {/* Patient picker modal */}
      <Modal visible={pickerVisible} animationType="slide" transparent onRequestClose={() => setPickerVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setPickerVisible(false)}>
          <Pressable style={styles.sheet} onPress={e => e.stopPropagation()}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Start a Conversation</Text>
            <Text style={styles.sheetSub}>Select a patient to message</Text>
            {pickerVisible && privatePatients.length === 0 && referredPatients.length === 0 ? (
              <View style={styles.pickerEmpty}>
                <ActivityIndicator color={Colors.primary} />
              </View>
            ) : allPatients.length === 0 ? (
              <View style={styles.pickerEmpty}>
                <Ionicons name="people-outline" size={40} color={Colors.textLight} />
                <Text style={[styles.sheetSub, { textAlign: "center", marginTop: 8 }]}>
                  No patients with app access yet.{"\n"}Add a patient with a linked account first.
                </Text>
              </View>
            ) : (
              <FlatList
                data={allPatients}
                keyExtractor={p => String(p.id)}
                style={{ maxHeight: 400 }}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.pickerRow}
                    onPress={() => {
                      if (!item.linkedUserId || processingId) return;
                      setProcessingId(item.linkedUserId);
                      startMutation.mutate(item.linkedUserId);
                    }}
                    disabled={!item.linkedUserId || !!processingId}
                    activeOpacity={0.75}
                  >
                    <View style={styles.pickerAvatar}>
                      {item.profileImage ? (
                        <MediaImage
                          source={{ uri: resolveMediaUrl(item.profileImage) ?? "" }}
                          style={styles.pickerAvatarImg}
                          fallbackElement={
                            <View style={styles.pickerAvatar}>
                              <Text style={styles.pickerAvatarInitials}>
                                {(item.name || "P").split(" ").filter(Boolean).slice(0, 2).map((p: string) => p[0]).join("").toUpperCase()}
                              </Text>
                            </View>
                          }
                        />
                      ) : (
                        <Ionicons name="person" size={20} color={Colors.primary} />
                      )}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pickerName}>{item.name}</Text>
                      {!item.linkedUserId && (
                        <Text style={[styles.pickerType, { color: Colors.textLight }]}>No app account</Text>
                      )}
                    </View>
                    {processingId === item.linkedUserId ? (
                      <ActivityIndicator size="small" color={Colors.primary} />
                    ) : (
                      <Ionicons name="chevron-forward" size={18} color={Colors.textLight} />
                    )}
                  </TouchableOpacity>
                )}
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  topBar: {
    backgroundColor: "#fff",
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderLight,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topBarTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  composeBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  convItem: {
    flexDirection: "row", alignItems: "center", backgroundColor: "#fff",
    paddingHorizontal: 16, paddingVertical: 14, gap: 12,
    borderBottomWidth: 1, borderBottomColor: "#F5F0ED",
  },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: Colors.primary + "18", alignItems: "center", justifyContent: "center" },
  avatarImg: { width: 48, height: 48, borderRadius: 24 },
  avatarInitials: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.primary },
  convContent: { flex: 1 },
  convHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  convName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  convTime: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginLeft: 8 },
  convPreviewRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  convPreview: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  convPreviewBold: { fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  badge: { backgroundColor: Colors.primary, borderRadius: 10, minWidth: 20, height: 20, alignItems: "center", justifyContent: "center", paddingHorizontal: 5, marginLeft: 8 },
  badgeText: { fontSize: 11, fontFamily: "Inter_700Bold", color: "#fff" },
  emptyContainer: { flex: 1 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 16 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  emptySubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  startBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 24, marginTop: 4 },
  startBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingBottom: Platform.OS === "ios" ? 36 : 24, paddingTop: 12 },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: Colors.borderLight, alignSelf: "center", marginBottom: 16 },
  sheetTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 4 },
  sheetSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 16 },
  pickerEmpty: { paddingVertical: 40, alignItems: "center", gap: 8 },
  pickerRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: "#F5F0ED", gap: 12 },
  pickerAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: Colors.primary + "18", alignItems: "center", justifyContent: "center" },
  pickerAvatarImg: { width: 44, height: 44, borderRadius: 22 },
  pickerAvatarInitials: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.primary },
  pickerName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  pickerType: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
});
