import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import Colors from "@/constants/colors";

interface TopBarProps {
  title?: string;
  showBack?: boolean;
  onBack?: () => void;
}

export default function TopBar({ title, showBack, onBack }: TopBarProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  return (
    <View style={[styles.wrapper, { paddingTop: topInset }]}>
      <View style={styles.topBar}>
        <View style={styles.topBarLeft}>
          {showBack ? (
            <TouchableOpacity style={styles.backBtn} onPress={onBack || (() => router.back())}>
              <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
            </TouchableOpacity>
          ) : (
            <View style={styles.logoIcon}>
              <Ionicons name="leaf" size={20} color="#fff" />
            </View>
          )}
          <Text style={styles.logoText}>Imperfectly</Text>
        </View>
        <View style={styles.topBarRight}>
          <TouchableOpacity style={styles.notifBtn}>
            <Ionicons name="notifications-outline" size={22} color={Colors.primary} />
            <View style={styles.notifDot} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.avatarBtn} onPress={() => router.push("/(tabs)/profile")}>
            <Ionicons name="person" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>
      {title ? (
        <View style={styles.titleRow}>
          <Text style={styles.pageTitle}>{title}</Text>
        </View>
      ) : null}
      <View style={styles.divider} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { backgroundColor: "#FBF7F4" },
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 12 },
  topBarLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  backBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  logoIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  logoText: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  topBarRight: { flexDirection: "row", alignItems: "center", gap: 12 },
  notifBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  notifDot: { position: "absolute", top: 8, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: "#E53935" },
  avatarBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  titleRow: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 10 },
  pageTitle: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  divider: { height: 1, backgroundColor: Colors.border, marginHorizontal: 20 },
});
