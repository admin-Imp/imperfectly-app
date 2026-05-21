import React, { useMemo, useState, useEffect } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform, ActivityIndicator, Alert, Modal, KeyboardAvoidingView, Linking } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseISO, isToday, isTomorrow, format, addDays } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import AppointmentNotesModal, { type ApptNoteMode } from "./AppointmentNotesModal";

type StatusFilter = "All" | "Pending" | "Confirmed" | "Completed" | "Cancelled";

const FILTERS: StatusFilter[] = ["All", "Pending", "Confirmed", "Completed", "Cancelled"];

function generateTimeSlots() {
  const slots: string[] = [];
  let cur = 9 * 60, end = 19 * 60;
  while (cur < end) {
    const h = Math.floor(cur / 60), mn = cur % 60;
    const ampm = h >= 12 ? "PM" : "AM", hh = h % 12 === 0 ? 12 : h % 12;
    slots.push(`${hh}:${mn.toString().padStart(2, "0")} ${ampm}`);
    cur += 30;
  }
  return slots;
}
const TIME_SLOTS = generateTimeSlots();
const MODES = ["In-person", "Video", "Phone"];
function getNextDates(days = 14) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(new Date(), i + 1);
    out.push({ label: format(d, "EEE"), sub: format(d, "d MMM"), value: format(d, "yyyy-MM-dd") });
  }
  return out;
}
const DATES = getNextDates();

// ── Reschedule modal ──────────────────────────────────────────────────────────

function RescheduleModal({ visible, appt, onClose, onSaved }: {
  visible: boolean;
  appt: { id: number; appointmentDate: string; appointmentTime: string; mode: string } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [mode, setMode] = useState("");
  const [error, setError] = useState("");
  const qc = useQueryClient();

  useEffect(() => {
    if (visible && appt) {
      setDate(DATES.some(d => d.value === appt.appointmentDate) ? appt.appointmentDate : "");
      setTime(TIME_SLOTS.includes(appt.appointmentTime) ? appt.appointmentTime : "");
      setMode(MODES.includes(appt.mode) ? appt.mode : "");
      setError("");
    }
  }, [visible, appt]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!date) throw new Error("Please select a new date");
      if (!time) throw new Error("Please select a new time slot");
      if (!mode) throw new Error("Please select a mode");
      if (!appt) throw new Error("No appointment selected");
      const res = await apiRequestWithTimeout("PUT", `/api/expert/appointments/${appt.id}`, {
        appointmentDate: date, appointmentTime: time, mode,
      });
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error((b as any).error || "Failed to reschedule"); }
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] });
      onSaved();
    },
    onError: (e: any) => setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message || "Something went wrong")),
  });

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={rm.container}>
          <View style={rm.header}>
            <View>
              <Text style={rm.title}>Reschedule Appointment</Text>
              <Text style={rm.subtitle}>Pick a new date, time, and mode</Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={rm.body} keyboardShouldPersistTaps="handled">
            {error ? (
              <View style={rm.errorBox}>
                <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
                <Text style={rm.errorText}>{error}</Text>
              </View>
            ) : null}

            <Text style={rm.label}>New Date *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {DATES.map(d => (
                <TouchableOpacity key={d.value} onPress={() => setDate(d.value)} style={[rm.dateChip, date === d.value && rm.dateChipActive]} activeOpacity={0.85}>
                  <Text style={[rm.dateDay, date === d.value && rm.dateTextActive]}>{d.label}</Text>
                  <Text style={[rm.dateSub, date === d.value && rm.dateTextActive]}>{d.sub}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <Text style={[rm.label, { marginTop: 18 }]}>New Time *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {TIME_SLOTS.map(t => (
                <TouchableOpacity key={t} onPress={() => setTime(t)} style={[rm.timeChip, time === t && rm.timeChipActive]} activeOpacity={0.85}>
                  <Text style={[rm.timeText, time === t && rm.timeTextActive]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <Text style={[rm.label, { marginTop: 18 }]}>Mode *</Text>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {MODES.map(md => (
                <TouchableOpacity key={md} onPress={() => setMode(md)} style={[rm.modeChip, mode === md && rm.modeChipActive]} activeOpacity={0.85}>
                  <Ionicons name={md === "Video" ? "videocam-outline" : md === "Phone" ? "call-outline" : "person-outline"} size={14} color={mode === md ? "#fff" : Colors.textSecondary} />
                  <Text style={[rm.modeText, mode === md && rm.modeTextActive]}>{md}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          <View style={rm.footer}>
            <TouchableOpacity style={rm.cancelBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={rm.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[rm.saveBtn, mutation.isPending && { opacity: 0.6 }]}
              onPress={() => mutation.mutate()}
              disabled={mutation.isPending}
              activeOpacity={0.85}
            >
              {mutation.isPending
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={rm.saveText}>Confirm Reschedule</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function ExpertAppointments() {
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const qc = useQueryClient();
  const [filter, setFilter] = useState<StatusFilter>("All");
  const [rescheduleAppt, setRescheduleAppt] = useState<any | null>(null);
  const [notesAppt, setNotesAppt] = useState<any | null>(null);
  const [notesMode, setNotesMode] = useState<ApptNoteMode>("complete");

  const { data: appointments = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/expert/appointments"],
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, status }: { id: number; status: string }) => {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/appointments/${id}`, { status });
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] });
    },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Failed to update");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const completeMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequestWithTimeout("POST", `/api/expert/appointments/${id}/complete`, {});
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error((b as any).error || "Failed to complete session");
      }
      return res.json();
    },
    onSuccess: (data, id) => {
      qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] });
      qc.invalidateQueries({ queryKey: ["/api/expert/wallet"] });
      const newBal = Math.floor((data.walletBalance ?? 0) / 100);
      const appt = (appointments as any[]).find(a => a.id === id);
      if (appt) {
        setNotesAppt({ ...appt, status: "Completed" });
        setNotesMode("edit");
      }
      if (Platform.OS === "web") {
        window.alert(`Session completed! ₹50 deducted. Wallet balance: ₹${newBal}`);
      } else {
        Alert.alert(
          "Session Completed",
          `₹50 session fee deducted.\nNew wallet balance: ₹${newBal}`,
          [{ text: "Add Session Notes", style: "default" }],
        );
      }
    },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Failed to complete session");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const handleComplete = (appt: any) => {
    const msg = "A session fee of ₹50 will be deducted from your wallet. This cannot be undone.";
    if (Platform.OS === "web") {
      if (window.confirm(`Complete Session\n\n${msg}\n\nProceed?`)) {
        completeMutation.mutate(appt.id);
      }
    } else {
      Alert.alert(
        "Complete Session",
        msg,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Complete & Deduct ₹50", style: "default", onPress: () => completeMutation.mutate(appt.id) },
        ],
      );
    }
  };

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

  const resolvePatientName = (a: any): string => {
    const match = (a.notes ?? "").match(/^\[For:\s*(.+?)\]/);
    if (match) return match[1].trim();
    return a.userName ?? "Patient";
  };

  const resolveNotes = (a: any): string => {
    return (a.notes ?? "").replace(/^\[For:\s*.+?\]\s*/, "").trim();
  };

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
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {/^\[For:/i.test(a.notes ?? "") && (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#EDE7F6", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 }}>
                        <Ionicons name="medkit-outline" size={11} color="#7B1FA2" />
                        <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#7B1FA2" }}>Expert Booked</Text>
                      </View>
                    )}
                    {a.isPackagePhase && (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#EDE9FE", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 }}>
                        <Text style={{ fontSize: 11 }}>📦</Text>
                        <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#7C3AED" }}>Package</Text>
                      </View>
                    )}
                    <View style={[styles.statusPill, statusStyle(a.status)]}>
                      <Text style={[styles.statusText, statusTextStyle(a.status)]}>{a.status}</Text>
                    </View>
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
                  {!!a.mode && /online|video|audio|chat|phone/i.test(a.mode) && a.status === "Confirmed" && !!a.meetingLink && (
                    <TouchableOpacity
                      style={[styles.actionBtn, styles.actionMeet]}
                      onPress={() => {
                        if (a.meetingLink) Linking.openURL(a.meetingLink);
                      }}
                      activeOpacity={0.85}
                    >
                      <Ionicons name="videocam-outline" size={14} color="#1A73E8" />
                      <Text style={styles.actionMeetText}>Join Now</Text>
                    </TouchableOpacity>
                  )}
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
                        style={[styles.actionBtn, styles.actionReschedule]}
                        onPress={() => setRescheduleAppt(a)}
                        activeOpacity={0.85}
                      >
                        <Ionicons name="calendar-outline" size={14} color="#7B1FA2" />
                        <Text style={styles.actionRescheduleText}>Reschedule</Text>
                      </TouchableOpacity>
                      {a.status === "Confirmed" && (
                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionDone]}
                          onPress={() => handleComplete(a)}
                          disabled={completeMutation.isPending}
                          activeOpacity={0.85}
                        >
                          {completeMutation.isPending
                            ? <ActivityIndicator size="small" color="#2E7D32" />
                            : <Ionicons name="checkmark-done-outline" size={14} color="#2E7D32" />}
                          <Text style={styles.actionDoneText}>Complete</Text>
                        </TouchableOpacity>
                      )}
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
                  {a.status === "Completed" && (
                    <TouchableOpacity
                      style={[styles.actionBtn, styles.actionNotes]}
                      onPress={() => { setNotesAppt(a); setNotesMode("edit"); }}
                      activeOpacity={0.85}
                    >
                      <Ionicons name="document-text-outline" size={14} color="#1565C0" />
                      <Text style={styles.actionNotesText}>Session Notes</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))
          )}
          <View style={{ height: 32 }} />
        </ScrollView>
      )}

      <RescheduleModal
        visible={!!rescheduleAppt}
        appt={rescheduleAppt}
        onClose={() => setRescheduleAppt(null)}
        onSaved={() => setRescheduleAppt(null)}
      />
      <AppointmentNotesModal
        visible={!!notesAppt}
        appt={notesAppt}
        mode={notesMode}
        onClose={() => setNotesAppt(null)}
        onSaved={() => setNotesAppt(null)}
      />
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
  actionReschedule: { backgroundColor: "#fff", borderColor: "#7B1FA2" },
  actionRescheduleText: { color: "#7B1FA2", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  actionDone: { backgroundColor: "#fff", borderColor: "#2E7D32" },
  actionDoneText: { color: "#2E7D32", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  actionCancel: { backgroundColor: "#fff", borderColor: "#C62828" },
  actionCancelText: { color: "#C62828", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  actionNotes: { backgroundColor: "#fff", borderColor: "#1565C0" },
  actionNotesText: { color: "#1565C0", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  actionMeet: { backgroundColor: "#E8F0FE", borderColor: "#1A73E8" },
  actionMeetText: { color: "#1A73E8", fontSize: 12, fontFamily: "Inter_600SemiBold" },
});

const rm = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 20, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: "#F0EDE8" },
  title: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  body: { padding: 20, gap: 0 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 8, padding: 10, marginBottom: 14 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 8 },
  dateChip: { width: 54, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff", alignItems: "center" },
  dateChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dateDay: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  dateSub: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 2 },
  dateTextActive: { color: "#fff" },
  timeChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  timeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  timeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  timeTextActive: { color: "#fff" },
  modeChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  modeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  modeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  modeTextActive: { color: "#fff" },
  footer: { flexDirection: "row", gap: 10, padding: 20, borderTopWidth: 1, borderTopColor: "#F0EDE8" },
  cancelBtn: { flex: 1, height: 44, borderRadius: 22, borderWidth: 1, borderColor: Colors.border, alignItems: "center", justifyContent: "center" },
  cancelText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flex: 2, height: 44, borderRadius: 22, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  saveText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
