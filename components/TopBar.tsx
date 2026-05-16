import React from "react";
import { View, Text, Image, StyleSheet, TouchableOpacity, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import Colors from "@/constants/colors";
import { usePrescriptionBadge } from "@/hooks/usePrescriptionBadge";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";

const logoImage = require("@/assets/logo.png");

interface TopBarProps {
  title?: string;
  showBack?: boolean;
  onBack?: () => void;
  rightElement?: React.ReactNode;
}

export default function TopBar({ title, showBack, onBack, rightElement }: TopBarProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const topInset = Platform.OS === "web" ? 0 : insets.top;
  const unreadRxCount = usePrescriptionBadge();

  const { data: dmData } = useQuery<{ unread: number }>({
    queryKey: ["/api/dm/unread"],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", "/api/dm/conversations", undefined, DEFAULT_TIMEOUT_MS, signal);
      const list: any[] = await res.json();
      const unread = list.reduce((sum: number, c: any) => sum + (c.unreadCount ?? 0), 0);
      return { unread };
    },
    refetchInterval: 20_000,
  });
  const unreadDmCount = dmData?.unread ?? 0;

  return (
    <View style={[styles.wrapper, { paddingTop: topInset }]}>
      <View style={styles.topBar}>
        <View style={styles.topBarLeft}>
          {showBack ? (
            <TouchableOpacity style={styles.backBtn} onPress={onBack || (() => router.back())}>
              <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
            </TouchableOpacity>
          ) : (
            <Image source={logoImage} style={styles.logoImage} resizeMode="contain" />
          )}
          <Text style={styles.logoText}>{title || "Imperfectly"}</Text>
        </View>
        <View style={styles.topBarRight}>
          {rightElement}
          {/* Chat button */}
          <TouchableOpacity
            style={styles.notifBtn}
            onPress={() => router.push("/(tabs)/messages" as any)}
          >
            <Ionicons name="chatbubbles-outline" size={22} color={Colors.primary} />
            {unreadDmCount > 0 && (
              <View style={styles.notifBadge}>
                <Text style={styles.notifBadgeText}>
                  {unreadDmCount > 99 ? "99+" : unreadDmCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>
          {/* Prescription / notification bell */}
          <TouchableOpacity style={styles.notifBtn} onPress={() => router.push("/(tabs)/prescriptions" as any)}>
            <Ionicons name="notifications-outline" size={22} color={Colors.primary} />
            {unreadRxCount > 0 && (
              <View style={styles.notifBadge}>
                <Text style={styles.notifBadgeText}>
                  {unreadRxCount > 99 ? "99+" : unreadRxCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={styles.avatarBtn} onPress={() => router.push("/(tabs)/profile")}>
            <Ionicons name="person" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>
      <View style={styles.divider} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { backgroundColor: "#FBF7F4" },
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 12 },
  topBarLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  backBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  logoImage: { width: 40, height: 40, borderRadius: 8 },
  logoText: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  topBarRight: { flexDirection: "row", alignItems: "center", gap: 12 },
  notifBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  notifBadge: {
    position: "absolute", top: 5, right: 5,
    minWidth: 16, height: 16, borderRadius: 8,
    backgroundColor: "#E53935",
    alignItems: "center", justifyContent: "center",
    paddingHorizontal: 3,
    borderWidth: 1.5, borderColor: "#FBF7F4",
  },
  notifBadgeText: { fontSize: 9, fontFamily: "Inter_700Bold", color: "#fff", lineHeight: 12 },
  avatarBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  divider: { height: 1, backgroundColor: Colors.border, marginHorizontal: 20 },
});
