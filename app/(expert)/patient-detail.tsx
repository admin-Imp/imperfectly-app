import React, { useState, useEffect, useRef } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Platform, ActivityIndicator, Alert, Modal,
  KeyboardAvoidingView, TextInput, Animated, Dimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format, addDays, parseISO } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

const SCREEN_W = Dimensions.get("window").width;
const TABS = ["Personal Details", "Appointments", "Assessments"] as const;
type Tab = typeof TABS[number];

// ── Types ─────────────────────────────────────────────────────────────────────

type PrivatePatient = {
  id: number; doctorId: number; name: string;
  phone?: string | null; email?: string | null;
  age?: number | null; gender?: string | null; notes?: string | null;
  createdAt: string;
};

type Appointment = {
  id: number; appointmentDate: string; appointmentTime: string;
  mode: string; status: string; notes?: string | null;
  patientName?: string;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function initials(name: string) {
  return name.split(" ").filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase();
}

const AVATAR_COLORS = ["#E57373","#64B5F6","#81C784","#FFB74D","#BA68C8","#4DB6AC","#F06292","#7986CB"];
function avatarColor(key: string) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = key.charCodeAt(i) + ((h << 5) - h);
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

// ── Edit modal ────────────────────────────────────────────────────────────────

type FormState = { name: string; phone: string; email: string; age: string; gender: string; notes: string; };
const GENDERS = ["Male", "Female", "Other"];

function EditModal({ visible, patient, onClose, onSaved }: {
  visible: boolean; patient: PrivatePatient | null;
  onClose: () => void; onSaved: (updated: PrivatePatient) => void;
}) {
  const [form, setForm] = useState<FormState>({ name: "", phone: "", email: "", age: "", gender: "", notes: "" });
  const [error, setError] = useState("");
  const qc = useQueryClient();

  useEffect(() => {
    if (visible && patient) {
      setForm({
        name: patient.name, phone: patient.phone ?? "", email: patient.email ?? "",
        age: patient.age != null ? String(patient.age) : "",
        gender: patient.gender ?? "", notes: patient.notes ?? "",
      });
      setError("");
    }
  }, [visible, patient]);

  const set = (k: keyof FormState) => (v: string) => setForm(f => ({ ...f, [k]: v }));

  const mutation = useMutation({
    mutationFn: async () => {
      if (!form.name.trim())  throw new Error("Full name is required");
      if (!form.phone.trim()) throw new Error("Mobile number is required");
      if (!form.email.trim()) throw new Error("Email is required");
      if (!form.age.trim())   throw new Error("Age is required");
      if (!form.gender)       throw new Error("Gender is required");
      const body = { name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim(),
        age: parseInt(form.age, 10), gender: form.gender, notes: form.notes.trim() || undefined };
      const res = await apiRequest("PUT", `/api/expert/private-patients/${patient!.id}`, body);
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error((d as any).error || "Failed to save"); }
      return res.json() as Promise<PrivatePatient>;
    },
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
      onSaved(updated);
    },
    onError: (e: any) => setError(e.message || "Something went wrong"),
  });

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={m.container}>
          <View style={m.header}>
            <Text style={m.title}>Edit Patient</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top:10,bottom:10,left:10,right:10 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={m.body} keyboardShouldPersistTaps="handled">
            {error ? <View style={m.errorBox}><Ionicons name="alert-circle-outline" size={14} color="#C62828" /><Text style={m.errorText}>{error}</Text></View> : null}
            <Text style={m.label}>Full Name *</Text>
            <TextInput style={m.input} placeholder="Patient's full name" placeholderTextColor={Colors.textLight} value={form.name} onChangeText={set("name")} autoCapitalize="words" />
            <Text style={m.label}>Mobile Number *</Text>
            <TextInput style={m.input} placeholder="+91 98765 43210" placeholderTextColor={Colors.textLight} value={form.phone} onChangeText={set("phone")} keyboardType="phone-pad" />
            <Text style={m.label}>Email ID *</Text>
            <TextInput style={m.input} placeholder="patient@example.com" placeholderTextColor={Colors.textLight} value={form.email} onChangeText={set("email")} keyboardType="email-address" autoCapitalize="none" />
            <View style={m.row}>
              <View style={{ flex: 1 }}>
                <Text style={m.label}>Age *</Text>
                <TextInput style={m.input} placeholder="e.g. 28" placeholderTextColor={Colors.textLight} value={form.age} onChangeText={set("age")} keyboardType="number-pad" />
              </View>
              <View style={{ width: 12 }} />
              <View style={{ flex: 2 }}>
                <Text style={m.label}>Gender *</Text>
                <View style={m.genderRow}>
                  {GENDERS.map(g => (
                    <TouchableOpacity key={g} onPress={() => set("gender")(form.gender === g ? "" : g)}
                      style={[m.genderChip, form.gender === g && m.genderChipActive]} activeOpacity={0.85}>
                      <Text style={[m.genderText, form.gender === g && m.genderTextActive]}>{g}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
            <Text style={m.label}>Notes</Text>
            <TextInput style={[m.input, m.textArea]} placeholder="Any relevant notes…" placeholderTextColor={Colors.textLight} value={form.notes} onChangeText={set("notes")} multiline numberOfLines={3} textAlignVertical="top" />
          </ScrollView>
          <View style={m.footer}>
            <TouchableOpacity style={m.cancelBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={m.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[m.saveBtn, mutation.isPending && { opacity: 0.6 }]} onPress={() => mutation.mutate()} disabled={mutation.isPending} activeOpacity={0.85}>
              {mutation.isPending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={m.saveText}>Save Changes</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Booking modal ─────────────────────────────────────────────────────────────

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

function BookingModal({ visible, patientId, patientName, onClose, onBooked }: {
  visible: boolean; patientId: number; patientName: string;
  onClose: () => void; onBooked: () => void;
}) {
  const [date, setDate] = useState(""), [time, setTime] = useState("");
  const [mode, setMode] = useState(""), [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const qc = useQueryClient();

  useEffect(() => { if (visible) { setDate(""); setTime(""); setMode(""); setNotes(""); setError(""); } }, [visible]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!date) throw new Error("Please select a date");
      if (!time) throw new Error("Please select a time slot");
      if (!mode) throw new Error("Please select a mode");
      const res = await apiRequest("POST", "/api/expert/book-for-patient", {
        privatePatientId: patientId, appointmentDate: date, appointmentTime: time, mode, notes: notes.trim() || undefined,
      });
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error((b as any).error || "Failed to book"); }
      return res.json();
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] }); onBooked(); },
    onError: (e: any) => setError(e.message || "Something went wrong"),
  });

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={m.container}>
          <View style={m.header}>
            <View>
              <Text style={m.title}>Book Appointment</Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 }}>for {patientName}</Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top:10,bottom:10,left:10,right:10 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={[m.body, { gap: 0 }]} keyboardShouldPersistTaps="handled">
            {error ? <View style={m.errorBox}><Ionicons name="alert-circle-outline" size={14} color="#C62828" /><Text style={m.errorText}>{error}</Text></View> : null}
            <Text style={m.label}>Date *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {DATES.map(d => (
                <TouchableOpacity key={d.value} onPress={() => setDate(d.value)} style={[bk.dateChip, date === d.value && bk.dateChipActive]} activeOpacity={0.85}>
                  <Text style={[bk.dateDay, date === d.value && bk.dateTextActive]}>{d.label}</Text>
                  <Text style={[bk.dateSub, date === d.value && bk.dateTextActive]}>{d.sub}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={[m.label, { marginTop: 18 }]}>Time *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {TIME_SLOTS.map(t => (
                <TouchableOpacity key={t} onPress={() => setTime(t)} style={[bk.timeChip, time === t && bk.timeChipActive]} activeOpacity={0.85}>
                  <Text style={[bk.timeText, time === t && bk.timeTextActive]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={[m.label, { marginTop: 18 }]}>Mode *</Text>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {MODES.map(md => (
                <TouchableOpacity key={md} onPress={() => setMode(md)} style={[bk.modeChip, mode === md && bk.modeChipActive]} activeOpacity={0.85}>
                  <Ionicons name={md === "Video" ? "videocam-outline" : md === "Phone" ? "call-outline" : "person-outline"} size={14} color={mode === md ? "#fff" : Colors.textSecondary} />
                  <Text style={[bk.modeText, mode === md && bk.modeTextActive]}>{md}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={[m.label, { marginTop: 18 }]}>Notes</Text>
            <TextInput style={[m.input, m.textArea]} placeholder="Session notes or reason for appointment…" placeholderTextColor={Colors.textLight} value={notes} onChangeText={setNotes} multiline numberOfLines={3} textAlignVertical="top" />
          </ScrollView>
          <View style={m.footer}>
            <TouchableOpacity style={m.cancelBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={m.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[m.saveBtn, mutation.isPending && { opacity: 0.6 }]} onPress={() => mutation.mutate()} disabled={mutation.isPending} activeOpacity={0.85}>
              {mutation.isPending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={m.saveText}>Book Appointment</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function PatientDetail() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const patientId = Number(id);

  const [activeTab, setActiveTab] = useState<Tab>("Personal Details");
  const indicatorAnim = useRef(new Animated.Value(0)).current;
  const [editVisible, setEditVisible] = useState(false);
  const [bookVisible, setBookVisible] = useState(false);
  const qc = useQueryClient();

  const { data: patients = [], isLoading } = useQuery<PrivatePatient[]>({
    queryKey: ["/api/expert/private-patients"],
  });
  const { data: allAppts = [] } = useQuery<Appointment[]>({
    queryKey: ["/api/expert/appointments"],
  });

  const patient = patients.find(p => p.id === patientId) ?? null;
  const patientAppts = allAppts.filter(a =>
    patient && (a.patientName?.toLowerCase() === patient.name.toLowerCase())
  ).sort((a, b) => b.appointmentDate.localeCompare(a.appointmentDate));

  const switchTab = (tab: Tab) => {
    const idx = TABS.indexOf(tab);
    Animated.spring(indicatorAnim, { toValue: idx, useNativeDriver: true, tension: 180, friction: 20 }).start();
    setActiveTab(tab);
  };

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("DELETE", `/api/expert/private-patients/${patientId}`);
      if (!res.ok && res.status !== 204) throw new Error("Failed to delete");
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] }); router.back(); },
    onError: (e: any) => {
      const msg = e?.message || "Could not delete patient";
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const confirmDelete = () => {
    const doDelete = () => deleteMutation.mutate();
    if (Platform.OS === "web") {
      if (window.confirm(`Remove ${patient?.name}?`)) doDelete();
    } else {
      Alert.alert("Delete Patient", `Remove ${patient?.name}? This cannot be undone.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: doDelete },
      ]);
    }
  };

  const topPad = Platform.OS === "web" ? 67 : insets.top;

  if (isLoading) {
    return <View style={[s.center, { paddingTop: topPad }]}><ActivityIndicator size="large" color={Colors.primary} /></View>;
  }
  if (!patient) {
    return (
      <View style={[s.center, { paddingTop: topPad }]}>
        <Ionicons name="alert-circle-outline" size={40} color={Colors.textLight} />
        <Text style={s.notFoundText}>Patient not found</Text>
        <TouchableOpacity onPress={() => router.back()} style={s.backLink}>
          <Text style={s.backLinkText}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const color = avatarColor(`priv-${patient.id}`);
  const statusColor = (st: string) => st === "confirmed" ? "#43A047" : st === "cancelled" ? "#E53935" : Colors.primary;

  // Tab indicator width and position
  const tabW = SCREEN_W / TABS.length;
  const indicatorX = indicatorAnim.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [0, tabW, tabW * 2],
  });

  return (
    <View style={[s.container, { paddingTop: topPad }]}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} style={s.backBtn} hitSlop={{ top:10,bottom:10,left:10,right:10 }}>
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Patient Profile</Text>
        <TouchableOpacity onPress={confirmDelete} style={s.deleteBtn} hitSlop={{ top:10,bottom:10,left:10,right:10 }}>
          <Ionicons name="trash-outline" size={20} color="#E53935" />
        </TouchableOpacity>
      </View>

      {/* Avatar card */}
      <View style={s.profileCard}>
        <View style={[s.avatar, { backgroundColor: color }]}>
          <Text style={s.avatarText}>{initials(patient.name)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.name} numberOfLines={1}>{patient.name}</Text>
          {patient.gender || patient.age ? (
            <Text style={s.subInfo}>{[patient.gender, patient.age ? `${patient.age} yrs` : null].filter(Boolean).join(" · ")}</Text>
          ) : null}
          <Text style={s.memberSince}>Since {format(parseISO(patient.createdAt), "d MMM yyyy")}</Text>
        </View>
        <View style={s.quickActions}>
          <TouchableOpacity style={s.quickBtn} onPress={() => setBookVisible(true)} activeOpacity={0.8}>
            <Ionicons name="calendar-outline" size={18} color={Colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity style={s.quickBtn} onPress={() => setEditVisible(true)} activeOpacity={0.8}>
            <Ionicons name="create-outline" size={18} color={Colors.primary} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Sliding tab bar */}
      <View style={s.tabBar}>
        {TABS.map(tab => (
          <TouchableOpacity key={tab} style={s.tabItem} onPress={() => switchTab(tab)} activeOpacity={0.8}>
            <Text style={[s.tabLabel, activeTab === tab && s.tabLabelActive]}>{tab}</Text>
          </TouchableOpacity>
        ))}
        <Animated.View style={[s.tabIndicator, { width: tabW - 32, transform: [{ translateX: Animated.add(indicatorX, new Animated.Value(16)) }] }]} />
      </View>

      {/* Tab content */}
      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false} key={activeTab}>

        {/* ── Personal Details ── */}
        {activeTab === "Personal Details" && (
          <>
            <View style={s.infoCard}>
              <DetailRow icon="call-outline" label="Phone" value={patient.phone || "—"} />
              <View style={s.divider} />
              <DetailRow icon="mail-outline" label="Email" value={patient.email || "—"} />
              <View style={s.divider} />
              <DetailRow icon="person-outline" label="Age" value={patient.age ? `${patient.age} years` : "—"} />
              <View style={s.divider} />
              <DetailRow icon="transgender-outline" label="Gender" value={patient.gender || "—"} />
            </View>

            {patient.notes ? (
              <>
                <Text style={s.sectionTitle}>Notes</Text>
                <View style={s.notesCard}>
                  <Text style={s.notesText}>{patient.notes}</Text>
                </View>
              </>
            ) : null}
          </>
        )}

        {/* ── Appointments ── */}
        {activeTab === "Appointments" && (
          <>
            <TouchableOpacity style={s.bookBanner} onPress={() => setBookVisible(true)} activeOpacity={0.85}>
              <Ionicons name="add-circle-outline" size={18} color="#fff" />
              <Text style={s.bookBannerText}>Book New Appointment</Text>
            </TouchableOpacity>

            {patientAppts.length === 0 ? (
              <View style={s.emptyBox}>
                <Ionicons name="calendar-outline" size={36} color={Colors.textLight} />
                <Text style={s.emptyTitle}>No appointments yet</Text>
                <Text style={s.emptyDesc}>Tap the button above to schedule one.</Text>
              </View>
            ) : (
              patientAppts.map(a => (
                <View key={a.id} style={s.apptCard}>
                  <View style={[s.apptAccent, { backgroundColor: statusColor(a.status) }]} />
                  <View style={s.apptLeft}>
                    <Text style={s.apptDate}>{format(parseISO(a.appointmentDate), "d MMM yyyy")}</Text>
                    <Text style={s.apptTime}>{a.appointmentTime} · {a.mode}</Text>
                    {a.notes ? <Text style={s.apptNotes} numberOfLines={1}>{a.notes}</Text> : null}
                  </View>
                  <View style={[s.statusBadge, { backgroundColor: statusColor(a.status) + "18" }]}>
                    <Text style={[s.statusText, { color: statusColor(a.status) }]}>{a.status}</Text>
                  </View>
                </View>
              ))
            )}
          </>
        )}

        {/* ── Assessments ── */}
        {activeTab === "Assessments" && (
          <View style={s.emptyBox}>
            <Ionicons name="clipboard-outline" size={36} color={Colors.textLight} />
            <Text style={s.emptyTitle}>No assessments yet</Text>
            <Text style={s.emptyDesc}>Assessment results submitted by this patient will appear here.</Text>
          </View>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      <EditModal visible={editVisible} patient={patient} onClose={() => setEditVisible(false)} onSaved={() => setEditVisible(false)} />
      <BookingModal visible={bookVisible} patientId={patient.id} patientName={patient.name} onClose={() => setBookVisible(false)} onBooked={() => setBookVisible(false)} />
    </View>
  );
}

function DetailRow({ icon, label, value }: { icon: any; label: string; value: string }) {
  return (
    <View style={s.detailRow}>
      <View style={s.detailIconWrap}>
        <Ionicons name={icon} size={16} color={Colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.detailLabel}>{label}</Text>
        <Text style={s.detailValue}>{value}</Text>
      </View>
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F3F0" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#F7F3F0" },
  notFoundText: { fontSize: 16, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 12 },
  backLink: { marginTop: 16 },
  backLinkText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, backgroundColor: "#F7F3F0" },
  backBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  headerTitle: { flex: 1, textAlign: "center", fontSize: 17, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  deleteBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },

  profileCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", marginHorizontal: 16, borderRadius: 18, padding: 16, marginBottom: 4, gap: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  avatar: { width: 58, height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 20, fontFamily: "Inter_700Bold", color: "#fff" },
  name: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subInfo: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  memberSince: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 3 },
  quickActions: { flexDirection: "row", gap: 8 },
  quickBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },

  tabBar: { flexDirection: "row", backgroundColor: "#fff", marginTop: 12, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  tabItem: { flex: 1, alignItems: "center", paddingVertical: 13 },
  tabLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textLight },
  tabLabelActive: { color: Colors.primary, fontFamily: "Inter_700Bold" },
  tabIndicator: { position: "absolute", bottom: 0, height: 2.5, backgroundColor: Colors.primary, borderRadius: 2 },

  scroll: { paddingHorizontal: 16, paddingTop: 16 },
  sectionTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10, marginTop: 4 },

  infoCard: { backgroundColor: "#fff", borderRadius: 16, paddingHorizontal: 16, marginBottom: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  detailRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, gap: 12 },
  detailIconWrap: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  detailLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight, marginBottom: 2, textTransform: "uppercase", letterSpacing: 0.5 },
  detailValue: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  divider: { height: 1, backgroundColor: Colors.borderLight },

  notesCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  notesText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 22 },

  bookBanner: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 13, marginBottom: 16 },
  bookBannerText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },

  emptyBox: { alignItems: "center", justifyContent: "center", paddingVertical: 52, gap: 10 },
  emptyTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  emptyDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", maxWidth: 260 },

  apptCard: { backgroundColor: "#fff", borderRadius: 14, flexDirection: "row", alignItems: "center", marginBottom: 10, overflow: "hidden", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  apptAccent: { width: 4, alignSelf: "stretch" },
  apptLeft: { flex: 1, padding: 14 },
  apptDate: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 2 },
  apptTime: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  apptNotes: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4 },
  statusBadge: { marginRight: 14, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  statusText: { fontSize: 12, fontFamily: "Inter_600SemiBold", textTransform: "capitalize" },

  notesCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  notesText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 22 },

  emptyAppts: { backgroundColor: "#fff", borderRadius: 16, padding: 28, alignItems: "center", marginBottom: 12, gap: 8 },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight },

  apptCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  apptLeft: { flex: 1 },
  apptDate: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 2 },
  apptTime: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  apptNotes: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  statusText: { fontSize: 12, fontFamily: "Inter_600SemiBold", textTransform: "capitalize" },
});

const m = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 20, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  title: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  body: { padding: 20, gap: 4 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 6, marginTop: 10 },
  input: { borderWidth: 1, borderColor: Colors.borderLight, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#FAFAFA" },
  textArea: { minHeight: 80, paddingTop: 12 },
  row: { flexDirection: "row", alignItems: "flex-start" },
  genderRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  genderChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: "#fff" },
  genderChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  genderText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  genderTextActive: { color: "#fff" },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginBottom: 8 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  footer: { flexDirection: "row", padding: 16, gap: 12, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  cancelBtn: { flex: 1, paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: Colors.borderLight, alignItems: "center" },
  cancelText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flex: 2, paddingVertical: 14, borderRadius: 14, backgroundColor: Colors.primary, alignItems: "center" },
  saveText: { fontSize: 15, fontFamily: "Inter_700Bold", color: "#fff" },
});

const bk = StyleSheet.create({
  dateChip: { width: 56, paddingVertical: 10, borderRadius: 14, alignItems: "center", backgroundColor: "#F5F5F5", borderWidth: 1, borderColor: Colors.borderLight },
  dateChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dateDay: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  dateSub: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 2 },
  dateTextActive: { color: "#fff" },
  timeChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, backgroundColor: "#F5F5F5", borderWidth: 1, borderColor: Colors.borderLight },
  timeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  timeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  timeTextActive: { color: "#fff" },
  modeChip: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 14, backgroundColor: "#F5F5F5", borderWidth: 1, borderColor: Colors.borderLight },
  modeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  modeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  modeTextActive: { color: "#fff" },
});
