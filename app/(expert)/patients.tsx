import React, { useMemo, useState, useEffect } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  Platform, ActivityIndicator, TextInput, Modal,
  ScrollView, Alert, KeyboardAvoidingView, Pressable,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { format, addDays } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequestWithTimeout, BOOKING_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";

// ── Types ─────────────────────────────────────────────────────────────────────

type PrivatePatient = {
  id: number;
  doctorId: number;
  name: string;
  phone?: string | null;
  email?: string | null;
  age?: number | null;
  gender?: string | null;
  notes?: string | null;
  linkedUserId?: string | null;
  registeredBy?: string | null;
  createdAt: string;
};

type DisplayPatient = {
  key: string;
  name: string;
  phone?: string;
  email?: string;
  privateId: number;
  age?: number | null;
  gender?: string | null;
  notes?: string | null;
  linkedUserId?: string | null;
  registeredBy?: string | null;
};

type ReferredPatient = {
  referralId: number;
  patientUserId: string;
  referredAt: string;
  patientName: string;
  patientEmail: string | null;
  patientPhone: string | null;
  patientAge: string | null;
  patientCity: string | null;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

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

// ── Patient form modal (create + edit) ────────────────────────────────────────

type FormState = {
  name: string; phone: string; email: string;
  age: string; gender: string; notes: string;
};
const EMPTY_FORM: FormState = { name: "", phone: "", email: "", age: "", gender: "", notes: "" };
const GENDERS = ["Male", "Female", "Other"];

function patientToForm(p: DisplayPatient): FormState {
  return {
    name: p.name,
    phone: p.phone ?? "",
    email: p.email ?? "",
    age: p.age != null ? String(p.age) : "",
    gender: p.gender ?? "",
    notes: p.notes ?? "",
  };
}

function PatientFormModal({
  visible, onClose, onSaved, editPatient,
}: {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
  editPatient: DisplayPatient | null;
}) {
  const isEdit = editPatient !== null;
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState("");
  const qc = useQueryClient();

  useEffect(() => {
    if (visible) {
      setForm(isEdit && editPatient ? patientToForm(editPatient) : EMPTY_FORM);
      setError("");
    }
  }, [visible, editPatient]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!form.name.trim())  throw new Error("Full name is required");
      if (!form.phone.trim()) throw new Error("Mobile number is required");
      if (!form.email.trim()) throw new Error("Email ID is required");
      if (!form.age.trim())   throw new Error("Age is required");
      if (!form.gender)       throw new Error("Gender is required");
      const body = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        age: parseInt(form.age, 10),
        gender: form.gender,
        notes: form.notes.trim() || undefined,
      };
      const res = isEdit
        ? await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${editPatient!.privateId}`, body)
        : await apiRequestWithTimeout("POST", "/api/expert/private-patients", body);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as any).error || "Failed to save patient");
      }
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
      onSaved();
    },
    onError: (e: any) => setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message || "Something went wrong")),
  });

  const set = (key: keyof FormState) => (val: string) =>
    setForm(f => ({ ...f, [key]: val }));

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={modal.container}>
          <View style={modal.header}>
            <Text style={modal.title}>{isEdit ? "Edit Patient" : "Add Patient"}</Text>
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

            <Text style={modal.label}>Mobile Number *</Text>
            <TextInput
              style={modal.input}
              placeholder="+91 98765 43210"
              placeholderTextColor={Colors.textLight}
              value={form.phone}
              onChangeText={set("phone")}
              keyboardType="phone-pad"
            />

            <Text style={modal.label}>Email ID *</Text>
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
                <Text style={modal.label}>Age *</Text>
                <TextInput
                  style={modal.input}
                  placeholder="e.g. 28"
                  placeholderTextColor={Colors.textLight}
                  value={form.age}
                  onChangeText={set("age")}
                  keyboardType="number-pad"
                />
              </View>
              <View style={{ width: 12 }} />
              <View style={{ flex: 2 }}>
                <Text style={modal.label}>Gender *</Text>
                <View style={modal.genderRow}>
                  {GENDERS.map(g => (
                    <TouchableOpacity
                      key={g}
                      onPress={() => set("gender")(form.gender === g ? "" : g)}
                      style={[modal.genderChip, form.gender === g && modal.genderChipActive]}
                      activeOpacity={0.85}
                    >
                      <Text style={[modal.genderText, form.gender === g && modal.genderTextActive]}>{g}</Text>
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
              <Text style={modal.noticeText}>Only you and the admin can see patients you register here.</Text>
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
                : <Text style={modal.saveText}>{isEdit ? "Save Changes" : "Add Patient"}</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Booking modal ─────────────────────────────────────────────────────────────

function generateTimeSlots(): string[] {
  const slots: string[] = [];
  let cur = 9 * 60; // 9:00 AM
  const end = 19 * 60; // 7:00 PM
  while (cur < end) {
    const h = Math.floor(cur / 60);
    const m = cur % 60;
    const ampm = h >= 12 ? "PM" : "AM";
    const hh = h % 12 === 0 ? 12 : h % 12;
    const mm = m.toString().padStart(2, "0");
    slots.push(`${hh}:${mm} ${ampm}`);
    cur += 30;
  }
  return slots;
}

const TIME_SLOTS = generateTimeSlots();
const MODES = ["In-person", "Video", "Phone"];

function getNextDates(days = 14): { label: string; sub: string; value: string }[] {
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(new Date(), i);
    out.push({
      label: i === 0 ? "Today" : format(d, "EEE"),
      sub: format(d, "d MMM"),
      value: format(d, "yyyy-MM-dd"),
    });
  }
  return out;
}

const DATES = getNextDates();

function getNextAvailableSlot(): { date: string; time: string } | null {
  const now = new Date();
  const todayStr = format(now, "yyyy-MM-dd");
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const startMins = 9 * 60;
  const endMins = 19 * 60;
  const nextMins = Math.max(Math.ceil((nowMins + 1) / 30) * 30, startMins);
  if (nextMins >= endMins) return null;
  const h = Math.floor(nextMins / 60);
  const mn = nextMins % 60;
  const ampm = h >= 12 ? "PM" : "AM";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return { date: todayStr, time: `${hh}:${mn.toString().padStart(2, "0")} ${ampm}` };
}

function BookingModal({
  visible, patient, onClose, onBooked,
}: {
  visible: boolean;
  patient: DisplayPatient | null;
  onClose: () => void;
  onBooked: () => void;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [mode, setMode] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const qc = useQueryClient();

  useEffect(() => {
    if (visible) { setDate(""); setTime(""); setMode(""); setNotes(""); setError(""); }
  }, [visible]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!date) throw new Error("Please select a date");
      if (!time) throw new Error("Please select a time slot");
      if (!mode) throw new Error("Please select a consultation mode");
      const res = await apiRequestWithTimeout("POST", "/api/expert/book-for-patient", {
        privatePatientId: patient!.privateId,
        appointmentDate: date,
        appointmentTime: time,
        mode,
        notes: notes.trim() || undefined,
      }, BOOKING_TIMEOUT_MS);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).error || "Failed to book appointment");
      }
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] });
      onBooked();
    },
    onError: (e: any) => setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message || "Something went wrong")),
  });

  if (!patient) return null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={modal.container}>
          <View style={modal.header}>
            <View>
              <Text style={modal.title}>Book Appointment</Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 }}>
                for {patient.name}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={[modal.body, { gap: 0 }]} keyboardShouldPersistTaps="handled">
            {error ? (
              <View style={modal.errorBox}>
                <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
                <Text style={modal.errorText}>{error}</Text>
              </View>
            ) : null}

            {/* Next Available quick-select */}
            {(() => {
              const slot = getNextAvailableSlot();
              if (!slot) return null;
              return (
                <TouchableOpacity
                  style={bk.nextAvailBtn}
                  onPress={() => { setDate(slot.date); setTime(slot.time); }}
                  activeOpacity={0.85}
                >
                  <Ionicons name="flash" size={14} color={Colors.primary} />
                  <Text style={bk.nextAvailText}>Next Available · Today {slot.time}</Text>
                </TouchableOpacity>
              );
            })()}

            {/* Date */}
            <Text style={modal.label}>Date *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 4 }} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {DATES.map(d => (
                <TouchableOpacity
                  key={d.value}
                  onPress={() => setDate(d.value)}
                  style={[bk.dateChip, date === d.value && bk.dateChipActive]}
                  activeOpacity={0.85}
                >
                  <Text style={[bk.dateDay, date === d.value && bk.dateTextActive]}>{d.label}</Text>
                  <Text style={[bk.dateSub, date === d.value && bk.dateTextActive]}>{d.sub}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {/* Time */}
            <Text style={[modal.label, { marginTop: 18 }]}>Time *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 4 }} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {TIME_SLOTS.map(t => (
                <TouchableOpacity
                  key={t}
                  onPress={() => setTime(t)}
                  style={[bk.timeChip, time === t && bk.timeChipActive]}
                  activeOpacity={0.85}
                >
                  <Text style={[bk.timeText, time === t && bk.timeTextActive]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {/* Mode */}
            <Text style={[modal.label, { marginTop: 18 }]}>Mode *</Text>
            <View style={{ flexDirection: "row", gap: 10, marginBottom: 4 }}>
              {MODES.map(m => (
                <TouchableOpacity
                  key={m}
                  onPress={() => setMode(m)}
                  style={[bk.modeChip, mode === m && bk.modeChipActive]}
                  activeOpacity={0.85}
                >
                  <Ionicons
                    name={m === "Video" ? "videocam-outline" : m === "Phone" ? "call-outline" : "person-outline"}
                    size={14}
                    color={mode === m ? "#fff" : Colors.textSecondary}
                  />
                  <Text style={[bk.modeText, mode === m && bk.modeTextActive]}>{m}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Notes */}
            <Text style={[modal.label, { marginTop: 18 }]}>Notes</Text>
            <TextInput
              style={[modal.input, modal.textArea]}
              placeholder="Session notes or reason for appointment…"
              placeholderTextColor={Colors.textLight}
              value={notes}
              onChangeText={setNotes}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />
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
                : <Text style={modal.saveText}>Book Appointment</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Kebab action sheet ────────────────────────────────────────────────────────

function KebabSheet({
  patient, onBook, onEdit, onDelete, onClose,
}: {
  patient: DisplayPatient | null;
  onBook: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  if (!patient) return null;
  return (
    <Modal visible={!!patient} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={sheet.backdrop} onPress={onClose}>
        <Pressable style={sheet.menu} onPress={e => e.stopPropagation()}>
          <View style={sheet.handle} />
          <Text style={sheet.menuName} numberOfLines={1}>{patient.name}</Text>
          <View style={sheet.divider} />
          <TouchableOpacity style={sheet.item} onPress={onBook} activeOpacity={0.85}>
            <View style={[sheet.iconWrap, { backgroundColor: "#E8F5E9" }]}>
              <Ionicons name="calendar-outline" size={18} color="#43A047" />
            </View>
            <Text style={sheet.itemText}>Book Appointment</Text>
            <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
          </TouchableOpacity>
          <TouchableOpacity style={sheet.item} onPress={onEdit} activeOpacity={0.85}>
            <View style={[sheet.iconWrap, { backgroundColor: "#EEF2FF" }]}>
              <Ionicons name="create-outline" size={18} color="#5C6BC0" />
            </View>
            <Text style={sheet.itemText}>Edit Details</Text>
            <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
          </TouchableOpacity>
          <TouchableOpacity style={sheet.item} onPress={onDelete} activeOpacity={0.85}>
            <View style={[sheet.iconWrap, { backgroundColor: "#FFEBEE" }]}>
              <Ionicons name="trash-outline" size={18} color="#E53935" />
            </View>
            <Text style={[sheet.itemText, { color: "#E53935" }]}>Delete Patient</Text>
            <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
          </TouchableOpacity>
          <TouchableOpacity style={[sheet.item, { borderTopWidth: 1, borderTopColor: Colors.borderLight, marginTop: 4 }]} onPress={onClose} activeOpacity={0.85}>
            <Text style={[sheet.itemText, { textAlign: "center", flex: 1, color: Colors.textSecondary }]}>Cancel</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ── Main screen ────────────────────────────────────────────────────────────────

export default function ExpertPatients() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const [search, setSearch] = useState("");
  const [formModal, setFormModal] = useState<{ visible: boolean; patient: DisplayPatient | null }>({
    visible: false, patient: null,
  });
  const [menuPatient, setMenuPatient] = useState<DisplayPatient | null>(null);
  const [bookingPatient, setBookingPatient] = useState<DisplayPatient | null>(null);
  const [preConfirm, setPreConfirm] = useState(false);
  const [preConfirmLoading, setPreConfirmLoading] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const qc = useQueryClient();

  const { data: expertProfile } = useQuery<{ expertType?: string }>({
    queryKey: ["/api/expert/me"],
  });
  const patientCostPaise =
    expertProfile?.expertType === "Psychiatrist" || expertProfile?.expertType === "Physician"
      ? 5000
      : 10000;
  const patientCostRupees = patientCostPaise / 100;

  const [activeSection, setActiveSection] = useState<"mine" | "referred">("mine");

  const { data: privatePatients = [], isLoading } = useQuery<PrivatePatient[]>({
    queryKey: ["/api/expert/private-patients"],
  });

  const { data: referredPatients = [], isLoading: referredLoading } = useQuery<ReferredPatient[]>({
    queryKey: ["/api/expert/referred-patients"],
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequestWithTimeout("DELETE", `/api/expert/private-patients/${id}`);
      if (!res.ok && res.status !== 204) throw new Error("Failed to delete");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] }),
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not delete patient");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const handleDelete = (p: DisplayPatient) => {
    setMenuPatient(null);
    const doDelete = () => deleteMutation.mutate(p.privateId);
    if (Platform.OS === "web") {
      if (window.confirm(`Remove ${p.name} from your private patient list?`)) doDelete();
    } else {
      Alert.alert("Delete Patient", `Remove ${p.name} from your private list? This cannot be undone.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: doDelete },
      ]);
    }
  };

  const handleEdit = (p: DisplayPatient) => {
    setMenuPatient(null);
    setFormModal({ visible: true, patient: p });
  };

  const handleBook = (p: DisplayPatient) => {
    setMenuPatient(null);
    setBookingPatient(p);
  };

  const openRegister = async () => {
    setPreConfirmLoading(true);
    try {
      const res = await apiRequestWithTimeout("GET", "/api/expert/wallet");
      const data = await res.json();
      setWalletBalance(data.balance ?? 0);
    } catch {}
    setPreConfirmLoading(false);
    setPreConfirm(true);
  };
  const closeForm = () => setFormModal({ visible: false, patient: null });

  const allPatients = useMemo((): DisplayPatient[] =>
    privatePatients.map(p => ({
      key: `priv-${p.id}`,
      name: p.name,
      phone: p.phone ?? undefined,
      email: p.email ?? undefined,
      privateId: p.id,
      age: p.age,
      gender: p.gender,
      notes: p.notes,
      linkedUserId: p.linkedUserId,
      registeredBy: p.registeredBy,
    })),
  [privatePatients]);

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

  const renderItem = ({ item: p }: { item: DisplayPatient }) => {
    // expertRegistered = this expert added the patient directly (registeredBy is a
    // real name, not a platform placeholder like "Imperfectly", "self", or null).
    const expertRegistered =
      !!p.registeredBy &&
      p.registeredBy !== "self" &&
      p.registeredBy !== "Self" &&
      p.registeredBy !== "Imperfectly";

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => router.push(`/(expert)/patient-detail?id=${p.privateId}` as any)}
        activeOpacity={0.8}
      >
        <View style={[styles.avatar, { backgroundColor: avatarColor(p.key) }]}>
          <Text style={styles.avatarText}>{initials(p.name)}</Text>
        </View>

        <View style={styles.cardBody}>
          <View style={styles.cardRow}>
            <Text style={styles.patientName} numberOfLines={1}>{p.name}</Text>
          </View>

          <View style={styles.metaRow}>
            {p.phone ? (
              <View style={styles.metaItem}>
                <Ionicons name="call-outline" size={12} color={Colors.textSecondary} />
                <Text style={styles.metaText}>{p.phone}</Text>
              </View>
            ) : null}
            {p.age || p.gender ? (
              <View style={styles.metaItem}>
                <Ionicons name="person-outline" size={12} color={Colors.textSecondary} />
                <Text style={styles.metaText}>
                  {[p.age ? `${p.age} yrs` : null, p.gender].filter(Boolean).join(" · ")}
                </Text>
              </View>
            ) : null}
          </View>

          {expertRegistered ? (
            <View style={styles.selfBadge}>
              <Text style={styles.selfBadgeText}>Self Registered</Text>
            </View>
          ) : (
            <View style={styles.assignBadge}>
              <Text style={styles.assignBadgeText}>Imperfectly</Text>
            </View>
          )}
        </View>

        <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
      </TouchableOpacity>
    );
  };

  const referredFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return referredPatients;
    return referredPatients.filter(
      p =>
        (p.patientName ?? "").toLowerCase().includes(q) ||
        (p.patientPhone ?? "").includes(q) ||
        (p.patientEmail ?? "").toLowerCase().includes(q)
    );
  }, [referredPatients, search]);

  const renderReferredItem = ({ item: p }: { item: ReferredPatient }) => (
    <TouchableOpacity
      style={styles.card}
      onPress={() => router.push({
        pathname: "/(expert)/referred-patient-detail" as any,
        params: {
          userId: p.patientUserId,
          name: p.patientName ?? "Patient",
          email: p.patientEmail ?? "",
          phone: p.patientPhone ?? "",
          age: p.patientAge ?? "",
          city: p.patientCity ?? "",
        },
      })}
      activeOpacity={0.8}
    >
      <View style={[styles.avatar, { backgroundColor: avatarColor(p.patientUserId) }]}>
        <Text style={styles.avatarText}>{initials(p.patientName ?? "P")}</Text>
      </View>
      <View style={styles.cardBody}>
        <Text style={styles.patientName} numberOfLines={1}>{p.patientName}</Text>
        <View style={styles.metaRow}>
          {p.patientPhone ? (
            <View style={styles.metaItem}>
              <Ionicons name="call-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{p.patientPhone}</Text>
            </View>
          ) : null}
          {p.patientEmail ? (
            <View style={styles.metaItem}>
              <Ionicons name="mail-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText} numberOfLines={1}>{p.patientEmail}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.referredBadge}>
          <Text style={styles.referredBadgeText}>Referred</Text>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
    </TouchableOpacity>
  );

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Patients</Text>
          <Text style={styles.subtitle}>
            {activeSection === "mine"
              ? `${allPatients.length} patient${allPatients.length !== 1 ? "s" : ""}`
              : `${referredPatients.length} referred`}
          </Text>
        </View>
        {activeSection === "mine" ? (
          <TouchableOpacity
            style={[styles.addBtn, preConfirmLoading && { opacity: 0.7 }]}
            onPress={openRegister}
            disabled={preConfirmLoading}
            activeOpacity={0.85}
            testID="register-patient-btn"
          >
            {preConfirmLoading
              ? <ActivityIndicator size="small" color="#fff" />
              : <>
                  <Text style={styles.addBtnText}>Add Patient</Text>
                  <Text style={{ color: "#fff", fontSize: 20, lineHeight: 22, fontWeight: "600" as const }}>+</Text>
                </>
            }
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Section toggle */}
      <View style={styles.sectionToggle}>
        <TouchableOpacity
          style={[styles.sectionBtn, activeSection === "mine" && styles.sectionBtnActive]}
          onPress={() => setActiveSection("mine")}
        >
          <Text style={[styles.sectionBtnText, activeSection === "mine" && styles.sectionBtnTextActive]}>
            My Patients ({allPatients.length})
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 }}>
            <Ionicons name="card-outline" size={10} color={activeSection === "mine" ? Colors.primary : Colors.textLight} />
            <Text style={{ fontSize: 10, fontFamily: "Inter_500Medium", color: activeSection === "mine" ? Colors.primary : Colors.textLight }}>
              Paid assessments
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sectionBtn, activeSection === "referred" && styles.sectionBtnActive]}
          onPress={() => setActiveSection("referred")}
        >
          <Text style={[styles.sectionBtnText, activeSection === "referred" && styles.sectionBtnTextActive]}>
            Referred {referredPatients.length > 0 ? `(${referredPatients.length})` : ""}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 }}>
            <Ionicons name="gift-outline" size={10} color={activeSection === "referred" ? Colors.primary : Colors.textLight} />
            <Text style={{ fontSize: 10, fontFamily: "Inter_500Medium", color: activeSection === "referred" ? Colors.primary : Colors.textLight }}>
              Free assessments
            </Text>
          </View>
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

      {activeSection === "mine" ? (
        isLoading ? (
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
        )
      ) : (
        referredLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={Colors.primary} />
          </View>
        ) : referredFiltered.length === 0 ? (
          <View style={styles.center}>
            <Ionicons name="people-outline" size={44} color={Colors.textLight} />
            <Text style={styles.emptyTitle}>
              {search ? "No matching patients" : "No referred patients yet"}
            </Text>
            <Text style={styles.emptySub}>
              {search ? "Try a different name or phone" : "The admin can refer patients to you from the admin panel."}
            </Text>
          </View>
        ) : (
          <FlatList
            data={referredFiltered}
            keyExtractor={p => String(p.referralId)}
            renderItem={renderReferredItem}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
            scrollEnabled={!!referredFiltered.length}
          />
        )
      )}

      {/* Wallet confirmation before opening the Add Patient form */}
      <Modal visible={preConfirm} transparent animationType="fade" onRequestClose={() => setPreConfirm(false)}>
        <Pressable style={styles.preConfirmBackdrop} onPress={() => setPreConfirm(false)}>
          <Pressable style={styles.preConfirmCard} onPress={e => e.stopPropagation()}>
            <View style={styles.preConfirmIconRow}>
              <View style={styles.preConfirmIconWrap}>
                <Ionicons name="person-add-outline" size={22} color={Colors.primary} />
              </View>
            </View>
            <Text style={styles.preConfirmTitle}>Add New Patient</Text>
            <Text style={styles.preConfirmSub}>Adding a patient deducts from your wallet.</Text>
            <View style={styles.preConfirmDivider} />
            <View style={styles.preConfirmRow}>
              <Text style={styles.preConfirmLabel}>Cost</Text>
              <Text style={styles.preConfirmValue}>₹{patientCostRupees}</Text>
            </View>
            <View style={styles.preConfirmRow}>
              <Text style={styles.preConfirmLabel}>Wallet Balance</Text>
              <Text style={styles.preConfirmValue}>₹{Math.floor(walletBalance / 100)}</Text>
            </View>
            <View style={styles.preConfirmRow}>
              <Text style={styles.preConfirmLabel}>Balance After</Text>
              <Text style={[styles.preConfirmValue, walletBalance < patientCostPaise && { color: "#C62828" }]}>
                ₹{Math.floor(walletBalance / 100) - patientCostRupees}
              </Text>
            </View>
            {walletBalance < patientCostPaise ? (
              <View style={styles.preConfirmInsufficientBox}>
                <Ionicons name="warning-outline" size={15} color="#C62828" />
                <Text style={styles.preConfirmError}>Insufficient balance. Please top up your wallet.</Text>
              </View>
            ) : null}
            <View style={styles.preConfirmBtns}>
              <TouchableOpacity
                style={styles.preConfirmCancelBtn}
                onPress={() => setPreConfirm(false)}
                activeOpacity={0.85}
              >
                <Text style={styles.preConfirmCancelText}>Cancel</Text>
              </TouchableOpacity>
              {walletBalance < patientCostPaise ? (
                <TouchableOpacity
                  style={styles.preConfirmTopUpBtn}
                  onPress={() => { setPreConfirm(false); router.push("/(expert)/wallet" as any); }}
                  activeOpacity={0.85}
                >
                  <Ionicons name="wallet-outline" size={15} color="#fff" />
                  <Text style={styles.preConfirmOkText}>Top Up Wallet</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.preConfirmOkBtn}
                  onPress={() => { setPreConfirm(false); setFormModal({ visible: true, patient: null }); }}
                  activeOpacity={0.85}
                >
                  <Text style={styles.preConfirmOkText}>Proceed</Text>
                </TouchableOpacity>
              )}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <PatientFormModal
        visible={formModal.visible}
        editPatient={formModal.patient}
        onClose={closeForm}
        onSaved={closeForm}
      />

      <KebabSheet
        patient={menuPatient}
        onBook={() => menuPatient && handleBook(menuPatient)}
        onEdit={() => menuPatient && handleEdit(menuPatient)}
        onDelete={() => menuPatient && handleDelete(menuPatient)}
        onClose={() => setMenuPatient(null)}
      />

      <BookingModal
        visible={!!bookingPatient}
        patient={bookingPatient}
        onClose={() => setBookingPatient(null)}
        onBooked={() => {
          setBookingPatient(null);
          Alert.alert("Booked", "Appointment has been scheduled successfully.");
        }}
      />
    </View>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  sectionToggle: { flexDirection: "row", marginHorizontal: 20, marginBottom: 10, backgroundColor: "#F0EBE6", borderRadius: 12, padding: 4, gap: 4 },
  sectionBtn: { flex: 1, paddingVertical: 8, alignItems: "center", borderRadius: 9 },
  sectionBtnActive: { backgroundColor: "#fff", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.07, shadowRadius: 3, elevation: 2 },
  sectionBtnText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  sectionBtnTextActive: { fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  referredBadge: { alignSelf: "flex-start", backgroundColor: "#EDE7F6", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, marginTop: 4 },
  referredBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#7B1FA2" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  title: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: Colors.primary, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
  addBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  searchWrap: { flexDirection: "row", alignItems: "center", marginHorizontal: 20, marginBottom: 12, backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: Colors.borderLight, paddingHorizontal: 12, paddingVertical: 10 },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, padding: 0 },
  list: { paddingHorizontal: 20, paddingBottom: 24, gap: 10 },
  card: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 16, padding: 14, gap: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1 },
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
  kebabBtn: { padding: 2 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 2 },
  footerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  notesText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, fontStyle: "italic", flex: 1 },
  assignBadge: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, alignSelf: "flex-start", backgroundColor: "#FFF0E6", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  assignBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  selfBadge: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, alignSelf: "flex-start", backgroundColor: "#E8F5E9", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  selfBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  sessionBadge: { backgroundColor: "#FFF0E6", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  sessionText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 32 },
  emptyTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  emptySub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 18 },
  preConfirmBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", alignItems: "center", padding: 28 },
  preConfirmCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, width: "100%", gap: 10 },
  preConfirmIconRow: { alignItems: "center", marginBottom: 4 },
  preConfirmIconWrap: { width: 52, height: 52, borderRadius: 26, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  preConfirmTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center" },
  preConfirmSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginBottom: 4 },
  preConfirmDivider: { height: 1, backgroundColor: Colors.borderLight, marginVertical: 4 },
  preConfirmRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 2 },
  preConfirmLabel: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  preConfirmValue: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  preConfirmInsufficientBox: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFF0F0", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginTop: 2 },
  preConfirmError: { flex: 1, fontSize: 12, fontFamily: "Inter_500Medium", color: "#C62828" },
  preConfirmBtns: { flexDirection: "row", gap: 10, marginTop: 8 },
  preConfirmCancelBtn: { flex: 1, paddingVertical: 13, alignItems: "center", borderRadius: 12, borderWidth: 1.5, borderColor: Colors.borderLight },
  preConfirmCancelText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  preConfirmOkBtn: { flex: 2, paddingVertical: 13, alignItems: "center", borderRadius: 12, backgroundColor: Colors.primary },
  preConfirmTopUpBtn: { flex: 2, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingVertical: 13, borderRadius: 12, backgroundColor: Colors.primary },
  preConfirmOkText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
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

const bk = StyleSheet.create({
  nextAvailBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: Colors.primary + "12", borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, marginBottom: 14 },
  nextAvailText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  dateChip: { alignItems: "center", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.borderLight, backgroundColor: "#fff", minWidth: 58 },
  dateChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dateDay: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  dateSub: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 },
  dateTextActive: { color: "#fff" },
  timeChip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.borderLight, backgroundColor: "#fff" },
  timeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  timeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  timeTextActive: { color: "#fff" },
  modeChip: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 12, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.borderLight, backgroundColor: "#fff" },
  modeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  modeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  modeTextActive: { color: "#fff" },
});

const sheet = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  menu: { backgroundColor: "#fff", borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 32, paddingTop: 12 },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: "#E0E0E0", alignSelf: "center", marginBottom: 14 },
  menuName: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, paddingHorizontal: 20, marginBottom: 12 },
  divider: { height: 1, backgroundColor: Colors.borderLight, marginBottom: 4 },
  item: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 20, paddingVertical: 14 },
  iconWrap: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  itemText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textPrimary, flex: 1 },
});
