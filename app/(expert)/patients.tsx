import React, { useMemo, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  Platform, ActivityIndicator, TextInput, Modal,
  ScrollView, Alert, KeyboardAvoidingView,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format, parseISO } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

// ── Types ─────────────────────────────────────────────────────────────────────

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
};

type PrivatePatient = {
  id: number;
  doctorId: number;
  name: string;
  phone?: string | null;
  email?: string | null;
  age?: number | null;
  gender?: string | null;
  notes?: string | null;
  createdAt: string;
};

type DisplayPatient = {
  key: string;
  name: string;
  phone?: string;
  email?: string;
  totalSessions?: number;
  lastDate?: string;
  lastStatus?: string;
  lastMode?: string;
  source: "appointment" | "registered";
  privateId?: number;
  age?: number | null;
  gender?: string | null;
  notes?: string | null;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function deriveFromAppointments(appointments: Appointment[]): DisplayPatient[] {
  const map = new Map<string, DisplayPatient>();
  const sorted = [...appointments].sort((a, b) =>
    `${b.appointmentDate} ${b.appointmentTime}`.localeCompare(
      `${a.appointmentDate} ${a.appointmentTime}`
    )
  );
  for (const appt of sorted) {
    const key = `appt-${appt.userId ?? appt.userName ?? "unknown"}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        name: appt.userName ?? "Patient",
        phone: appt.userPhone,
        email: appt.userEmail,
        totalSessions: 1,
        lastDate: appt.appointmentDate,
        lastStatus: appt.status,
        lastMode: appt.consultationMode,
        source: "appointment",
      });
    } else {
      existing.totalSessions = (existing.totalSessions ?? 0) + 1;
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
  return name.split(" ").filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase();
}

const AVATAR_COLORS = [
  "#E57373", "#64B5F6", "#81C784", "#FFB74D",
  "#BA68C8", "#4DB6AC", "#F06292", "#7986CB",
];

function avatarColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = key.charCodeAt(i) + ((h << 5) - h);
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}

// ── Register modal ─────────────────────────────────────────────────────────────

type FormState = {
  name: string; phone: string; email: string;
  age: string; gender: string; notes: string;
};

const EMPTY_FORM: FormState = { name: "", phone: "", email: "", age: "", gender: "", notes: "" };
const GENDERS = ["Male", "Female", "Non-binary", "Prefer not to say"];

function RegisterModal({
  visible, onClose, onSaved,
}: { visible: boolean; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState("");

  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: async () => {
      if (!form.name.trim()) throw new Error("Patient name is required");
      const res = await apiRequest("POST", "/api/expert/private-patients", {
        name: form.name.trim(),
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        age: form.age ? parseInt(form.age, 10) : undefined,
        gender: form.gender || undefined,
        notes: form.notes.trim() || undefined,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).error || "Failed to register patient");
      }
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
      setForm(EMPTY_FORM);
      setError("");
      onSaved();
    },
    onError: (e: any) => setError(e.message || "Something went wrong"),
  });

  const set = (key: keyof FormState) => (val: string) => setForm(f => ({ ...f, [key]: val }));

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={modal.container}>
          <View style={modal.header}>
            <Text style={modal.title}>Register Patient</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={modal.body} keyboardShouldPersistTaps="handled">
            {error ? (
              <View style={modal.errorBox}>
                <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
                <Text style={modal.errorText}>{error}</Text>
              </View>
            ) : null}

            <Text style={modal.label}>Full Name *</Text>
            <TextInput
              style={modal.input}
              placeholder="Patient's full name"
              placeholderTextColor={Colors.textLight}
              value={form.name}
              onChangeText={set("name")}
              autoCapitalize="words"
            />

            <Text style={modal.label}>Phone</Text>
            <TextInput
              style={modal.input}
              placeholder="+91 98765 43210"
              placeholderTextColor={Colors.textLight}
              value={form.phone}
              onChangeText={set("phone")}
              keyboardType="phone-pad"
            />

            <Text style={modal.label}>Email</Text>
            <TextInput
              style={modal.input}
              placeholder="patient@example.com"
              placeholderTextColor={Colors.textLight}
              value={form.email}
              onChangeText={set("email")}
              keyboardType="email-address"
              autoCapitalize="none"
            />

            <View style={modal.row}>
              <View style={{ flex: 1 }}>
                <Text style={modal.label}>Age</Text>
                <TextInput
                  style={modal.input}
                  placeholder="Age"
                  placeholderTextColor={Colors.textLight}
                  value={form.age}
                  onChangeText={set("age")}
                  keyboardType="number-pad"
                />
              </View>
              <View style={{ width: 12 }} />
              <View style={{ flex: 2 }}>
                <Text style={modal.label}>Gender</Text>
                <View style={modal.genderRow}>
                  {GENDERS.map(g => (
                    <TouchableOpacity
                      key={g}
                      onPress={() => set("gender")(form.gender === g ? "" : g)}
                      style={[modal.genderChip, form.gender === g && modal.genderChipActive]}
                      activeOpacity={0.85}
                    >
                      <Text style={[modal.genderText, form.gender === g && modal.genderTextActive]}>
                        {g === "Prefer not to say" ? "Other" : g}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>

            <Text style={modal.label}>Notes</Text>
            <TextInput
              style={[modal.input, modal.textArea]}
              placeholder="Any relevant notes about this patient…"
              placeholderTextColor={Colors.textLight}
              value={form.notes}
              onChangeText={set("notes")}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />

            <View style={modal.notice}>
              <Ionicons name="lock-closed-outline" size={13} color={Colors.textSecondary} />
              <Text style={modal.noticeText}>
                Only you and the admin can see patients you register here.
              </Text>
            </View>
          </ScrollView>

          <View style={modal.footer}>
            <TouchableOpacity style={modal.cancelBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={modal.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[modal.saveBtn, mutation.isPending && { opacity: 0.6 }]}
              onPress={() => mutation.mutate()}
              disabled={mutation.isPending}
              activeOpacity={0.85}
            >
              {mutation.isPending
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={modal.saveText}>Register Patient</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Main screen ────────────────────────────────────────────────────────────────

export default function ExpertPatients() {
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const [search, setSearch] = useState("");
  const [showModal, setShowModal] = useState(false);
  const qc = useQueryClient();

  const { data: appointments = [], isLoading: loadingAppts } = useQuery<Appointment[]>({
    queryKey: ["/api/expert/appointments"],
  });
  const { data: privatePatients = [], isLoading: loadingPrivate } = useQuery<PrivatePatient[]>({
    queryKey: ["/api/expert/private-patients"],
  });

  const isLoading = loadingAppts || loadingPrivate;

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("DELETE", `/api/expert/private-patients/${id}`);
      if (!res.ok && res.status !== 204) throw new Error("Failed to delete");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] }),
    onError: (e: any) => {
      const msg = e?.message || "Could not delete patient";
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const handleDelete = (id: number, name: string) => {
    const doDelete = () => deleteMutation.mutate(id);
    if (Platform.OS === "web") {
      if (window.confirm(`Remove ${name} from your private patient list?`)) doDelete();
    } else {
      Alert.alert("Remove Patient", `Remove ${name} from your private patient list?`, [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: doDelete },
      ]);
    }
  };

  const allPatients = useMemo((): DisplayPatient[] => {
    const fromAppts = deriveFromAppointments(appointments);
    const fromPrivate: DisplayPatient[] = privatePatients.map(p => ({
      key: `priv-${p.id}`,
      name: p.name,
      phone: p.phone ?? undefined,
      email: p.email ?? undefined,
      source: "registered" as const,
      privateId: p.id,
      age: p.age,
      gender: p.gender,
      notes: p.notes,
    }));
    return [...fromPrivate, ...fromAppts];
  }, [appointments, privatePatients]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allPatients;
    return allPatients.filter(
      p =>
        p.name.toLowerCase().includes(q) ||
        (p.phone ?? "").includes(q) ||
        (p.email ?? "").toLowerCase().includes(q)
    );
  }, [allPatients, search]);

  const renderItem = ({ item: p }: { item: DisplayPatient }) => (
    <View style={styles.card}>
      <View style={[styles.avatar, { backgroundColor: avatarColor(p.key) }]}>
        <Text style={styles.avatarText}>{initials(p.name)}</Text>
      </View>
      <View style={styles.cardBody}>
        <View style={styles.cardRow}>
          <Text style={styles.patientName} numberOfLines={1}>{p.name}</Text>
          <View style={styles.badgeRow}>
            {p.source === "registered" ? (
              <View style={styles.privateBadge}>
                <Ionicons name="lock-closed-outline" size={9} color={Colors.primary} />
                <Text style={styles.privateBadgeText}>Private</Text>
              </View>
            ) : (
              <View style={[styles.statusPill, { backgroundColor: statusColor(p.lastStatus ?? "") + "22" }]}>
                <Text style={[styles.statusText, { color: statusColor(p.lastStatus ?? "") }]}>{p.lastStatus}</Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.metaRow}>
          {p.phone ? (
            <View style={styles.metaItem}>
              <Ionicons name="call-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{p.phone}</Text>
            </View>
          ) : null}
          {p.source === "registered" && p.age ? (
            <View style={styles.metaItem}>
              <Ionicons name="person-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{p.age} yrs{p.gender ? ` · ${p.gender}` : ""}</Text>
            </View>
          ) : null}
          {p.source === "appointment" && p.lastMode ? (
            <View style={styles.metaItem}>
              <Ionicons name="videocam-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{p.lastMode}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.footerRow}>
          {p.source === "appointment" && p.lastDate ? (
            <View style={styles.metaItem}>
              <Ionicons name="calendar-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>Last: {formatDate(p.lastDate)}</Text>
            </View>
          ) : p.notes ? (
            <Text style={styles.notesText} numberOfLines={1}>{p.notes}</Text>
          ) : (
            <View />
          )}
          {p.source === "appointment" ? (
            <View style={styles.sessionBadge}>
              <Text style={styles.sessionText}>
                {p.totalSessions} session{p.totalSessions !== 1 ? "s" : ""}
              </Text>
            </View>
          ) : (
            <TouchableOpacity
              onPress={() => handleDelete(p.privateId!, p.name)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              disabled={deleteMutation.isPending}
            >
              <Ionicons name="trash-outline" size={15} color="#E53935" />
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Patients</Text>
          <Text style={styles.subtitle}>
            {allPatients.length} patient{allPatients.length !== 1 ? "s" : ""}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setShowModal(true)}
          activeOpacity={0.85}
          testID="register-patient-btn"
        >
          <Ionicons name="person-add-outline" size={16} color="#fff" />
          <Text style={styles.addBtnText}>Register</Text>
        </TouchableOpacity>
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
              : "Patients who book appointments appear here. Tap Register to add a private patient."}
          </Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={p => p.key}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          scrollEnabled={!!filtered.length}
        />
      )}

      <RegisterModal
        visible={showModal}
        onClose={() => setShowModal(false)}
        onSaved={() => setShowModal(false)}
      />
    </View>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  title: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: Colors.primary, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
  addBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  searchWrap: { flexDirection: "row", alignItems: "center", marginHorizontal: 20, marginBottom: 12, backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: Colors.borderLight, paddingHorizontal: 12, paddingVertical: 10 },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, padding: 0 },
  list: { paddingHorizontal: 20, paddingBottom: 24, gap: 10 },
  card: { flexDirection: "row", alignItems: "flex-start", backgroundColor: "#fff", borderRadius: 16, padding: 14, gap: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1 },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  avatarText: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  cardBody: { flex: 1, gap: 4 },
  cardRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  patientName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  statusText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  privateBadge: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#FFF0E6", paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8 },
  privateBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 2 },
  footerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  notesText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, fontStyle: "italic", flex: 1 },
  sessionBadge: { backgroundColor: "#FFF0E6", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  sessionText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 32 },
  emptyTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  emptySub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 18 },
});

const modal = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: Colors.borderLight, backgroundColor: "#fff" },
  title: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  body: { padding: 20, gap: 4, paddingBottom: 32 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginBottom: 12 },
  errorText: { fontSize: 13, fontFamily: "Inter_500Medium", color: "#C62828", flex: 1 },
  label: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6, marginTop: 14 },
  input: { backgroundColor: "#fff", borderWidth: 1.5, borderColor: Colors.borderLight, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  textArea: { minHeight: 80, paddingTop: 12 },
  row: { flexDirection: "row", alignItems: "flex-start" },
  genderRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 0 },
  genderChip: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.borderLight, backgroundColor: "#fff" },
  genderChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  genderText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  genderTextActive: { color: "#fff" },
  notice: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#F5F5F5", borderRadius: 10, padding: 12, marginTop: 20 },
  noticeText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1, lineHeight: 16 },
  footer: { flexDirection: "row", gap: 12, padding: 20, borderTopWidth: 1, borderTopColor: Colors.borderLight, backgroundColor: "#fff" },
  cancelBtn: { flex: 1, paddingVertical: 14, alignItems: "center", borderRadius: 12, borderWidth: 1.5, borderColor: Colors.borderLight },
  cancelText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flex: 2, paddingVertical: 14, alignItems: "center", borderRadius: 12, backgroundColor: Colors.primary },
  saveText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
