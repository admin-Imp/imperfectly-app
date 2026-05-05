import React, { useMemo, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  Platform, ActivityIndicator, TextInput,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format, parseISO } from "date-fns";
import Colors from "@/constants/colors";

type Appointment = {
  id: number;
  userId: string;
  userName?: string;
  userPhone?: string;
  userEmail?: string;
  appointmentDate: string;
  appointmentTime: string;
  status: string;
  consultationMode?: string;
  serviceName?: string;
};

type Patient = {
  userId: string;
  name: string;
  phone?: string;
  email?: string;
  totalSessions: number;
  lastDate: string;
  lastStatus: string;
  lastMode?: string;
};

function derivePatients(appointments: Appointment[]): Patient[] {
  const map = new Map<string, Patient>();
  const sorted = [...appointments].sort((a, b) =>
    `${b.appointmentDate} ${b.appointmentTime}`.localeCompare(
      `${a.appointmentDate} ${a.appointmentTime}`
    )
  );
  for (const appt of sorted) {
    const key = appt.userId ?? appt.userName ?? "unknown";
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        userId: key,
        name: appt.userName ?? "Patient",
        phone: appt.userPhone,
        email: appt.userEmail,
        totalSessions: 1,
        lastDate: appt.appointmentDate,
        lastStatus: appt.status,
        lastMode: appt.consultationMode,
      });
    } else {
      existing.totalSessions += 1;
    }
  }
  return Array.from(map.values());
}

function formatDate(iso: string): string {
  try { return format(parseISO(iso), "MMM d, yyyy"); }
  catch { return iso; }
}

function statusColor(status: string): string {
  if (status === "Confirmed") return "#43A047";
  if (status === "Pending") return "#FB8C00";
  if (status === "Completed") return Colors.primary;
  if (status === "Cancelled") return "#E53935";
  return Colors.textSecondary;
}

function initials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0])
    .join("")
    .toUpperCase();
}

const AVATAR_COLORS = [
  "#E57373", "#64B5F6", "#81C784", "#FFB74D",
  "#BA68C8", "#4DB6AC", "#F06292", "#7986CB",
];

function avatarColor(userId: string): string {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = userId.charCodeAt(i) + ((h << 5) - h);
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

export default function ExpertPatients() {
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const [search, setSearch] = useState("");

  const { data: appointments = [], isLoading } = useQuery<Appointment[]>({
    queryKey: ["/api/expert/appointments"],
  });

  const patients = useMemo(() => derivePatients(appointments), [appointments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter(
      p =>
        p.name.toLowerCase().includes(q) ||
        (p.phone ?? "").includes(q) ||
        (p.email ?? "").toLowerCase().includes(q)
    );
  }, [patients, search]);

  const renderItem = ({ item: p }: { item: Patient }) => (
    <View style={styles.card}>
      <View style={[styles.avatar, { backgroundColor: avatarColor(p.userId) }]}>
        <Text style={styles.avatarText}>{initials(p.name)}</Text>
      </View>
      <View style={styles.cardBody}>
        <View style={styles.cardRow}>
          <Text style={styles.patientName} numberOfLines={1}>{p.name}</Text>
          <View style={[styles.statusPill, { backgroundColor: statusColor(p.lastStatus) + "22" }]}>
            <Text style={[styles.statusText, { color: statusColor(p.lastStatus) }]}>{p.lastStatus}</Text>
          </View>
        </View>
        <View style={styles.metaRow}>
          {p.phone ? (
            <View style={styles.metaItem}>
              <Ionicons name="call-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{p.phone}</Text>
            </View>
          ) : null}
          {p.lastMode ? (
            <View style={styles.metaItem}>
              <Ionicons name="videocam-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{p.lastMode}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.footerRow}>
          <View style={styles.metaItem}>
            <Ionicons name="calendar-outline" size={12} color={Colors.textSecondary} />
            <Text style={styles.metaText}>Last: {formatDate(p.lastDate)}</Text>
          </View>
          <View style={styles.sessionBadge}>
            <Text style={styles.sessionText}>
              {p.totalSessions} session{p.totalSessions !== 1 ? "s" : ""}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Patients</Text>
        <Text style={styles.subtitle}>
          {patients.length} patient{patients.length !== 1 ? "s" : ""} from your appointments
        </Text>
      </View>

      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={16} color={Colors.textSecondary} style={styles.searchIcon} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search by name or phone"
          placeholderTextColor={Colors.textLight}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />
        {search.length > 0 ? (
          <TouchableOpacity onPress={() => setSearch("")} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Ionicons name="close-circle" size={16} color={Colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={Colors.primary} />
        </View>
      ) : filtered.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="people-outline" size={44} color={Colors.textLight} />
          <Text style={styles.emptyTitle}>
            {search ? "No matching patients" : "No patients yet"}
          </Text>
          <Text style={styles.emptySub}>
            {search
              ? "Try a different name or phone number"
              : "Patients who book appointments with you will appear here"}
          </Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={p => p.userId}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          scrollEnabled={!!filtered.length}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  title: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  searchWrap: {
    flexDirection: "row", alignItems: "center", marginHorizontal: 20, marginBottom: 12,
    backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: Colors.borderLight,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  searchIcon: { marginRight: 8 },
  searchInput: {
    flex: 1, fontSize: 14, fontFamily: "Inter_400Regular",
    color: Colors.textPrimary, padding: 0,
  },
  list: { paddingHorizontal: 20, paddingBottom: 24, gap: 10 },
  card: {
    flexDirection: "row", alignItems: "flex-start", backgroundColor: "#fff",
    borderRadius: 16, padding: 14, gap: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05, shadowRadius: 6, elevation: 1,
  },
  avatar: {
    width: 46, height: 46, borderRadius: 23,
    alignItems: "center", justifyContent: "center", flexShrink: 0,
  },
  avatarText: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  cardBody: { flex: 1, gap: 4 },
  cardRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  patientName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  statusText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 2 },
  footerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  sessionBadge: {
    backgroundColor: "#FFF0E6", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8,
  },
  sessionText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 32 },
  emptyTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  emptySub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 18 },
});
