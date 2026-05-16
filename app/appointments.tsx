import React, { useMemo } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseISO, isToday, isTomorrow, format, isAfter, startOfDay } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";
import { expertDisplayLabel } from "@/lib/expert";

function formatApptDate(iso: string): string {
  try {
    const d = parseISO(iso);
    if (isToday(d)) return "Today";
    if (isTomorrow(d)) return "Tomorrow";
    return format(d, "EEE, MMM d");
  } catch { return iso; }
}

function modeIcon(mode: string): keyof typeof Ionicons.glyphMap {
  if (mode?.includes("Video")) return "videocam-outline";
  if (mode?.includes("Audio")) return "call-outline";
  if (mode?.includes("Chat")) return "chatbubble-outline";
  if (mode?.includes("Home")) return "home-outline";
  return "medical-outline";
}

function statusColor(status: string): string {
  switch (status) {
    case "Confirmed": return "#22C55E";
    case "Completed": return "#3B82F6";
    case "Cancelled": return "#EF4444";
    case "Pending": return "#F59E0B";
    default: return Colors.textSecondary;
  }
}

export default function AppointmentsScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data: doctors = [] } = useQuery<any[]>({ queryKey: ["/api/doctors"] });

  const { data: appointments = [], isLoading, refetch } = useQuery<any[]>({
    queryKey: ["/api/appointments/user", user?.id],
    enabled: !!user?.id,
    queryFn: async ({ signal }) => {
      if (!user?.id) return [];
      const res = await apiRequestWithTimeout("GET", `/api/appointments/user/${user.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
  });

  const doctorById = useMemo(() => {
    const map = new Map<number, any>();
    (doctors ?? []).forEach((d: any) => map.set(d.id, d));
    return map;
  }, [doctors]);

  const today = startOfDay(new Date());

  const upcoming = useMemo(() =>
    (appointments ?? [])
      .filter((a: any) => {
        if (!a?.appointmentDate || a.status === "Cancelled") return false;
        try { const d = parseISO(a.appointmentDate); return isAfter(d, today) || isToday(d); }
        catch { return false; }
      })
      .sort((a: any, b: any) => a.appointmentDate.localeCompare(b.appointmentDate)),
  [appointments]);

  const past = useMemo(() =>
    (appointments ?? [])
      .filter((a: any) => {
        if (!a?.appointmentDate) return false;
        if (a.status === "Cancelled") return true;
        try { const d = parseISO(a.appointmentDate); return !isAfter(d, today) && !isToday(d); }
        catch { return false; }
      })
      .sort((a: any, b: any) => b.appointmentDate.localeCompare(a.appointmentDate)),
  [appointments]);

  const renderAppt = (a: any) => {
    const doc = doctorById.get(a.doctorId);
    const label = a.doctorId && doc
      ? expertDisplayLabel(doc)
      : a.doctorDisplayCode ?? a.subcategoryName ?? a.serviceName ?? a.packageName ?? "Appointment";
    const sub = a.doctorId && doc?.expertType
      ? doc.expertType
      : a.subcategoryId ? "Expert to be assigned"
      : a.serviceId ? "Expert to be assigned"
      : a.packageId ? "Expert to be assigned"
      : "";

    return (
      <View key={a.id} style={styles.card}>
        <View style={styles.cardTop}>
          <View style={styles.dateBox}>
            <Text style={styles.dateLabel}>{formatApptDate(a.appointmentDate)}</Text>
            <Text style={styles.timeLabel}>{a.appointmentTime}</Text>
          </View>
          <View style={styles.dividerV} />
          <View style={styles.info}>
            <Text style={styles.doctorName} numberOfLines={1}>{label}</Text>
            {sub ? <Text style={styles.expertType} numberOfLines={1}>{sub}</Text> : null}
            <View style={styles.modeRow}>
              <Ionicons name={modeIcon(a.mode)} size={13} color={Colors.textSecondary} />
              <Text style={styles.modeText}>{a.mode ?? "Online"}</Text>
            </View>
          </View>
          <View style={[styles.statusBadge, { backgroundColor: statusColor(a.status) + "18" }]}>
            <Text style={[styles.statusText, { color: statusColor(a.status) }]}>{a.status ?? "Pending"}</Text>
          </View>
        </View>
      </View>
    );
  };

  const sections: { title: string; data: any[] }[] = [];
  if (upcoming.length > 0) sections.push({ title: "Upcoming", data: upcoming });
  if (past.length > 0) sections.push({ title: "Past", data: past });

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()} activeOpacity={0.75}>
          <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Appointments</Text>
        <View style={{ width: 40 }} />
      </View>
      <View style={styles.headerDivider} />

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={Colors.primary} />
        </View>
      ) : appointments.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="calendar-outline" size={56} color={Colors.textLight} />
          <Text style={styles.emptyTitle}>No appointments yet</Text>
          <Text style={styles.emptySubtitle}>Book a session with a mental health expert to get started.</Text>
          <TouchableOpacity style={styles.bookBtn} onPress={() => router.push("/(tabs)/experts" as any)} activeOpacity={0.85}>
            <Text style={styles.bookBtnText}>Browse Experts</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={sections}
          keyExtractor={s => s.title}
          onRefresh={refetch}
          refreshing={isLoading}
          contentContainerStyle={styles.list}
          renderItem={({ item: section }) => (
            <View>
              <Text style={styles.sectionLabel}>{section.title}</Text>
              {section.data.map(a => renderAppt(a))}
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 14, backgroundColor: "#FBF7F4" },
  headerTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  headerDivider: { height: 1, backgroundColor: Colors.border, marginHorizontal: 20, marginBottom: 8 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  list: { padding: 20, paddingTop: 8 },
  sectionLabel: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 10, marginTop: 8 },
  card: {
    backgroundColor: "#fff", borderRadius: 16, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
  },
  cardTop: { flexDirection: "row", alignItems: "center", padding: 14, gap: 12 },
  dateBox: { width: 86, alignItems: "center" },
  dateLabel: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary },
  timeLabel: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 3 },
  dividerV: { width: 1, height: 48, backgroundColor: "#F0EBE6" },
  info: { flex: 1 },
  doctorName: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 2 },
  expertType: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 4 },
  modeRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  modeText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  statusText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 16 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  emptySubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  bookBtn: { backgroundColor: Colors.primary, paddingVertical: 12, paddingHorizontal: 28, borderRadius: 24, marginTop: 4 },
  bookBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
