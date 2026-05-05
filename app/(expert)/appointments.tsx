import React, { useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform, ActivityIndicator, Alert } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseISO, isToday, isTomorrow, format } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

type StatusFilter = "All" | "Pending" | "Confirmed" | "Completed" | "Cancelled";

const FILTERS: StatusFilter[] = ["All", "Pending", "Confirmed", "Completed", "Cancelled"];

export default function ExpertAppointments() {
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const qc = useQueryClient();
  const [filter, setFilter] = useState<StatusFilter>("All");

  const { data: appointments = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/expert/appointments"],
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, status }: { id: number; status: string }) => {
      const res = await apiRequest("PUT", `/api/expert/appointments/${id}`, { status });
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] });
    },
    onError: (e: any) => {
      const msg = e?.message || "Failed to update";
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const filtered = useMemo(() => {
    const sorted = [...appointments].sort(
      (a, b) => `${b.appointmentDate} ${b.appointmentTime}`.localeCompare(`${a.appointmentDate} ${a.appointmentTime}`),
    );
    if (filter === "All") return sorted;
    return sorted.filter(a => a.status === filter);
  }, [appointments, filter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { All: appointments.length };
    for (const a of appointments) {
      c[a.status] = (c[a.status] ?? 0) + 1;
    }
    return c;
  }, [appointments]);

  // When the expert books for a private patient, notes are prefixed with "[For: PatientName]".
  // Extract the real patient name from that prefix, falling back to userName.
  const resolvePatientName = (a: any): string => {
    const match = (a.notes ?? "").match(/^\[For:\s*(.+?)\]/);
    if (match) return match[1].trim();
    return a.userName ?? "Patient";
  };

  const resolveNotes = (a: any): string => {
    return (a.notes ?? "").replace(/^\[For:\s*.+?\]\s*/, "").trim();
  };

  // Hide the phone for expert-booked appointments — it would show the doctor's own placeholder number
  const resolvePhone = (a: any): string | null => {
    if (/^\[For:/.test(a.notes ?? "")) return null;
    return a.userPhone ?? null;
  };

  const formatDate = (iso: string): string => {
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

  const confirmAction = (title: string, message: string, onYes: () => void) => {
    if (Platform.OS === "web") {
      if (window.confirm(`${title}\n\n${message}`)) onYes();
    } else {
      Alert.alert(title, message, [
        { text: "Cancel", style: "cancel" },
        { text: "Yes", onPress: onYes },
      ]);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Appointments</Text>
        <Text style={styles.subtitle}>Manage your sessions</Text>
      </View>

      <View style={styles.filterRowWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {FILTERS.map(f => {
            const active = filter === f;
            return (
              <TouchableOpacity
                key={f}
                onPress={() => setFilter(f)}
                style={[styles.chip, active && styles.chipActive]}
                activeOpacity={0.85}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {f}{counts[f] ? ` · ${counts[f]}` : ""}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {isLoading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={Colors.primary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          {filtered.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="calendar-outline" size={36} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No appointments</Text>
              <Text style={styles.emptySub}>
                {filter === "All" ? "You don't have any appointments yet." : `No appointments with status "${filter}".`}
              </Text>
            </View>
          ) : (
            filtered.map(a => (
              <View key={a.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardPatient} numberOfLines={1}>{resolvePatientName(a)}</Text>
                    {resolvePhone(a) ? (
                      <Text style={styles.cardMeta}>{resolvePhone(a)}</Text>
                    ) : null}
                  </View>
                  <View style={[styles.statusPill, statusStyle(a.status)]}>
                    <Text style={[styles.statusText, statusTextStyle(a.status)]}>{a.status}</Text>
                  </View>
                </View>

                <View style={styles.cardRow}>
                  <Ionicons name="calendar-outline" size={14} color={Colors.textSecondary} />
                  <Text style={styles.cardRowText}>{formatDate(a.appointmentDate)} · {a.appointmentTime}</Text>
                  <Text style={styles.cardRowDivider}>·</Text>
                  <Ionicons name={modeIcon(a.mode)} size={14} color={Colors.textSecondary} />
                  <Text style={styles.cardRowText}>{a.mode}</Text>
                </View>
                {resolveNotes(a) ? (
                  <View style={styles.notesBox}>
                    <Text style={styles.notesText}>{resolveNotes(a)}</Text>
                  </View>
                ) : null}

                <View style={styles.actionsRow}>
                  {a.status === "Pending" && (
                    <TouchableOpacity
                      style={[styles.actionBtn, styles.actionConfirm]}
                      onPress={() => confirmAction("Confirm appointment", "Mark this appointment as confirmed?", () => updateMutation.mutate({ id: a.id, status: "Confirmed" }))}
                      activeOpacity={0.85}
                    >
                      <Ionicons name="checkmark-outline" size={14} color="#fff" />
                      <Text style={styles.actionConfirmText}>Confirm</Text>
                    </TouchableOpacity>
                  )}
                  {(a.status === "Pending" || a.status === "Confirmed") && (
                    <>
                      <TouchableOpacity
                        style={[styles.actionBtn, styles.actionDone]}
                        onPress={() => confirmAction("Mark complete", "Mark this appointment as completed?", () => updateMutation.mutate({ id: a.id, status: "Completed" }))}
                        activeOpacity={0.85}
                      >
                        <Ionicons name="checkmark-done-outline" size={14} color="#2E7D32" />
                        <Text style={styles.actionDoneText}>Complete</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.actionBtn, styles.actionCancel]}
                        onPress={() => confirmAction("Cancel appointment", "Are you sure you want to cancel this appointment?", () => updateMutation.mutate({ id: a.id, status: "Cancelled" }))}
                        activeOpacity={0.85}
                      >
                        <Ionicons name="close-outline" size={14} color="#C62828" />
                        <Text style={styles.actionCancelText}>Cancel</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </View>
            ))
          )}
          <View style={{ height: 32 }} />
        </ScrollView>
      )}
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
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  title: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  filterRowWrap: { height: 52, marginBottom: 4 },
  filterRow: { paddingHorizontal: 20, gap: 8, alignItems: "center" },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: "#fff" },
  loadingBox: { padding: 32, alignItems: "center" },
  list: { padding: 20, gap: 12 },
  emptyBox: { backgroundColor: "#fff", borderRadius: 16, padding: 24, alignItems: "center" },
  emptyTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 8 },
  emptySub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2, textAlign: "center" },
  card: { backgroundColor: "#fff", borderRadius: 14, padding: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  cardHeader: { flexDirection: "row", alignItems: "center", marginBottom: 6 },
  cardPatient: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  cardMeta: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 1 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  statusText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  cardRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "nowrap" },
  cardRowDivider: { fontSize: 12, color: Colors.textSecondary, marginHorizontal: 2 },
  cardRowText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  notesBox: { backgroundColor: "#FBF7F4", borderRadius: 8, padding: 8, marginTop: 8 },
  notesText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  actionsRow: { flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1 },
  actionConfirm: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  actionConfirmText: { color: "#fff", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  actionDone: { backgroundColor: "#fff", borderColor: "#2E7D32" },
  actionDoneText: { color: "#2E7D32", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  actionCancel: { backgroundColor: "#fff", borderColor: "#C62828" },
  actionCancelText: { color: "#C62828", fontSize: 12, fontFamily: "Inter_600SemiBold" },
});
