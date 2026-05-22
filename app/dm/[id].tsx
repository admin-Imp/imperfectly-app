import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert, Image,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, isToday, isYesterday } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, getApiUrl, queryClient } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";
import { getAuthToken } from "@/lib/auth-token";
import { io, Socket } from "socket.io-client";
import { MediaImage } from "@/components/MediaImage";
import { resolveMediaUrl } from "@/lib/media";

function formatMsgTime(dateStr: string) {
  const d = new Date(dateStr);
  if (isToday(d)) return format(d, "h:mm a");
  if (isYesterday(d)) return `Yesterday ${format(d, "h:mm a")}`;
  return format(d, "MMM d, h:mm a");
}


type DmMessage = {
  id: number;
  conversationId: number;
  senderRole: "patient" | "expert";
  senderId: string;
  content: string | null;
  fileUrl: string | null;
  fileName: string | null;
  fileMimeType: string | null;
  readAt: string | null;
  createdAt: string;
};

export default function DmChatScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, expert, role } = useAuth();
  const flatListRef = useRef<FlatList>(null);
  const socketRef = useRef<Socket | null>(null);

  const convId = parseInt(id, 10);
  const myRole = role === "expert" ? "expert" : "patient";

  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [text, setText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

  const { data: initialMsgs = [], isLoading } = useQuery<DmMessage[]>({
    queryKey: ["/api/dm/conversations", convId, "messages"],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", `/api/dm/conversations/${convId}/messages`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    staleTime: 0,
    refetchInterval: false,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (initialMsgs.length > 0) setMessages(initialMsgs);
  }, [initialMsgs]);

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
    socket.emit("join_conversation", convId);
    socket.on("new_message", (msg: DmMessage) => {
      setMessages(prev => {
        if (prev.find(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      if (msg.senderRole !== myRole) {
        socket.emit("mark_read", convId);
        queryClient.invalidateQueries({ queryKey: ["/api/dm/conversations"] });
        queryClient.invalidateQueries({ queryKey: ["/api/expert/dm/conversations"] });
        queryClient.invalidateQueries({ queryKey: ["/api/dm/unread"] });
      }
    });
    socket.on("messages_read", ({ role: readerRole }: { role?: string }) => {
      // Only mark MY sent messages as "seen" when the OTHER party reads them.
      // Ignore events triggered by my own read action so we don't show false receipts.
      if (readerRole && readerRole === myRole) return;
      setMessages(prev =>
        prev.map(m => m.senderRole === myRole && !m.readAt ? { ...m, readAt: new Date().toISOString() } : m)
      );
    });
    // Mark existing messages as read
    apiRequest("POST", `/api/dm/conversations/${convId}/read`).catch(() => {});
    return () => { socket.disconnect(); };
  }, [convId, myRole]);

  const handleSendText = useCallback(async () => {
    if (!text.trim()) return;
    setSending(true);
    const body = text.trim();
    setText("");
    try {
      await apiRequest("POST", `/api/dm/conversations/${convId}/messages`, {
        content: body,
      });
      // new_message will arrive via socket; no need to add it locally here
    } catch (e: any) {
      Alert.alert("Send failed", e.message);
      setText(body); // restore on error
    } finally {
      setSending(false);
    }
  }, [text, convId]);

  const handleAttach = async () => {
    const options = ["Photo Library", "Document", "Cancel"];
    if (Platform.OS === "web") {
      uploadDocument();
      return;
    }
    Alert.alert("Attach File", "Choose source", [
      { text: "Photo Library", onPress: uploadPhoto },
      { text: "Document", onPress: uploadDocument },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const uploadAndSend = async (uri: string, fileName: string, mimeType: string) => {
    setUploading(true);
    try {
      // Step 1: upload file to get a URL
      const formData = new FormData();
      if (Platform.OS === "web") {
        const res = await fetch(uri);
        const blob = await res.blob();
        formData.append("file", blob, fileName);
      } else {
        formData.append("file", { uri, name: fileName, type: mimeType } as any);
      }
      const token = getAuthToken();
      const baseUrl = getApiUrl().replace(/\/$/, "");
      const uploadRes = await fetch(`${baseUrl}/api/dm/attachment`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      if (!uploadRes.ok) throw new Error("Upload failed");
      const { fileUrl, fileName: fn, fileMimeType: mt } = await uploadRes.json();

      // Step 2: create message via REST (server broadcasts via socket)
      await apiRequest("POST", `/api/dm/conversations/${convId}/messages`, {
        fileUrl,
        fileName: fn,
        fileMimeType: mt,
      });
    } catch (e: any) {
      Alert.alert("Upload failed", e.message);
    } finally {
      setUploading(false);
    }
  };

  const uploadPhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8,
    });
    if (res.canceled || !res.assets?.length) return;
    const asset = res.assets[0];
    const fileName = asset.fileName || `photo_${Date.now()}.jpg`;
    await uploadAndSend(asset.uri, fileName, asset.mimeType || "image/jpeg");
  };

  const uploadDocument = async () => {
    if (Platform.OS === "web") {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "*/*";
      input.onchange = async (e: any) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const uri = URL.createObjectURL(file);
        await uploadAndSend(uri, file.name, file.type);
      };
      input.click();
      return;
    }
    const res = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
    if (res.canceled || !res.assets?.length) return;
    const asset = res.assets[0];
    await uploadAndSend(asset.uri, asset.name, asset.mimeType || "application/octet-stream");
  };

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const renderMessage = ({ item }: { item: DmMessage }) => {
    const isMe = item.senderRole === myRole;
    const isImage = item.fileMimeType?.startsWith("image/");
    return (
      <View style={[styles.msgRow, isMe ? styles.msgRowRight : styles.msgRowLeft]}>
        <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleOther]}>
          {item.content ? (
            <Text style={[styles.bubbleText, isMe ? styles.bubbleTextMe : styles.bubbleTextOther]}>
              {item.content}
            </Text>
          ) : null}
          {item.fileUrl && isImage ? (
            <MediaImage source={{ uri: resolveMediaUrl(item.fileUrl) ?? "" }} style={styles.attachImage} resizeMode="cover" />
          ) : item.fileUrl ? (
            <TouchableOpacity
              style={styles.fileChip}
              onPress={() => {
                const url = resolveMediaUrl(item.fileUrl);
                if (url) {
                  if (Platform.OS === "web") window.open(url, "_blank");
                  else import("expo-linking").then(({ openURL }) => openURL(url));
                }
              }}
            >
              <Ionicons name="document-outline" size={18} color={isMe ? "#fff" : Colors.primary} />
              <Text style={[styles.fileChipText, isMe ? { color: "#fff" } : {}]} numberOfLines={1}>
                {item.fileName || "Attachment"}
              </Text>
            </TouchableOpacity>
          ) : null}
          <View style={styles.bubbleMeta}>
            <Text style={[styles.bubbleTime, isMe ? styles.bubbleTimeMe : styles.bubbleTimeOther]}>
              {formatMsgTime(item.createdAt)}
            </Text>
            {isMe && (
              <Ionicons
                name={item.readAt ? "checkmark-done" : "checkmark"}
                size={12}
                color={item.readAt ? "#93c5fd" : "rgba(255,255,255,0.6)"}
                style={{ marginLeft: 4 }}
              />
            )}
          </View>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: (Platform.OS === "web" ? webTopInset : insets.top) + 12 }]}>
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace("/(tabs)/profile")} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.topBarCenter}>
          <View style={styles.topBarAvatar}>
            <Ionicons name="person" size={18} color={Colors.primary} />
          </View>
          <Text style={styles.topBarName} numberOfLines={1}>{name || "Chat"}</Text>
        </View>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        {isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={Colors.primary} />
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={m => String(m.id)}
            renderItem={renderMessage}
            style={{ flex: 1 }}
            contentContainerStyle={styles.msgList}
            onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: false })}
            onLayout={() => flatListRef.current?.scrollToEnd({ animated: false })}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <Ionicons name="chatbubbles-outline" size={48} color={Colors.textLight} />
                <Text style={styles.emptyText}>No messages yet{"\n"}Say hello!</Text>
              </View>
            }
          />
        )}

        <View style={[styles.inputBar, { paddingBottom: (Platform.OS === "web" ? 34 : insets.bottom) + 8 }]}>
          <TouchableOpacity style={styles.attachBtn} onPress={handleAttach} disabled={uploading}>
            {uploading ? (
              <ActivityIndicator size="small" color={Colors.primary} />
            ) : (
              <Ionicons name="attach" size={22} color={Colors.textSecondary} />
            )}
          </TouchableOpacity>
          <TextInput
            style={styles.textInput}
            value={text}
            onChangeText={setText}
            placeholder="Type a message…"
            placeholderTextColor={Colors.textLight}
            multiline
            maxLength={2000}
            onSubmitEditing={Platform.OS === "web" ? handleSendText : undefined}
          />
          <TouchableOpacity
            style={[styles.sendBtn, (!text.trim() || sending) && styles.sendBtnDisabled]}
            onPress={handleSendText}
            disabled={!text.trim() || sending}
          >
            <Ionicons name="send" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F5F0ED" },
  topBar: {
    backgroundColor: "#fff",
    paddingHorizontal: 16,
    paddingBottom: 12,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderLight,
  },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  topBarCenter: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  topBarAvatar: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: Colors.primary + "18",
    alignItems: "center", justifyContent: "center",
  },
  topBarName: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  msgList: { padding: 16, gap: 8, flexGrow: 1 },
  msgRow: { flexDirection: "row", marginVertical: 2 },
  msgRowLeft: { justifyContent: "flex-start" },
  msgRowRight: { justifyContent: "flex-end" },
  bubble: {
    maxWidth: "78%",
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 1,
  },
  bubbleMe: { backgroundColor: Colors.primary, borderBottomRightRadius: 4 },
  bubbleOther: { backgroundColor: "#fff", borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: 15, fontFamily: "Inter_400Regular", lineHeight: 22 },
  bubbleTextMe: { color: "#fff" },
  bubbleTextOther: { color: Colors.textPrimary },
  bubbleMeta: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: 4 },
  bubbleTime: { fontSize: 11, fontFamily: "Inter_400Regular" },
  bubbleTimeMe: { color: "rgba(255,255,255,0.7)" },
  bubbleTimeOther: { color: Colors.textLight },
  attachImage: { width: 200, height: 150, borderRadius: 10, marginBottom: 4 },
  fileChip: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  fileChipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, flexShrink: 1 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  emptyText: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", lineHeight: 22 },
  inputBar: {
    backgroundColor: "#fff",
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
    gap: 8,
  },
  attachBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  textInput: {
    flex: 1,
    backgroundColor: "#F5F0ED",
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === "ios" ? 10 : 8,
    paddingBottom: Platform.OS === "ios" ? 10 : 8,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.textPrimary,
    maxHeight: 100,
  },
  sendBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: Colors.primary,
    alignItems: "center", justifyContent: "center",
    marginBottom: 2,
  },
  sendBtnDisabled: { opacity: 0.4 },
});
