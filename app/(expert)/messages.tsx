import React, { useEffect, useRef } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  Platform, ActivityIndicator, Image,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatDistanceToNow } from "date-fns";
import { io, Socket } from "socket.io-client";
import Colors from "@/constants/colors";
import { apiRequest, getApiUrl, queryClient } from "@/lib/query-client";
import { getAuthToken } from "@/lib/auth-token";
import { useAuth } from "@/contexts/AuthContext";

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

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

export default function ExpertMessagesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { expert } = useAuth();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const socketRef = useRef<Socket | null>(null);

  const { data: conversations = [], isLoading, refetch } = useQuery<ConvItem[]>({
    queryKey: ["/api/expert/dm/conversations"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/expert/dm/conversations");
      return res.json();
    },
    refetchInterval: 15_000,
  });

  // Real-time: listen for server-pushed unread_count events so the badge
  // updates instantly when a patient sends a message, without waiting for
  // the 15-second polling interval.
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

    return (
      <TouchableOpacity style={styles.convItem} onPress={() => openChat(item)} activeOpacity={0.75}>
        <View style={styles.avatar}>
          {item.patient.profileImage ? (
            <Image source={{ uri: resolveUrl(item.patient.profileImage) ?? "" }} style={styles.avatarImg} />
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
              <Text style={styles.emptySubtitle}>When patients message you, they'll appear here.</Text>
            </View>
          }
        />
      )}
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
  },
  topBarTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  convItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#F5F0ED",
  },
  avatar: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: Colors.primary + "18",
    alignItems: "center", justifyContent: "center",
  },
  avatarImg: { width: 48, height: 48, borderRadius: 24 },
  convContent: { flex: 1 },
  convHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  convName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  convTime: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginLeft: 8 },
  convPreviewRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  convPreview: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  convPreviewBold: { fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  badge: {
    backgroundColor: Colors.primary,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
    marginLeft: 8,
  },
  badgeText: { fontSize: 11, fontFamily: "Inter_700Bold", color: "#fff" },
  emptyContainer: { flex: 1 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 12 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  emptySubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
});
