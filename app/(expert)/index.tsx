import React, { useMemo, useCallback } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { parseISO, isToday, isTomorrow, isAfter, isBefore, startOfDay, format } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";
import { expertDisplayLabel } from "@/lib/expert";
import { MediaImage } from "@/components/MediaImage";
import { resolveMediaUrl } from "@/lib/media";

export default function ExpertDashboard() {
  const { expert } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  const { data: unreadData, refetch: refetchUnread } = useQuery<{ unread: number }>({
    queryKey: ["/api/expert/dm/unread"],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", "/api/expert/dm/unread", undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    refetchInterval: 30_000,
  });
  const unreadCount = unreadData?.unread ?? 0;

  useFocusEffect(useCallback(() => {
    refetchUnread();
  }, [refetchUnread]));

  const { data: appointments = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/expert/appointments"],
    enabled: !!expert,
  });

  const stats = useMemo(() => {
    const today = startOfDay(new Date());
    const todayList = appointments.filter(a => {
      try { return isToday(parseISO(a.appointmentDate)); } catch { return false; }
    });
    const upcoming = appointments.filter(a => {
      try {
        const d = parseISO(a.appointmentDate);
        return (isAfter(d, today) || isToday(d)) && a.status !== "Cancelled" && a.status !== "Completed";
      } catch { return false; }
    });
    const completed = appointments.filter(a => a.status === "Completed");
    const uniquePatients = new Set(appointments.map(a => a.userId));
    return { todayList, upcoming, completed: completed.length, patients: uniquePatients.size };
  }, [appointments]);

  const nextThree = useMemo(() => {
    return [...stats.upcoming]
      .sort((a, b) => `${a.appointmentDate} ${a.appointmentTime}`.localeCompare(`${b.appointmentDate} ${b.appointmentTime}`))
      .slice(0, 5);
  }, [stats.upcoming]);

  const formatApptDate = (iso: string): string => {
    try {
      const d = parseISO(iso);
      if (isToday(d)) return "Today";
      if (isTomorrow(d)) return "Tomorrow";
      return format(d, "EEE, MMM d");
    } catch { return iso; }
  };

  const modeIcon = (mode: string): keyof typeof Ionicons.glyphMap => {
    if (mode?.includes("Video")) return "videocam-outline";
    if (mode?.includes("Audio")) return "call-outline";
    if (mode?.includes("Chat")) return "chatbubble-outline";
    if (mode?.includes("Home")) return "home-outline";
    return "medical-outline";
  };

  const photoUrl = resolveMediaUrl(expert?.photoUrl as any);
  const initials = (expert?.name || "Dr")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0])
    .join("")
    .toUpperCase();

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.greeting}>Hello,</Text>
            <Text style={styles.name}>{expert?.name || expertDisplayLabel(expert)}</Text>
            <Text style={styles.role}>{expert?.expertType}</Text>
          </View>
          {/* Chat icon with unread badge */}
          <TouchableOpacity
            onPress={() => router.push("/(expert)/messages" as any)}
            style={styles.chatBtn}
            activeOpacity={0.75}
          >
            <Ionicons name="chatbubbles-outline" size={24} color={Colors.textPrimary} />
            {unreadCount > 0 && (
              <View style={styles.chatBadge}>
                <Text style={styles.chatBadgeText}>{unreadCount > 9 ? "9+" : unreadCount}</Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push("/(expert)/profile" as any)}
            style={styles.avatarBtn}
            activeOpacity={0.85}
          >
            {photoUrl ? (
              <MediaImage
                source={{ uri: photoUrl }}
                style={styles.avatar}
                fallbackElement={
                  <View style={[styles.avatar, styles.avatarFallback]}>
                    <Text style={styles.avatarInitials}>{initials}</Text>
                  </View>
                }
              />
            ) : (
              <View style={[styles.avatar, styles.avatarFallback]}>
                <Text style={styles.avatarInitials}>{initials}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* Hero summary card */}
        <LinearGradient
          colors={["#FF8A50", "#FF6B2C", "#F5833A"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={styles.heroOverlay}>
            <View style={styles.heroCircle1} />
            <View style={styles.heroCircle2} />
          </View>
          <Text style={styles.heroLabel}>Today's Sessions</Text>
          <Text style={styles.heroCount}>{stats.todayList.length}</Text>
          <Text style={styles.heroSub}>
            {stats.todayList.length === 0
              ? "No appointments scheduled today. Enjoy your day!"
              : `${stats.todayList.length} session${stats.todayList.length === 1 ? "" : "s"} on your calendar`}
          </Text>
          <TouchableOpacity
            style={styles.heroBtn}
            onPress={() => router.push("/(expert)/appointments" as any)}
            activeOpacity={0.85}
          >
            <Text style={styles.heroBtnText}>View All</Text>
            <Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} />
          </TouchableOpacity>
        </LinearGradient>

        {/* Stats row */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <View style={[styles.statIcon, { backgroundColor: "#E3F2FD" }]}>
              <Ionicons name="calendar-outline" size={20} color="#1565C0" />
            </View>
            <Text style={styles.statValue}>{stats.upcoming.length}</Text>
            <Text style={styles.statLabel}>Upcoming</Text>
          </View>
          <View style={styles.statCard}>
            <View style={[styles.statIcon, { backgroundColor: "#E8F5E9" }]}>
              <Ionicons name="checkmark-done-outline" size={20} color="#2E7D32" />
            </View>
            <Text style={styles.statValue}>{stats.completed}</Text>
            <Text style={styles.statLabel}>Completed</Text>
          </View>
          <View style={styles.statCard}>
            <View style={[styles.statIcon, { backgroundColor: "#FFF0E6" }]}>
              <Ionicons name="people-outline" size={20} color={Colors.primary} />
            </View>
            <Text style={styles.statValue}>{stats.patients}</Text>
            <Text style={styles.statLabel}>Patients</Text>
          </View>
        </View>

        {/* Upcoming sessions list */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Next Up</Text>
          {stats.upcoming.length > 0 && (
            <TouchableOpacity onPress={() => router.push("/(expert)/appointments" as any)}>
              <Text style={styles.seeAll}>See All  <Ionicons name="chevron-forward" size={13} color={Colors.primary} /></Text>
            </TouchableOpacity>
          )}
        </View>

        {isLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={Colors.primary} />
          </View>
        ) : nextThree.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="calendar-outline" size={32} color={Colors.textLight} />
            <Text style={styles.emptyTitle}>No upcoming appointments</Text>
            <Text style={styles.emptySub}>You're all caught up.</Text>
          </View>
        ) : (
          <View style={styles.apptList}>
            {nextThree.map(a => (
              <TouchableOpacity
                key={a.id}
                style={styles.apptCard}
                activeOpacity={0.85}
                onPress={() => router.push("/(expert)/appointments" as any)}
              >
                <View style={styles.apptDateBox}>
                  <Text style={styles.apptDateLabel}>{formatApptDate(a.appointmentDate)}</Text>
                  <Text style={styles.apptTimeLabel}>{a.appointmentTime}</Text>
                </View>
                <View style={styles.apptDivider} />
                <View style={styles.apptInfo}>
                  <Text style={styles.apptPatient} numberOfLines={1}>
                    {a.userName ?? "Patient"}
                  </Text>
                  <View style={styles.apptModeRow}>
                    <Ionicons name={modeIcon(a.mode)} size={13} color={Colors.textSecondary} />
                    <Text style={styles.apptMode}>{a.mode}</Text>
                  </View>
                  <View style={[styles.apptStatusPill, statusStyle(a.status)]}>
                    <Text style={[styles.apptStatusText, statusTextStyle(a.status)]}>{a.status}</Text>
                  </View>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>
    </View>
  );
}

function statusStyle(status: string) {
  switch (status) {
    case "Confirmed": return { backgroundColor: "#E3F2FD" };
    case "Completed": return { backgroundColor: "#E8F5E9" };
    case "Cancelled": return { backgroundColor: "#FFEBEE" };
    default: return { backgroundColor: "#FFF8E1" };
  }
}
function statusTextStyle(status: string) {
  switch (status) {
    case "Confirmed": return { color: "#1565C0" };
    case "Completed": return { color: "#2E7D32" };
    case "Cancelled": return { color: "#C62828" };
    default: return { color: "#F57F17" };
  }
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scrollContent: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 },
  headerRow: { flexDirection: "row", alignItems: "center", marginBottom: 18 },
  greeting: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  name: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 2 },
  role: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 2 },
  chatBtn: { marginLeft: 8, padding: 6, position: "relative" },
  chatBadge: {
    position: "absolute", top: 2, right: 2,
    backgroundColor: Colors.primary,
    borderRadius: 8, minWidth: 16, height: 16,
    alignItems: "center", justifyContent: "center",
    paddingHorizontal: 3,
  },
  chatBadgeText: { fontSize: 9, fontFamily: "Inter_700Bold", color: "#fff" },
  avatarBtn: { marginLeft: 8 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: Colors.surface },
  avatarFallback: { alignItems: "center", justifyContent: "center", backgroundColor: Colors.primary },
  avatarInitials: { color: "#fff", fontFamily: "Inter_700Bold", fontSize: 18 },
  heroCard: { borderRadius: 20, padding: 22, marginBottom: 18, overflow: "hidden" },
  heroOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: 20, overflow: "hidden" },
  heroCircle1: { position: "absolute", top: -30, right: -20, width: 120, height: 120, borderRadius: 60, backgroundColor: "rgba(255,255,255,0.12)" },
  heroCircle2: { position: "absolute", bottom: -40, right: 50, width: 100, height: 100, borderRadius: 50, backgroundColor: "rgba(255,255,255,0.08)" },
  heroLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: "rgba(255,255,255,0.85)", letterSpacing: 0.5 },
  heroCount: { fontSize: 48, fontFamily: "Inter_700Bold", color: "#fff", marginTop: 4, marginBottom: 6 },
  heroSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", marginBottom: 18 },
  heroBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 10, paddingHorizontal: 20, borderRadius: 22, alignSelf: "flex-start" },
  heroBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 24 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 16, padding: 14, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  statIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", marginBottom: 8 },
  statValue: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 2 },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  sectionTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  seeAll: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  loadingBox: { padding: 24, alignItems: "center" },
  emptyBox: { backgroundColor: "#fff", borderRadius: 16, padding: 24, alignItems: "center", marginBottom: 24 },
  emptyTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 8 },
  emptySub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  apptList: { gap: 10, marginBottom: 24 },
  apptCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 16, padding: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  apptDateBox: { width: 88, alignItems: "center", justifyContent: "center" },
  apptDateLabel: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary },
  apptTimeLabel: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 3 },
  apptDivider: { width: 1, alignSelf: "stretch", backgroundColor: Colors.borderLight, marginHorizontal: 12 },
  apptInfo: { flex: 1 },
  apptPatient: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  apptModeRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 5 },
  apptMode: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  apptStatusPill: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, marginTop: 6 },
  apptStatusText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
});
