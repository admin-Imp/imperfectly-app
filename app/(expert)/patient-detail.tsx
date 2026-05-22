import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Platform, ActivityIndicator, Alert, Modal, Share,
  KeyboardAvoidingView, TextInput, Animated, Image, Linking, Pressable,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format, addDays, parseISO, subDays, isAfter, startOfDay, isToday, isTomorrow } from "date-fns";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system";
import { Asset } from "expo-asset";
import Colors from "@/constants/colors";
import { getApiUrl, apiRequest } from "@/lib/query-client";
import { apiRequestWithTimeout, BOOKING_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import AppointmentNotesModal, { type ApptNoteMode } from "./AppointmentNotesModal";
import AssignHomeworkModal from "./AssignHomeworkModal";
import ManualSessionNoteModal, { type ManualSessionNote } from "./ManualSessionNoteModal";
import { getAuthToken, getAuthTokenAsync } from "@/lib/auth-token";
import DocumentViewer, { type ViewerDoc } from "@/components/DocumentViewer";

const TABS = ["Personal Details", "Appointments", "MH History", "Medical History", "Assessments", "Home Work", "Mood", "eRx", "Documents", "Package"] as const;
type Tab = typeof TABS[number];

// ── Types ─────────────────────────────────────────────────────────────────────

type PrivatePatient = {
  id: number; doctorId: number; name: string;
  phone?: string | null; email?: string | null;
  age?: number | null; gender?: string | null; notes?: string | null;
  address?: string | null;
  chiefComplaint?: string | null;
  historyOfIllness?: string | null;
  treatmentPlan?: string | null;
  currentDiagnosis?: string | null;
  caseReportsUnlocked?: number | null;
  pastPsychiatricHistory?: string | null;
  medicalConditions?: string | null;
  allergies?: string | null;
  currentMedications?: string | null;
  familyHistory?: string | null;
  substanceUseHistory?: string | null;
  previousHospitalizations?: string | null;
  traumaHistory?: string | null;
  sleepPatterns?: string | null;
  appetiteChanges?: string | null;
  substanceAbuseHistory?: string | null;
  copingMechanisms?: string | null;
  supportSystem?: string | null;
  currentStressors?: string | null;
  treatmentGoals?: string | null;
  suicidalIdeation?: string | null;
  selfHarmHistory?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  city?: string | null;
  country?: string | null;
  pinCode?: string | null;
  maritalStatus?: string | null;
  occupation?: string | null;
  profilePhoto?: string | null;
  preferredLanguage?: string | null;
  linkedUserId?: string | null;
  createdAt: string;
};

type Appointment = {
  id: number; appointmentDate: string; appointmentTime: string;
  mode: string; status: string; notes?: string | null;
  patientName?: string;
  userName?: string;
  userId?: string;
  userPhone?: string | null;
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

type FormState = {
  name: string; phone: string; email: string; age: string; gender: string; notes: string;
  address: string;
  emergencyContactName: string; emergencyContactPhone: string; emergencyContactRelation: string;
  city: string; country: string; pinCode: string;
  maritalStatus: string; occupation: string; preferredLanguage: string;
};
const GENDERS = ["Male", "Female", "Other"];
const MARITAL_STATUSES = ["Single", "Married", "Divorced", "Widowed", "Separated"];
const LANGUAGES = ["English", "Hindi", "Tamil", "Telugu", "Kannada", "Malayalam", "Bengali", "Marathi", "Gujarati", "Punjabi", "Other"];

function EditModal({ visible, patient, onClose, onSaved }: {
  visible: boolean; patient: PrivatePatient | null;
  onClose: () => void; onSaved: (updated: PrivatePatient) => void;
}) {
  const [form, setForm] = useState<FormState>({
    name: "", phone: "", email: "", age: "", gender: "", notes: "", address: "",
    emergencyContactName: "", emergencyContactPhone: "", emergencyContactRelation: "",
    city: "", country: "", pinCode: "", maritalStatus: "", occupation: "", preferredLanguage: "",
  });
  const [error, setError] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const [localPhotoUri, setLocalPhotoUri] = useState<string | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    if (visible && patient) {
      setForm({
        name: patient.name, phone: patient.phone ?? "", email: patient.email ?? "",
        age: patient.age != null ? String(patient.age) : "",
        gender: patient.gender ?? "", notes: patient.notes ?? "",
        address: patient.address ?? "",
        emergencyContactName: patient.emergencyContactName ?? "",
        emergencyContactPhone: patient.emergencyContactPhone ?? "",
        emergencyContactRelation: patient.emergencyContactRelation ?? "",
        city: patient.city ?? "", country: patient.country ?? "",
        pinCode: patient.pinCode ?? "", maritalStatus: patient.maritalStatus ?? "",
        occupation: patient.occupation ?? "", preferredLanguage: patient.preferredLanguage ?? "",
      });
      setLocalPhotoUri(patient.profilePhoto ?? null);
      setError("");
    }
  }, [visible, patient]);

  const set = (k: keyof FormState) => (v: string) => setForm(f => ({ ...f, [k]: v }));

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert("Permission needed", "Please allow photo library access."); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: "images", quality: 0.7, allowsEditing: true, aspect: [1, 1] });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setLocalPhotoUri(asset.uri);
    setPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append("photo", { uri: asset.uri, name: "photo.jpg", type: asset.mimeType ?? "image/jpeg" } as any);
      const apiBase = getApiUrl();
      const token = await (async () => {
        const { default: AsyncStorage } = await import("@react-native-async-storage/async-storage");
        return AsyncStorage.getItem("expertToken");
      })();
      const res = await fetch(new URL(`/api/expert/private-patients/${patient!.id}/photo`, apiBase).toString(), {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      if (res.ok) {
        const data = await res.json();
        setLocalPhotoUri(data.url);
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        onSaved(data.patient);
      } else {
        Alert.alert("Upload failed", "Could not upload photo. Try again.");
      }
    } catch {
      Alert.alert("Upload failed", "Could not upload photo. Try again.");
    } finally {
      setPhotoUploading(false);
    }
  };

  const mutation = useMutation({
    mutationFn: async () => {
      if (!form.name.trim())  throw new Error("Full name is required");
      if (!form.phone.trim()) throw new Error("Mobile number is required");
      if (!form.email.trim()) throw new Error("Email is required");
      if (!form.age.trim())   throw new Error("Age is required");
      if (!form.gender)       throw new Error("Gender is required");
      const body = {
        name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim(),
        age: parseInt(form.age, 10), gender: form.gender, notes: form.notes.trim() || undefined,
        address: form.address.trim() || undefined,
        emergencyContactName: form.emergencyContactName.trim() || undefined,
        emergencyContactPhone: form.emergencyContactPhone.trim() || undefined,
        emergencyContactRelation: form.emergencyContactRelation.trim() || undefined,
        city: form.city.trim() || undefined,
        country: form.country.trim() || undefined,
        pinCode: form.pinCode.trim() || undefined,
        maritalStatus: form.maritalStatus || undefined,
        occupation: form.occupation.trim() || undefined,
        preferredLanguage: form.preferredLanguage || undefined,
      };
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient!.id}`, body);
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error((d as any).error || "Failed to save"); }
      return res.json() as Promise<PrivatePatient>;
    },
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
      onSaved(updated);
    },
    onError: (e: any) => setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message || "Something went wrong")),
  });

  const photoUrl = localPhotoUri
    ? (localPhotoUri.startsWith("/uploads/") ? new URL(localPhotoUri, getApiUrl()).toString() : localPhotoUri)
    : null;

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

            {/* Profile Photo */}
            <View style={m.photoRow}>
              <TouchableOpacity style={m.photoCircle} onPress={pickPhoto} activeOpacity={0.8}>
                {photoUploading ? (
                  <ActivityIndicator color={Colors.primary} size="small" />
                ) : photoUrl ? (
                  <Image source={{ uri: photoUrl }} style={m.photoImg} />
                ) : (
                  <Ionicons name="camera-outline" size={28} color={Colors.primary} />
                )}
              </TouchableOpacity>
              <View style={{ flex: 1 }}>
                <Text style={m.photoLabel}>Profile Photo</Text>
                <Text style={m.photoHint}>Tap to upload from library</Text>
              </View>
            </View>

            <Text style={m.label}>Full Name *</Text>
            <TextInput style={m.input} placeholder="Patient's full name" placeholderTextColor={Colors.textLight} value={form.name} onChangeText={set("name")} autoCapitalize="words" />
            <Text style={m.label}>Mobile Number *</Text>
            <TextInput style={m.input} placeholder="+91 98765 43210" placeholderTextColor={Colors.textLight} value={form.phone} onChangeText={set("phone")} keyboardType="phone-pad" />
            <Text style={m.label}>Email ID *</Text>
            <View style={[m.input, m.inputDisabled]}>
              <Text style={m.inputDisabledText}>{form.email || "—"}</Text>
            </View>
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

            <Text style={m.sectionHeading}>Location</Text>
            <View style={m.row}>
              <View style={{ flex: 1 }}>
                <Text style={m.label}>City</Text>
                <TextInput style={m.input} placeholder="e.g. Mumbai" placeholderTextColor={Colors.textLight} value={form.city} onChangeText={set("city")} autoCapitalize="words" />
              </View>
              <View style={{ width: 12 }} />
              <View style={{ flex: 1 }}>
                <Text style={m.label}>PIN Code</Text>
                <TextInput style={m.input} placeholder="e.g. 400001" placeholderTextColor={Colors.textLight} value={form.pinCode} onChangeText={set("pinCode")} keyboardType="number-pad" />
              </View>
            </View>
            <Text style={m.label}>Country</Text>
            <TextInput style={m.input} placeholder="e.g. India" placeholderTextColor={Colors.textLight} value={form.country} onChangeText={set("country")} autoCapitalize="words" />
            <Text style={m.label}>Address</Text>
            <TextInput style={[m.input, m.textArea]} placeholder="House / Flat, Street" placeholderTextColor={Colors.textLight} value={form.address} onChangeText={set("address")} multiline numberOfLines={2} textAlignVertical="top" />

            <Text style={m.sectionHeading}>Additional Info</Text>
            <Text style={m.label}>Occupation</Text>
            <TextInput style={m.input} placeholder="e.g. Software Engineer" placeholderTextColor={Colors.textLight} value={form.occupation} onChangeText={set("occupation")} autoCapitalize="words" />

            <Text style={m.label}>Marital Status</Text>
            <View style={m.chipWrap}>
              {MARITAL_STATUSES.map(s => (
                <TouchableOpacity key={s} onPress={() => set("maritalStatus")(form.maritalStatus === s ? "" : s)}
                  style={[m.genderChip, form.maritalStatus === s && m.genderChipActive]} activeOpacity={0.85}>
                  <Text style={[m.genderText, form.maritalStatus === s && m.genderTextActive]}>{s}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={m.label}>Preferred Language</Text>
            <View style={m.chipWrap}>
              {LANGUAGES.map(l => (
                <TouchableOpacity key={l} onPress={() => set("preferredLanguage")(form.preferredLanguage === l ? "" : l)}
                  style={[m.genderChip, form.preferredLanguage === l && m.genderChipActive]} activeOpacity={0.85}>
                  <Text style={[m.genderText, form.preferredLanguage === l && m.genderTextActive]}>{l}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={m.sectionHeading}>Emergency Contact</Text>
            <Text style={m.label}>Contact Name</Text>
            <TextInput style={m.input} placeholder="e.g. Priya Sharma" placeholderTextColor={Colors.textLight} value={form.emergencyContactName} onChangeText={set("emergencyContactName")} autoCapitalize="words" />
            <Text style={m.label}>Contact Phone</Text>
            <TextInput style={m.input} placeholder="+91 98765 43210" placeholderTextColor={Colors.textLight} value={form.emergencyContactPhone} onChangeText={set("emergencyContactPhone")} keyboardType="phone-pad" />
            <Text style={m.label}>Relation</Text>
            <TextInput style={m.input} placeholder="e.g. Spouse, Parent, Sibling" placeholderTextColor={Colors.textLight} value={form.emergencyContactRelation} onChangeText={set("emergencyContactRelation")} autoCapitalize="words" />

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
    const d = addDays(new Date(), i);
    out.push({ label: i === 0 ? "Today" : format(d, "EEE"), sub: format(d, "d MMM"), value: format(d, "yyyy-MM-dd") });
  }
  return out;
}
const DATES = getNextDates();

function getNextAvailableSlot(): { date: string; time: string } | null {
  const now = new Date();
  const todayStr = format(now, "yyyy-MM-dd");
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const startMins = 9 * 60, endMins = 19 * 60;
  const nextMins = Math.max(Math.ceil((nowMins + 1) / 30) * 30, startMins);
  if (nextMins >= endMins) return null;
  const h = Math.floor(nextMins / 60), mn = nextMins % 60;
  const ampm = h >= 12 ? "PM" : "AM", hh = h % 12 === 0 ? 12 : h % 12;
  return { date: todayStr, time: `${hh}:${mn.toString().padStart(2, "0")} ${ampm}` };
}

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
      const res = await apiRequestWithTimeout("POST", "/api/expert/book-for-patient", {
        privatePatientId: patientId, appointmentDate: date, appointmentTime: time, mode, notes: notes.trim() || undefined,
      }, BOOKING_TIMEOUT_MS);
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error((b as any).error || "Failed to book"); }
      return res.json();
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] }); onBooked(); },
    onError: (e: any) => setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message || "Something went wrong")),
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
            {(() => {
              const slot = getNextAvailableSlot();
              if (!slot) return null;
              return (
                <TouchableOpacity style={bk.nextAvailBtn} onPress={() => { setDate(slot.date); setTime(slot.time); }} activeOpacity={0.85}>
                  <Ionicons name="flash" size={14} color={Colors.primary} />
                  <Text style={bk.nextAvailText}>Next Available · Today {slot.time}</Text>
                </TouchableOpacity>
              );
            })()}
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
        <View style={m.container}>
          <View style={m.header}>
            <View>
              <Text style={m.title}>Reschedule Appointment</Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 }}>
                Pick a new date, time, and mode
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={[m.body, { gap: 0 }]} keyboardShouldPersistTaps="handled">
            {error ? (
              <View style={m.errorBox}>
                <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
                <Text style={m.errorText}>{error}</Text>
              </View>
            ) : null}
            <Text style={m.label}>New Date *</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
              {DATES.map(d => (
                <TouchableOpacity key={d.value} onPress={() => setDate(d.value)} style={[bk.dateChip, date === d.value && bk.dateChipActive]} activeOpacity={0.85}>
                  <Text style={[bk.dateDay, date === d.value && bk.dateTextActive]}>{d.label}</Text>
                  <Text style={[bk.dateSub, date === d.value && bk.dateTextActive]}>{d.sub}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={[m.label, { marginTop: 18 }]}>New Time *</Text>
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
          </ScrollView>
          <View style={m.footer}>
            <TouchableOpacity style={m.cancelBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={m.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[m.saveBtn, mutation.isPending && { opacity: 0.6 }]}
              onPress={() => mutation.mutate()}
              disabled={mutation.isPending}
              activeOpacity={0.85}
            >
              {mutation.isPending
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={m.saveText}>Confirm Reschedule</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Moods / Journal Tab ───────────────────────────────────────────────────────

const MOOD_META: Record<string, { emoji: string; label: string; color: string }> = {
  happy:    { emoji: "😄", label: "Very Happy", color: "#43A047" },
  calm:     { emoji: "🙂", label: "Happy",      color: "#66BB6A" },
  stressed: { emoji: "😐", label: "Neutral",    color: "#42A5F5" },
  sad:      { emoji: "😟", label: "Sad",        color: "#FB8C00" },
  angry:    { emoji: "😡", label: "Very Sad",   color: "#E53935" },
};
const MOOD_VAL: Record<string, number> = { happy: 5, calm: 4, stressed: 3, sad: 2, angry: 1 };
const MOOD_KEYS = ["happy", "calm", "stressed", "sad", "angry"];
const CHART_BAR_H = 96;

function moodBarColor(avg: number): string {
  if (avg >= 4.5) return "#43A047";
  if (avg >= 3.5) return "#66BB6A";
  if (avg >= 2.5) return "#42A5F5";
  if (avg >= 1.5) return "#FB8C00";
  return "#E53935";
}

function MoodsJournalTab({ patientId }: { patientId: number }) {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const { data: moodData = [], isLoading: moodLoading } = useQuery<any[]>({
    queryKey: ["/api/expert/private-patients", patientId, "mood"],
    refetchInterval: 30000,
  });

  const days = period === "week" ? 7 : 30;

  const buckets = useMemo(() => {
    const now = new Date();
    return Array.from({ length: days }, (_, i) => {
      const d = subDays(now, days - 1 - i);
      const dateStr = format(d, "yyyy-MM-dd");
      const dayMoods = moodData.filter((m: any) => format(new Date(m.createdAt), "yyyy-MM-dd") === dateStr);
      const avg = dayMoods.length > 0
        ? dayMoods.reduce((sum: number, m: any) => sum + (MOOD_VAL[m.mood] ?? 3), 0) / dayMoods.length
        : 0;
      return {
        label: period === "week" ? format(d, "EEE") : format(d, "d"),
        avg,
        count: dayMoods.length,
      };
    });
  }, [moodData, period, days]);

  const breakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    moodData.forEach((m: any) => { counts[m.mood] = (counts[m.mood] || 0) + 1; });
    return counts;
  }, [moodData]);

  const notConnected = moodData.length === 0 && !moodLoading;
  const labelStep = period === "week" ? 1 : 5;

  return (
    <>
      {/* ── Mood Chart ── */}
      <View style={s.card}>
        <View style={{ padding: 16 }}>
          {/* Header */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="heart-outline" size={15} color={Colors.primary} />
              </View>
              <Text style={{ fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary }}>Mood Trends</Text>
            </View>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {(["week", "month"] as const).map(p => (
                <TouchableOpacity
                  key={p}
                  onPress={() => setPeriod(p)}
                  style={{
                    paddingHorizontal: 12, paddingVertical: 5, borderRadius: 20,
                    backgroundColor: period === p ? Colors.primary : "#F0F0F0",
                  }}
                >
                  <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: period === p ? "#fff" : Colors.textSecondary }}>
                    {p === "week" ? "Week" : "Month"}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {moodLoading ? (
            <ActivityIndicator color={Colors.primary} style={{ marginVertical: 28 }} />
          ) : notConnected ? (
            <View style={{ alignItems: "center", paddingVertical: 24 }}>
              <Text style={{ fontSize: 28, marginBottom: 10 }}>📱</Text>
              <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 4 }}>Not connected</Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 20 }}>
                Mood data will appear once the patient logs in with this email address.
              </Text>
            </View>
          ) : moodData.length === 0 ? (
            <View style={{ alignItems: "center", paddingVertical: 24 }}>
              <Text style={{ fontSize: 28, marginBottom: 10 }}>📊</Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" }}>
                No mood entries logged in this period.
              </Text>
            </View>
          ) : (
            <>
              {/* Bar chart */}
              <View style={{ flexDirection: "row", alignItems: "flex-end", height: CHART_BAR_H + 22, gap: period === "week" ? 5 : 2 }}>
                {buckets.map((b, i) => {
                  const barH = b.count > 0 ? Math.max(10, (b.avg / 5) * CHART_BAR_H) : 4;
                  const color = b.count > 0 ? moodBarColor(b.avg) : "#EBEBEB";
                  const showLabel = i % labelStep === 0 || i === buckets.length - 1;
                  return (
                    <View key={i} style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", height: CHART_BAR_H + 22 }}>
                      <View style={{ width: "80%", height: barH, borderRadius: 4, backgroundColor: color }} />
                      {showLabel ? (
                        <Text style={{ fontSize: 9, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4, textAlign: "center" }}>{b.label}</Text>
                      ) : (
                        <View style={{ height: 16 }} />
                      )}
                    </View>
                  );
                })}
              </View>

              {/* Y-axis labels on right */}
              <View style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: 8, gap: 6, flexWrap: "wrap" }}>
                {[
                  { emoji: "😄", label: "Very Happy", min: 4.5 },
                  { emoji: "🙂", label: "Happy",      min: 3.5 },
                  { emoji: "😐", label: "Neutral",    min: 2.5 },
                  { emoji: "😟", label: "Sad",        min: 1.5 },
                  { emoji: "😡", label: "Very Sad",   min: 0   },
                ].map(y => (
                  <Text key={y.label} style={{ fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight }}>{y.emoji} {y.label}</Text>
                ))}
              </View>

              {/* Breakdown pills */}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
                {MOOD_KEYS.filter(k => breakdown[k] > 0).map(k => {
                  const m = MOOD_META[k];
                  return (
                    <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: m.color + "18", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 }}>
                      <Text style={{ fontSize: 14 }}>{m.emoji}</Text>
                      <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: m.color }}>{m.label}</Text>
                      <View style={{ backgroundColor: m.color, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 }}>
                        <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: "#fff" }}>{breakdown[k]}</Text>
                      </View>
                    </View>
                  );
                })}
              </View>

              <Text style={{ fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 10 }}>
                {moodData.length} mood {moodData.length === 1 ? "entry" : "entries"} total
              </Text>
            </>
          )}
        </View>
      </View>

    </>
  );
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function PatientDetail() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const patientId = Number(id);
  const tabScrollRef = useRef<ScrollView>(null);

  const [activeTab, setActiveTab] = useState<Tab>("Personal Details");
  const [editVisible, setEditVisible] = useState(false);
  const [bookVisible, setBookVisible] = useState(false);

  const [rescheduleAppt, setRescheduleAppt] = useState<Appointment | null>(null);
  const [notesAppt, setNotesAppt] = useState<Appointment | null>(null);
  const [notesMode, setNotesMode] = useState<ApptNoteMode>("complete");
  const [sessionNoteModalVisible, setSessionNoteModalVisible] = useState(false);
  const [editSessionNote, setEditSessionNote] = useState<ManualSessionNote | null>(null);
  const [confirmSessionNote, setConfirmSessionNote] = useState(false);
  const [sessionNoteConfirmError, setSessionNoteConfirmError] = useState("");
  const [sessionNoteCreating, setSessionNoteCreating] = useState(false);
  const [complaint, setComplaint] = useState("");
  const [complaintSaved, setComplaintSaved] = useState(false);
  const [complaintEditing, setComplaintEditing] = useState(false);
  const [history, setHistory] = useState("");
  const [historySaved, setHistorySaved] = useState(false);
  const [historyEditing, setHistoryEditing] = useState(false);
  const [treatment, setTreatment] = useState("");
  const [treatmentSaved, setTreatmentSaved] = useState(false);
  const [treatmentEditing, setTreatmentEditing] = useState(false);
  const [currentDx, setCurrentDx] = useState("");
  const [currentDxSaved, setCurrentDxSaved] = useState(false);
  const [currentDxEditing, setCurrentDxEditing] = useState(false);

  // Medical History tab state
  const [medHist, setMedHist] = useState({
    pastPsychiatricHistory: "", medicalConditions: "",
    allergies: "", currentMedications: "",
    familyHistory: "", substanceUseHistory: "",
  });
  const [medHistEditField, setMedHistEditField] = useState<string | null>(null);
  const [medHistSavedField, setMedHistSavedField] = useState<string | null>(null);

  // MH History extended fields state
  const [mhExtra, setMhExtra] = useState({
    previousHospitalizations: "", traumaHistory: "", sleepPatterns: "",
    appetiteChanges: "", substanceAbuseHistory: "", copingMechanisms: "",
    supportSystem: "", currentStressors: "", treatmentGoals: "",
  });
  const [mhExtraEditField, setMhExtraEditField] = useState<string | null>(null);
  const [mhExtraSavedField, setMhExtraSavedField] = useState<string | null>(null);

  // Select-based MH fields
  const [suicidalIdeation, setSuicidalIdeation] = useState("");
  const [suicidalIdeationSaved, setSuicidalIdeationSaved] = useState(false);
  const [selfHarmHistory, setSelfHarmHistory] = useState("");
  const [selfHarmHistorySaved, setSelfHarmHistorySaved] = useState(false);

  const qc = useQueryClient();

  const { data: patients = [], isLoading } = useQuery<PrivatePatient[]>({
    queryKey: ["/api/expert/private-patients"],
  });
  const { data: allAppts = [] } = useQuery<Appointment[]>({
    queryKey: ["/api/expert/appointments"],
  });
  const patient = patients.find(p => p.id === patientId) ?? null;
  const { data: caseReportsList = [] } = useQuery<CaseReport[]>({
    queryKey: ["/api/expert/private-patients", patientId, "case-reports"],
    enabled: !!patientId,
  });
  const { data: sessionNotesList = [], isLoading: sessionNotesLoading } = useQuery<ManualSessionNote[]>({
    queryKey: ["/api/expert/private-patients", patientId, "session-notes"],
    enabled: !!patientId,
  });

  useEffect(() => {
    if (patient) {
      setComplaint(patient.chiefComplaint ?? "");
      setComplaintSaved(false);
      setHistory(patient.historyOfIllness ?? "");
      setHistorySaved(false);
      setTreatment(patient.treatmentPlan ?? "");
      setTreatmentSaved(false);
      setCurrentDx(patient.currentDiagnosis ?? "");
      setCurrentDxSaved(false);
      setMedHist({
        pastPsychiatricHistory: patient.pastPsychiatricHistory ?? "",
        medicalConditions: patient.medicalConditions ?? "",
        allergies: patient.allergies ?? "",
        currentMedications: patient.currentMedications ?? "",
        familyHistory: patient.familyHistory ?? "",
        substanceUseHistory: patient.substanceUseHistory ?? "",
      });
      setMedHistEditField(null);
      setMedHistSavedField(null);
      setMhExtra({
        previousHospitalizations: patient.previousHospitalizations ?? "",
        traumaHistory: patient.traumaHistory ?? "",
        sleepPatterns: patient.sleepPatterns ?? "",
        appetiteChanges: patient.appetiteChanges ?? "",
        substanceAbuseHistory: patient.substanceAbuseHistory ?? "",
        copingMechanisms: patient.copingMechanisms ?? "",
        supportSystem: patient.supportSystem ?? "",
        currentStressors: patient.currentStressors ?? "",
        treatmentGoals: patient.treatmentGoals ?? "",
      });
      setMhExtraEditField(null);
      setMhExtraSavedField(null);
      setSuicidalIdeation(patient.suicidalIdeation ?? "");
      setSuicidalIdeationSaved(false);
      setSelfHarmHistory(patient.selfHarmHistory ?? "");
      setSelfHarmHistorySaved(false);
    }
  }, [patient?.id]);

  const saveComplaint = async () => {
    if (!patient) return;
    setComplaintEditing(false);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { chiefComplaint: complaint });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setComplaintSaved(true);
        setTimeout(() => setComplaintSaved(false), 2000);
      }
    } catch {}
  };

  const startEditComplaint = () => setComplaintEditing(true);

  const saveHistory = async () => {
    if (!patient) return;
    setHistoryEditing(false);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { historyOfIllness: history });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setHistorySaved(true);
        setTimeout(() => setHistorySaved(false), 2000);
      }
    } catch {}
  };

  const saveTreatment = async () => {
    if (!patient) return;
    setTreatmentEditing(false);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { treatmentPlan: treatment });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setTreatmentSaved(true);
        setTimeout(() => setTreatmentSaved(false), 2000);
      }
    } catch {}
  };

  const saveCurrentDx = async () => {
    if (!patient) return;
    setCurrentDxEditing(false);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { currentDiagnosis: currentDx });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setCurrentDxSaved(true);
        setTimeout(() => setCurrentDxSaved(false), 2000);
      }
    } catch {}
  };

  const saveMedHistField = async (field: keyof typeof medHist) => {
    if (!patient) return;
    setMedHistEditField(null);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { [field]: medHist[field] });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setMedHistSavedField(field);
        setTimeout(() => setMedHistSavedField(null), 2000);
      }
    } catch {}
  };

  const saveMhExtraField = async (field: keyof typeof mhExtra) => {
    if (!patient) return;
    setMhExtraEditField(null);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { [field]: mhExtra[field] });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setMhExtraSavedField(field);
        setTimeout(() => setMhExtraSavedField(null), 2000);
      }
    } catch {}
  };

  const saveSuicidalIdeation = async (value: string) => {
    if (!patient) return;
    setSuicidalIdeation(value);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { suicidalIdeation: value });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setSuicidalIdeationSaved(true);
        setTimeout(() => setSuicidalIdeationSaved(false), 2000);
      }
    } catch {}
  };

  const saveSelfHarmHistory = async (value: string) => {
    if (!patient) return;
    setSelfHarmHistory(value);
    try {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/private-patients/${patient.id}`, { selfHarmHistory: value });
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] });
        setSelfHarmHistorySaved(true);
        setTimeout(() => setSelfHarmHistorySaved(false), 2000);
      }
    } catch {}
  };

  const patientAppts = allAppts.filter(a => {
    if (!patient) return false;
    // Match 1: appointment belongs to patient's linked user account
    if (patient.linkedUserId && a.userId && a.userId === patient.linkedUserId) return true;
    // Match 2: userName/patientName field matches patient name
    const nameMatch = (a.userName ?? a.patientName ?? "").toLowerCase() === patient.name.toLowerCase();
    if (nameMatch) return true;
    // Match 3: notes contain "[For: <patient name>]" — expert-booked appointments
    // are stored under the doctor's userId but tagged with the patient name in notes
    const forPrefix = `[for: ${patient.name.toLowerCase()}]`;
    const notesLower = (a.notes ?? "").toLowerCase();
    return notesLower.startsWith(forPrefix) || notesLower.includes(forPrefix);
  }).sort((a, b) => b.appointmentDate.localeCompare(a.appointmentDate));

  const apptUpdateMutation = useMutation({
    mutationFn: async ({ id, status }: { id: number; status: string }) => {
      const res = await apiRequestWithTimeout("PUT", `/api/expert/appointments/${id}`, { status });
      return res.json();
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] }); },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Failed to update");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequestWithTimeout("DELETE", `/api/expert/private-patients/${patientId}`);
      if (!res.ok && res.status !== 204) throw new Error("Failed to delete");
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] }); router.back(); },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not delete patient");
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
  const apptStatusStyle = (st: string) => {
    switch (st) {
      case "Confirmed": return { bg: "#E3F2FD", text: "#1565C0" };
      case "Completed": return { bg: "#E8F5E9", text: "#2E7D32" };
      case "Cancelled": return { bg: "#FFEBEE", text: "#C62828" };
      default:          return { bg: "#FFF8E1", text: "#F57F17" };
    }
  };
  const apptFormatDate = (iso: string) => {
    try {
      const d = parseISO(iso);
      if (isToday(d)) return "Today";
      if (isTomorrow(d)) return "Tomorrow";
      return format(d, "EEE, MMM d");
    } catch { return iso; }
  };
  const apptModeIcon = (mode: string): keyof typeof Ionicons.glyphMap => {
    if (mode?.includes("Video")) return "videocam-outline";
    if (mode?.includes("Audio")) return "call-outline";
    if (mode?.includes("Chat")) return "chatbubble-outline";
    if (mode?.includes("Home")) return "home-outline";
    return "medical-outline";
  };
  const apptConfirmAction = (title: string, message: string, onYes: () => void) => {
    if (Platform.OS === "web") { if (window.confirm(`${title}\n\n${message}`)) onYes(); }
    else Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: "Yes", onPress: onYes }]);
  };

  return (
    <View style={[s.container, { paddingTop: topPad }]}>

      {/* ── Hero Header ── */}
      <View style={s.hero}>
        {/* Top bar */}
        <View style={s.topBar}>
          <TouchableOpacity onPress={() => router.push("/(expert)/patients")} style={s.iconBtn} hitSlop={{ top:10,bottom:10,left:10,right:10 }}>
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </TouchableOpacity>
          <Text style={s.heroTitle}>Patient Profile</Text>
          <View style={s.iconBtn} />
        </View>

        {/* Avatar + info + chat button — row */}
        <View style={s.heroBody}>
          <View style={[s.avatar, { backgroundColor: color }]}>
            <Text style={s.avatarText}>{initials(patient.name)}</Text>
          </View>
          <View style={s.heroInfo}>
            <Text style={s.heroName} numberOfLines={2}>{patient.name}</Text>
            {(patient.gender || patient.age) ? (
              <Text style={s.heroSub}>
                {[patient.gender, patient.age ? `${patient.age} yrs` : null].filter(Boolean).join("  ·  ")}
              </Text>
            ) : null}
            <Text style={s.heroDuration}>Since {format(parseISO(patient.createdAt), "d MMM yyyy")}</Text>
          </View>
          {patient?.linkedUserId ? (
            <TouchableOpacity
              style={s.heroMsgBtn}
              hitSlop={{ top:10,bottom:10,left:10,right:10 }}
              onPress={async () => {
                try {
                  const res = await apiRequest("POST", "/api/dm/conversations/start", { patientUserId: patient.linkedUserId });
                  if (!res.ok) { const b = await res.json().catch(() => ({})); Alert.alert("Error", (b as any).error || "Cannot open chat"); return; }
                  const conv = await res.json();
                  router.push({ pathname: "/dm/[id]", params: { id: String(conv.id), name: patient.name } });
                } catch (e: any) { Alert.alert("Error", e.message); }
              }}
            >
              <Ionicons name="chatbubble-ellipses" size={20} color={Colors.primary} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* ── Underline Tab Bar ── */}
      <View style={s.tabBarWrap}>
        <ScrollView
          ref={tabScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.tabBarContent}
        >
          {TABS.map(tab => (
            <TouchableOpacity
              key={tab}
              style={s.tabItem}
              onPress={() => setActiveTab(tab)}
              activeOpacity={0.7}
            >
              <Text style={[s.tabLabel, activeTab === tab && s.tabLabelActive]}>{tab}</Text>
              {activeTab === tab && <View style={s.tabUnderline} />}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* ── Tab Content ── */}
      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>

        {/* Personal Details */}
        {activeTab === "Personal Details" && (
          <>
            <TouchableOpacity style={s.editRowBtn} onPress={() => setEditVisible(true)} activeOpacity={0.8}>
              <Ionicons name="create-outline" size={16} color={Colors.primary} />
              <Text style={s.editRowBtnText}>Edit Patient Info</Text>
              <Ionicons name="chevron-forward" size={16} color={Colors.primary} style={{ marginLeft: "auto" }} />
            </TouchableOpacity>


            {/* Profile photo */}
            {patient.profilePhoto ? (
              <View style={s.profilePhotoWrap}>
                <Image source={{ uri: new URL(patient.profilePhoto, getApiUrl()).toString() }} style={s.profilePhotoImg} />
              </View>
            ) : null}

            <Text style={s.sectionLabel}>Basic Info</Text>
            <View style={s.card}>
              <DetailRow icon="call-outline" label="Phone" value={patient.phone || "—"} />
              <View style={s.divider} />
              <DetailRow icon="mail-outline" label="Email" value={patient.email || "—"} />
              <View style={s.divider} />
              <DetailRow icon="person-outline" label="Age" value={patient.age ? `${patient.age} years` : "—"} />
              <View style={s.divider} />
              <DetailRow icon="transgender-outline" label="Gender" value={patient.gender || "—"} />
              <View style={s.divider} />
              <DetailRow icon="briefcase-outline" label="Occupation" value={patient.occupation || "—"} />
              <View style={s.divider} />
              <DetailRow icon="heart-circle-outline" label="Marital Status" value={patient.maritalStatus || "—"} />
              <View style={s.divider} />
              <DetailRow icon="language-outline" label="Preferred Language" value={patient.preferredLanguage || "—"} />
            </View>

            <Text style={s.sectionLabel}>Location</Text>
            <View style={s.card}>
              <DetailRow icon="location-outline" label="Address" value={patient.address || "—"} />
              <View style={s.divider} />
              <DetailRow icon="business-outline" label="City" value={patient.city || "—"} />
              <View style={s.divider} />
              <DetailRow icon="map-outline" label="PIN Code" value={patient.pinCode || "—"} />
              <View style={s.divider} />
              <DetailRow icon="flag-outline" label="Country" value={patient.country || "—"} />
            </View>

            <Text style={s.sectionLabel}>Emergency Contact</Text>
            <View style={s.card}>
              <DetailRow icon="person-add-outline" label="Name" value={patient.emergencyContactName || "—"} />
              <View style={s.divider} />
              <DetailRow icon="call-outline" label="Phone" value={patient.emergencyContactPhone || "—"} />
              <View style={s.divider} />
              <DetailRow icon="heart-outline" label="Relation" value={patient.emergencyContactRelation || "—"} />
            </View>

            <Text style={s.sectionLabel}>Notes</Text>
            <View style={s.card}>
              <Text style={s.notesText}>{patient.notes?.trim() || "No notes added yet."}</Text>
            </View>
          </>
        )}

        {/* Appointments */}
        {activeTab === "Appointments" && (
          patientAppts.length === 0 ? (
            <EmptyState icon="calendar-outline" title="No appointments yet" desc="Book an appointment using the button above." />
          ) : (
            <View style={{ gap: 10 }}>
              {patientAppts.map(a => {
                const st = apptStatusStyle(a.status);
                const notes = (a.notes ?? "").replace(/^\[For:\s*.+?\]\s*/, "").trim();
                return (
                  <View key={a.id} style={s.apptCard}>
                    <View style={s.apptCardHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.apptCardName} numberOfLines={1}>{patient?.name ?? a.userName ?? "Patient"}</Text>
                        {patient?.phone ? <Text style={s.apptCardPhone}>{patient.phone}</Text> : null}
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        {/^\[For:/i.test(a.notes ?? "") && (
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#EDE7F6", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 }}>
                            <Ionicons name="medkit-outline" size={11} color="#7B1FA2" />
                            <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#7B1FA2" }}>Expert Booked</Text>
                          </View>
                        )}
                        <View style={[s.apptStatusPill, { backgroundColor: st.bg }]}>
                          <Text style={[s.apptStatusText, { color: st.text }]}>{a.status}</Text>
                        </View>
                      </View>
                    </View>

                    <View style={s.apptCardRow}>
                      <Ionicons name="calendar-outline" size={14} color={Colors.textSecondary} />
                      <Text style={s.apptCardRowText}>{apptFormatDate(a.appointmentDate)} · {a.appointmentTime}</Text>
                      <Text style={s.apptCardDivider}>·</Text>
                      <Ionicons name={apptModeIcon(a.mode)} size={14} color={Colors.textSecondary} />
                      <Text style={s.apptCardRowText}>{a.mode}</Text>
                    </View>

                    {notes ? (
                      <View style={s.apptNotesBox}>
                        <Text style={s.apptNotesText}>{notes}</Text>
                      </View>
                    ) : null}

                    <View style={s.apptActionsRow}>
                      {a.status === "Pending" && (
                        <TouchableOpacity
                          style={[s.apptActionBtn, s.apptActionConfirm]}
                          onPress={() => apptConfirmAction("Confirm appointment", "Mark this appointment as confirmed?", () => apptUpdateMutation.mutate({ id: a.id, status: "Confirmed" }))}
                          activeOpacity={0.85}
                        >
                          <Ionicons name="checkmark-outline" size={14} color="#fff" />
                          <Text style={s.apptActionConfirmText}>Confirm</Text>
                        </TouchableOpacity>
                      )}
                      {(a.status === "Pending" || a.status === "Confirmed") && (
                        <>
                          <TouchableOpacity
                            style={[s.apptActionBtn, s.apptActionReschedule]}
                            onPress={() => setRescheduleAppt(a)}
                            activeOpacity={0.85}
                          >
                            <Ionicons name="calendar-outline" size={14} color="#7B1FA2" />
                            <Text style={s.apptActionRescheduleText}>Reschedule</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[s.apptActionBtn, s.apptActionDone]}
                            onPress={() => { setNotesAppt(a); setNotesMode("complete"); }}
                            activeOpacity={0.85}
                          >
                            <Ionicons name="checkmark-done-outline" size={14} color="#2E7D32" />
                            <Text style={s.apptActionDoneText}>Complete</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[s.apptActionBtn, s.apptActionCancel]}
                            onPress={() => apptConfirmAction("Cancel appointment", "Are you sure you want to cancel?", () => apptUpdateMutation.mutate({ id: a.id, status: "Cancelled" }))}
                            activeOpacity={0.85}
                          >
                            <Ionicons name="close-outline" size={14} color="#C62828" />
                            <Text style={s.apptActionCancelText}>Cancel</Text>
                          </TouchableOpacity>
                        </>
                      )}
                      {a.status === "Completed" && (
                        <TouchableOpacity
                          style={[s.apptActionBtn, s.apptActionNotes]}
                          onPress={() => { setNotesAppt(a); setNotesMode("edit"); }}
                          activeOpacity={0.85}
                        >
                          <Ionicons name="document-text-outline" size={14} color="#1565C0" />
                          <Text style={s.apptActionNotesText}>Session Notes</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )
        )}

        {/* Session Notes — inside Appointments tab */}
        {activeTab === "Appointments" && (
          <View style={{ marginTop: 16 }}>
            <View style={s.divider} />
            <View style={{ marginTop: 16, marginBottom: 12 }}>
              <Text style={{ fontSize: 15, fontFamily: "Inter_700Bold", color: "#1a1a1a" }}>Session Notes</Text>
            </View>

            {confirmSessionNote && (
              <View style={{ backgroundColor: "#FFF8E1", borderRadius: 10, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: "#FFD54F" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 }}>
                  <Ionicons name="wallet-outline" size={15} color="#F57F17" />
                  <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#F57F17", flex: 1 }}>₹50 will be deducted from your wallet</Text>
                </View>
                <Text style={{ fontSize: 12, color: "#6D4C41", fontFamily: "Inter_400Regular", marginBottom: 12 }}>
                  Adding a manual session note costs ₹50. Tap Continue to proceed and open the form.
                </Text>
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <TouchableOpacity
                    onPress={() => { setConfirmSessionNote(false); setSessionNoteConfirmError(""); }}
                    style={{ flex: 1, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: "#BDBDBD", alignItems: "center" }}
                    activeOpacity={0.8}
                    disabled={sessionNoteCreating}
                  >
                    <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#555" }}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={async () => {
                      if (!patient?.id || sessionNoteCreating) return;
                      setSessionNoteCreating(true);
                      setSessionNoteConfirmError("");
                      try {
                        const res = await apiRequestWithTimeout(
                          "POST",
                          `/api/expert/private-patients/${patient.id}/session-notes`,
                          { sessionDate: new Date().toISOString().slice(0, 10), sessionTime: "9:00 AM" }
                        );
                        const newNote: ManualSessionNote = await res.json();
                        setConfirmSessionNote(false);
                        setEditSessionNote(newNote);
                        setSessionNoteModalVisible(true);
                        qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patient.id, "session-notes"] });
                        qc.invalidateQueries({ queryKey: ["/api/expert/wallet"] });
                      } catch (e: any) {
                        if (isTimeoutError(e)) {
                          setSessionNoteConfirmError(TIMEOUT_MESSAGE);
                        } else {
                          // apiRequest throws with message "STATUS: body" for non-2xx responses
                          const raw = e?.message ?? "";
                          const bodyMatch = raw.match(/^\d+:\s*([\s\S]+)/);
                          if (bodyMatch) {
                            try {
                              const parsed = JSON.parse(bodyMatch[1]);
                              setSessionNoteConfirmError(parsed.error || "Could not create session note.");
                            } catch {
                              setSessionNoteConfirmError(raw || "Could not create session note.");
                            }
                          } else {
                            setSessionNoteConfirmError("Could not connect. Please try again.");
                          }
                        }
                      } finally {
                        setSessionNoteCreating(false);
                      }
                    }}
                    style={{ flex: 1, paddingVertical: 9, borderRadius: 8, backgroundColor: Colors.primary, alignItems: "center", opacity: sessionNoteCreating ? 0.6 : 1 }}
                    activeOpacity={0.8}
                    disabled={sessionNoteCreating}
                  >
                    {sessionNoteCreating
                      ? <ActivityIndicator size={13} color="#fff" />
                      : <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" }}>Continue</Text>}
                  </TouchableOpacity>
                </View>
                {sessionNoteConfirmError ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 8 }}>
                    <Ionicons name="alert-circle-outline" size={13} color="#C62828" />
                    <Text style={{ fontSize: 12, color: "#C62828", fontFamily: "Inter_400Regular", flex: 1 }}>{sessionNoteConfirmError}</Text>
                  </View>
                ) : null}
              </View>
            )}

            {sessionNotesLoading ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ marginTop: 12 }} />
            ) : sessionNotesList.length === 0 && !confirmSessionNote ? (
              <View style={{ alignItems: "center", paddingTop: 24, gap: 6 }}>
                <Ionicons name="document-text-outline" size={32} color="#ccc" />
                <Text style={{ fontSize: 13, fontFamily: "Inter_500Medium", color: "#aaa" }}>No session notes yet</Text>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                {sessionNotesList.map((note) => {
                  const dateLabel = note.sessionDate
                    ? (() => { try { return format(new Date(note.sessionDate), "d MMM yyyy"); } catch { return note.sessionDate; } })()
                    : "—";
                  return (
                    <View key={note.id} style={{ backgroundColor: "#fff", borderRadius: 12, padding: 14, borderWidth: 1, borderColor: "#e8e8e8" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Ionicons name="document-text-outline" size={15} color={Colors.primary} />
                          <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#1a1a1a" }}>{dateLabel}</Text>
                          {note.sessionTime ? <Text style={{ fontSize: 12, color: "#888", fontFamily: "Inter_400Regular" }}>· {note.sessionTime}</Text> : null}
                        </View>
                        <TouchableOpacity
                          onPress={() => { setEditSessionNote(note); setSessionNoteModalVisible(true); }}
                          style={{ padding: 4 }}
                          activeOpacity={0.7}
                        >
                          <Ionicons name="pencil-outline" size={16} color="#888" />
                        </TouchableOpacity>
                      </View>
                      {note.concernTargeted ? (
                        <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: "#555" }} numberOfLines={2}>
                          <Text style={{ fontFamily: "Inter_600SemiBold" }}>Concern: </Text>{note.concernTargeted}
                        </Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}

        {/* MH History */}
        {activeTab === "MH History" && (
          <>
            <View style={s.card}>
              <View style={s.complaintHeader}>
                <Ionicons name="document-text-outline" size={16} color={Colors.primary} />
                <Text style={s.complaintTitle}>Chief Complaint</Text>
                <TouchableOpacity
                  style={s.complaintEditBtn}
                  activeOpacity={0.7}
                  onPress={complaintEditing ? saveComplaint : startEditComplaint}
                >
                  <Ionicons name={complaintEditing ? "checkmark" : "create-outline"} size={16} color={Colors.primary} />
                </TouchableOpacity>
              </View>
              <View style={s.divider} />
              {complaintEditing ? (
                <TextInput
                  style={s.complaintInput}
                  placeholder="Describe the patient's primary complaint or reason for seeking care…"
                  placeholderTextColor={Colors.textLight}
                  value={complaint}
                  onChangeText={(v) => { setComplaint(v); setComplaintSaved(false); }}
                  onBlur={saveComplaint}
                  multiline
                  numberOfLines={6}
                  textAlignVertical="top"
                  autoFocus
                />
              ) : (
                <Text style={[s.complaintInput, { color: complaint ? Colors.textPrimary : Colors.textLight }]}>
                  {complaint || "Tap the edit icon to add a chief complaint…"}
                </Text>
              )}
              {complaintSaved && (
                <View style={s.complaintSavedBadge}>
                  <Ionicons name="checkmark-circle" size={13} color="#2E7D32" />
                  <Text style={s.complaintSavedText}>Saved</Text>
                </View>
              )}
            </View>
            {/* History of Present Illness */}
            <View style={s.card}>
              <View style={s.complaintHeader}>
                <Ionicons name="time-outline" size={16} color={Colors.primary} />
                <Text style={s.complaintTitle}>Previous Diagnoses</Text>
                <TouchableOpacity
                  style={s.complaintEditBtn}
                  activeOpacity={0.7}
                  onPress={historyEditing ? saveHistory : () => setHistoryEditing(true)}
                >
                  <Ionicons name={historyEditing ? "checkmark" : "create-outline"} size={16} color={Colors.primary} />
                </TouchableOpacity>
              </View>
              <View style={s.divider} />
              {historyEditing ? (
                <TextInput
                  style={s.complaintInput}
                  placeholder="Describe the history and progression of the illness…"
                  placeholderTextColor={Colors.textLight}
                  value={history}
                  onChangeText={(v) => { setHistory(v); setHistorySaved(false); }}
                  onBlur={saveHistory}
                  multiline
                  numberOfLines={6}
                  textAlignVertical="top"
                  autoFocus
                />
              ) : (
                <Text style={[s.complaintInput, { color: history ? Colors.textPrimary : Colors.textLight }]}>
                  {history || "Tap the edit icon to add history…"}
                </Text>
              )}
              {historySaved && (
                <View style={s.complaintSavedBadge}>
                  <Ionicons name="checkmark-circle" size={13} color="#2E7D32" />
                  <Text style={s.complaintSavedText}>Saved</Text>
                </View>
              )}
            </View>

            {/* Treatment Plan */}
            <View style={s.card}>
              <View style={s.complaintHeader}>
                <Ionicons name="medkit-outline" size={16} color={Colors.primary} />
                <Text style={s.complaintTitle}>Previous Therapy</Text>
                <TouchableOpacity
                  style={s.complaintEditBtn}
                  activeOpacity={0.7}
                  onPress={treatmentEditing ? saveTreatment : () => setTreatmentEditing(true)}
                >
                  <Ionicons name={treatmentEditing ? "checkmark" : "create-outline"} size={16} color={Colors.primary} />
                </TouchableOpacity>
              </View>
              <View style={s.divider} />
              {treatmentEditing ? (
                <TextInput
                  style={s.complaintInput}
                  placeholder="Outline the treatment plan, medications, or therapy goals…"
                  placeholderTextColor={Colors.textLight}
                  value={treatment}
                  onChangeText={(v) => { setTreatment(v); setTreatmentSaved(false); }}
                  onBlur={saveTreatment}
                  multiline
                  numberOfLines={6}
                  textAlignVertical="top"
                  autoFocus
                />
              ) : (
                <Text style={[s.complaintInput, { color: treatment ? Colors.textPrimary : Colors.textLight }]}>
                  {treatment || "Tap the edit icon to add a treatment plan…"}
                </Text>
              )}
              {treatmentSaved && (
                <View style={s.complaintSavedBadge}>
                  <Ionicons name="checkmark-circle" size={13} color="#2E7D32" />
                  <Text style={s.complaintSavedText}>Saved</Text>
                </View>
              )}
            </View>
            {/* Current Diagnosis */}
            <View style={s.card}>
              <View style={s.complaintHeader}>
                <Ionicons name="pulse-outline" size={16} color={Colors.primary} />
                <Text style={s.complaintTitle}>Current Diagnosis</Text>
                <TouchableOpacity
                  style={s.complaintEditBtn}
                  activeOpacity={0.7}
                  onPress={currentDxEditing ? saveCurrentDx : () => setCurrentDxEditing(true)}
                >
                  <Ionicons name={currentDxEditing ? "checkmark" : "create-outline"} size={16} color={Colors.primary} />
                </TouchableOpacity>
              </View>
              <View style={s.divider} />
              {currentDxEditing ? (
                <TextInput
                  style={s.complaintInput}
                  placeholder="Enter the current diagnosis…"
                  placeholderTextColor={Colors.textLight}
                  value={currentDx}
                  onChangeText={(v) => { setCurrentDx(v); setCurrentDxSaved(false); }}
                  onBlur={saveCurrentDx}
                  multiline
                  numberOfLines={6}
                  textAlignVertical="top"
                  autoFocus
                />
              ) : (
                <Text style={[s.complaintInput, { color: currentDx ? Colors.textPrimary : Colors.textLight }]}>
                  {currentDx || "Tap the edit icon to add current diagnosis…"}
                </Text>
              )}
              {currentDxSaved && (
                <View style={s.complaintSavedBadge}>
                  <Ionicons name="checkmark-circle" size={13} color="#2E7D32" />
                  <Text style={s.complaintSavedText}>Saved</Text>
                </View>
              )}
            </View>

            {/* Extended MH History fields */}
            {([
              { key: "previousHospitalizations", label: "Previous Hospitalizations", icon: "business-outline",     placeholder: "Any prior psychiatric or medical hospitalizations…" },
              { key: "traumaHistory",            label: "Trauma History",            icon: "shield-outline",       placeholder: "Significant traumatic events or PTSD history…" },
              { key: "sleepPatterns",            label: "Sleep Patterns",            icon: "moon-outline",         placeholder: "Sleep duration, quality, insomnia, hypersomnia…" },
              { key: "appetiteChanges",          label: "Appetite Changes",          icon: "restaurant-outline",   placeholder: "Changes in appetite, weight loss/gain…" },
              { key: "substanceAbuseHistory",    label: "Substance Abuse History",   icon: "leaf-outline",         placeholder: "Alcohol, drugs, or other substance use history…" },
              { key: "copingMechanisms",         label: "Coping Mechanisms",        icon: "flash-outline",        placeholder: "Current or past coping strategies used…" },
              { key: "supportSystem",            label: "Support System",            icon: "people-outline",       placeholder: "Family, friends, community, or professional support…" },
              { key: "currentStressors",         label: "Current Stressors",         icon: "alert-outline",        placeholder: "Work, relationship, financial, or life stressors…" },
              { key: "treatmentGoals",           label: "Treatment Goals",           icon: "trophy-outline",       placeholder: "Patient's goals for therapy or treatment…" },
            ] as { key: keyof typeof mhExtra; label: string; icon: any; placeholder: string }[]).map(({ key, label, icon, placeholder }) => (
              <View key={key} style={s.card}>
                <View style={s.complaintHeader}>
                  <Ionicons name={icon} size={16} color={Colors.primary} />
                  <Text style={s.complaintTitle}>{label}</Text>
                  <TouchableOpacity
                    style={s.complaintEditBtn}
                    activeOpacity={0.7}
                    onPress={() => mhExtraEditField === key ? saveMhExtraField(key) : setMhExtraEditField(key)}
                  >
                    <Ionicons name={mhExtraEditField === key ? "checkmark" : "create-outline"} size={16} color={Colors.primary} />
                  </TouchableOpacity>
                </View>
                <View style={s.divider} />
                {mhExtraEditField === key ? (
                  <TextInput
                    style={s.complaintInput}
                    placeholder={placeholder}
                    placeholderTextColor={Colors.textLight}
                    value={mhExtra[key]}
                    onChangeText={(v) => setMhExtra(prev => ({ ...prev, [key]: v }))}
                    onBlur={() => saveMhExtraField(key)}
                    multiline
                    numberOfLines={6}
                    textAlignVertical="top"
                    autoFocus
                  />
                ) : (
                  <Text style={[s.complaintInput, { color: mhExtra[key] ? Colors.textPrimary : Colors.textLight }]}>
                    {mhExtra[key] || `Tap the edit icon to add ${label.toLowerCase()}…`}
                  </Text>
                )}
                {mhExtraSavedField === key && (
                  <View style={s.complaintSavedBadge}>
                    <Ionicons name="checkmark-circle" size={13} color="#2E7D32" />
                    <Text style={s.complaintSavedText}>Saved</Text>
                  </View>
                )}
              </View>
            ))}

            {/* Suicidal Ideation – pill selector */}
            {([
              {
                field: "suicidalIdeation" as const,
                label: "Suicidal Ideation",
                icon: "warning-outline",
                color: "#C62828",
                options: ["None", "Passive", "Active – No Plan", "Active – With Plan", "Active – With Intent"],
                value: suicidalIdeation,
                saved: suicidalIdeationSaved,
                onSelect: saveSuicidalIdeation,
              },
              {
                field: "selfHarmHistory" as const,
                label: "Self-Harm History",
                icon: "bandage-outline",
                color: "#AD1457",
                options: ["None", "Past History", "Occasional", "Frequent", "Current"],
                value: selfHarmHistory,
                saved: selfHarmHistorySaved,
                onSelect: saveSelfHarmHistory,
              },
            ]).map(({ label, icon, color, options, value, saved, onSelect }) => (
              <View key={label} style={s.card}>
                <View style={s.complaintHeader}>
                  <Ionicons name={icon as any} size={16} color={color} />
                  <Text style={[s.complaintTitle, { color }]}>{label}</Text>
                  {saved && (
                    <View style={[s.complaintSavedBadge, { marginLeft: "auto" as any }]}>
                      <Ionicons name="checkmark-circle" size={13} color="#2E7D32" />
                      <Text style={s.complaintSavedText}>Saved</Text>
                    </View>
                  )}
                </View>
                <View style={s.divider} />
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
                  {options.map((opt) => {
                    const selected = value === opt;
                    return (
                      <TouchableOpacity
                        key={opt}
                        activeOpacity={0.75}
                        onPress={() => onSelect(selected ? "" : opt)}
                        style={{
                          paddingHorizontal: 12, paddingVertical: 6,
                          borderRadius: 20, borderWidth: 1.5,
                          borderColor: selected ? color : Colors.border,
                          backgroundColor: selected ? color + "18" : "transparent",
                        }}
                      >
                        <Text style={{ fontSize: 13, fontFamily: "Inter_500Medium", color: selected ? color : Colors.textSecondary }}>
                          {opt}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))}
          </>
        )}

        {/* Assessments */}
        {activeTab === "Assessments" && (
          <CaseReportsCard
            patient={patient}
            reports={caseReportsList}
            onUnlocked={() => qc.invalidateQueries({ queryKey: ["/api/expert/private-patients"] })}
            onReportSaved={() => qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patientId, "case-reports"] })}
          />
        )}

        {/* Medical History */}
        {activeTab === "Medical History" && (() => {
          const fields: { key: keyof typeof medHist; label: string; icon: any; placeholder: string }[] = [
            { key: "pastPsychiatricHistory", label: "Past Psychiatric History", icon: "clipboard-outline", placeholder: "Previous psychiatric conditions, hospitalisations, or treatments…" },
            { key: "medicalConditions",      label: "Medical Conditions",       icon: "fitness-outline",  placeholder: "Chronic illnesses, surgeries, or significant medical events…" },
            { key: "allergies",              label: "Allergies",                icon: "alert-circle-outline", placeholder: "Drug, food, or environmental allergies…" },
            { key: "currentMedications",     label: "Current Medications",      icon: "medkit-outline",   placeholder: "List medications, dosages, and prescribing doctors…" },
            { key: "familyHistory",          label: "Family History",           icon: "people-outline",   placeholder: "Relevant family mental health or medical history…" },
            { key: "substanceUseHistory",    label: "Substance Use History",    icon: "leaf-outline",     placeholder: "Tobacco, alcohol, recreational substances — past or present…" },
          ];
          return (
            <>
              {fields.map(({ key, label, icon, placeholder }) => (
                <View key={key} style={s.card}>
                  <View style={s.complaintHeader}>
                    <Ionicons name={icon} size={16} color={Colors.primary} />
                    <Text style={s.complaintTitle}>{label}</Text>
                    <TouchableOpacity
                      style={s.complaintEditBtn}
                      activeOpacity={0.7}
                      onPress={() => medHistEditField === key ? saveMedHistField(key) : setMedHistEditField(key)}
                    >
                      <Ionicons name={medHistEditField === key ? "checkmark" : "create-outline"} size={16} color={Colors.primary} />
                    </TouchableOpacity>
                  </View>
                  <View style={s.divider} />
                  {medHistEditField === key ? (
                    <TextInput
                      style={s.complaintInput}
                      placeholder={placeholder}
                      placeholderTextColor={Colors.textLight}
                      value={medHist[key]}
                      onChangeText={(v) => setMedHist(prev => ({ ...prev, [key]: v }))}
                      onBlur={() => saveMedHistField(key)}
                      multiline
                      numberOfLines={5}
                      textAlignVertical="top"
                      autoFocus
                    />
                  ) : (
                    <Text style={[s.complaintInput, { color: medHist[key] ? Colors.textPrimary : Colors.textLight }]}>
                      {medHist[key] || `Tap the edit icon to add ${label.toLowerCase()}…`}
                    </Text>
                  )}
                  {medHistSavedField === key && (
                    <View style={s.complaintSavedBadge}>
                      <Ionicons name="checkmark-circle" size={13} color="#2E7D32" />
                      <Text style={s.complaintSavedText}>Saved</Text>
                    </View>
                  )}
                </View>
              ))}
            </>
          );
        })()}

        {/* Home Work */}
        {activeTab === "Home Work" && (
          <HomeworkTab patient={patient} />
        )}

        {/* Mood */}
        {activeTab === "Mood" && (
          <MoodsJournalTab patientId={patientId} />
        )}

        {/* eRx */}
        {activeTab === "eRx" && (
          <PrescriptionsTab patient={patient} />
        )}

        {/* Documents */}
        {activeTab === "Documents" && (
          <DocumentsTab patient={patient} />
        )}

        {/* Package */}
        {activeTab === "Package" && (
          <ExpertPackageTab patient={patient} />
        )}

        <View style={{ height: 12 }} />
      </ScrollView>

      {/* ── Bottom action bar — only on Appointments tab ── */}
      {activeTab === "Appointments" && (
        <View style={[s.actionBar, { paddingBottom: insets.bottom + 8 }]}>
          <TouchableOpacity
            style={s.actionBarBookBtn}
            onPress={() => setBookVisible(true)}
            activeOpacity={0.85}
          >
            <Ionicons name="calendar-outline" size={16} color={Colors.primary} />
            <Text style={s.actionBarBookText}>Book Appt</Text>
          </TouchableOpacity>
        </View>
      )}

      <EditModal visible={editVisible} patient={patient} onClose={() => setEditVisible(false)} onSaved={() => setEditVisible(false)} />
      <BookingModal visible={bookVisible} patientId={patient.id} patientName={patient.name} onClose={() => setBookVisible(false)} onBooked={() => setBookVisible(false)} />
      <RescheduleModal visible={!!rescheduleAppt} appt={rescheduleAppt} onClose={() => setRescheduleAppt(null)} onSaved={() => setRescheduleAppt(null)} />
      <AppointmentNotesModal
        visible={!!notesAppt}
        appt={notesAppt}
        mode={notesMode}
        onClose={() => setNotesAppt(null)}
        onSaved={() => setNotesAppt(null)}
      />
      <ManualSessionNoteModal
        visible={sessionNoteModalVisible}
        patientId={patient.id}
        editNote={editSessionNote}
        onClose={() => { setSessionNoteModalVisible(false); setEditSessionNote(null); }}
        onSaved={() => {
          setSessionNoteModalVisible(false);
          setEditSessionNote(null);
          qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patient.id, "session-notes"] });
        }}
      />
    </View>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function DetailRow({ icon, label, value }: { icon: any; label: string; value: string }) {
  return (
    <View style={s.detailRow}>
      <View style={s.detailIcon}>
        <Ionicons name={icon} size={17} color={Colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.detailLabel}>{label}</Text>
        <Text style={s.detailValue}>{value}</Text>
      </View>
    </View>
  );
}

type PatientDocItem = {
  id: number;
  title: string;
  fileName: string;
  fileType: string;
  createdAt: string;
};

type SharedWorksheetItem = {
  shareId: number;
  worksheetId: number;
  title: string;
  description: string;
  fileName: string;
  fileType: string;
  sharedAt: string;
};

function docFileIcon(fileType: string): any {
  if (fileType === "application/pdf") return "document-text-outline";
  if (fileType.startsWith("image/")) return "image-outline";
  return "document-outline";
}

function docFileLabel(fileType: string): string {
  if (fileType === "application/pdf") return "PDF";
  if (fileType === "image/png") return "PNG";
  if (fileType.includes("jpeg") || fileType.includes("jpg")) return "JPEG";
  return (fileType.split("/")[1] ?? "FILE").toUpperCase();
}

// ── HomeworkTab ───────────────────────────────────────────────────────────────
function HomeworkTab({ patient }: { patient: PrivatePatient }) {
  const qc = useQueryClient();
  const [assignVisible, setAssignVisible] = useState(false);
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [expandedSubsHwId, setExpandedSubsHwId] = useState<number | null>(null);
  const [loadedSubs, setLoadedSubs] = useState<Record<number, any[]>>({});
  const [loadingSubs, setLoadingSubs] = useState<number | null>(null);

  const { data: homework = [], isLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/private-patients/${patient.id}/homework`],
  });

  async function toggleSubs(hwId: number) {
    if (expandedSubsHwId === hwId) { setExpandedSubsHwId(null); return; }
    setExpandedSubsHwId(hwId);
    if (loadedSubs[hwId] !== undefined) return;
    setLoadingSubs(hwId);
    try {
      const token = await getAuthTokenAsync();
      const res = await fetch(new URL(`/api/expert/homework/${hwId}/submissions`, getApiUrl()).toString(), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        const data = await res.json();
        setLoadedSubs(prev => ({ ...prev, [hwId]: data }));
      }
    } catch {} finally {
      setLoadingSubs(null);
    }
  }

  async function markReviewed(id: number) {
    setReviewingId(id);
    try {
      await apiRequestWithTimeout("PATCH", `/api/expert/homework/${id}`, {});
      qc.invalidateQueries({ queryKey: [`/api/expert/private-patients/${patient.id}/homework`] });
    } catch (e: any) {
      Alert.alert("Error", isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message ?? "Could not mark as reviewed."));
    } finally {
      setReviewingId(null);
    }
  }

  function confirmDelete(id: number) {
    Alert.alert("Delete Assignment", "Remove this homework assignment?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete", style: "destructive",
        onPress: async () => {
          setDeletingId(id);
          try {
            await apiRequestWithTimeout("DELETE", `/api/expert/homework/${id}`);
            qc.invalidateQueries({ queryKey: [`/api/expert/private-patients/${patient.id}/homework`] });
          } catch (e: any) {
            Alert.alert("Error", isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message ?? "Could not delete."));
          } finally {
            setDeletingId(null);
          }
        },
      },
    ]);
  }

  const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
    pending:   { bg: "#FFF3CD", text: "#856404" },
    submitted: { bg: "#D1ECF1", text: "#0C5460" },
    reviewed:  { bg: "#D4EDDA", text: "#155724" },
  };

  return (
    <>
      <TouchableOpacity
        style={hwS.assignBtn}
        onPress={() => setAssignVisible(true)}
        activeOpacity={0.8}
      >
        <Ionicons name="add" size={18} color="#fff" />
        <Text style={hwS.assignBtnText}>Assign Homework</Text>
      </TouchableOpacity>

      {isLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 24 }} />
      ) : homework.length === 0 ? (
        <EmptyState icon="home-outline" title="No homework yet" desc="Tap 'Assign Homework' to assign an activity or worksheet." />
      ) : (
        homework.map((hw: any) => {
          const sc = STATUS_COLORS[hw.status] ?? STATUS_COLORS.pending;
          return (
            <View key={hw.id} style={hwS.card}>
              <View style={hwS.cardTop}>
                <View style={[hwS.typeIcon, { backgroundColor: hw.type === "activity" ? Colors.primary + "15" : "#F59E0B20" }]}>
                  <Ionicons
                    name={hw.type === "activity" ? "flash-outline" : "layers-outline"}
                    size={18}
                    color={hw.type === "activity" ? Colors.primary : "#F59E0B"}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={hwS.cardTitle} numberOfLines={1}>
                    {hw.title || (hw.type === "worksheet" ? "Worksheet" : "Activity")}
                  </Text>
                  <Text style={hwS.cardMeta}>
                    {hw.type === "activity" ? "Activity" : "Worksheet"}
                    {hw.frequency ? ` · ${hw.frequency}` : ""}
                    {hw.repetition ? ` · ${hw.repetition}×` : ""}
                  </Text>
                </View>
                <View style={{ backgroundColor: sc.bg, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20 }}>
                  <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: sc.text, textTransform: "capitalize" }}>
                    {hw.status}
                  </Text>
                </View>
              </View>

              {!!hw.description && (
                <Text style={hwS.cardDesc} numberOfLines={2}>{hw.description}</Text>
              )}

              {!!hw.allowMultipleSubmissions && (
                <View style={hwS.multiSubBadge}>
                  <Ionicons name="layers-outline" size={11} color={Colors.primary} />
                  <Text style={hwS.multiSubBadgeText}>Multiple submissions allowed</Text>
                </View>
              )}

              {!hw.allowMultipleSubmissions && (hw.status === "submitted" || hw.status === "reviewed") && (
                <>
                  {!!hw.submittedAt && (
                    <Text style={hwS.submittedAt}>
                      Submitted {format(parseISO(hw.submittedAt), "d MMM yyyy, h:mm a")}
                    </Text>
                  )}
                  {!!hw.patientResponse && (
                    <View style={hwS.responseBox}>
                      <Text style={hwS.responseLabel}>Patient Response</Text>
                      <Text style={hwS.responseText}>{hw.patientResponse}</Text>
                    </View>
                  )}
                  {!!hw.patientFileUrl && (
                    <TouchableOpacity
                      style={hwS.fileLink}
                      onPress={() => Linking.openURL(new URL(hw.patientFileUrl, getApiUrl()).toString())}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="document-attach-outline" size={14} color={Colors.primary} />
                      <Text style={hwS.fileLinkText}>View Attached File</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {!!hw.allowMultipleSubmissions && (
                <>
                  <TouchableOpacity
                    style={hwS.viewSubsBtn}
                    onPress={() => toggleSubs(hw.id)}
                    activeOpacity={0.8}
                  >
                    {loadingSubs === hw.id
                      ? <ActivityIndicator size="small" color={Colors.primary} />
                      : <>
                          <Ionicons name={expandedSubsHwId === hw.id ? "chevron-up" : "chevron-down"} size={13} color={Colors.primary} />
                          <Text style={hwS.viewSubsBtnText}>
                            {expandedSubsHwId === hw.id ? "Hide Submissions" : "View Submissions"}
                            {loadedSubs[hw.id]?.length ? ` (${loadedSubs[hw.id].length})` : ""}
                          </Text>
                        </>
                    }
                  </TouchableOpacity>

                  {expandedSubsHwId === hw.id && (
                    <View style={hwS.subsList}>
                      {!loadedSubs[hw.id] && loadingSubs !== hw.id && (
                        <ActivityIndicator size="small" color={Colors.primary} style={{ marginVertical: 8 }} />
                      )}
                      {loadedSubs[hw.id]?.length === 0 && (
                        <Text style={hwS.subsEmptyText}>No submissions yet</Text>
                      )}
                      {(loadedSubs[hw.id] ?? []).map((sub: any, idx: number) => (
                        <View key={sub.id} style={hwS.subItem}>
                          <View style={hwS.subItemHeader}>
                            <View style={hwS.subItemBadge}>
                              <Text style={hwS.subItemBadgeText}>
                                #{(loadedSubs[hw.id]?.length ?? 0) - idx}
                              </Text>
                            </View>
                            <Text style={hwS.subItemDate}>
                              {format(parseISO(sub.submittedAt), "d MMM yyyy, h:mm a")}
                            </Text>
                          </View>
                          <Text style={hwS.subItemText}>{sub.response}</Text>
                          {!!sub.fileUrl && (
                            <TouchableOpacity
                              style={hwS.fileLink}
                              onPress={() => Linking.openURL(new URL(sub.fileUrl, getApiUrl()).toString())}
                              activeOpacity={0.8}
                            >
                              <Ionicons name="document-attach-outline" size={13} color={Colors.primary} />
                              <Text style={hwS.fileLinkText}>View Attachment</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      ))}
                    </View>
                  )}
                </>
              )}

              <View style={hwS.cardActions}>
                {hw.status === "submitted" && (
                  <TouchableOpacity
                    style={hwS.reviewBtn}
                    onPress={() => markReviewed(hw.id)}
                    disabled={reviewingId === hw.id}
                    activeOpacity={0.8}
                  >
                    {reviewingId === hw.id
                      ? <ActivityIndicator size="small" color="#155724" />
                      : <><Ionicons name="checkmark-circle-outline" size={14} color="#155724" /><Text style={hwS.reviewBtnText}>Mark Reviewed</Text></>
                    }
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={hwS.deleteBtn}
                  onPress={() => confirmDelete(hw.id)}
                  disabled={deletingId === hw.id}
                  activeOpacity={0.8}
                >
                  {deletingId === hw.id
                    ? <ActivityIndicator size="small" color="#C62828" />
                    : <Ionicons name="trash-outline" size={15} color="#C62828" />
                  }
                </TouchableOpacity>
              </View>
            </View>
          );
        })
      )}

      <AssignHomeworkModal
        visible={assignVisible}
        patientId={patient.id}
        onClose={() => setAssignVisible(false)}
        onAssigned={() => setAssignVisible(false)}
      />
    </>
  );
}

const hwS = StyleSheet.create({
  assignBtn: {
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: Colors.primary, borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 11,
    alignSelf: "flex-start", marginBottom: 16,
  },
  assignBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  card: {
    backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2,
  },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 6 },
  typeIcon: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  cardMeta: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 },
  cardDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 8, lineHeight: 19 },
  responseBox: { backgroundColor: "#F0FDF4", borderRadius: 10, padding: 12, marginBottom: 10 },
  responseLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#155724", marginBottom: 4 },
  responseText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#155724", lineHeight: 18 },
  submittedAt: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginBottom: 6 },
  fileLink: {
    flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 8,
    borderWidth: 1, borderColor: Colors.primary + "50", backgroundColor: Colors.primary + "0C",
    paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, alignSelf: "flex-start",
  },
  fileLinkText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  cardActions: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  reviewBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5,
    backgroundColor: "#D4EDDA", paddingVertical: 8, borderRadius: 10,
  },
  reviewBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#155724" },
  deleteBtn: {
    width: 36, height: 36, borderRadius: 10,
    backgroundColor: "#FFEBEE", alignItems: "center", justifyContent: "center",
  },
  multiSubBadge: {
    flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 8,
    backgroundColor: Colors.primary + "12", borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 4, alignSelf: "flex-start",
  },
  multiSubBadgeText: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.primary },
  viewSubsBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5,
    borderWidth: 1, borderColor: Colors.primary + "40", borderRadius: 10,
    paddingVertical: 8, marginTop: 4, backgroundColor: Colors.primary + "08",
  },
  viewSubsBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  subsList: { marginTop: 8, gap: 8 },
  subsEmptyText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", paddingVertical: 8 },
  subItem: {
    backgroundColor: "#F9FAFB", borderRadius: 10, padding: 12,
    borderWidth: 1, borderColor: "#E5E7EB",
  },
  subItemHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  subItemBadge: { backgroundColor: Colors.primary + "20", borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  subItemBadgeText: { fontSize: 10, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  subItemDate: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, flex: 1 },
  subItemText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#374151", lineHeight: 18 },
});

function DocumentsTab({ patient }: { patient: PrivatePatient }) {
  const qc = useQueryClient();
  const [uploadVisible, setUploadVisible] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [pickedFile, setPickedFile] = useState<{ name: string; type: string; base64: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const { data: docs = [], isLoading } = useQuery<PatientDocItem[]>({
    queryKey: [`/api/expert/private-patients/${patient.id}/documents`],
  });

  const { data: sharedWorksheets = [] } = useQuery<SharedWorksheetItem[]>({
    queryKey: [`/api/expert/private-patients/${patient.id}/worksheet-shares`],
  });

  async function downloadWsToCache(ws: SharedWorksheetItem): Promise<string> {
    const apiUrl = new URL(`/api/worksheets/${ws.worksheetId}/download`, getApiUrl()).toString();
    const token = getAuthToken();
    const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
    const ext = ws.fileName.split(".").pop() ?? "bin";
    const localPath = `${FileSystem.cacheDirectory}ws_${ws.worksheetId}.${ext}`;
    const { uri } = await FileSystem.downloadAsync(apiUrl, localPath, { headers: authHeaders });
    return uri;
  }

  async function openWorksheet(ws: SharedWorksheetItem) {
    if (wsViewingId !== null) return;
    if (Platform.OS === "web") {
      setWsViewingId(ws.shareId);
      try {
        const apiUrl = new URL(`/api/worksheets/${ws.worksheetId}/download`, getApiUrl()).toString();
        const token = getAuthToken();
        const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
        const resp = await fetch(apiUrl, { headers: authHeaders, credentials: "include" });
        if (!resp.ok) throw new Error(`${resp.status}: ${resp.statusText}`);
        const blob = await resp.blob();
        await webShareOrDownload(blob, ws.fileName, ws.fileType, ws.title);
      } catch (e: any) {
        Alert.alert("Error", e.message ?? "Could not open worksheet.");
      } finally {
        setWsViewingId(null);
      }
      return;
    }
    setWsViewingId(ws.shareId);
    try {
      const uri = await downloadWsToCache(ws);
      setViewerDoc({ uri, fileType: ws.fileType, title: ws.title, fileName: ws.fileName });
    } catch (e: any) {
      Alert.alert("Error", e.message ?? "Could not open worksheet.");
    } finally {
      setWsViewingId(null);
    }
  }

  async function shareWorksheet(ws: SharedWorksheetItem) {
    if (wsSharingId !== null) return;
    setWsSharingId(ws.shareId);
    try {
      if (Platform.OS === "web") {
        const apiUrl = new URL(`/api/worksheets/${ws.worksheetId}/download`, getApiUrl()).toString();
        const token = getAuthToken();
        const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
        const resp = await fetch(apiUrl, { headers: authHeaders, credentials: "include" });
        if (!resp.ok) throw new Error(`${resp.status}: ${resp.statusText}`);
        const blob = await resp.blob();
        await webShareOrDownload(blob, ws.fileName, ws.fileType, ws.title);
        return;
      }
      const uri = await downloadWsToCache(ws);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: ws.fileType, UTI: ws.fileType });
      } else {
        Alert.alert("Saved", uri);
      }
    } catch (e: any) {
      Alert.alert("Error", e.message ?? "Could not share worksheet.");
    } finally {
      setWsSharingId(null);
    }
  }

  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [sharingId, setSharingId] = useState<number | null>(null);
  const [viewerDoc, setViewerDoc] = useState<ViewerDoc | null>(null);
  const [wsViewingId, setWsViewingId] = useState<number | null>(null);
  const [wsSharingId, setWsSharingId] = useState<number | null>(null);

  interface NavigatorShare {
    share?: (data: { title?: string; files?: File[]; url?: string }) => Promise<void>;
    canShare?: (data?: { files?: File[] }) => boolean;
  }

  async function webShareOrDownload(blob: Blob, fileName: string, fileType: string, title: string) {
    const nav = navigator as Navigator & NavigatorShare;
    if (nav.share) {
      const file = new File([blob], fileName, { type: fileType });
      const canShare = !nav.canShare || nav.canShare({ files: [file] });
      if (canShare) {
        await nav.share({ files: [file], title });
        return;
      }
    }
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl; a.download = fileName;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);
  }

  async function downloadDocToCache(doc: PatientDocItem): Promise<string> {
    const apiUrl = new URL(
      `/api/expert/private-patients/${patient.id}/documents/${doc.id}/download`,
      getApiUrl()
    ).toString();
    const token = getAuthToken();
    const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
    const ext = doc.fileName.split(".").pop() ?? "bin";
    const localPath = `${FileSystem.cacheDirectory}doc_${doc.id}.${ext}`;
    const { uri } = await FileSystem.downloadAsync(apiUrl, localPath, { headers: authHeaders });
    return uri;
  }

  async function openDocument(doc: PatientDocItem) {
    if (downloadingId !== null) return;

    if (Platform.OS === "web") {
      setDownloadingId(doc.id);
      try {
        const apiUrl = new URL(
          `/api/expert/private-patients/${patient.id}/documents/${doc.id}/download`,
          getApiUrl()
        ).toString();
        const token = getAuthToken();
        const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
        const resp = await fetch(apiUrl, { headers: authHeaders, credentials: "include" });
        if (!resp.ok) throw new Error(`${resp.status}: ${resp.statusText}`);
        const blob = await resp.blob();
        await webShareOrDownload(blob, doc.fileName, doc.fileType, doc.title);
      } catch (e: any) {
        Alert.alert("Error", e.message ?? "Could not open document.");
      } finally {
        setDownloadingId(null);
      }
      return;
    }

    setDownloadingId(doc.id);
    try {
      const uri = await downloadDocToCache(doc);
      setViewerDoc({ uri, fileType: doc.fileType, title: doc.title, fileName: doc.fileName });
    } catch (e: any) {
      Alert.alert("Error", e.message ?? "Could not open document.");
    } finally {
      setDownloadingId(null);
    }
  }

  async function shareDocument(doc: PatientDocItem) {
    if (sharingId !== null) return;
    setSharingId(doc.id);
    try {
      if (Platform.OS === "web") {
        const apiUrl = new URL(
          `/api/expert/private-patients/${patient.id}/documents/${doc.id}/download`,
          getApiUrl()
        ).toString();
        const token = getAuthToken();
        const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
        const resp = await fetch(apiUrl, { headers: authHeaders, credentials: "include" });
        if (!resp.ok) throw new Error(`${resp.status}: ${resp.statusText}`);
        const blob = await resp.blob();
        await webShareOrDownload(blob, doc.fileName, doc.fileType, doc.title);
        return;
      }
      const uri = await downloadDocToCache(doc);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: doc.fileType, UTI: doc.fileType });
      } else {
        Alert.alert("Saved", uri);
      }
    } catch (e: any) {
      Alert.alert("Error", e.message ?? "Could not share document.");
    } finally {
      setSharingId(null);
    }
  }

  const deleteMut = useMutation({
    mutationFn: (docId: number) =>
      apiRequestWithTimeout("DELETE", new URL(`/api/expert/private-patients/${patient.id}/documents/${docId}`, getApiUrl()).toString()),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: [`/api/expert/private-patients/${patient.id}/documents`] }),
  });

  async function pickFile() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/png", "image/jpeg", "image/jpg"],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      let base64 = "";
      if (Platform.OS !== "web") {
        base64 = await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
      } else {
        const resp = await fetch(asset.uri);
        const blob = await resp.blob();
        base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve((reader.result as string).split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
      setPickedFile({ name: asset.name, type: asset.mimeType ?? "application/octet-stream", base64 });
      if (!docTitle) setDocTitle(asset.name.replace(/\.[^.]+$/, ""));
    } catch (e: any) {
      Alert.alert("Error", e.message);
    }
  }

  async function uploadDoc() {
    if (!pickedFile || !docTitle.trim()) return;
    setUploading(true);
    try {
      await apiRequestWithTimeout("POST", new URL(`/api/expert/private-patients/${patient.id}/documents`, getApiUrl()).toString(), {
        title: docTitle.trim(),
        fileName: pickedFile.name,
        fileType: pickedFile.type,
        fileData: pickedFile.base64,
      });
      qc.invalidateQueries({ queryKey: [`/api/expert/private-patients/${patient.id}/documents`] });
      setUploadVisible(false);
      setDocTitle("");
      setPickedFile(null);
    } catch (e: any) {
      Alert.alert("Upload failed", isTimeoutError(e) ? TIMEOUT_MESSAGE : e.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <Text style={{ fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary }}>Documents</Text>
        <TouchableOpacity
          onPress={() => { setUploadVisible(true); setDocTitle(""); setPickedFile(null); }}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 }}
        >
          <Ionicons name="cloud-upload-outline" size={16} color="#fff" />
          <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" }}>Upload</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 40 }} />
      ) : docs.length === 0 ? (
        <View style={s.emptyCard}>
          <View style={s.emptyIconWrap}>
            <Ionicons name="document-outline" size={28} color={Colors.primary} />
          </View>
          <Text style={s.emptyTitle}>No documents yet</Text>
          <Text style={s.emptyDesc}>Upload a document to share with this patient.</Text>
        </View>
      ) : (
        docs.map(doc => (
          <View key={doc.id} style={[s.card, { marginBottom: 10 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", padding: 14, gap: 12 }}>
              <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={docFileIcon(doc.fileType)} size={22} color={Colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary }} numberOfLines={1}>{doc.title}</Text>
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 }}>
                  {docFileLabel(doc.fileType)} · {format(new Date(doc.createdAt), "d MMM yyyy")}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                <TouchableOpacity
                  onPress={() => openDocument(doc)}
                  hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                  disabled={downloadingId === doc.id || sharingId === doc.id}
                >
                  {downloadingId === doc.id ? (
                    <ActivityIndicator size="small" color={Colors.primary} />
                  ) : (
                    <Ionicons name="eye-outline" size={20} color={Colors.primary} />
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => shareDocument(doc)}
                  hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                  disabled={downloadingId === doc.id || sharingId === doc.id}
                >
                  {sharingId === doc.id ? (
                    <ActivityIndicator size="small" color={Colors.textSecondary} />
                  ) : (
                    <Ionicons name="share-outline" size={20} color={Colors.textSecondary} />
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() =>
                    Alert.alert("Delete document", "Remove this document from the patient's portal?", [
                      { text: "Cancel", style: "cancel" },
                      { text: "Delete", style: "destructive", onPress: () => deleteMut.mutate(doc.id) },
                    ])
                  }
                  hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                >
                  <Ionicons name="trash-outline" size={18} color="#EF4444" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ))
      )}

      {sharedWorksheets.length > 0 && (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 20, marginBottom: 12 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: "#E5E7EB" }} />
            <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.6 }}>Shared Worksheets</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: "#E5E7EB" }} />
          </View>
          {sharedWorksheets.map(ws => (
            <View key={ws.shareId} style={[s.card, { marginBottom: 10 }]}>
              <View style={{ flexDirection: "row", alignItems: "center", padding: 14, gap: 12 }}>
                <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: "#F59E0B20", alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="layers-outline" size={22} color="#F59E0B" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary }} numberOfLines={1}>{ws.title}</Text>
                  <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 }}>
                    Worksheet · {format(new Date(ws.sharedAt), "d MMM yyyy")}
                  </Text>
                  {!!ws.description && (
                    <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 }} numberOfLines={1}>{ws.description}</Text>
                  )}
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                  <TouchableOpacity
                    onPress={() => openWorksheet(ws)}
                    hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                    disabled={wsViewingId === ws.shareId || wsSharingId === ws.shareId}
                  >
                    {wsViewingId === ws.shareId ? (
                      <ActivityIndicator size="small" color={Colors.primary} />
                    ) : (
                      <Ionicons name="eye-outline" size={20} color={Colors.primary} />
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => shareWorksheet(ws)}
                    hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                    disabled={wsViewingId === ws.shareId || wsSharingId === ws.shareId}
                  >
                    {wsSharingId === ws.shareId ? (
                      <ActivityIndicator size="small" color={Colors.textSecondary} />
                    ) : (
                      <Ionicons name="share-outline" size={20} color={Colors.textSecondary} />
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ))}
        </>
      )}

      <Modal visible={uploadVisible} transparent animationType="slide">
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" }}>
          <View style={{ backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40 }}>
            <Text style={{ fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 20 }}>Upload Document</Text>
            <Text style={{ fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 6 }}>Title</Text>
            <TextInput
              value={docTitle}
              onChangeText={setDocTitle}
              placeholder="e.g. Lab Report, Prescription"
              placeholderTextColor={Colors.textLight}
              style={{ borderWidth: 1.5, borderColor: "#E5E7EB", borderRadius: 12, padding: 12, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 16 }}
            />

            <TouchableOpacity
              onPress={pickFile}
              style={{ borderWidth: 1.5, borderColor: Colors.primary, borderRadius: 12, padding: 14, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: 8, marginBottom: 12 }}
            >
              <Ionicons name="attach-outline" size={20} color={Colors.primary} />
              <Text style={{ fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.primary }}>
                {pickedFile ? pickedFile.name : "Choose PDF, PNG or JPEG"}
              </Text>
            </TouchableOpacity>

            {pickedFile && (
              <View style={{ backgroundColor: Colors.primary + "10", borderRadius: 10, padding: 10, flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 16 }}>
                <Ionicons name={docFileIcon(pickedFile.type)} size={18} color={Colors.primary} />
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary, flex: 1 }} numberOfLines={1}>{pickedFile.name}</Text>
              </View>
            )}

            <View style={{ flexDirection: "row", gap: 12 }}>
              <TouchableOpacity
                onPress={() => { setUploadVisible(false); setDocTitle(""); setPickedFile(null); }}
                style={{ flex: 1, borderWidth: 1.5, borderColor: "#E5E7EB", borderRadius: 12, padding: 14, alignItems: "center" }}
              >
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={uploadDoc}
                disabled={!pickedFile || !docTitle.trim() || uploading}
                style={{ flex: 1, backgroundColor: !pickedFile || !docTitle.trim() || uploading ? "#D1D5DB" : Colors.primary, borderRadius: 12, padding: 14, alignItems: "center" }}
              >
                {uploading ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" }}>Upload</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <DocumentViewer doc={viewerDoc} onClose={() => setViewerDoc(null)} />
    </>
  );
}

function EmptyState({ icon, title, desc }: { icon: any; title: string; desc: string }) {
  return (
    <View style={s.emptyCard}>
      <View style={s.emptyIconWrap}>
        <Ionicons name={icon} size={28} color={Colors.primary} />
      </View>
      <Text style={s.emptyTitle}>{title}</Text>
      <Text style={s.emptyDesc}>{desc}</Text>
    </View>
  );
}

type CaseReport = {
  id: number; status: string; title: string; reportDate: string;
  chiefComplaint?: string | null; diagnosis?: string | null;
  treatmentPlan?: string | null; observations?: string | null;
  followUpDate?: string | null; assessmentScores?: string | null;
  behavioralObservations?: string | null; riskScreening?: string | null;
  clinicalImpression?: string | null; psychotherapyPlan?: string | null;
  createdAt: string;
};

function CaseReportsCard({ patient, reports, onUnlocked, onReportSaved }: {
  patient: PrivatePatient | null;
  reports: CaseReport[];
  onUnlocked: () => void;
  onReportSaved: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [formVisible, setFormVisible] = useState(false);
  const [editReport, setEditReport] = useState<CaseReport | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const [unlockError, setUnlockError] = useState("");
  const [createConfirming, setCreateConfirming] = useState(false);
  const [createWalletBal, setCreateWalletBal] = useState(0);
  const [createError, setCreateError] = useState("");
  const [generatingPdfId, setGeneratingPdfId] = useState<number | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<number | null>(null);
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [submittingId, setSubmittingId] = useState<number | null>(null);
  const [crPdfPreviewUrl, setCrPdfPreviewUrl] = useState<string | null>(null);
  const unlocked = !!patient?.caseReportsUnlocked;

  const { data: expertProfile } = useQuery<ExpertProfile>({ queryKey: ["/api/expert/me"] });

  // Case Reports are only available to Psychologists and Counselors
  const canAccessCaseReports = !expertProfile || expertProfile.expertType === "Psychologist" || expertProfile.expertType === "Counselor";

  const handleEdit = (r: CaseReport) => { setEditReport(r); setFormVisible(true); };

  const closeCrPdfPreview = () => {
    if (crPdfPreviewUrl) URL.revokeObjectURL(crPdfPreviewUrl);
    setCrPdfPreviewUrl(null);
  };

  const handleViewPdf = async (r: CaseReport) => {
    if (generatingPdfId) return;
    setGeneratingPdfId(r.id);
    try {
      if (Platform.OS === "web") {
        await generateAndShareCaseReportPdf(r, patient, expertProfile, "view", (html) => {
          const blob = new Blob([html], { type: "text/html" });
          const url = URL.createObjectURL(blob);
          setCrPdfPreviewUrl(url);
        });
      } else {
        await generateAndShareCaseReportPdf(r, patient, expertProfile, "view");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel"))
        Alert.alert("Error", "Could not generate PDF. Please try again.");
    } finally {
      setGeneratingPdfId(null);
    }
  };

  const handleApprove = async (r: CaseReport) => {
    if (approvingId) return;
    setApprovingId(r.id);
    try {
      await apiRequestWithTimeout("PATCH", `/api/expert/private-patients/${patient?.id}/case-reports/${r.id}`, { status: "approved" });
      onReportSaved();
    } catch (e: any) {
      Alert.alert("Error", isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not approve report."));
    } finally {
      setApprovingId(null);
    }
  };

  const handleSubmit = async (r: CaseReport) => {
    if (submittingId) return;
    setSubmittingId(r.id);
    try {
      await apiRequestWithTimeout("PATCH", `/api/expert/private-patients/${patient?.id}/case-reports/${r.id}`, { status: "submitted" });
      onReportSaved();
    } catch (e: any) {
      Alert.alert("Error", isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not submit report."));
    } finally {
      setSubmittingId(null);
    }
  };

  const handleDownloadPdf = async (r: CaseReport) => {
    if (downloadingPdfId) return;
    setDownloadingPdfId(r.id);
    try {
      await generateAndShareCaseReportPdf(r, patient, expertProfile, "download");
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel"))
        Alert.alert("Error", "Could not download PDF. Please try again.");
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const handleUnlock = async () => {
    if (!patient) return;
    setUnlockError("");
    setLoading(true);
    try {
      const res = await apiRequestWithTimeout("GET", "/api/expert/wallet");
      const data = await res.json();
      setWalletBalance(data.balance ?? 0);
    } catch {}
    setLoading(false);
    setConfirming(true);
  };

  const doUnlock = async () => {
    if (!patient) return;
    setUnlockError("");
    setLoading(true);
    try {
      await apiRequestWithTimeout(
        "POST",
        `/api/expert/private-patients/${patient.id}/unlock-feature`,
        { feature: "caseReports" }
      );
      setConfirming(false);
      onUnlocked();
    } catch (err: any) {
      if (isTimeoutError(err)) {
        setUnlockError(TIMEOUT_MESSAGE);
      } else {
        const msg = String(err?.message ?? "");
        if (msg.includes("402")) {
          setUnlockError("Insufficient wallet balance. Please top up and try again.");
        } else if (msg.includes("409")) {
          setConfirming(false);
          onUnlocked();
        } else {
          setUnlockError("Could not unlock. Please try again.");
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCreateNew = async () => {
    setCreateError("");
    setLoading(true);
    try {
      const res = await apiRequestWithTimeout("GET", "/api/expert/wallet");
      const data = await res.json();
      setCreateWalletBal(data.balance ?? 0);
    } catch {}
    setLoading(false);
    setCreateConfirming(true);
  };

  if (!canAccessCaseReports) return null;

  return (
    <>
      <View style={s.toolCard}>
        <View style={s.toolCardHeader}>
          {/* Icon + title */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <Ionicons name="document-text-outline" size={18} color={Colors.primary} />
            <Text style={s.toolCardTitle}>Case Reports</Text>
          </View>

          {unlocked ? (
            <View style={s.unlockedBadge}>
              <Ionicons name="checkmark-circle" size={12} color="#2E7D32" />
              <Text style={s.unlockedBadgeText}>Unlocked</Text>
            </View>
          ) : (
            <View style={[s.unlockedBadge, { backgroundColor: Colors.primary + "18" }]}>
              <Ionicons name="card-outline" size={12} color={Colors.primary} />
              <Text style={[s.unlockedBadgeText, { color: Colors.primary }]}>Paid</Text>
            </View>
          )}
        </View>

        {/* Unlock button — shown when not yet unlocked */}
        {!unlocked && !confirming && (
          <>
            <View style={s.divider} />
            <TouchableOpacity
              style={s.createReportBtn}
              activeOpacity={0.8}
              onPress={handleUnlock}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator size="small" color={Colors.primary} />
              ) : (
                <>
                  <Ionicons name="lock-open-outline" size={16} color={Colors.primary} />
                  <Text style={s.createReportBtnText}>Unlock Case Reports</Text>
                </>
              )}
            </TouchableOpacity>
          </>
        )}

        {/* Inline confirmation panel — no Alert needed */}
        {confirming && !unlocked && (
          <>
            <View style={s.divider} />
            <View style={s.confirmPanel}>
              <Text style={s.confirmTitle}>Unlock Case Reports?</Text>
              <View style={s.confirmRow}>
                <Text style={s.confirmLabel}>Cost</Text>
                <Text style={s.confirmValue}>₹50</Text>
              </View>
              <View style={s.confirmRow}>
                <Text style={s.confirmLabel}>Wallet Balance</Text>
                <Text style={s.confirmValue}>₹{Math.floor(walletBalance / 100)}</Text>
              </View>
              <View style={s.confirmRow}>
                <Text style={s.confirmLabel}>Balance After</Text>
                <Text style={[s.confirmValue, walletBalance < 5000 && { color: "#C62828" }]}>
                  ₹{Math.floor(walletBalance / 100) - 50}
                </Text>
              </View>
              {unlockError ? (
                <Text style={s.confirmError}>{unlockError}</Text>
              ) : null}
              {walletBalance < 5000 ? (
                <Text style={s.confirmError}>Insufficient balance. Please top up your wallet first.</Text>
              ) : null}
              <View style={s.confirmBtns}>
                <TouchableOpacity
                  style={s.confirmCancelBtn}
                  onPress={() => { setConfirming(false); setUnlockError(""); }}
                  disabled={loading}
                >
                  <Text style={s.confirmCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.confirmOkBtn, (loading || walletBalance < 5000) && { opacity: 0.5 }]}
                  onPress={doUnlock}
                  disabled={loading || walletBalance < 5000}
                >
                  {loading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={s.confirmOkText}>Confirm & Unlock</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </>
        )}

        {/* Pre-creation confirmation panel */}
        {createConfirming && unlocked && (
          <>
            <View style={s.divider} />
            <View style={s.confirmPanel}>
              <Text style={s.confirmTitle}>Create New Case Report?</Text>
              <View style={s.confirmRow}>
                <Text style={s.confirmLabel}>Cost per report</Text>
                <Text style={s.confirmValue}>₹50</Text>
              </View>
              <View style={s.confirmRow}>
                <Text style={s.confirmLabel}>Wallet Balance</Text>
                <Text style={s.confirmValue}>₹{Math.floor(createWalletBal / 100)}</Text>
              </View>
              <View style={s.confirmRow}>
                <Text style={s.confirmLabel}>Balance After</Text>
                <Text style={[s.confirmValue, createWalletBal < 5000 && { color: "#C62828" }]}>
                  ₹{Math.floor(createWalletBal / 100) - 50}
                </Text>
              </View>
              {createError ? <Text style={s.confirmError}>{createError}</Text> : null}
              {createWalletBal < 5000 ? (
                <Text style={s.confirmError}>Insufficient balance. Please top up your wallet first.</Text>
              ) : null}
              <View style={s.confirmBtns}>
                <TouchableOpacity
                  style={s.confirmCancelBtn}
                  onPress={() => { setCreateConfirming(false); setCreateError(""); }}
                >
                  <Text style={s.confirmCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.confirmOkBtn, createWalletBal < 5000 && { opacity: 0.5 }]}
                  onPress={() => { setCreateConfirming(false); setEditReport(null); setFormVisible(true); }}
                  disabled={createWalletBal < 5000}
                >
                  <Text style={s.confirmOkText}>Confirm & Create</Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        )}

        {/* Create New Report button — shown when unlocked, only for Psychologist/Counselor */}
        {unlocked && (
          <>
            <View style={s.divider} />
            {(expertProfile?.expertType === "Psychologist" || expertProfile?.expertType === "Counselor") && !createConfirming && (
              <TouchableOpacity
                style={s.createReportBtn}
                activeOpacity={0.8}
                onPress={handleCreateNew}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color={Colors.primary} />
                ) : (
                  <>
                    <Ionicons name="add-circle-outline" size={16} color={Colors.primary} />
                    <Text style={s.createReportBtnText}>Create New Report</Text>
                  </>
                )}
              </TouchableOpacity>
            )}

            {/* Reports list — eRx style cards */}
            {reports.length > 0 && (
              <View style={{ marginTop: 12, gap: 8 }}>
                {reports.map((r, idx) => (
                  <View key={r.id} style={rx.rxCard}>
                    {/* Card header — info row + status pill */}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4 }}>
                      <Ionicons name="document-text-outline" size={14} color={Colors.primary} />
                      <Text style={[rx.rxCardType, { fontWeight: "600", color: "#333" }]}>{patient?.name}</Text>
                      <Text style={{ fontSize: 11, color: "#aaa" }}>·</Text>
                      <Text style={[rx.rxCardType, { color: Colors.primary }]}>Report #{reports.length - idx}</Text>
                      <View style={{ flex: 1 }} />
                      <View style={[
                        { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1 },
                        r.status === "draft"     && { backgroundColor: "#FFF8E1", borderColor: "#F9A825" },
                        r.status === "submitted" && { backgroundColor: "#E3F2FD", borderColor: "#1565C0" },
                        r.status === "approved"  && { backgroundColor: "#edfaf3", borderColor: "#34c47c" },
                      ]}>
                        <Text style={[
                          { fontSize: 10, fontFamily: "Inter_600SemiBold" },
                          r.status === "draft"     && { color: "#F9A825" },
                          r.status === "submitted" && { color: "#1565C0" },
                          r.status === "approved"  && { color: "#1c7c47" },
                        ]}>
                          {r.status === "draft" ? "Draft" : r.status === "submitted" ? "Submitted" : "Approved"}
                        </Text>
                      </View>
                    </View>
                    <Text style={[rx.rxCardDate, { marginBottom: 10 }]}>{r.reportDate}</Text>

                    {/* Card footer — buttons per status */}
                    <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", borderTopWidth: 1, borderTopColor: "#f0f0f0", paddingTop: 10 }}>

                      {/* ── View PDF (draft + submitted + approved) ── */}
                      <TouchableOpacity
                        style={[rx.rxViewPdfBtn, { flex: 1, minWidth: 90, justifyContent: "center" }]}
                        onPress={() => handleViewPdf(r)}
                        activeOpacity={0.75}
                        disabled={generatingPdfId === r.id}
                      >
                        {generatingPdfId === r.id
                          ? <ActivityIndicator size={14} color={Colors.primary} />
                          : <Ionicons name="eye-outline" size={13} color={Colors.primary} />}
                        <Text style={rx.rxViewPdfBtnText}>
                          {generatingPdfId === r.id ? "Generating…" : "View"}
                        </Text>
                      </TouchableOpacity>

                      {/* ── Edit (draft + submitted only) ── */}
                      {(r.status === "draft" || r.status === "submitted") && (
                        <TouchableOpacity
                          style={[rx.rxEditBtn, { flex: 1, minWidth: 90, justifyContent: "center" }]}
                          onPress={() => handleEdit(r)}
                          activeOpacity={0.75}
                        >
                          <Ionicons name="create-outline" size={13} color={Colors.primary} />
                          <Text style={rx.rxViewPdfBtnText}>Edit</Text>
                        </TouchableOpacity>
                      )}

                      {/* ── Download (approved only) ── */}
                      {r.status === "approved" && (
                        <TouchableOpacity
                          style={[rx.rxViewPdfBtn, { flex: 1, minWidth: 90, justifyContent: "center" }]}
                          onPress={() => handleDownloadPdf(r)}
                          activeOpacity={0.75}
                          disabled={downloadingPdfId === r.id}
                        >
                          {downloadingPdfId === r.id
                            ? <ActivityIndicator size={14} color={Colors.primary} />
                            : <Ionicons name="download-outline" size={13} color={Colors.primary} />}
                          <Text style={rx.rxViewPdfBtnText}>
                            {downloadingPdfId === r.id ? "Saving…" : "Download"}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {/* ── Submit (draft only) ── */}
                      {r.status === "draft" && (
                        <TouchableOpacity
                          style={[rx.rxViewPdfBtn, { flex: 1, minWidth: 90, justifyContent: "center", backgroundColor: "#FFF3E0", borderColor: Colors.primary }]}
                          onPress={() => handleSubmit(r)}
                          activeOpacity={0.75}
                          disabled={submittingId === r.id}
                        >
                          {submittingId === r.id
                            ? <ActivityIndicator size={14} color={Colors.primary} />
                            : <Ionicons name="send-outline" size={13} color={Colors.primary} />}
                          <Text style={[rx.rxViewPdfBtnText, { color: Colors.primary }]}>
                            {submittingId === r.id ? "Submitting…" : "Submit"}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {/* ── Approve (submitted only) ── */}
                      {r.status === "submitted" && (
                        <TouchableOpacity
                          style={[rx.rxViewPdfBtn, { flex: 1, minWidth: 90, justifyContent: "center", backgroundColor: "#edfaf3", borderColor: "#34c47c" }]}
                          onPress={() => handleApprove(r)}
                          activeOpacity={0.75}
                          disabled={approvingId === r.id}
                        >
                          {approvingId === r.id
                            ? <ActivityIndicator size={14} color="#34c47c" />
                            : <Ionicons name="checkmark-circle-outline" size={13} color="#34c47c" />}
                          <Text style={[rx.rxViewPdfBtnText, { color: "#34c47c" }]}>
                            {approvingId === r.id ? "Approving…" : "Approve"}
                          </Text>
                        </TouchableOpacity>
                      )}

                    </View>
                  </View>
                ))}
              </View>
            )}
          </>
        )}
      </View>

      {/* Case Report form modal */}
      {patient && (
        <CaseReportModal
          visible={formVisible}
          patientId={patient.id}
          patient={patient}
          editReport={editReport}
          onClose={() => { setFormVisible(false); setEditReport(null); }}
          onSaved={() => { setFormVisible(false); setEditReport(null); onReportSaved(); }}
        />
      )}

      {/* In-app PDF preview modal (web) */}
      <Modal visible={!!crPdfPreviewUrl} animationType="slide" transparent={false} onRequestClose={closeCrPdfPreview} statusBarTranslucent>
        <View style={cr2.pdfContainer}>
          <View style={cr2.pdfHeader}>
            <Text style={cr2.pdfTitle}>Case Report</Text>
            <TouchableOpacity style={cr2.pdfClose} onPress={closeCrPdfPreview} activeOpacity={0.75}>
              <Ionicons name="close" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
          {crPdfPreviewUrl && Platform.OS === "web" ? (
            // @ts-ignore — iframe is web-only
            <iframe src={crPdfPreviewUrl} style={{ flex: 1, border: "none", width: "100%", height: "100%" }} title="Case Report Preview" />
          ) : null}
        </View>
      </Modal>
    </>
  );
}

const cr2 = StyleSheet.create({
  pdfContainer: { flex: 1, backgroundColor: "#fff" },
  pdfHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    backgroundColor: Colors.primary, paddingHorizontal: 16, paddingVertical: 14, paddingTop: 48,
  },
  pdfTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  pdfClose: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center",
  },
});

// ── Case Report PDF Generator ─────────────────────────────────────────────────

async function generateAndShareCaseReportPdf(
  r: CaseReport,
  patient: PrivatePatient | null,
  expertProfile: ExpertProfile | undefined,
  mode: "view" | "download" = "view",
  onHtml?: (html: string) => void,
): Promise<void> {
  const safe = (v: string | null | undefined) =>
    (v || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const TOOL_NAMES: Record<string, string> = {
    hama: "Hamilton Anxiety Rating Scale (HAM-A)",
    bdiii: "Beck Depression Inventory – II (BDI-II)",
    ybocs: "Yale–Brown Obsessive–Compulsive Scale (Y-BOCS)",
    cybocs: "Children's Y-BOCS (CY-BOCS)",
  };

  const renderClinicalImpression = (raw: string | null | undefined): string => {
    if (!raw) return "";
    try {
      const ci = JSON.parse(raw);
      const severity = ci.ciSeverity || "";
      const duration = ci.ciDuration || "";
      const area = ci.ciFunctioningArea || "";
      const diag = ci.ciDiagnosis || "";
      const lines: string[] = [];
      if (severity || duration || area)
        lines.push(
          `The patient presents with <strong>${safe(severity)}</strong> severity of symptoms` +
          (duration ? `, <strong>${safe(duration)}</strong> in duration` : "") +
          (area ? `. Primary area of functioning affected: <strong>${safe(area)}</strong>` : "") +
          "."
        );
      if (diag) lines.push(`Clinical impression: <strong>${safe(diag)}</strong>.`);
      return lines.join(" ");
    } catch { return safe(raw); }
  };

  const renderRiskScreening = (raw: string | null | undefined): string => {
    if (!raw) return "";
    try {
      const rs = JSON.parse(raw);
      const rows: string[] = [];
      if (rs.suicidalIdeation) rows.push(`<span class="sec-lbl">Suicidal Ideation:</span> ${safe(rs.suicidalIdeation)}`);
      if (rs.selfHarmRisk) rows.push(`<span class="sec-lbl">Self-Harm Risk:</span> ${safe(rs.selfHarmRisk)}`);
      if (rs.immediateConcerns) rows.push(`<span class="sec-lbl">Immediate Concerns:</span> ${safe(rs.immediateConcerns)}`);
      return rows.join("<br/>");
    } catch { return safe(raw); }
  };

  const renderRecommendations = (raw: string | null | undefined): Array<{ title: string; body: string }> => {
    if (!raw) return [];
    try {
      const pp = JSON.parse(raw);
      const items: Array<{ title: string; body: string }> = [];
      if (pp.include === "Yes") {
        const sessions = pp.sessionPlan ? safe(pp.sessionPlan) : "10–12 Sessions";
        items.push({
          title: "Psychotherapy Plan",
          body: `Based on the clinical interview and initial screening, the client appears to be experiencing concerns that are currently affecting their emotional well-being and day-to-day functioning. It is recommended that the client begin regular psychotherapy. An initial plan of <strong>${sessions}</strong> (approximately one session every 5–7 days) is suggested.`,
        });
      }
      if (pp.furtherEvaluation === "Yes") {
        items.push({
          title: "Further Evaluation",
          body: "Based on the current screening, a more detailed psychological assessment may be helpful to better understand the client's concerns and guide intervention more specifically.",
        });
      }
      if (pp.psychiatricConsult === "Yes") {
        const consult = pp.psychiatricOption ? safe(pp.psychiatricOption) : "is recommended";
        items.push({
          title: "Psychiatric Consultation",
          body: `A psychiatric consultation ${consult} to assess the need for medication as part of the overall treatment plan. This is advised given the current severity and impact of symptoms on functioning.`,
        });
      }
      if (pp.familyInvolvement === "Yes") {
        items.push({
          title: "Family Involvement",
          body: "Where appropriate, involving family members or significant others in the process may be helpful in providing additional support and improving understanding of the client's needs.",
        });
      }
      if (pp.riskSupport === "Yes") {
        items.push({
          title: "Risk &amp; Support",
          body: "If at any point the client experiences a significant increase in distress, troubling thoughts, or difficulty coping, it is important to seek immediate professional support or reach out to a trusted support system.",
        });
      }
      if (pp.progressReview === "Yes") {
        items.push({
          title: "Progress Review",
          body: "Progress should be reviewed periodically, and the plan can be adjusted to ensure that the support remains relevant and helpful to the client's needs.",
        });
      }
      return items;
    } catch { return []; }
  };

  const renderAssessmentScores = (raw: string | null | undefined): string => {
    if (!raw) return "";
    try {
      const scores = JSON.parse(raw);
      if (typeof scores !== "object" || Array.isArray(scores)) return safe(raw);
      const rows = Object.entries(scores)
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => {
          const name = TOOL_NAMES[k] || k;
          return `<span class="sec-lbl">${safe(name)}:</span> ${safe(String(v))}`;
        });
      return rows.join("<br/>");
    } catch { return safe(raw); }
  };

  const sec = (title: string, body: string) =>
    body.trim()
      ? `<div class="sec-hdr"><div class="sec-title">${title}</div><div class="sec-line"></div></div><div class="sec-body">${body}</div>`
      : "";

  // ── Load logo ──
  let logoSrc = "";
  try {
    const logoAsset = Asset.fromModule(require("../../assets/imperfectly-logo.jpg"));
    await logoAsset.downloadAsync();
    if (Platform.OS === "web") {
      // On web, asset.uri is the correct hashed production URL
      const resp = await fetch(logoAsset.uri);
      if (resp.ok) {
        const blob = await resp.blob();
        logoSrc = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });
      }
    } else {
      if (logoAsset.localUri) {
        const b64 = await FileSystem.readAsStringAsync(logoAsset.localUri, { encoding: "base64" });
        logoSrc = `data:image/jpeg;base64,${b64}`;
      }
    }
  } catch { /* omit */ }

  // ── Load stamp ──
  let stampSrc = "";
  if (expertProfile?.stampUrl) {
    try {
      const stampUrl = expertProfile.stampUrl.startsWith("http")
        ? expertProfile.stampUrl
        : new URL(expertProfile.stampUrl, getApiUrl()).toString();
      const mime = stampUrl.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
      if (Platform.OS === "web") {
        const resp = await fetch(stampUrl);
        if (resp.ok) {
          const blob = await resp.blob();
          stampSrc = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        }
      } else {
        const tmpPath = (FileSystem as any).cacheDirectory + "cr_stamp_tmp.jpg";
        const dl = await FileSystem.downloadAsync(stampUrl, tmpPath);
        if (dl.status === 200) {
          const b64 = await FileSystem.readAsStringAsync(dl.uri, { encoding: "base64" });
          stampSrc = `data:${mime};base64,${b64}`;
        }
      }
    } catch { /* omit */ }
  }

  const crYear = new Date(r.createdAt).getFullYear();
  const crNo = `CR-${crYear}-${String(r.id).padStart(4, "0")}`;
  const doctorName = expertProfile?.name || "—";
  const quals = Array.isArray(expertProfile?.qualifications) && expertProfile!.qualifications!.length > 0
    ? expertProfile!.qualifications!.join(", ") : "";
  const specialty = expertProfile?.expertType || "Consultant";
  const regNo = expertProfile?.registrationNumber || "";
  const crDate = new Date(r.createdAt);
  const crDateStr = format(crDate, "dd MMMM yyyy");
  const crTimeStr = format(crDate, "hh:mm a");

  const rfItems = renderRecommendations(r.psychotherapyPlan);

  // Shared footer — same on every page
  const sigFooter = `
  <div class="footer">
    <div class="sig-box">
      ${stampSrc ? `<img src="${stampSrc}" class="sig-img" alt="Signature &amp; Stamp"/>` : `<div style="height:64px;"></div>`}
      <div class="sig-underline">
        <div class="sig-name">${safe(doctorName)}</div>
        ${quals ? `<div class="sig-qual">${safe(quals)}</div>` : ""}
        <div class="sig-qual">${safe(specialty)}</div>
        ${regNo ? `<div class="sig-reg">Reg. No.: ${safe(regNo)}</div>` : ""}
      </div>
    </div>
  </div>`;

  const rfPageHtml = rfItems.length > 0
    ? `<div class="rf-page">
  <div class="top-bar"></div>
  <div class="hdr">
    ${logoSrc
      ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>`
      : `<div class="logo-fallback">IMPERFECTLY</div>`}
  </div>
  <div class="hdr-divider"></div>
  <div class="rf-body">
    <div class="rf-sec-bar">
      <div class="rf-sec-accent"></div>
      <div class="rf-sec-title">Recommendations &amp; Follow-up</div>
    </div>
    <div class="rf-list">
      ${rfItems.map((item, i) => `<div class="rf-item">
        <div class="rf-item-num">${i + 1}.</div>
        <div class="rf-item-content">
          <div class="rf-item-title">${item.title}</div>
          <div class="rf-item-body">${item.body}</div>
        </div>
      </div>`).join("")}
    </div>
  </div>
  ${sigFooter}
  <div style="padding:0 36px 16px;border-top:1px solid #ddd;margin-top:0;">
    <div style="font-size:8px;font-weight:bold;color:#1a1a1a;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;margin-top:12px;">Disclaimer</div>
    <div style="font-size:8px;color:#888;line-height:1.75;font-style:italic;">These recommendations are based on a brief screening and may be refined as more information emerges during the course of therapy.</div>
  </div>
</div>`
    : "";

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
*{margin:0;padding:0;box-sizing:border-box;
  -webkit-print-color-adjust:exact !important;
  print-color-adjust:exact !important;
  color-adjust:exact !important;}
body{font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;
  font-size:10px;color:#1a1a1a;background:#fff;
  -webkit-print-color-adjust:exact !important;
  print-color-adjust:exact !important;}
/* Page table — thead repeats the header on every print page */
.pt{width:100%;border-collapse:collapse;table-layout:fixed;}
.pt-h{padding:0;vertical-align:top;}
.pt-b{padding:0;vertical-align:top;}
.top-bar{height:3px;background-color:#1a1a1a !important;width:100%;}
.hdr{display:flex;justify-content:center;align-items:center;padding:16px 36px 12px;}
.logo-img{width:72px;height:auto;display:block;}
.logo-fallback{font-size:16px;font-weight:bold;color:#1a1a1a !important;letter-spacing:1px;}
.hdr-divider{height:1px;background-color:#ccc !important;margin:0 36px;}
.patient-strip{background-color:#f5f5f5 !important;padding:12px 36px;
  border-top:1.5px solid #1a1a1a !important;border-bottom:1.5px solid #1a1a1a !important;}
.strip-inner{display:flex;justify-content:space-between;align-items:flex-start;}
.strip-section-lbl{font-size:8px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;
  color:#1a1a1a !important;margin-bottom:8px;}
.patient-cols{display:flex;gap:36px;}
.pr{display:flex;margin-bottom:4px;}
.pk{width:90px;font-size:9.5px;color:#666;flex-shrink:0;}
.pv{font-size:9.5px;font-weight:700;color:#1a1a1a;}
.cr-badge-wrap{text-align:right;flex-shrink:0;}
.cr-num{font-size:14px;font-weight:bold;color:#1a1a1a !important;line-height:1.2;}
.cr-date-line{font-size:9.5px;color:#444;margin-top:4px;font-weight:600;}
.cr-time-line{font-size:8.5px;color:#777;margin-top:2px;}
.body{padding:18px 36px 8px;}
.sec-hdr{display:flex;align-items:center;gap:10px;margin:24px 0 10px;}
.sec-title{font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;
  color:#1a1a1a !important;white-space:nowrap;}
.sec-line{flex:1;height:1px;background-color:#ccc !important;}
.sec-body{font-size:10px;line-height:1.85;color:#333;margin-bottom:6px;}
.sec-lbl{font-weight:700;color:#1a1a1a;}
.two-col{display:flex;gap:28px;}
.col{flex:1;}
.disclaimer{padding:12px 36px;border-top:1px solid #ddd !important;margin-top:20px;}
.disc-title{font-size:8px;font-weight:bold;color:#1a1a1a !important;
  text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;}
.disc-body{font-size:8px;color:#888;line-height:1.75;}
.co-foot{text-align:center;padding:8px 36px 16px;border-top:1px solid #ddd !important;}
.co-name{font-size:10px;font-weight:bold;color:#1a1a1a !important;}
.co-sub{font-size:8px;color:#aaa;margin-top:3px;}
.pt-f{padding:0;vertical-align:bottom;}
.footer{padding:14px 36px 10px;display:flex;justify-content:flex-end;
  border-top:2px solid #1a1a1a !important;}
.sig-box{text-align:center;min-width:185px;}
.sig-img{max-width:155px;height:68px;object-fit:contain;display:block;margin:0 auto 6px;}
.sig-underline{border-top:1.5px solid #1a1a1a !important;padding-top:6px;margin-top:2px;}
.sig-name{font-size:11.5px;font-weight:bold;color:#1a1a1a;}
.sig-qual{font-size:8.5px;color:#555;margin-top:3px;line-height:1.6;}
.sig-reg{font-size:8px;color:#888;margin-top:3px;}
.rf-footer{padding:14px 36px 10px;display:flex;justify-content:flex-end;
  border-top:2px solid #1a1a1a !important;margin-top:28px;}
@media print{
  html,body{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}
  @page{margin:0;size:A4 portrait;}
  thead{display:table-header-group;}
  tfoot{display:table-footer-group;}
  tbody{display:table-row-group;}
  .top-bar{margin-top:14mm;}
  .sec-hdr{page-break-after:avoid;}
  .sec-body{page-break-before:avoid;page-break-inside:avoid;}
  .patient-strip{page-break-inside:avoid;}
  .rf-item{page-break-inside:avoid;}
  .disclaimer{page-break-inside:avoid;}
  .co-foot{page-break-inside:avoid;}
}
.rf-page{page-break-inside:avoid;width:100%;max-width:794px;margin:0 auto;}
.rf-body{padding:20px 36px 4px;}
.rf-sec-bar{display:flex;align-items:center;gap:10px;margin:0 0 22px;padding-bottom:10px;border-bottom:1px solid #eee !important;}
.rf-sec-accent{width:4px;height:20px;background-color:#FF6B22 !important;border-radius:2px;flex-shrink:0;}
.rf-sec-title{font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#1a1a1a !important;}
.rf-list{display:flex;flex-direction:column;gap:18px;}
.rf-item{display:flex;gap:10px;align-items:flex-start;}
.rf-item-num{font-size:10.5px;font-weight:700;color:#1a1a1a;min-width:16px;padding-top:1px;flex-shrink:0;}
.rf-item-content{}
.rf-item-title{font-size:10.5px;font-weight:700;color:#1a1a1a;margin-bottom:5px;}
.rf-item-body{font-size:10px;line-height:1.75;color:#444;}
.rf-disclaimer{margin-top:28px;font-size:9px;font-style:italic;color:#888;line-height:1.65;border-top:1px solid #ddd !important;padding-top:12px;}
</style></head><body>

<div id="doc-wrap">
<div class="top-bar"></div>

<table class="pt">
  <!-- HEADER — repeats on every print page via thead -->
  <thead>
    <tr><td class="pt-h">
      <div class="hdr">
        ${logoSrc
          ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>`
          : `<div class="logo-fallback">IMPERFECTLY</div>`}
      </div>
      <div class="hdr-divider"></div>
      <div class="patient-strip">
        <div class="strip-inner">
          <div>
            <div class="strip-section-lbl">Patient &amp; Clinician Details</div>
            <div class="patient-cols">
              <div class="patient-col">
                <div class="pr"><span class="pk">Patient Name</span><span class="pv">${safe(patient?.name)}</span></div>
                <div class="pr"><span class="pk">Age</span><span class="pv">${patient?.age ? patient.age + " yrs" : "—"}</span></div>
                <div class="pr"><span class="pk">Gender</span><span class="pv">${safe(patient?.gender) || "—"}</span></div>
              </div>
              <div class="patient-col">
                <div class="pr"><span class="pk">Clinician</span><span class="pv">${safe(doctorName)}</span></div>
                <div class="pr"><span class="pk">Speciality</span><span class="pv">${safe(specialty)}</span></div>
                <div class="pr"><span class="pk">Report Date</span><span class="pv">${safe(r.reportDate) || crDateStr}</span></div>
              </div>
            </div>
          </div>
          <div class="cr-badge-wrap">
            <div class="cr-num">${crNo}</div>
            <div class="cr-date-line">${crDateStr}</div>
            <div class="cr-time-line">${crTimeStr}</div>
          </div>
        </div>
      </div>
    </td></tr>
  </thead>

  <!-- FOOTER — empty tfoot keeps print table structure intact -->
  <tfoot><tr><td></td></tr></tfoot>

  <!-- CONTENT — all sections flow here across pages -->
  <tbody>
    <tr><td class="pt-b">
      <div class="body">

        ${r.title && r.title !== r.reportDate ? sec("Brief Case History", safe(r.title)) : ""}

        ${r.chiefComplaint ? sec("Chief Complaint", safe(r.chiefComplaint)) : ""}

        ${r.diagnosis ? sec("Diagnosis", safe(r.diagnosis)) : ""}

        ${r.clinicalImpression ? sec("Clinical Impression", renderClinicalImpression(r.clinicalImpression)) : ""}

        ${r.assessmentScores ? sec("Assessment Scores", renderAssessmentScores(r.assessmentScores)) : ""}

        ${r.behavioralObservations ? sec("Behavioral Observations", safe(r.behavioralObservations)) : ""}

        ${r.riskScreening ? sec("Risk Screening", renderRiskScreening(r.riskScreening)) : ""}

        ${r.treatmentPlan ? sec("Treatment Plan", safe(r.treatmentPlan)) : ""}

        ${r.observations ? sec("Additional Observations", safe(r.observations)) : ""}

        ${r.followUpDate ? sec("Follow-Up", `Next follow-up: <strong>${safe(r.followUpDate)}</strong>`) : ""}

      </div>

      ${rfItems.length === 0 ? sigFooter : ""}

      <div class="disclaimer">
        <div class="disc-body">This case report is a confidential clinical document prepared by the treating clinician. It is intended solely for use by authorised healthcare professionals and the patient. Unauthorised disclosure, copying, or distribution is strictly prohibited. This document does not constitute a medico-legal certificate and has not been prepared for use in legal proceedings. The information herein reflects the clinical assessment at the time of consultation and may be subject to revision.</div>
        <div class="disc-title" style="margin-top:6px;margin-bottom:0;">Confidential Clinical Document</div>
      </div>

      <div class="co-foot">
        <div class="co-name">Imperfectly Tech Pvt. Ltd.</div>
        <div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div>
      </div>
    </td></tr>
  </tbody>
</table>

${rfPageHtml}
</div>
</body></html>`;

  if (Platform.OS === "web") {
    if (mode === "download") {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `case-report-${crNo}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else if (onHtml) {
      // Inject viewport meta + scale script; #doc-wrap is already in the template
      const viewerHtml = html
        .replace('<meta charset="utf-8"/>', '<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/>')
        .replace("</head>", `<style>
html,body{margin:0!important;padding:0!important;background:#525659!important;overflow-x:hidden!important;overflow-y:auto!important;}
#doc-wrap{width:794px;transform-origin:top left;}
table.pt{width:794px!important;background:#fff!important;box-shadow:0 6px 32px rgba(0,0,0,.45)!important;border-radius:2px!important;display:table!important;}
div.rf-page{background:#fff!important;box-shadow:0 6px 32px rgba(0,0,0,.45)!important;border-radius:2px!important;margin-top:24px!important;}
</style><script>(function(){function fit(){var w=document.getElementById('doc-wrap');if(!w)return;var vw=window.innerWidth;var s=Math.min(1,(vw-16)/794);w.style.transform='scale('+s+')';w.style.marginLeft=Math.round((vw-794*s)/2)+'px';var h=w.scrollHeight;w.style.marginBottom=Math.round(h*(s-1))+'px';w.style.marginTop='20px';}window.addEventListener('DOMContentLoaded',fit);window.addEventListener('load',fit);window.addEventListener('resize',fit);})();</script></head>`);
      onHtml(viewerHtml);
    } else {
      const win = window.open("", "_blank");
      if (win) { win.document.write(html); win.document.close(); }
    }
  } else {
    const { uri } = await Print.printToFileAsync({ html, base64: false, width: 595, height: 842 });
    await Sharing.shareAsync(uri, {
      mimeType: "application/pdf",
      dialogTitle: "Case Report",
      UTI: "com.adobe.pdf",
    });
  }
}

// ── eRx Types & Helpers ───────────────────────────────────────────────────────

type RxNotification = { sentAt: string; sentToEmail: string };

type RxItem = {
  id: number; status: string; consultationType?: string | null;
  chiefComplaint?: string | null; medications?: string | null;
  nextFollowUp?: string | null; expiryDate?: string | null; createdAt: string;
  vitals?: string | null; comorbidities?: string | null;
  pastTreatmentHistory?: string | null; provisionalDiagnosis?: string | null;
  investigationsAdvised?: string | null; therapyAdvised?: string | null;
  notificationHistory?: RxNotification[];
  expiryReminderSentAt?: string | null;
};

type MedRow = { id: string; name: string; strength: string; dose: string; frequency: string; duration: string; instructions: string };

function newMedRow(): MedRow {
  return { id: Date.now().toString() + Math.random().toString(36).substr(2, 5), name: "", strength: "", dose: "", frequency: "", duration: "", instructions: "" };
}

// ── Standalone PDF generator (shared by card button + detail modal) ──────────

type ExpertProfile = {
  name: string;
  expertType?: string | null;
  qualifications?: string[] | null;
  registrationNumber?: string | null;
  stampUrl?: string | null;
  area?: string | null;
  city?: string | null;
  email?: string | null;
};

async function generateAndSharePrescriptionPdf(
  rxItem: RxItem,
  patient: PrivatePatient | null,
  expertProfile: ExpertProfile | undefined,
  mode: "view" | "download" = "view",
  onHtml?: (html: string) => void,
): Promise<void> {
  const parseJson = (v: string | null | undefined) => {
    try { return v ? JSON.parse(v) : null; } catch { return null; }
  };
  const vitals = parseJson(rxItem.vitals);
  const comorbData = parseJson(rxItem.comorbidities);
  const medsData: MedRow[] = parseJson(rxItem.medications) ?? [];
  const invData = parseJson(rxItem.investigationsAdvised);
  const therapyData = parseJson(rxItem.therapyAdvised);
  const vitalsLabels: Record<string, string> = {
    height: "Height", weight: "Weight", temperature: "Temp.",
    pulse: "Pulse", spo2: "SpO2", bp: "B.P.",
  };

  // Load logo as base64
  let logoSrc = "";
  try {
    const logoAsset = Asset.fromModule(require("../../assets/imperfectly-logo.jpg"));
    await logoAsset.downloadAsync();
    if (Platform.OS === "web") {
      // asset.uri is the correct hashed production URL — works in both dev and prod
      const resp = await fetch(logoAsset.uri);
      if (resp.ok) {
        const blob = await resp.blob();
        logoSrc = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });
      }
    } else {
      if (logoAsset.localUri) {
        const b64 = await FileSystem.readAsStringAsync(logoAsset.localUri, { encoding: "base64" });
        logoSrc = `data:image/jpeg;base64,${b64}`;
      }
    }
  } catch { /* omit */ }

  // Load expert stamp/signature as base64
  let stampSrc = "";
  if (expertProfile?.stampUrl) {
    try {
      const stampUrl = expertProfile.stampUrl.startsWith("http")
        ? expertProfile.stampUrl
        : new URL(expertProfile.stampUrl, getApiUrl()).toString();
      const mime = stampUrl.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
      if (Platform.OS === "web") {
        const resp = await fetch(stampUrl);
        if (resp.ok) {
          const blob = await resp.blob();
          stampSrc = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        }
      } else {
        const tmpPath = (FileSystem as any).cacheDirectory + "stamp_tmp.jpg";
        const dl = await FileSystem.downloadAsync(stampUrl, tmpPath);
        if (dl.status === 200) {
          const b64 = await FileSystem.readAsStringAsync(dl.uri, { encoding: "base64" });
          stampSrc = `data:${mime};base64,${b64}`;
        }
      }
    } catch { /* omit */ }
  }

  const rxYear = new Date(rxItem.createdAt).getFullYear();
  const rxNo = `IMP-${rxYear}-${String(rxItem.id).padStart(4, "0")}`;
  const doctorName = expertProfile?.name || "—";
  const quals = Array.isArray(expertProfile?.qualifications) && expertProfile!.qualifications!.length > 0
    ? expertProfile!.qualifications!.join(", ")
    : "";
  const specialty = expertProfile?.expertType || "Consultant";
  const regNo = expertProfile?.registrationNumber || "";
  const consultShort = rxItem.consultationType || "Tele-Consultation";

  // Vitals chips
  const vitalsHtml = vitals
    ? (["height", "weight", "temperature", "pulse", "spo2", "bp"] as const)
        .filter(k => vitals[k])
        .map(k => `<div class="vital-chip"><span class="vk">${vitalsLabels[k]}</span><span class="vv">${vitals[k]}</span></div>`)
        .join("")
    : "";

  // Medications table rows
  const medsRows = medsData.length > 0
    ? medsData.map((m, i) => `
      <tr class="${i % 2 === 1 ? "alt" : ""}">
        <td class="med-name">${m.name || "—"}</td>
        <td>${m.strength || "—"}</td>
        <td>${m.dose || "—"}</td>
        <td>${m.frequency || "—"}</td>
        <td>${m.duration || "—"}</td>
        <td>${m.instructions || "—"}</td>
      </tr>`).join("")
    : `<tr><td colspan="6" class="no-data">No medications recorded</td></tr>`;

  const rxDate = new Date(rxItem.createdAt);
  const rxDateStr = format(rxDate, "dd MMMM yyyy");
  const rxTimeStr = format(rxDate, "hh:mm a");

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
/* Force ALL backgrounds & colors to print exactly as on screen */
*{
  margin:0;padding:0;box-sizing:border-box;
  -webkit-print-color-adjust:exact !important;
  print-color-adjust:exact !important;
  color-adjust:exact !important;
}
body{
  font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;
  font-size:10px;color:#1a1a1a;background:#fff;
  -webkit-print-color-adjust:exact !important;
  print-color-adjust:exact !important;
}
.page{width:100%;max-width:794px;margin:0 auto;}

/* Top border */
.top-bar{height:3px;background-color:#1a1a1a !important;width:100%;}

/* ── Header ── */
.hdr{display:flex;justify-content:center;align-items:center;padding:20px 36px 16px;}
.logo-img{width:80px;height:auto;display:block;}
.logo-fallback{font-size:17px;font-weight:bold;color:#1a1a1a !important;letter-spacing:1px;line-height:1.2;}
.logo-tag{font-size:7px;color:#999;letter-spacing:0.5px;margin-top:2px;}
.clinic-block{text-align:right;}
.clinic-name{font-size:13px;font-weight:bold;color:#1a1a1a !important;margin-bottom:4px;}
.clinic-line{font-size:8.5px;color:#555;line-height:1.9;}
.hdr-divider{height:1px;background-color:#ccc !important;margin:0 36px;}

/* ── Patient strip ── */
.patient-strip{
  background-color:#f5f5f5 !important;
  padding:14px 36px;
  border-top:1.5px solid #1a1a1a !important;
  border-bottom:1.5px solid #1a1a1a !important;
}
.strip-inner{display:flex;justify-content:space-between;align-items:flex-start;}
.strip-section-lbl{font-size:7px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a1a1a !important;margin-bottom:8px;}
.patient-cols{display:flex;gap:36px;}
.pr{display:flex;margin-bottom:4px;}
.pk{width:86px;font-size:9px;color:#666;flex-shrink:0;}
.pv{font-size:9px;font-weight:700;color:#1a1a1a;}
.rx-badge-wrap{text-align:right;flex-shrink:0;}
.rx-num{font-size:14px;font-weight:bold;color:#1a1a1a !important;line-height:1.2;}
.rx-date-line{font-size:9.5px;color:#444;margin-top:4px;font-weight:600;}
.rx-time-line{font-size:8.5px;color:#777;margin-top:2px;}

/* ── Body ── */
.body{padding:14px 36px 4px;}

/* Section header */
.sec-hdr{display:flex;align-items:center;gap:8px;margin:16px 0 8px;}
.sec-title{font-size:7.5px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a1a1a !important;white-space:nowrap;}
.sec-line{flex:1;height:1px;background-color:#ccc !important;}
.sec-body{font-size:10px;line-height:1.7;color:#333;margin-bottom:4px;}
.sec-lbl{font-weight:700;color:#1a1a1a;}

/* Vitals chips */
.vitals-grid{display:flex;flex-wrap:wrap;gap:6px 16px;}
.vital-chip{
  display:flex;align-items:center;gap:6px;
  border:1px solid #bbb !important;
  border-radius:5px;padding:4px 10px;
  background-color:#fff !important;
}
.vk{font-size:8.5px;color:#777;min-width:46px;}
.vv{font-size:9.5px;font-weight:700;color:#1a1a1a;}

/* Two col */
.two-col{display:flex;gap:28px;}
.col{flex:1;}

/* Rx symbol */
.rx-sym{font-size:28px;font-style:italic;font-family:Georgia,serif;color:#1a1a1a !important;line-height:1;margin:16px 0 8px;}

/* Meds table */
table.mt{width:100%;border-collapse:collapse;font-size:9px;margin-top:0;border:1px solid #ccc !important;}
table.mt thead tr{background-color:#1a1a1a !important;}
table.mt th{
  font-size:8px;font-weight:bold;text-transform:uppercase;
  letter-spacing:0.6px;padding:8px 9px;
  color:#fff !important;text-align:left;
  background-color:#1a1a1a !important;
}
table.mt td{padding:7px 9px;border-bottom:1px solid #eee !important;vertical-align:top;}
table.mt tr.alt td{background-color:#f9f9f9 !important;}
.med-name{font-weight:700;color:#1a1a1a;}
.no-data{text-align:center;color:#bbb;padding:16px 0 !important;}

/* Footer */
.footer-bar{height:3px;background-color:#1a1a1a !important;margin-top:22px;}
.footer{padding:16px 36px 10px;display:flex;justify-content:flex-end;}
.sig-box{text-align:center;min-width:185px;}
.sig-img{max-width:155px;height:68px;object-fit:contain;display:block;margin:0 auto 6px;}
.sig-underline{border-top:1.5px solid #1a1a1a !important;padding-top:6px;margin-top:2px;}
.sig-name{font-size:11.5px;font-weight:bold;color:#1a1a1a;}
.sig-qual{font-size:8.5px;color:#555;margin-top:3px;line-height:1.6;}
.sig-reg{font-size:8px;color:#888;margin-top:3px;}

/* Disclaimer */
.disclaimer{padding:10px 36px;border-top:1px solid #ddd !important;}
.disc-title{font-size:7.5px;font-weight:bold;color:#1a1a1a !important;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;}
.disc-body{font-size:7.5px;color:#888;line-height:1.75;}

/* Company footer */
.co-foot{text-align:center;padding:8px 36px 16px;border-top:1px solid #ddd !important;}
.co-name{font-size:10px;font-weight:bold;color:#1a1a1a !important;}
.co-sub{font-size:8px;color:#aaa;margin-top:3px;}

/* Print */
@media print{
  html,body{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}
  @page{margin:10mm;size:A4;}
  .page-break{page-break-before:always;}
}
</style></head><body>
<div class="page">

  <div class="top-bar"></div>

  <!-- HEADER -->
  <div class="hdr">
    ${logoSrc
      ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>`
      : `<div class="logo-fallback">IMPERFECTLY</div><div class="logo-tag">FOR PERFECT MIND WISDOM</div>`}
  </div>
  <div class="hdr-divider"></div>

  <!-- PATIENT STRIP -->
  <div class="patient-strip">
    <div class="strip-inner">
      <div>
        <div class="strip-section-lbl">Patient &amp; Consultation Details</div>
        <div class="patient-cols">
          <div class="patient-col">
            <div class="pr"><span class="pk">Patient Name</span><span class="pv">${patient?.name || "—"}</span></div>
            <div class="pr"><span class="pk">Age</span><span class="pv">${patient?.age ? patient.age + " yrs" : "—"}</span></div>
            <div class="pr"><span class="pk">Gender</span><span class="pv">${patient?.gender || "—"}</span></div>
          </div>
          <div class="patient-col">
            <div class="pr"><span class="pk">Prescriber</span><span class="pv">${doctorName}</span></div>
            <div class="pr"><span class="pk">Speciality</span><span class="pv">${specialty}</span></div>
            <div class="pr"><span class="pk">Consultation</span><span class="pv">${consultShort}</span></div>
          </div>
        </div>
      </div>
      <div class="rx-badge-wrap">
        <div class="rx-num">${rxNo}</div>
        <div class="rx-date-line">${rxDateStr}</div>
        <div class="rx-time-line">${rxTimeStr}</div>
      </div>
    </div>
  </div>

  <!-- BODY -->
  <div class="body">

    ${vitalsHtml ? `
    <div class="sec-hdr"><div class="sec-title">Vitals</div><div class="sec-line"></div></div>
    <div class="vitals-grid">${vitalsHtml}</div>
    ` : ""}

    ${rxItem.chiefComplaint ? `
    <div class="sec-hdr"><div class="sec-title">Chief Complaint</div><div class="sec-line"></div></div>
    <div class="sec-body">${rxItem.chiefComplaint}</div>
    ` : ""}

    ${(comorbData || rxItem.pastTreatmentHistory || rxItem.provisionalDiagnosis) ? `
    <div class="sec-hdr"><div class="sec-title">Clinical Assessment</div><div class="sec-line"></div></div>
    <div class="two-col">
      <div class="col">
        ${comorbData ? `<div class="sec-body"><span class="sec-lbl">Physical Comorbidities:</span> ${[...(comorbData.selected || []).filter((s: string) => s !== "Other"), comorbData.other].filter(Boolean).join(", ") || "—"}</div>` : ""}
        ${rxItem.pastTreatmentHistory ? `<div class="sec-body" style="margin-top:5px;"><span class="sec-lbl">Past Treatment History:</span> ${rxItem.pastTreatmentHistory}</div>` : ""}
      </div>
      <div class="col">
        ${rxItem.provisionalDiagnosis ? `<div class="sec-body"><span class="sec-lbl">Provisional Diagnosis:</span> ${rxItem.provisionalDiagnosis}</div>` : ""}
      </div>
    </div>
    ` : ""}

    <div class="rx-sym">&#x211E;</div>
    <table class="mt">
      <thead><tr>
        <th>Medicine</th><th>Strength</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th>
      </tr></thead>
      <tbody>${medsRows}</tbody>
    </table>

    ${(invData || therapyData) ? `
    <div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Advice &amp; Investigations</div><div class="sec-line"></div></div>
    <div class="two-col">
      ${invData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Investigations Advised:</span> ${[...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}
      ${therapyData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Therapy Advised:</span> ${[...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}
    </div>
    ` : ""}

    ${rxItem.nextFollowUp ? `
    <div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Follow-Up</div><div class="sec-line"></div></div>
    <div class="sec-body">Next follow-up: <strong>${rxItem.nextFollowUp}</strong></div>
    ` : ""}

  </div>

  <!-- FOOTER -->
  <div class="footer-bar"></div>
  <div class="footer">
    <div class="sig-box">
      ${stampSrc ? `<img src="${stampSrc}" class="sig-img" alt="Signature"/>` : `<div style="height:64px;"></div>`}
      <div class="sig-underline">
        <div class="sig-name">${doctorName}</div>
        ${quals ? `<div class="sig-qual">${quals}</div>` : ""}
        <div class="sig-qual">${specialty}</div>
        ${regNo ? `<div class="sig-reg">Reg. No.: ${regNo}</div>` : ""}
      </div>
    </div>
  </div>

  <!-- DISCLAIMER -->
  <div class="disclaimer">
    <div class="disc-title">Important Notice &mdash; Not Valid for Medico-Legal Cases (Identity Not Verified)</div>
    <div class="disc-body">Psycho education has been provided regarding the nature of the illness and its outcome. The patient has been counselled on possible side effects of medicines and necessary precautions. Attendants are advised to closely observe the patient at all times and not leave them alone due to the risk of self-harm or aggression. Medicines are prescribed only for the mentioned period or until the next visit, whichever is earlier, and should be kept away from the patient and given under proper supervision. In case of any side effects, deterioration or adverse reactions, the patient should be taken to the nearest hospital immediately. Kindly inform your doctor if pregnant, breastfeeding or having any known illness or allergies. Do not drive or operate heavy machinery.</div>
  </div>

  <!-- COMPANY FOOTER -->
  <div class="co-foot">
    <div class="co-name">Imperfectly Tech Pvt. Ltd.</div>
    <div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div>
  </div>

</div>
</body></html>`;

  if (Platform.OS === "web") {
    if (mode === "download") {
      // Trigger a file download of the prescription HTML
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const rxYear = new Date(rxItem.createdAt).getFullYear();
      const rxNo = `IMP-${rxYear}-${String(rxItem.id).padStart(4, "0")}`;
      a.href = url;
      a.download = `prescription-${rxNo}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else {
      // View mode: show inline if callback provided, otherwise new tab fallback
      if (onHtml) {
        onHtml(html);
      } else {
        const win = window.open("", "_blank");
        if (win) { win.document.write(html); win.document.close(); }
      }
    }
  } else {
    // On native, generate a real PDF file and open it in the system viewer (Quick Look on iOS)
    const { uri } = await Print.printToFileAsync({ html, base64: false });
    await Sharing.shareAsync(uri, {
      mimeType: "application/pdf",
      dialogTitle: "View Prescription",
      UTI: "com.adobe.pdf",
    });
  }
}

// rx StyleSheet must be declared before the components that use it (React Compiler constraint)
const rx = StyleSheet.create({
  // Tab header row
  tabHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  tabTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10 },
  addBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Prescription cards in list
  rxCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 12, borderWidth: 1.5, borderColor: Colors.primary + "30", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  rxCardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  rxCardLeft: { flexDirection: "row", alignItems: "center", gap: 7 },
  rxCardRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  rxMailBadge: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 20, backgroundColor: "#E3F2FD", borderWidth: 1, borderColor: "#90CAF9" },
  rxMailBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#1565C0" },
  rxReminderBadge: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 20, backgroundColor: "#FFF8E1", borderWidth: 1, borderColor: "#FFD54F" },
  rxReminderBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#7B5800" },
  rxCardType: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  rxCardDate: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginBottom: 2 },
  rxCardCC: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  rxCardFollowUp: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  rxCardFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  rxViewPdfBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primary + "10" },
  rxEditBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primary + "10" },
  rxApproveBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: Colors.primary },
  rxApproveBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
  rxDraftActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  rxApprovedBadge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: "#E8F5E9", borderWidth: 1.5, borderColor: "#A5D6A7" },
  rxApprovedBadgeText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  rxFooterBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 9, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primary + "10" },
  rxFooterBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  rxFooterApproveBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 9, backgroundColor: Colors.primary },
  rxFooterApproveBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
  rxFooterApproved: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 9, backgroundColor: "#E8F5E9", borderWidth: 1.5, borderColor: "#A5D6A7" },
  rxFooterApprovedText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  rxBadgeApproved: { backgroundColor: "#E8F5E9", borderWidth: 1, borderColor: "#A5D6A7" },
  rxBadgeTextApproved: { color: "#2E7D32" },
  pdfPreviewContainer: { flex: 1, backgroundColor: "#fff" },
  pdfPreviewHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.primary, paddingHorizontal: 16, paddingVertical: 14, paddingTop: 48 },
  pdfPreviewTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  pdfPreviewClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  rxViewPdfBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  rxBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20 },
  rxBadgeDraft: { backgroundColor: "#F5F5F5", borderWidth: 1, borderColor: "#E0E0E0" },
  rxBadgeSubmitted: { backgroundColor: "#E8F5E9", borderWidth: 1, borderColor: "#A5D6A7" },
  rxBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  rxBadgeTextDraft: { color: "#757575" },
  rxBadgeTextSubmitted: { color: "#2E7D32" },

  // Prescription wallet confirmation modal
  rxModalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", alignItems: "center", paddingHorizontal: 24 },
  rxModalCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, width: "100%", maxWidth: 360, shadowColor: "#000", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.18, shadowRadius: 24, elevation: 12 },
  rxModalIconRow: { alignItems: "center", marginBottom: 12 },
  rxModalIconWrap: { width: 48, height: 48, borderRadius: 24, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" },
  rxModalTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 4 },
  rxModalSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginBottom: 16 },
  rxModalDivider: { height: 1, backgroundColor: Colors.borderLight, marginBottom: 14 },
  rxModalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  rxModalLabel: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  rxModalValue: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  rxModalInsufficientBox: { flexDirection: "row", alignItems: "flex-start", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 10, marginTop: 4, marginBottom: 4 },
  rxModalError: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  rxModalBtns: { flexDirection: "row", gap: 10, marginTop: 18 },
  rxModalCancelBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.borderLight, alignItems: "center", justifyContent: "center" },
  rxModalCancelText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  rxModalOkBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  rxModalTopUpBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: Colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  rxModalOkText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Full-screen modal
  modalContainer: { flex: 1, backgroundColor: "#F6F2EF" },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 14, backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  modalTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  modalBody: { padding: 14 },

  // Section cards
  sectionCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: Colors.borderLight },
  sectionCardTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10 },
  sectionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },

  // Patient details inline grid
  detailsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 14 },
  detailItem: { minWidth: 72 },
  detailItemLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textLight, marginBottom: 2, textTransform: "uppercase" },
  detailItemValue: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },

  // Consultation type pills
  toggleRow: { flexDirection: "row", gap: 8 },
  consultChip: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.primary + "50", alignItems: "center", backgroundColor: "#fff" },
  consultChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  consultChipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  consultChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },

  // Yes/No pills
  ynChip: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1.5, borderColor: Colors.borderLight, backgroundColor: "#fff" },
  ynChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  ynText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  ynTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },

  // Vitals grid
  vitalsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  vitalItem: { width: "47%" },
  vitalLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 4, textTransform: "uppercase" },
  vitalInput: { borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff" },

  // Generic inputs
  textInput: { borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff" },
  textArea: { borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff", minHeight: 80, textAlignVertical: "top" },

  // Multi-select chips
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1.5, borderColor: Colors.primary + "50", backgroundColor: "#fff" },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },

  // Medication rows
  addMedBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1.5, borderColor: Colors.primary, borderRadius: 10, paddingVertical: 11, marginTop: 10 },
  addMedBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  medCard: { backgroundColor: "#FFF8F4", borderRadius: 10, padding: 12, marginTop: 10, borderWidth: 1, borderColor: Colors.primary + "30", overflow: "hidden" },
  medCardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  medCardNum: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.primary },
  medInput: { borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff", marginBottom: 8 },
  medRow2: { flexDirection: "row", gap: 8, marginBottom: 8 },

  // Follow-up chips
  followUpChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  followUpChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1.5, borderColor: Colors.primary + "50", backgroundColor: "#fff" },
  followUpChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  followUpChipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  followUpChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },

  // Error
  errorBox: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginBottom: 8 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },

  // Bottom action bar
  actionBar: { flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingTop: 10, backgroundColor: "#fff", borderTopWidth: 1, borderTopColor: Colors.borderLight },
  draftBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: "#F0F0F0", alignItems: "center" },
  draftBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  pdfBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: "#fff" },
  pdfBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  submitBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: Colors.primary, alignItems: "center" },
  submitBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Edit draft button (in detail modal header)
  editDraftBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: Colors.primary },
  editDraftBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
  deleteRxBtn: { alignItems: "center", justifyContent: "center", width: 30, height: 30, borderRadius: 8, backgroundColor: "#E53935" },

  // Download PDF button (in submitted detail bottom bar)
  pdfDownloadBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 14, borderRadius: 12, backgroundColor: Colors.primary },
  pdfDownloadBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Detail (read-only) view
  detailText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 4, lineHeight: 20 },
  detailTextLight: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2, lineHeight: 18 },
  medDetailCard: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#F0F0F0" },
  medDetailName: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 2 },

  // Notification history rows
  notifRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "#F5F5F5" },
  notifEmail: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textPrimary, lineHeight: 18 },
  notifDate: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
});

function YNToggle({ value, onChange }: { value: "Yes" | "No"; onChange: (v: "Yes" | "No") => void }) {
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      {(["No", "Yes"] as const).map(opt => (
        <TouchableOpacity key={opt} style={[rx.ynChip, value === opt && rx.ynChipActive]} onPress={() => onChange(opt)} activeOpacity={0.8}>
          <Text style={[rx.ynText, value === opt && rx.ynTextActive]}>{opt}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function RxChips({ options, selected, onToggle }: { options: readonly string[]; selected: string[]; onToggle: (v: string) => void }) {
  return (
    <View style={rx.chipWrap}>
      {(options as string[]).map(opt => {
        const active = selected.includes(opt);
        return (
          <TouchableOpacity key={opt} style={[rx.chip, active && rx.chipActive]} onPress={() => onToggle(opt)} activeOpacity={0.75}>
            <Text style={[rx.chipText, active && rx.chipTextActive]}>{opt}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ── PrescriptionsTab ──────────────────────────────────────────────────────────

function PrescriptionsTab({ patient }: { patient: PrivatePatient | null }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [modalVisible, setModalVisible] = useState(false);
  const [editRx, setEditRx] = useState<RxItem | null>(null);
  const [detailRx, setDetailRx] = useState<RxItem | null>(null);
  const [detailRxScrollToNotif, setDetailRxScrollToNotif] = useState(false);
  const [viewingPdfId, setViewingPdfId] = useState<number | null>(null);
  const [generatingPdfId, setGeneratingPdfId] = useState<number | null>(null);
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [deletingRxId, setDeletingRxId] = useState<number | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [creatingRx, setCreatingRx] = useState(false);

  const { data: rxList = [], isLoading } = useQuery<RxItem[]>({
    queryKey: ["/api/expert/private-patients", patient?.id, "prescriptions"],
    enabled: !!patient?.id,
  });

  const { data: expertProfile } = useQuery<ExpertProfile>({ queryKey: ["/api/expert/me"] });

  const handleViewPdf = async (item: RxItem) => {
    if (viewingPdfId) return;
    setViewingPdfId(item.id);
    try {
      if (Platform.OS === "web") {
        await generateAndSharePrescriptionPdf(item, patient, expertProfile, "view", (html) => {
          const viewerHtml = html
            .replace('<meta charset="utf-8"/>', '<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/>')
            .replace("</head>", `<style>
html,body{margin:0!important;padding:0!important;background:#525659!important;overflow-x:hidden!important;overflow-y:auto!important;}
.page{width:794px!important;max-width:794px!important;background:#fff!important;box-shadow:0 6px 32px rgba(0,0,0,.5)!important;border-radius:2px!important;}
</style><script>(function(){function fit(){var p=document.querySelector('.page');if(!p)return;var vw=window.innerWidth;var s=Math.min(1,(vw-16)/794);p.style.transform='scale('+s+')';p.style.transformOrigin='top left';p.style.marginLeft=Math.round((vw-794*s)/2)+'px';p.style.marginBottom=Math.round(p.scrollHeight*(s-1))+'px';p.style.marginTop='20px';}window.addEventListener('DOMContentLoaded',fit);window.addEventListener('load',fit);window.addEventListener('resize',fit);})();</script></head>`);
          const blob = new Blob([viewerHtml], { type: "text/html" });
          const url = URL.createObjectURL(blob);
          setPdfPreviewUrl(url);
        });
      } else {
        await generateAndSharePrescriptionPdf(item, patient, expertProfile, "view");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not generate PDF. Please try again.");
    } finally {
      setViewingPdfId(null);
    }
  };

  const closePdfPreview = () => {
    if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    setPdfPreviewUrl(null);
  };

  const handleDownloadPdf = async (item: RxItem) => {
    if (generatingPdfId) return;
    setGeneratingPdfId(item.id);
    try {
      await generateAndSharePrescriptionPdf(item, patient, expertProfile, "download");
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not download PDF. Please try again.");
    } finally {
      setGeneratingPdfId(null);
    }
  };

  const handleApprove = async (item: RxItem) => {
    if (approvingId) return;
    setApprovingId(item.id);
    try {
      await apiRequestWithTimeout("PATCH", `/api/expert/prescriptions/${item.id}`, { status: "approved" });
      qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patient?.id, "prescriptions"] });
      setDetailRx(null);
    } catch (e: any) {
      Alert.alert("Error", isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not approve prescription."));
    } finally {
      setApprovingId(null);
    }
  };

  const handleDeleteRx = async (item: RxItem) => {
    if (deletingRxId) return;
    setDeletingRxId(item.id);
    try {
      await apiRequestWithTimeout("DELETE", `/api/expert/prescriptions/${item.id}`);
      qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patient?.id, "prescriptions"] });
      setDetailRx(null);
    } catch (e: any) {
      Alert.alert("Error", isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not delete prescription."));
    } finally {
      setDeletingRxId(null);
    }
  };

  const handleSaved = () => {
    setModalVisible(false);
    setEditRx(null);
    qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patient?.id, "prescriptions"] });
    qc.invalidateQueries({ queryKey: ["/api/expert/wallet"] });
  };

  const handleEditFromDetail = () => {
    const rx = detailRx;
    setDetailRx(null);
    setEditRx(rx);
    setModalVisible(true);
  };

  return (
    <>
      <View style={rx.tabHeader}>
        <Text style={rx.tabTitle}>Prescriptions</Text>
        {(expertProfile?.expertType === "Psychiatrist" || expertProfile?.expertType === "Physician") && (
          <TouchableOpacity
            style={[rx.addBtn, creatingRx && { opacity: 0.7 }]}
            onPress={async () => {
              if (!patient?.id || creatingRx) return;
              setCreatingRx(true);
              try {
                const res = await apiRequestWithTimeout(
                  "POST",
                  `/api/expert/private-patients/${patient.id}/prescriptions`,
                  { status: "draft" }
                );
                if (res.ok) {
                  const newRx = await res.json();
                  setEditRx(newRx);
                  setModalVisible(true);
                  qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patient.id, "prescriptions"] });
                } else {
                  const d = await res.json();
                  Alert.alert("Error", d?.error || "Could not create prescription.");
                }
              } catch (e: any) {
                Alert.alert("Error", isTimeoutError(e) ? TIMEOUT_MESSAGE : "Could not connect. Please try again.");
              } finally {
                setCreatingRx(false);
              }
            }}
            activeOpacity={0.8}
            disabled={creatingRx}
          >
            {creatingRx
              ? <ActivityIndicator size={14} color="#fff" />
              : <><Ionicons name="add" size={16} color="#fff" /><Text style={rx.addBtnText}>Add New</Text></>}
          </TouchableOpacity>
        )}
      </View>

      {isLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 32 }} />
      ) : rxList.length === 0 ? (
        <EmptyState icon="receipt-outline" title="No prescriptions yet" desc="Tap 'Add New' to create the first prescription for this patient." />
      ) : (
        rxList.map(item => (
          <TouchableOpacity key={item.id} style={rx.rxCard} onPress={() => { setDetailRx(item); setDetailRxScrollToNotif(false); }} activeOpacity={0.85}>
            {/* Header row */}
            <View style={rx.rxCardTop}>
              <View style={rx.rxCardLeft}>
                <Ionicons name="receipt-outline" size={16} color={Colors.primary} />
                <Text style={rx.rxCardType}>{item.consultationType || "Prescription"}</Text>
              </View>
              <View style={rx.rxCardRight}>
                {item.expiryReminderSentAt ? (
                  <TouchableOpacity
                    style={rx.rxReminderBadge}
                    onPress={(e) => { e.stopPropagation(); Alert.alert("Expiry Reminder Sent", `A reminder was sent to the patient on ${format(new Date(item.expiryReminderSentAt!), "dd MMM yyyy, hh:mm a")}.`); }}
                    activeOpacity={0.7}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="alarm-outline" size={11} color="#7B5800" />
                    <Text style={rx.rxReminderBadgeText}>Reminder sent</Text>
                  </TouchableOpacity>
                ) : null}
                {(item.status === "submitted" || item.status === "approved") && item.notificationHistory && item.notificationHistory.length > 0 ? (
                  <TouchableOpacity
                    style={rx.rxMailBadge}
                    onPress={(e) => { e.stopPropagation(); setDetailRx(item); setDetailRxScrollToNotif(true); }}
                    activeOpacity={0.7}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="mail" size={11} color="#1565C0" />
                    <Text style={rx.rxMailBadgeText}>{item.notificationHistory.length}</Text>
                  </TouchableOpacity>
                ) : null}
                <View style={[rx.rxBadge,
                  item.status === "approved" ? rx.rxBadgeApproved :
                  item.status === "submitted" ? rx.rxBadgeSubmitted : rx.rxBadgeDraft]}>
                  <Text style={[rx.rxBadgeText,
                    item.status === "approved" ? rx.rxBadgeTextApproved :
                    item.status === "submitted" ? rx.rxBadgeTextSubmitted : rx.rxBadgeTextDraft]}>
                    {item.status === "approved" ? "Approved" : item.status === "submitted" ? "Submitted" : "Draft"}
                  </Text>
                </View>
              </View>
            </View>

            {/* Meta info */}
            <Text style={rx.rxCardDate}>{format(new Date(item.createdAt), "dd MMM yyyy, hh:mm a")}</Text>
            {item.expiryDate ? (() => {
              const isExpired = new Date() > new Date(item.expiryDate!);
              return (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 }}>
                  <Ionicons name="time-outline" size={12} color={isExpired ? "#C62828" : Colors.textSecondary} />
                  <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: isExpired ? "#C62828" : Colors.textSecondary }}>
                    {isExpired ? "Expired" : "Expires"}: {format(new Date(item.expiryDate!), "dd MMM yyyy")}
                  </Text>
                  {isExpired && (
                    <View style={{ backgroundColor: "#FFEBEE", borderWidth: 1, borderColor: "#EF9A9A", borderRadius: 20, paddingHorizontal: 8, paddingVertical: 2, marginLeft: 2 }}>
                      <Text style={{ fontSize: 10, fontFamily: "Inter_600SemiBold", color: "#C62828" }}>Expired</Text>
                    </View>
                  )}
                </View>
              );
            })() : null}
            {item.chiefComplaint ? <Text style={rx.rxCardCC} numberOfLines={1}>C/O: {item.chiefComplaint}</Text> : null}
            {item.nextFollowUp ? <Text style={rx.rxCardFollowUp}>Follow-up: {item.nextFollowUp}</Text> : null}

            {/* Action footer */}
            <View style={rx.rxCardFooter}>
              {item.status === "submitted" || item.status === "approved" ? (
                <>
                  <TouchableOpacity
                    style={rx.rxFooterBtn}
                    onPress={(e) => { e.stopPropagation(); handleViewPdf(item); }}
                    activeOpacity={0.75}
                    disabled={viewingPdfId === item.id}
                  >
                    {viewingPdfId === item.id
                      ? <ActivityIndicator size={13} color={Colors.primary} />
                      : <Ionicons name="eye-outline" size={13} color={Colors.primary} />}
                    <Text style={rx.rxFooterBtnText}>{viewingPdfId === item.id ? "Loading…" : "View"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={rx.rxFooterBtn}
                    onPress={(e) => { e.stopPropagation(); handleDownloadPdf(item); }}
                    activeOpacity={0.75}
                    disabled={generatingPdfId === item.id}
                  >
                    {generatingPdfId === item.id
                      ? <ActivityIndicator size={13} color={Colors.primary} />
                      : <Ionicons name="download-outline" size={13} color={Colors.primary} />}
                    <Text style={rx.rxFooterBtnText}>{generatingPdfId === item.id ? "Generating…" : "Download"}</Text>
                  </TouchableOpacity>
                  {item.status !== "approved" && (
                    <TouchableOpacity
                      style={rx.rxFooterApproveBtn}
                      onPress={(e) => { e.stopPropagation(); handleApprove(item); }}
                      activeOpacity={0.75}
                      disabled={approvingId === item.id}
                    >
                      {approvingId === item.id
                        ? <ActivityIndicator size={13} color="#fff" />
                        : <Ionicons name="checkmark-circle-outline" size={13} color="#fff" />}
                      <Text style={rx.rxFooterApproveBtnText}>{approvingId === item.id ? "Approving…" : "Approve"}</Text>
                    </TouchableOpacity>
                  )}
                </>
              ) : (
                <>
                  <TouchableOpacity
                    style={rx.rxFooterBtn}
                    onPress={(e) => { e.stopPropagation(); setEditRx(item); setModalVisible(true); }}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="create-outline" size={13} color={Colors.primary} />
                    <Text style={rx.rxFooterBtnText}>Edit Draft</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={rx.rxFooterApproveBtn}
                    onPress={(e) => { e.stopPropagation(); handleApprove(item); }}
                    activeOpacity={0.75}
                    disabled={approvingId === item.id}
                  >
                    {approvingId === item.id
                      ? <ActivityIndicator size={13} color="#fff" />
                      : <Ionicons name="checkmark-circle-outline" size={13} color="#fff" />}
                    <Text style={rx.rxFooterApproveBtnText}>{approvingId === item.id ? "Approving…" : "Approve"}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </TouchableOpacity>
        ))
      )}

      <PrescriptionModal
        visible={modalVisible}
        patient={patient}
        editRx={editRx}
        onClose={() => { setModalVisible(false); setEditRx(null); }}
        onSaved={handleSaved}
      />
      {detailRx ? (
        <PrescriptionDetailModal
          visible={!!detailRx}
          prescription={detailRx}
          patient={patient}
          onClose={() => { setDetailRx(null); setDetailRxScrollToNotif(false); }}
          onEdit={handleEditFromDetail}
          onApprove={() => handleApprove(detailRx)}
          approving={approvingId === detailRx.id}
          onDelete={() => handleDeleteRx(detailRx)}
          deleting={deletingRxId === detailRx.id}
          scrollToNotif={detailRxScrollToNotif}
        />
      ) : null}

      {/* Inline PDF Preview Modal (web only) */}
      <Modal visible={!!pdfPreviewUrl} animationType="slide" transparent={false} onRequestClose={closePdfPreview} statusBarTranslucent>
        <View style={rx.pdfPreviewContainer}>
          <View style={rx.pdfPreviewHeader}>
            <Text style={rx.pdfPreviewTitle}>Prescription Preview</Text>
            <TouchableOpacity style={rx.pdfPreviewClose} onPress={closePdfPreview} activeOpacity={0.75}>
              <Ionicons name="close" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
          {pdfPreviewUrl && Platform.OS === "web" ? (
            // @ts-ignore — iframe is web-only
            <iframe src={pdfPreviewUrl} style={{ flex: 1, border: "none", width: "100%", height: "100%" }} title="Prescription Preview" />
          ) : null}
        </View>
      </Modal>
    </>
  );
}

// ── PrescriptionModal ─────────────────────────────────────────────────────────

const COMORBIDITY_OPTIONS = ["Diabetes", "Hypertension", "Thyroid Disorder", "Asthma", "Epilepsy", "Cardiac Issues", "Other"] as const;
const INVESTIGATION_OPTIONS = ["Blood Test", "Thyroid Profile", "Vitamin D", "Vitamin B12", "MRI", "CT Scan", "ECG", "Other"] as const;
const THERAPY_OPTIONS = ["CBT", "DBT", "Family Therapy", "Speech Therapy", "Occupational Therapy", "Behaviour Therapy", "Other"] as const;
const FOLLOWUP_PRESETS = ["+3 Days", "+7 Days", "+15 Days", "+1 Month"] as const;

function PrescriptionModal({ visible, patient, editRx, onClose, onSaved }: {
  visible: boolean; patient: PrivatePatient | null; editRx?: RxItem | null; onClose: () => void; onSaved: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [consultationType, setConsultationType] = useState<"In-Clinic Consultation" | "Tele Consultation">("In-Clinic Consultation");
  const [showVitals, setShowVitals] = useState<"Yes" | "No">("No");
  const [vitals, setVitals] = useState({ height: "", weight: "", temperature: "", pulse: "", spo2: "", bp: "" });
  const [showCC, setShowCC] = useState<"Yes" | "No">("No");
  const [chiefComplaint, setChiefComplaint] = useState("");
  const [showCo, setShowCo] = useState<"Yes" | "No">("No");
  const [comorbidities, setComorbidities] = useState<string[]>([]);
  const [coOther, setCoOther] = useState("");
  const [showPastTx, setShowPastTx] = useState<"Yes" | "No">("No");
  const [pastTreatment, setPastTreatment] = useState("");
  const [showDx, setShowDx] = useState<"Yes" | "No">("No");
  const [provDiagnosis, setProvDiagnosis] = useState("");
  const [meds, setMeds] = useState<MedRow[]>([newMedRow()]);
  const [showInv, setShowInv] = useState<"Yes" | "No">("No");
  const [investigations, setInvestigations] = useState<string[]>([]);
  const [invOther, setInvOther] = useState("");
  const [showTherapy, setShowTherapy] = useState<"Yes" | "No">("No");
  const [therapies, setTherapies] = useState<string[]>([]);
  const [therapyOther, setTherapyOther] = useState("");
  const [followUpPreset, setFollowUpPreset] = useState<string | null>(null);
  const [followUpCustom, setFollowUpCustom] = useState("");

  const toggleChip = (list: string[], setList: (v: string[]) => void, opt: string) => {
    setList(list.includes(opt) ? list.filter(x => x !== opt) : [...list, opt]);
  };
  const addMed = () => setMeds(prev => [...prev, newMedRow()]);
  const removeMed = (id: string) => setMeds(prev => prev.filter(m => m.id !== id));
  const updateMed = (id: string, field: keyof MedRow, val: string) =>
    setMeds(prev => prev.map(m => m.id === id ? { ...m, [field]: val } : m));

  const reset = () => {
    setSaving(false); setError("");
    setConsultationType("In-Clinic Consultation");
    setShowVitals("No"); setVitals({ height: "", weight: "", temperature: "", pulse: "", spo2: "", bp: "" });
    setShowCC("No"); setChiefComplaint("");
    setShowCo("No"); setComorbidities([]); setCoOther("");
    setShowPastTx("No"); setPastTreatment("");
    setShowDx("No"); setProvDiagnosis("");
    setMeds([newMedRow()]);
    setShowInv("No"); setInvestigations([]); setInvOther("");
    setShowTherapy("No"); setTherapies([]); setTherapyOther("");
    setFollowUpPreset(null); setFollowUpCustom("");
  };

  const parseJsonField = (v: string | null | undefined) => {
    try { return v ? JSON.parse(v) : null; } catch { return null; }
  };

  useEffect(() => {
    if (!visible) return;
    if (editRx) {
      setConsultationType((editRx.consultationType as any) || "In-Clinic Consultation");
      const vd = parseJsonField(editRx.vitals);
      if (vd) { setShowVitals("Yes"); setVitals({ height: vd.height || "", weight: vd.weight || "", temperature: vd.temperature || "", pulse: vd.pulse || "", spo2: vd.spo2 || "", bp: vd.bp || "" }); }
      if (editRx.chiefComplaint) { setShowCC("Yes"); setChiefComplaint(editRx.chiefComplaint); }
      const cd = parseJsonField(editRx.comorbidities);
      if (cd) { setShowCo("Yes"); setComorbidities(cd.selected || []); setCoOther(cd.other || ""); }
      if (editRx.pastTreatmentHistory) { setShowPastTx("Yes"); setPastTreatment(editRx.pastTreatmentHistory); }
      if (editRx.provisionalDiagnosis) { setShowDx("Yes"); setProvDiagnosis(editRx.provisionalDiagnosis); }
      const md: MedRow[] = parseJsonField(editRx.medications) ?? [];
      if (md.length > 0) setMeds(md);
      const id = parseJsonField(editRx.investigationsAdvised);
      if (id) { setShowInv("Yes"); setInvestigations(id.selected || []); setInvOther(id.other || ""); }
      const td = parseJsonField(editRx.therapyAdvised);
      if (td) { setShowTherapy("Yes"); setTherapies(td.selected || []); setTherapyOther(td.other || ""); }
      if (editRx.nextFollowUp) {
        const presets = ["+3 Days", "+7 Days", "+15 Days", "+1 Month"];
        if (presets.includes(editRx.nextFollowUp)) { setFollowUpPreset(editRx.nextFollowUp); }
        else { setFollowUpPreset("Custom"); setFollowUpCustom(editRx.nextFollowUp); }
      }
    } else if (patient?.chiefComplaint) {
      setChiefComplaint(patient.chiefComplaint);
    }
  }, [visible, patient?.id, editRx?.id]);

  const buildPayload = (status: "draft" | "submitted") => ({
    status,
    consultationType,
    vitals: showVitals === "Yes" ? JSON.stringify(vitals) : null,
    chiefComplaint: showCC === "Yes" ? chiefComplaint.trim() || null : null,
    comorbidities: showCo === "Yes" ? JSON.stringify({ selected: comorbidities, other: coOther.trim() || null }) : null,
    pastTreatmentHistory: showPastTx === "Yes" ? pastTreatment.trim() || null : null,
    provisionalDiagnosis: showDx === "Yes" ? provDiagnosis.trim() || null : null,
    medications: JSON.stringify(meds.filter(m => m.name.trim())),
    investigationsAdvised: showInv === "Yes" ? JSON.stringify({ selected: investigations, other: invOther.trim() || null }) : null,
    therapyAdvised: showTherapy === "Yes" ? JSON.stringify({ selected: therapies, other: therapyOther.trim() || null }) : null,
    nextFollowUp: followUpPreset === "Custom" ? followUpCustom.trim() || null : followUpPreset,
  });

  const handleSave = async (status: "draft" | "submitted") => {
    if (!patient) return;
    setSaving(true); setError("");
    try {
      let res;
      if (editRx) {
        res = await apiRequestWithTimeout("PATCH", `/api/expert/prescriptions/${editRx.id}`, buildPayload(status));
      } else {
        res = await apiRequestWithTimeout("POST", `/api/expert/private-patients/${patient.id}/prescriptions`, buildPayload(status));
      }
      if (res.ok) { reset(); onSaved(); }
      else { const d = await res.json(); setError(d?.error || "Failed to save."); }
    } catch (e: any) { setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : "Could not save. Please try again."); }
    finally { setSaving(false); }
  };

  const handleShare = () => {
    const lines: string[] = [
      "══════════════════════════",
      "   IMPERFECTLY — ePrescription",
      "══════════════════════════",
      `Patient : ${patient?.name || "—"}`,
      `Age     : ${patient?.age ?? "—"}   Gender: ${patient?.gender || "—"}`,
      `Type    : ${consultationType}`,
      `Date    : ${format(new Date(), "dd MMM yyyy")}`,
      "──────────────────────────",
    ];
    if (showCC === "Yes" && chiefComplaint.trim()) lines.push(`C/O: ${chiefComplaint.trim()}`);
    if (showDx === "Yes" && provDiagnosis.trim()) lines.push(`Dx : ${provDiagnosis.trim()}`);
    const validMeds = meds.filter(m => m.name.trim());
    if (validMeds.length > 0) {
      lines.push("", "Rx:");
      validMeds.forEach((m, i) => {
        lines.push(`${i + 1}. ${m.name}  ${m.strength}  ${m.dose}  ${m.frequency}  ${m.duration}`);
        if (m.instructions.trim()) lines.push(`   ↳ ${m.instructions}`);
      });
    }
    if (showInv === "Yes" && investigations.length > 0)
      lines.push("", `Investigations: ${[...investigations.filter(s => s !== "Other"), invOther.trim()].filter(Boolean).join(", ")}`);
    if (showTherapy === "Yes" && therapies.length > 0)
      lines.push("", `Therapy: ${[...therapies.filter(s => s !== "Other"), therapyOther.trim()].filter(Boolean).join(", ")}`);
    if (followUpPreset)
      lines.push("", `Follow-up: ${followUpPreset === "Custom" ? followUpCustom || "—" : followUpPreset}`);
    lines.push("", "══════════════════════════");
    Share.share({ message: lines.join("\n") });
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { reset(); onClose(); }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={[rx.modalContainer, { paddingTop: insets.top }]}>
          <View style={rx.modalHeader}>
            <TouchableOpacity onPress={() => { reset(); onClose(); }} activeOpacity={0.7}>
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={rx.modalTitle}>{editRx ? "Edit Prescription" : "New Prescription"}</Text>
            <View style={{ width: 24 }} />
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={rx.modalBody} keyboardShouldPersistTaps="handled">

            {/* §1 Patient Details */}
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>1. Patient Details</Text>
              <View style={rx.detailsGrid}>
                <View style={rx.detailItem}><Text style={rx.detailItemLabel}>Name</Text><Text style={rx.detailItemValue}>{patient?.name || "—"}</Text></View>
                <View style={rx.detailItem}><Text style={rx.detailItemLabel}>Age</Text><Text style={rx.detailItemValue}>{patient?.age ?? "—"}</Text></View>
                <View style={rx.detailItem}><Text style={rx.detailItemLabel}>Gender</Text><Text style={rx.detailItemValue}>{patient?.gender || "—"}</Text></View>
              </View>
            </View>

            {/* §2 Consultation Type */}
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>2. Consultation Type</Text>
              <View style={rx.toggleRow}>
                {(["In-Clinic Consultation", "Tele Consultation"] as const).map(opt => (
                  <TouchableOpacity key={opt} style={[rx.consultChip, consultationType === opt && rx.consultChipActive]} onPress={() => setConsultationType(opt)} activeOpacity={0.8}>
                    <Text style={[rx.consultChipText, consultationType === opt && rx.consultChipTextActive]}>{opt}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* §3 Patient Vitals */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>3. Patient Vitals</Text>
                <YNToggle value={showVitals} onChange={setShowVitals} />
              </View>
              {showVitals === "Yes" ? (
                <View style={rx.vitalsGrid}>
                  {(["height", "weight", "temperature", "pulse", "spo2", "bp"] as const).map(field => (
                    <View key={field} style={rx.vitalItem}>
                      <Text style={rx.vitalLabel}>{field === "spo2" ? "SpO2" : field === "bp" ? "BP" : field.charAt(0).toUpperCase() + field.slice(1)}</Text>
                      <TextInput style={rx.vitalInput} value={vitals[field]} onChangeText={v => setVitals(prev => ({ ...prev, [field]: v }))} placeholder="—" placeholderTextColor={Colors.textLight} />
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            {/* §4 Chief Complaint */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>4. C/O Chief Complaint</Text>
                <YNToggle value={showCC} onChange={setShowCC} />
              </View>
              {showCC === "Yes" ? (
                <TextInput style={rx.textArea} value={chiefComplaint} onChangeText={setChiefComplaint} placeholder="Chief complaint…" placeholderTextColor={Colors.textLight} multiline numberOfLines={3} textAlignVertical="top" />
              ) : null}
            </View>

            {/* §5 Physical Comorbidities */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>5. Physical Comorbidities</Text>
                <YNToggle value={showCo} onChange={setShowCo} />
              </View>
              {showCo === "Yes" ? (
                <>
                  <RxChips options={COMORBIDITY_OPTIONS} selected={comorbidities} onToggle={opt => toggleChip(comorbidities, setComorbidities, opt)} />
                  {comorbidities.includes("Other") ? (
                    <TextInput style={[rx.textInput, { marginTop: 10 }]} value={coOther} onChangeText={setCoOther} placeholder="Specify other…" placeholderTextColor={Colors.textLight} />
                  ) : null}
                </>
              ) : null}
            </View>

            {/* §6 Past Treatment History */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>6. Past Treatment History</Text>
                <YNToggle value={showPastTx} onChange={setShowPastTx} />
              </View>
              {showPastTx === "Yes" ? (
                <TextInput style={rx.textArea} value={pastTreatment} onChangeText={setPastTreatment} placeholder="Previous treatments…" placeholderTextColor={Colors.textLight} multiline numberOfLines={3} textAlignVertical="top" />
              ) : null}
            </View>

            {/* §7 Provisional Diagnosis */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>7. Provisional Diagnosis</Text>
                <YNToggle value={showDx} onChange={setShowDx} />
              </View>
              {showDx === "Yes" ? (
                <TextInput style={rx.textArea} value={provDiagnosis} onChangeText={setProvDiagnosis} placeholder="Provisional diagnosis…" placeholderTextColor={Colors.textLight} multiline numberOfLines={3} textAlignVertical="top" />
              ) : null}
            </View>

            {/* §8 Medications */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>8. Medications</Text>
              </View>
              {meds.map((med, i) => (
                <View key={med.id} style={rx.medCard}>
                  <View style={rx.medCardHeader}>
                    <Text style={rx.medCardNum}>Medicine {i + 1}</Text>
                    {meds.length > 1 ? (
                      <TouchableOpacity onPress={() => removeMed(med.id)} activeOpacity={0.7}>
                        <Ionicons name="close-circle" size={18} color="#E53935" />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  <TextInput style={rx.medInput} value={med.name} onChangeText={v => updateMed(med.id, "name", v)} placeholder="Medicine name" placeholderTextColor={Colors.textLight} />
                  <View style={rx.medRow2}>
                    <TextInput style={[rx.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.strength} onChangeText={v => updateMed(med.id, "strength", v)} placeholder="Strength" placeholderTextColor={Colors.textLight} />
                    <TextInput style={[rx.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.dose} onChangeText={v => updateMed(med.id, "dose", v)} placeholder="Dose" placeholderTextColor={Colors.textLight} />
                  </View>
                  <View style={rx.medRow2}>
                    <TextInput style={[rx.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.frequency} onChangeText={v => updateMed(med.id, "frequency", v)} placeholder="Frequency" placeholderTextColor={Colors.textLight} />
                    <TextInput style={[rx.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.duration} onChangeText={v => updateMed(med.id, "duration", v)} placeholder="Duration" placeholderTextColor={Colors.textLight} />
                  </View>
                  <TextInput style={rx.medInput} value={med.instructions} onChangeText={v => updateMed(med.id, "instructions", v)} placeholder="Instructions (optional)" placeholderTextColor={Colors.textLight} />
                </View>
              ))}
              <TouchableOpacity style={rx.addMedBtn} onPress={addMed} activeOpacity={0.8}>
                <Ionicons name="add" size={15} color={Colors.primary} />
                <Text style={rx.addMedBtnText}>Add Medicine</Text>
              </TouchableOpacity>
            </View>

            {/* §9 Investigations */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>9. Investigations Advised</Text>
                <YNToggle value={showInv} onChange={setShowInv} />
              </View>
              {showInv === "Yes" ? (
                <>
                  <RxChips options={INVESTIGATION_OPTIONS} selected={investigations} onToggle={opt => toggleChip(investigations, setInvestigations, opt)} />
                  {investigations.includes("Other") ? (
                    <TextInput style={[rx.textInput, { marginTop: 10 }]} value={invOther} onChangeText={setInvOther} placeholder="Specify investigation…" placeholderTextColor={Colors.textLight} />
                  ) : null}
                </>
              ) : null}
            </View>

            {/* §10 Therapy Advised */}
            <View style={rx.sectionCard}>
              <View style={rx.sectionRow}>
                <Text style={rx.sectionCardTitle}>10. Therapy Advised</Text>
                <YNToggle value={showTherapy} onChange={setShowTherapy} />
              </View>
              {showTherapy === "Yes" ? (
                <>
                  <RxChips options={THERAPY_OPTIONS} selected={therapies} onToggle={opt => toggleChip(therapies, setTherapies, opt)} />
                  {therapies.includes("Other") ? (
                    <TextInput style={[rx.textInput, { marginTop: 10 }]} value={therapyOther} onChangeText={setTherapyOther} placeholder="Specify therapy…" placeholderTextColor={Colors.textLight} />
                  ) : null}
                </>
              ) : null}
            </View>

            {/* §11 Next Follow-up */}
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>11. Next Follow-up</Text>
              <View style={rx.followUpChips}>
                {([...FOLLOWUP_PRESETS, "Custom"] as string[]).map(opt => (
                  <TouchableOpacity key={opt} style={[rx.followUpChip, followUpPreset === opt && rx.followUpChipActive]} onPress={() => setFollowUpPreset(prev => prev === opt ? null : opt)} activeOpacity={0.8}>
                    <Text style={[rx.followUpChipText, followUpPreset === opt && rx.followUpChipTextActive]}>{opt}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {followUpPreset === "Custom" ? (
                <TextInput style={[rx.textInput, { marginTop: 10 }]} value={followUpCustom} onChangeText={setFollowUpCustom} placeholder="YYYY-MM-DD" placeholderTextColor={Colors.textLight} />
              ) : null}
            </View>

            {error ? (
              <View style={rx.errorBox}>
                <Ionicons name="alert-circle-outline" size={16} color="#C62828" />
                <Text style={rx.errorText}>{error}</Text>
              </View>
            ) : null}

            <View style={{ height: 100 }} />
          </ScrollView>

          <View style={[rx.actionBar, { paddingBottom: insets.bottom + 8 }]}>
            <TouchableOpacity style={rx.draftBtn} onPress={() => handleSave("draft")} disabled={saving} activeOpacity={0.8}>
              <Text style={rx.draftBtnText}>{saving ? "Saving…" : "Save as Draft"}</Text>
            </TouchableOpacity>

            <TouchableOpacity style={rx.submitBtn} onPress={() => handleSave("submitted")} disabled={saving} activeOpacity={0.8}>
              <Text style={rx.submitBtnText}>Submit</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── PrescriptionDetailModal ───────────────────────────────────────────────────

function PrescriptionDetailModal({ visible, prescription: rxItem, patient, onClose, onEdit, onApprove, approving, onDelete, deleting, scrollToNotif }: {
  visible: boolean; prescription: RxItem | null; patient: PrivatePatient | null; onClose: () => void; onEdit: () => void; onApprove?: () => void; approving?: boolean; onDelete?: () => void; deleting?: boolean; scrollToNotif?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const { data: expertProfile } = useQuery<{ name: string; expertType?: string | null; qualifications?: string[] | null }>({
    queryKey: ["/api/expert/me"],
    enabled: visible,
  });
  const scrollRef = useRef<ScrollView>(null);
  const [notifSectionY, setNotifSectionY] = useState(0);

  useEffect(() => {
    if (visible && scrollToNotif && notifSectionY > 0) {
      const timer = setTimeout(() => {
        scrollRef.current?.scrollTo({ y: notifSectionY, animated: true });
      }, 450);
      return () => clearTimeout(timer);
    }
  }, [visible, scrollToNotif, notifSectionY]);

  if (!rxItem) return null;

  const parseJson = (v: string | null | undefined) => {
    try { return v ? JSON.parse(v) : null; } catch { return null; }
  };
  const vitals = parseJson(rxItem.vitals);
  const comorbData = parseJson(rxItem.comorbidities);
  const medsData: MedRow[] = parseJson(rxItem.medications) ?? [];
  const invData = parseJson(rxItem.investigationsAdvised);
  const therapyData = parseJson(rxItem.therapyAdvised);

  const vitalsLabels: Record<string, string> = { height: "Height", weight: "Weight", temperature: "Temperature", pulse: "Pulse", spo2: "SpO2", bp: "BP" };

  const handleDownloadPdf = async () => {
    setGeneratingPdf(true);
    try {
      await generateAndSharePrescriptionPdf(rxItem, patient, expertProfile);
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not generate PDF. Please try again.");
    } finally {
      setGeneratingPdf(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[rx.modalContainer, { paddingTop: insets.top }]}>
        <View style={rx.modalHeader}>
          <TouchableOpacity onPress={onClose} activeOpacity={0.7}>
            <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={rx.modalTitle}>Prescription</Text>
          {rxItem.status === "draft" ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <TouchableOpacity
                style={rx.deleteRxBtn}
                onPress={() => {
                  Alert.alert(
                    "Delete Draft",
                    "Are you sure you want to delete this draft prescription? This cannot be undone.",
                    [
                      { text: "Cancel", style: "cancel" },
                      { text: "Delete", style: "destructive", onPress: onDelete },
                    ]
                  );
                }}
                activeOpacity={0.8}
                disabled={deleting}
              >
                {deleting
                  ? <ActivityIndicator size={14} color="#fff" />
                  : <Ionicons name="trash-outline" size={14} color="#fff" />}
              </TouchableOpacity>
              <TouchableOpacity style={rx.editDraftBtn} onPress={onEdit} activeOpacity={0.8}>
                <Ionicons name="create-outline" size={14} color="#fff" />
                <Text style={rx.editDraftBtnText}>Edit</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={[rx.rxBadge, rx.rxBadgeSubmitted]}>
              <Text style={[rx.rxBadgeText, rx.rxBadgeTextSubmitted]}>Submitted</Text>
            </View>
          )}
        </View>
        <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={rx.modalBody}>

          <View style={rx.sectionCard}>
            <Text style={rx.sectionCardTitle}>Patient Details</Text>
            <Text style={rx.detailText}>Name: {patient?.name || "—"}</Text>
            <Text style={rx.detailText}>Age: {patient?.age ?? "—"}  ·  Gender: {patient?.gender || "—"}</Text>
            <Text style={rx.detailText}>Consultation: {rxItem.consultationType || "—"}</Text>
            <Text style={rx.detailText}>Date: {format(new Date(rxItem.createdAt), "dd MMM yyyy, hh:mm a")}</Text>
          </View>

          {vitals ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Vitals</Text>
              {Object.entries(vitals).filter(([, v]) => v).map(([k, v]) => (
                <Text key={k} style={rx.detailText}>{vitalsLabels[k] || k}: {v as string}</Text>
              ))}
            </View>
          ) : null}

          {rxItem.chiefComplaint ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Chief Complaint</Text>
              <Text style={rx.detailText}>{rxItem.chiefComplaint}</Text>
            </View>
          ) : null}

          {comorbData ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Physical Comorbidities</Text>
              <Text style={rx.detailText}>{[...(comorbData.selected || []).filter((s: string) => s !== "Other"), comorbData.other].filter(Boolean).join(", ") || "—"}</Text>
            </View>
          ) : null}

          {rxItem.pastTreatmentHistory ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Past Treatment History</Text>
              <Text style={rx.detailText}>{rxItem.pastTreatmentHistory}</Text>
            </View>
          ) : null}

          {rxItem.provisionalDiagnosis ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Provisional Diagnosis</Text>
              <Text style={rx.detailText}>{rxItem.provisionalDiagnosis}</Text>
            </View>
          ) : null}

          {medsData.length > 0 ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Medications</Text>
              {medsData.map((med, i) => (
                <View key={med.id || String(i)} style={rx.medDetailCard}>
                  <Text style={rx.medDetailName}>{i + 1}. {med.name}</Text>
                  <Text style={rx.detailText}>{[med.strength, med.dose, med.frequency, med.duration].filter(Boolean).join(" · ")}</Text>
                  {med.instructions ? <Text style={rx.detailTextLight}>{med.instructions}</Text> : null}
                </View>
              ))}
            </View>
          ) : null}

          {invData ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Investigations Advised</Text>
              <Text style={rx.detailText}>{[...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") || "—"}</Text>
            </View>
          ) : null}

          {therapyData ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Therapy Advised</Text>
              <Text style={rx.detailText}>{[...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") || "—"}</Text>
            </View>
          ) : null}

          {rxItem.nextFollowUp ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Next Follow-up</Text>
              <Text style={rx.detailText}>{rxItem.nextFollowUp}</Text>
            </View>
          ) : null}

          {rxItem.expiryDate ? (
            <View style={rx.sectionCard}>
              <Text style={rx.sectionCardTitle}>Prescription Expiry</Text>
              <Text style={rx.detailText}>
                {new Date() > new Date(rxItem.expiryDate) ? "Expired" : "Expires"}: {format(new Date(rxItem.expiryDate), "dd MMM yyyy")}
              </Text>
              {rxItem.expiryReminderSentAt ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 }}>
                  <Ionicons name="alarm-outline" size={14} color="#22A45D" />
                  <Text style={[rx.detailText, { color: "#22A45D" }]}>
                    Expiry reminder sent on {format(new Date(rxItem.expiryReminderSentAt), "dd MMM yyyy, hh:mm a")}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={rx.sectionCard} onLayout={(e) => setNotifSectionY(e.nativeEvent.layout.y)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <Ionicons name="mail-outline" size={15} color={Colors.primary} />
              <Text style={rx.sectionCardTitle}>Email Notifications</Text>
            </View>
            {rxItem.notificationHistory && rxItem.notificationHistory.length > 0 ? (
              rxItem.notificationHistory.map((n, i) => (
                <View key={i} style={rx.notifRow}>
                  <Ionicons name="checkmark-circle" size={14} color="#22A45D" style={{ marginTop: 1 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={rx.notifEmail}>{n.sentToEmail}</Text>
                    <Text style={rx.notifDate}>{format(new Date(n.sentAt), "dd MMM yyyy, hh:mm a")}</Text>
                  </View>
                </View>
              ))
            ) : (
              <View style={rx.notifRow}>
                <Ionicons name="mail-unread-outline" size={14} color={Colors.textSecondary} style={{ marginTop: 1 }} />
                <Text style={[rx.notifDate, { flex: 1 }]}>No notification emails sent yet</Text>
              </View>
            )}
          </View>

          <View style={{ height: 100 }} />
        </ScrollView>

        <View style={[rx.actionBar, { paddingBottom: insets.bottom + 8 }]}>
          {rxItem.status === "submitted" || rxItem.status === "approved" ? (
            <TouchableOpacity style={rx.pdfDownloadBtn} onPress={handleDownloadPdf} disabled={generatingPdf} activeOpacity={0.8}>
              {generatingPdf ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Ionicons name="download-outline" size={18} color="#fff" />
              )}
              <Text style={rx.pdfDownloadBtnText}>{generatingPdf ? "Generating…" : "Download PDF"}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={rx.pdfDownloadBtn} onPress={onApprove} disabled={approving} activeOpacity={0.8}>
              {approving ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Ionicons name="checkmark-circle-outline" size={18} color="#fff" />
              )}
              <Text style={rx.pdfDownloadBtnText}>{approving ? "Approving…" : "Approve"}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

const AFFECTS = ["euthymic", "dysphoric", "elated", "euphoric", "flat", "anxious", "irritable", "fearful"] as const;
const RISK_LEVELS = ["Absent", "Mild", "Moderate", "Severe"] as const;
const CI_SEVERITY   = ["mild", "moderate", "severe"] as const;
const CI_DURATION   = ["continuous", "episodic", "intermittent"] as const;
const CI_FUNCTIONING = ["work", "school", "family", "social", "daily activities"] as const;
const PSYCHO_SESSIONS = ["4–6 Sessions", "6–8 Sessions", "8–10 Sessions", "10–12 Sessions", "12–16 Sessions", "Long-term Therapy"] as const;
const PSYCH_CONSULT_OPTIONS = ["is recommended (for medication assessment)", "may be considered", "is strongly recommended", "is optional at this stage"] as const;

const CI_DIAGNOSIS  = [
  "Mood Disorder", "Anxiety Disorder", "OCD", "Depression", "ADHD",
  "Bipolar Disorder", "Personality Disorder", "Psychotic Disorder",
  "Trauma-Related Disorder", "Autism Spectrum Disorder", "Substance Use Disorder",
  "Panic Disorder", "Generalized Anxiety Disorder", "Social Anxiety Disorder",
  "Adjustment Disorder", "Eating Disorder", "Sleep Disorder",
  "Neurodevelopmental Disorder", "Behavioral Disorder", "Stress-Related Disorder",
] as const;

type ObsState = { pronoun: string; affect: string };

const cr = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: Colors.borderLight, backgroundColor: "#fff" },
  headerBtn: { width: 44, alignItems: "center" },
  headerTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  saveText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  body: { padding: 20, gap: 2 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 6, marginTop: 14 },
  input: { borderWidth: 1, borderColor: Colors.borderLight, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#FAFAFA" },
  textArea: { minHeight: 80, paddingTop: 12 },
  sectionHeading: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.primary, marginTop: 22, marginBottom: 0, textTransform: "uppercase", letterSpacing: 0.6 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginBottom: 8 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  patientCard: { backgroundColor: "#FFF8F4", borderRadius: 14, borderWidth: 1, borderColor: Colors.primary + "30", padding: 14, marginTop: 8, marginBottom: 4 },
  patientAvatarRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 },
  patientAvatar: { width: 52, height: 52, borderRadius: 26 },
  patientAvatarFallback: { backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  patientAvatarText: { fontSize: 18, fontFamily: "Inter_700Bold", color: "#fff" },
  patientName: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  patientMeta: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  patientGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  detailItem: { width: "47%" },
  detailLabel: { fontSize: 10, fontFamily: "Inter_600SemiBold", color: Colors.textLight, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 2 },
  detailValue: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  miniDivider: { height: 1, backgroundColor: Colors.primary + "20", marginVertical: 10 },
  miniHeading: { fontSize: 10, fontFamily: "Inter_700Bold", color: Colors.primary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 },
  toolCard: { borderWidth: 1, borderColor: Colors.borderLight, borderRadius: 12, backgroundColor: "#FAFAFA", marginTop: 10, overflow: "hidden" },
  toolCardOpen: { borderColor: Colors.primary + "60", backgroundColor: "#FFF8F4" },
  toolHeader: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, gap: 10 },
  toolName: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  toolSelected: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  toolOptions: { borderTopWidth: 1, borderTopColor: Colors.borderLight, paddingHorizontal: 14, paddingVertical: 8 },
  toolOption: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9 },
  toolOptionActive: { },
  toolOptionDot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: Colors.borderLight, backgroundColor: "#fff" },
  toolOptionDotActive: { borderColor: Colors.primary, backgroundColor: Colors.primary },
  toolOptionText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  toolOptionTextActive: { color: Colors.textPrimary, fontFamily: "Inter_600SemiBold" },
  obsCard: { borderWidth: 1, borderColor: Colors.borderLight, borderRadius: 12, backgroundColor: "#FFF8F4", marginTop: 10, padding: 14 },
  obsPara: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 22 },
  obsInline: { fontFamily: "Inter_700Bold", color: Colors.primary },
  obsTag: { alignSelf: "flex-start" },
  obsTagText: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary },
  obsAffectSection: { marginTop: 14, borderTopWidth: 1, borderTopColor: Colors.primary + "20", paddingTop: 12 },
  obsAffectLabel: { fontSize: 10, fontFamily: "Inter_700Bold", color: Colors.primary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 },
  obsAffectRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  obsAffectChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, borderWidth: 1.5, borderColor: Colors.borderLight, backgroundColor: "#fff" },
  obsAffectChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  obsAffectChipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  obsAffectChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  riskCard: { borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 14, backgroundColor: "#FFF8F4", marginTop: 10, padding: 14 },
  riskRow: { flexDirection: "row", alignItems: "flex-start" },
  riskGap: { width: 12 },
  riskDropWrap: { flex: 1 },
  riskDropLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 6 },
  riskDropRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: "#fff" },
  riskDropRowOpen: { borderColor: Colors.primary, backgroundColor: "#FFF0E6" },
  riskDropValue: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, flex: 1 },
  riskDropValueSel: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  riskDropMenu: { marginTop: 4, borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 10, backgroundColor: "#fff", overflow: "hidden" },
  riskDropOpt: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  riskDropOptActive: { backgroundColor: "#FFF0E6" },
  riskDropOptText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  riskDropOptTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  riskConcernsLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginTop: 14, marginBottom: 6 },
  riskConcernsInput: { borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff", minHeight: 72 },
  ciCard: { borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 14, backgroundColor: "#FFF8F4", marginTop: 10, padding: 14 },
  ciSentenceBox: { backgroundColor: "#fff", borderRadius: 10, padding: 12, marginBottom: 14, borderWidth: 1, borderColor: Colors.primary + "25" },
  ciSentence: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 22 },
  ciSentenceVal: { color: Colors.primary, fontFamily: "Inter_700Bold" },
  ciRow: { flexDirection: "row", alignItems: "flex-start", marginBottom: 10 },
  ciRowSingle: { marginBottom: 10 },
  ciGap: { width: 12 },
  ciDropWrap: {},
  ciDropLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 6 },
  ciDropRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: "#fff" },
  ciDropRowOpen: { borderColor: Colors.primary, backgroundColor: "#FFF0E6" },
  ciDropValue: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, flex: 1, marginRight: 6 },
  ciDropMenu: { marginTop: 4, borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 10, backgroundColor: "#fff", overflow: "hidden" },
  ciDropOpt: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  ciDropOptActive: { backgroundColor: "#FFF0E6" },
  ciDropOptText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  ciDropOptTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  rfCard: { borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 14, backgroundColor: "#FFF8F4", marginTop: 10, padding: 10, justifyContent: "center" },
  rfSubHeading: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },
  rfLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 6 },
  rfToggleRow: { flexDirection: "row", gap: 8, marginBottom: 14 },
  rfToggleChip: { paddingHorizontal: 20, paddingVertical: 8, borderRadius: 20, borderWidth: 1.5, borderColor: Colors.primary + "50", backgroundColor: "#fff" },
  rfToggleChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  rfToggleChipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  rfToggleChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  rfDropSection: { marginBottom: 12 },
  rfSentenceBox: { backgroundColor: "#fff", borderRadius: 10, padding: 12, borderWidth: 1, borderColor: Colors.primary + "25" },

  // Footer action bar
  actionBar: { flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingTop: 10, backgroundColor: "#fff", borderTopWidth: 1, borderTopColor: Colors.borderLight },
  draftBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: "#F0F0F0", alignItems: "center" },
  draftBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  submitBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: Colors.primary, alignItems: "center" },
  submitBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
});

const ASSESSMENT_TOOLS = [
  {
    id: "hama",
    name: "Hamilton Anxiety Rating Scale (HAM-A)",
    options: [
      "<8: Subclinical",
      "8–17: Mild anxiety",
      "18–24: Mild to moderate anxiety",
      "25–30: Moderate to severe anxiety",
      "31–56: Severe to very severe anxiety",
    ],
  },
  {
    id: "bdiii",
    name: "Beck Depression Inventory – II (BDI-II)",
    options: [
      "0–13: None/minimal depression",
      "14–19: Mild depression",
      "20–28: Moderate depression",
      "29–63: Severe depression",
    ],
  },
  {
    id: "ybocs",
    name: "Yale–Brown Obsessive–Compulsive Scale (Y-BOCS)",
    options: [
      "0–7: Subclinical/No Symptoms",
      "8–15: Mild",
      "16–23: Moderate",
      "24–31: Severe",
      "32–40: Extreme",
    ],
  },
  {
    id: "cybocs",
    name: "Children's Y-BOCS (CY-BOCS)",
    options: [
      "0–7: Subclinical/No Symptoms",
      "8–15: Mild",
      "16–23: Moderate",
      "24–31: Severe",
      "32–40: Extreme",
    ],
  },
] as const;

function RiskDropdown({ label, value, field, open, onOpen, onSelect }: {
  label: string; value: string; field: string;
  open: string | null; onOpen: (f: string | null) => void; onSelect: (v: string) => void;
}) {
  const isOpen = open === field;
  return (
    <View style={cr.riskDropWrap}>
      <Text style={cr.riskDropLabel}>{label}</Text>
      <TouchableOpacity
        style={[cr.riskDropRow, isOpen && cr.riskDropRowOpen]}
        onPress={() => onOpen(isOpen ? null : field)}
        activeOpacity={0.85}
      >
        <Text style={[cr.riskDropValue, value !== "Absent" && cr.riskDropValueSel]}>{value}</Text>
        <Ionicons name={isOpen ? "chevron-up" : "chevron-down"} size={14} color={Colors.primary} />
      </TouchableOpacity>
      {isOpen ? (
        <View style={cr.riskDropMenu}>
          {RISK_LEVELS.map(opt => {
            const active = value === opt;
            return (
              <TouchableOpacity
                key={opt}
                style={[cr.riskDropOpt, active && cr.riskDropOptActive]}
                onPress={() => { onSelect(opt); onOpen(null); }}
                activeOpacity={0.75}
              >
                {active ? <Ionicons name="checkmark" size={12} color={Colors.primary} style={{ marginRight: 4 }} /> : null}
                <Text style={[cr.riskDropOptText, active && cr.riskDropOptTextActive]}>{opt}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function CiDropdown({ label, value, field, open, onOpen, onSelect, options, flex }: {
  label: string; value: string; field: string;
  open: string | null; onOpen: (f: string | null) => void; onSelect: (v: string) => void;
  options: readonly string[]; flex?: number;
}) {
  const isOpen = open === field;
  return (
    <View style={[cr.ciDropWrap, flex ? { flex } : {}]}>
      <Text style={cr.ciDropLabel}>{label}</Text>
      <TouchableOpacity
        style={[cr.ciDropRow, isOpen && cr.ciDropRowOpen]}
        onPress={() => onOpen(isOpen ? null : field)}
        activeOpacity={0.85}
      >
        <Text style={cr.ciDropValue} numberOfLines={1}>{value}</Text>
        <Ionicons name={isOpen ? "chevron-up" : "chevron-down"} size={14} color={Colors.primary} />
      </TouchableOpacity>
      {isOpen ? (
        <View style={cr.ciDropMenu}>
          <ScrollView style={{ maxHeight: 180 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
            {(options as readonly string[]).map(opt => {
              const active = value === opt;
              return (
                <TouchableOpacity
                  key={opt}
                  style={[cr.ciDropOpt, active && cr.ciDropOptActive]}
                  onPress={() => { onSelect(opt); onOpen(null); }}
                  activeOpacity={0.75}
                >
                  {active ? <Ionicons name="checkmark" size={12} color={Colors.primary} style={{ marginRight: 4 }} /> : null}
                  <Text style={[cr.ciDropOptText, active && cr.ciDropOptTextActive]}>{opt}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

function ObsTag({ label }: { label: string }) {
  return (
    <View style={cr.obsTag}>
      <Text style={cr.obsTagText}>{label}</Text>
    </View>
  );
}

function CrDetail({ label, value, full }: { label: string; value: string; full?: boolean }) {
  return (
    <View style={[cr.detailItem, full && { width: "100%" }]}>
      <Text style={cr.detailLabel}>{label}</Text>
      <Text style={cr.detailValue} numberOfLines={full ? 3 : 2}>{value}</Text>
    </View>
  );
}

function genderPronoun(gender?: string | null): string {
  const g = (gender ?? "").toLowerCase().trim();
  if (g === "female") return "She";
  if (g === "other" || g === "non-binary" || g === "nonbinary" || g === "they") return "They";
  return "He";
}

function CaseReportModal({ visible, patientId, patient, editReport, onClose, onSaved }: {
  visible: boolean; patientId: number; patient: PrivatePatient; editReport: CaseReport | null; onClose: () => void; onSaved: () => void;
}) {
  const today = format(new Date(), "yyyy-MM-dd");
  const defaultPronoun = genderPronoun(patient.gender);
  const [title, setTitle] = useState("");
  const [reportDate, setReportDate] = useState(today);
  const [chiefComplaint, setChiefComplaint] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [treatmentPlan, setTreatmentPlan] = useState("");
  const [observations, setObservations] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const [toolScores, setToolScores] = useState<Record<string, string>>({});
  const [obs, setObs] = useState<ObsState>({ pronoun: defaultPronoun, affect: "euthymic" });
  const [suicidalIdeation, setSuicidalIdeation] = useState("Absent");
  const [selfHarmRisk, setSelfHarmRisk] = useState("Absent");
  const [immediateConcerns, setImmediateConcerns] = useState("");
  const [riskDropOpen, setRiskDropOpen] = useState<string | null>(null);
  const [ciSeverity, setCiSeverity] = useState("mild");
  const [ciDuration, setCiDuration] = useState("continuous");
  const [ciFunctioningArea, setCiFunctioningArea] = useState("work");
  const [ciDiagnosis, setCiDiagnosis] = useState("Mood Disorder");
  const [ciDropOpen, setCiDropOpen] = useState<string | null>(null);
  const [psychoInclude, setPsychoInclude] = useState<"Yes" | "No">("Yes");
  const [psychoSession, setPsychoSession] = useState("4–6 Sessions");
  const [psychoDropOpen, setPsychoDropOpen] = useState<string | null>(null);
  const [furtherEvaluation, setFurtherEvaluation] = useState<"Yes" | "No">("No");
  const [psychiatricConsult, setPsychiatricConsult] = useState<"Yes" | "No">("No");
  const [psychiatricOption, setPsychiatricOption] = useState<string>("is recommended (for medication assessment)");
  const [psychiatricDropOpen, setPsychiatricDropOpen] = useState<string | null>(null);
  const [familyInvolvement, setFamilyInvolvement] = useState<"Yes" | "No">("No");
  const [riskSupport, setRiskSupport] = useState<"Yes" | "No">("No");
  const [progressReview, setProgressReview] = useState<"Yes" | "No">("No");

  const reset = () => {
    setTitle(""); setReportDate(today); setChiefComplaint("");
    setDiagnosis(""); setTreatmentPlan(""); setObservations(""); setFollowUpDate(""); setError("");
    setExpandedTool(null); setToolScores({});
    setObs({ pronoun: defaultPronoun, affect: "euthymic" });
    setSuicidalIdeation("Absent"); setSelfHarmRisk("Absent"); setImmediateConcerns(""); setRiskDropOpen(null);
    setCiSeverity("mild"); setCiDuration("continuous"); setCiFunctioningArea("work"); setCiDiagnosis("Mood Disorder"); setCiDropOpen(null);
    setPsychoInclude("Yes"); setPsychoSession("4–6 Sessions"); setPsychoDropOpen(null);
    setFurtherEvaluation("No");
    setPsychiatricConsult("No"); setPsychiatricOption("is recommended (for medication assessment)"); setPsychiatricDropOpen(null);
    setFamilyInvolvement("No"); setRiskSupport("No"); setProgressReview("No");
  };

  // Pre-fill form when opening an existing draft for editing
  useEffect(() => {
    if (!visible) return;
    if (!editReport) { reset(); return; }
    setTitle(editReport.title || "");
    setReportDate(editReport.reportDate || today);
    setObservations(editReport.observations || "");
    setFollowUpDate(editReport.followUpDate || "");
    setError("");
    // Restore assessment scores
    try {
      const scores = editReport.assessmentScores ? JSON.parse(editReport.assessmentScores) : {};
      setToolScores(scores);
    } catch { setToolScores({}); }
    // Restore behavioral observations pronoun/affect (first word heuristic)
    if (editReport.behavioralObservations) {
      const match = editReport.behavioralObservations.match(/Affect: (\w+)\./);
      if (match) setObs(prev => ({ ...prev, affect: match[1] }));
    }
    // Restore risk screening
    try {
      const rs = editReport.riskScreening ? JSON.parse(editReport.riskScreening) : {};
      if (rs.suicidalIdeation) setSuicidalIdeation(rs.suicidalIdeation);
      if (rs.selfHarmRisk) setSelfHarmRisk(rs.selfHarmRisk);
      if (rs.immediateConcerns) setImmediateConcerns(rs.immediateConcerns);
    } catch {}
    // Restore clinical impression
    try {
      const ci = editReport.clinicalImpression ? JSON.parse(editReport.clinicalImpression) : {};
      if (ci.ciSeverity) setCiSeverity(ci.ciSeverity);
      if (ci.ciDuration) setCiDuration(ci.ciDuration);
      if (ci.ciFunctioningArea) setCiFunctioningArea(ci.ciFunctioningArea);
      if (ci.ciDiagnosis) setCiDiagnosis(ci.ciDiagnosis);
    } catch {}
    // Restore psychotherapy plan
    try {
      const pp = editReport.psychotherapyPlan ? JSON.parse(editReport.psychotherapyPlan) : {};
      if (pp.include) setPsychoInclude(pp.include);
      if (pp.sessionPlan) setPsychoSession(pp.sessionPlan);
      if (pp.furtherEvaluation) setFurtherEvaluation(pp.furtherEvaluation);
      if (pp.psychiatricConsult) { setPsychiatricConsult("Yes"); setPsychiatricOption(pp.psychiatricConsult); }
      if (pp.familyInvolvement) setFamilyInvolvement(pp.familyInvolvement);
      if (pp.riskSupport) setRiskSupport(pp.riskSupport);
      if (pp.progressReview) setProgressReview(pp.progressReview);
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, editReport]);

  const handleClose = () => { reset(); onClose(); };

  const toggleTool = (id: string) => setExpandedTool(prev => prev === id ? null : id);
  const selectScore = (toolId: string, option: string) => {
    setToolScores(prev => {
      const next = { ...prev };
      if (next[toolId] === option) { delete next[toolId]; } else { next[toolId] = option; }
      return next;
    });
  };

  const insets = useSafeAreaInsets();
  const handleSave = async (status: "draft" | "submitted" = "submitted") => {
    if (!reportDate.trim()) { setError("Report date is required."); return; }
    setSaving(true); setError("");
    const assessmentScores = Object.keys(toolScores).length
      ? JSON.stringify(toolScores) : undefined;
    const { pronoun: p, affect: a } = obs;
    const behavioralObservations = [
      `On clinical observation, ${p} was found to be conscious and motivated for the test.`,
      `${p} was able to understand the rationale for testing and ${p} was able to comprehend all commands.`,
      `${p} was cooperative and responsive.`,
      `${p} was able to maintain eye contact.`,
      `Affect: ${a}.`,
    ].join(" ");
    const riskScreening = JSON.stringify({ suicidalIdeation, selfHarmRisk, immediateConcerns: immediateConcerns.trim() || null });
    const clinicalImpression = JSON.stringify({ ciSeverity, ciDuration, ciFunctioningArea, ciDiagnosis });
    const psychotherapyPlan = JSON.stringify({ include: psychoInclude, sessionPlan: psychoInclude === "Yes" ? psychoSession : null, furtherEvaluation, psychiatricConsult: psychiatricConsult === "Yes" ? psychiatricOption : null, familyInvolvement, riskSupport, progressReview });
    const payload = {
      title: title.trim() || reportDate,
      reportDate, status, assessmentScores, behavioralObservations, riskScreening, clinicalImpression, psychotherapyPlan,
    };
    try {
      if (editReport) {
        await apiRequestWithTimeout("POST", `/api/expert/private-patients/${patientId}/case-reports`, {
          ...payload, _reportId: editReport.id,
        });
      } else {
        await apiRequestWithTimeout("POST", `/api/expert/private-patients/${patientId}/case-reports`, {
          ...payload, chiefComplaint, diagnosis, treatmentPlan, observations, followUpDate,
        });
      }
      reset();
      onSaved();
    } catch (e: any) {
      const clean = isTimeoutError(e) ? TIMEOUT_MESSAGE : ((e?.message || "").replace(/^\d+:\s*/, "") || "Could not save report.");
      setError(clean);
    } finally { setSaving(false); }
  };

  const photoUri = patient.profilePhoto ? new URL(patient.profilePhoto, getApiUrl()).toString() : null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={handleClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {/* Header */}
        <View style={cr.header}>
          <Text style={cr.headerTitle}>Case Report</Text>
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={cr.body} keyboardShouldPersistTaps="handled">
          {error ? (
            <View style={cr.errorBox}>
              <Ionicons name="alert-circle-outline" size={15} color="#C62828" />
              <Text style={cr.errorText}>{error}</Text>
            </View>
          ) : null}

          {/* ── Patient Details (auto-filled, read-only) ── */}
          <Text style={cr.sectionHeading}>Patient Details</Text>
          <View style={cr.patientCard}>
            {/* Avatar row */}
            <View style={cr.patientAvatarRow}>
              {photoUri ? (
                <Image source={{ uri: photoUri }} style={cr.patientAvatar} />
              ) : (
                <View style={[cr.patientAvatar, cr.patientAvatarFallback]}>
                  <Text style={cr.patientAvatarText}>{initials(patient.name)}</Text>
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={cr.patientName}>{patient.name}</Text>
                <Text style={cr.patientMeta}>
                  {[patient.gender, patient.age ? `${patient.age} yrs` : null].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </View>
            {/* Detail grid */}
            <View style={cr.patientGrid}>
              <CrDetail label="Phone"          value={patient.phone || "—"} />
              <CrDetail label="Email"          value={patient.email || "—"} full />
              <CrDetail label="Age"            value={patient.age ? `${patient.age} years` : "—"} />
              <CrDetail label="Gender"         value={patient.gender || "—"} />
              <CrDetail label="Marital Status" value={patient.maritalStatus || "—"} />
              <CrDetail label="Occupation"     value={patient.occupation || "—"} />
              <CrDetail label="Language"       value={patient.preferredLanguage || "—"} />
              <CrDetail label="City"           value={patient.city || "—"} />
              <CrDetail label="PIN Code"       value={patient.pinCode || "—"} />
              <CrDetail label="Country"        value={patient.country || "—"} />
              <CrDetail label="Address"        value={patient.address || "—"} full />
            </View>

            {/* Emergency Contact */}
            {(patient.emergencyContactName || patient.emergencyContactPhone) ? (
              <>
                <View style={cr.miniDivider} />
                <Text style={cr.miniHeading}>Emergency Contact</Text>
                <View style={cr.patientGrid}>
                  {patient.emergencyContactName     ? <CrDetail label="Name"     value={patient.emergencyContactName} /> : null}
                  {patient.emergencyContactPhone    ? <CrDetail label="Phone"    value={patient.emergencyContactPhone} /> : null}
                  {patient.emergencyContactRelation ? <CrDetail label="Relation" value={patient.emergencyContactRelation} /> : null}
                </View>
              </>
            ) : null}
          </View>

          <Text style={cr.label}>Brief Case History *</Text>
          <TextInput style={cr.input} placeholder="e.g. Patient presented with anxiety and sleep issues" placeholderTextColor={Colors.textLight}
            value={title} onChangeText={setTitle} />

          <Text style={cr.label}>Report Date *</Text>
          <TextInput style={cr.input} placeholder="YYYY-MM-DD" placeholderTextColor={Colors.textLight}
            value={reportDate} onChangeText={setReportDate} />

          {/* ── Assessment Tools ── */}
          <Text style={cr.sectionHeading}>Select Assessment Tools Administered</Text>
          {ASSESSMENT_TOOLS.map(tool => {
            const isOpen = expandedTool === tool.id;
            const selected = toolScores[tool.id];
            return (
              <View key={tool.id} style={[cr.toolCard, isOpen && cr.toolCardOpen]}>
                <TouchableOpacity style={cr.toolHeader} onPress={() => toggleTool(tool.id)} activeOpacity={0.8}>
                  <View style={{ flex: 1 }}>
                    <Text style={cr.toolName}>{tool.name}</Text>
                    {selected && !isOpen ? (
                      <Text style={cr.toolSelected}>{selected}</Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={isOpen ? "chevron-up" : "chevron-down"}
                    size={16}
                    color={isOpen ? Colors.primary : Colors.textSecondary}
                  />
                </TouchableOpacity>
                {isOpen ? (
                  <View style={cr.toolOptions}>
                    {tool.options.map(opt => {
                      const active = selected === opt;
                      return (
                        <TouchableOpacity
                          key={opt}
                          style={[cr.toolOption, active && cr.toolOptionActive]}
                          onPress={() => selectScore(tool.id, opt)}
                          activeOpacity={0.75}
                        >
                          <View style={[cr.toolOptionDot, active && cr.toolOptionDotActive]} />
                          <Text style={[cr.toolOptionText, active && cr.toolOptionTextActive]}>{opt}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })}

          {/* ── Behavioral Observations ── */}
          <Text style={cr.sectionHeading}>Behavioral Observations During Assessment</Text>
          <View style={cr.obsCard}>
            {/* Auto-generated paragraph */}
            <Text style={cr.obsPara}>
              {"On clinical observation, "}
              <Text style={cr.obsInline}>{obs.pronoun}</Text>
              {" was found to be conscious and motivated for the test. "}
              <Text style={cr.obsInline}>{obs.pronoun}</Text>
              {" was able to understand the rationale for testing and "}
              <Text style={cr.obsInline}>{obs.pronoun}</Text>
              {" was able to comprehend all commands. "}
              <Text style={cr.obsInline}>{obs.pronoun}</Text>
              {" was cooperative and responsive. "}
              <Text style={cr.obsInline}>{obs.pronoun}</Text>
              {" was able to maintain eye contact."}
            </Text>

            {/* Affect selector */}
            <View style={cr.obsAffectSection}>
              <Text style={cr.obsAffectLabel}>Affect</Text>
              <View style={cr.obsAffectRow}>
                {AFFECTS.map(a => {
                  const active = obs.affect === a;
                  return (
                    <TouchableOpacity
                      key={a}
                      style={[cr.obsAffectChip, active && cr.obsAffectChipActive]}
                      onPress={() => setObs(prev => ({ ...prev, affect: a }))}
                      activeOpacity={0.75}
                    >
                      <Text style={[cr.obsAffectChipText, active && cr.obsAffectChipTextActive]}>{a}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>

          {/* ── Risk Screening ── */}
          <Text style={cr.sectionHeading}>Risk Screening</Text>
          <View style={cr.riskCard}>
            <View style={cr.riskRow}>
              <RiskDropdown
                label="Suicidal Ideation"
                value={suicidalIdeation}
                field="suicidal"
                open={riskDropOpen}
                onOpen={setRiskDropOpen}
                onSelect={setSuicidalIdeation}
              />
              <View style={cr.riskGap} />
              <RiskDropdown
                label="Self-Harm Risk"
                value={selfHarmRisk}
                field="selfharm"
                open={riskDropOpen}
                onOpen={setRiskDropOpen}
                onSelect={setSelfHarmRisk}
              />
            </View>
            <Text style={cr.riskConcernsLabel}>Immediate Concerns</Text>
            <TextInput
              style={cr.riskConcernsInput}
              placeholder="Type here…"
              placeholderTextColor={Colors.textLight}
              value={immediateConcerns}
              onChangeText={setImmediateConcerns}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />
          </View>

          {/* ── Clinical Impression ── */}
          <Text style={cr.sectionHeading}>Clinical Impression</Text>
          <View style={cr.ciCard}>
            <View style={cr.ciSentenceBox}>
              <Text style={cr.ciSentence}>
                {"Based on clinical interview and observations, the client's difficulties appear to be of "}
                <Text style={cr.ciSentenceVal}>{ciSeverity}</Text>
                {" severity and have been "}
                <Text style={cr.ciSentenceVal}>{ciDuration}</Text>
                {" in nature. They are currently impacting the client's functioning in "}
                <Text style={cr.ciSentenceVal}>{ciFunctioningArea}</Text>
                {". Overall, the presentation is suggestive of "}
                <Text style={cr.ciSentenceVal}>{ciDiagnosis}</Text>
                {"."}
              </Text>
            </View>
            <View style={cr.ciRow}>
              <CiDropdown label="Severity" value={ciSeverity} field="ci_sev" open={ciDropOpen} onOpen={setCiDropOpen} onSelect={setCiSeverity} options={CI_SEVERITY} flex={1} />
              <View style={cr.ciGap} />
              <CiDropdown label="Duration" value={ciDuration} field="ci_dur" open={ciDropOpen} onOpen={setCiDropOpen} onSelect={setCiDuration} options={CI_DURATION} flex={1} />
            </View>
            <View style={cr.ciRowSingle}>
              <CiDropdown label="Functioning Area" value={ciFunctioningArea} field="ci_func" open={ciDropOpen} onOpen={setCiDropOpen} onSelect={setCiFunctioningArea} options={CI_FUNCTIONING} flex={1} />
            </View>
            <View style={cr.ciRowSingle}>
              <CiDropdown label="Diagnosis" value={ciDiagnosis} field="ci_diag" open={ciDropOpen} onOpen={setCiDropOpen} onSelect={setCiDiagnosis} options={CI_DIAGNOSIS} flex={1} />
            </View>
          </View>

          {/* ── Recommendations & Follow-up ── */}
          <Text style={cr.sectionHeading}>Recommendations & Follow-up</Text>
          <View style={cr.rfCard}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <Text style={[cr.rfSubHeading, { marginBottom: 0 }]}>Psychotherapy Plan</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["Yes", "No"] as const).map(opt => {
                  const active = psychoInclude === opt;
                  return (
                    <TouchableOpacity key={opt} style={[cr.rfToggleChip, active && cr.rfToggleChipActive, { paddingHorizontal: 12, paddingVertical: 5 }]} onPress={() => setPsychoInclude(opt)} activeOpacity={0.8}>
                      <Text style={[cr.rfToggleChipText, active && cr.rfToggleChipTextActive, { fontSize: 11 }]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            {psychoInclude === "Yes" ? (
              <>
                <View style={cr.rfDropSection}>
                  <CiDropdown label="Session Plan" value={psychoSession} field="psycho_session" open={psychoDropOpen} onOpen={setPsychoDropOpen} onSelect={setPsychoSession} options={PSYCHO_SESSIONS} flex={1} />
                </View>
                <View style={cr.rfSentenceBox}>
                  <Text style={cr.ciSentence}>
                    {"It is recommended that the client begin regular psychotherapy. An initial plan of "}
                    <Text style={cr.ciSentenceVal}>{psychoSession}</Text>
                    {" (approximately one session every 5–7 days) is suggested to help address current concerns, build coping skills, and support emotional regulation."}
                  </Text>
                </View>
              </>
            ) : null}
          </View>

          {/* Further Evaluation card */}
          <View style={[cr.rfCard, { marginTop: 8 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: furtherEvaluation === "Yes" ? 10 : 0 }}>
              <Text style={[cr.rfSubHeading, { marginBottom: 0 }]}>Further Evaluation</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["Yes", "No"] as const).map(opt => {
                  const active = furtherEvaluation === opt;
                  return (
                    <TouchableOpacity key={opt} style={[cr.rfToggleChip, active && cr.rfToggleChipActive, { paddingHorizontal: 12, paddingVertical: 5 }]} onPress={() => setFurtherEvaluation(opt)} activeOpacity={0.8}>
                      <Text style={[cr.rfToggleChipText, active && cr.rfToggleChipTextActive, { fontSize: 11 }]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            {furtherEvaluation === "Yes" ? (
              <View style={cr.rfSentenceBox}>
                <Text style={cr.ciSentence}>
                  {"Based on the current screening, a more detailed psychological assessment may be helpful to better understand the client's concerns and guide intervention more specifically."}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Psychiatric Consultation card */}
          <View style={[cr.rfCard, { marginTop: 8 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: psychiatricConsult === "Yes" ? 10 : 0 }}>
              <Text style={[cr.rfSubHeading, { marginBottom: 0 }]}>Psychiatric Consultation</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["Yes", "No"] as const).map(opt => {
                  const active = psychiatricConsult === opt;
                  return (
                    <TouchableOpacity key={opt} style={[cr.rfToggleChip, active && cr.rfToggleChipActive, { paddingHorizontal: 12, paddingVertical: 5 }]} onPress={() => setPsychiatricConsult(opt)} activeOpacity={0.8}>
                      <Text style={[cr.rfToggleChipText, active && cr.rfToggleChipTextActive, { fontSize: 11 }]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            {psychiatricConsult === "Yes" ? (
              <>
                <View style={cr.rfDropSection}>
                  <CiDropdown label="Recommendation" value={psychiatricOption} field="psych_consult" open={psychiatricDropOpen} onOpen={setPsychiatricDropOpen} onSelect={setPsychiatricOption} options={PSYCH_CONSULT_OPTIONS} flex={1} />
                </View>
                <View style={cr.rfSentenceBox}>
                  <Text style={cr.ciSentence}>
                    {"A psychiatric consultation "}
                    <Text style={cr.ciSentenceVal}>{psychiatricOption}</Text>
                    {". This is advised given the current severity and impact of symptoms on functioning."}
                  </Text>
                </View>
              </>
            ) : null}
          </View>

          {/* Family Involvement card */}
          <View style={[cr.rfCard, { marginTop: 8 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: familyInvolvement === "Yes" ? 10 : 0 }}>
              <Text style={[cr.rfSubHeading, { marginBottom: 0 }]}>Family Involvement</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["Yes", "No"] as const).map(opt => {
                  const active = familyInvolvement === opt;
                  return (
                    <TouchableOpacity key={opt} style={[cr.rfToggleChip, active && cr.rfToggleChipActive, { paddingHorizontal: 12, paddingVertical: 5 }]} onPress={() => setFamilyInvolvement(opt)} activeOpacity={0.8}>
                      <Text style={[cr.rfToggleChipText, active && cr.rfToggleChipTextActive, { fontSize: 11 }]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            {familyInvolvement === "Yes" ? (
              <View style={cr.rfSentenceBox}>
                <Text style={cr.ciSentence}>Where appropriate, involving family members or significant others in the process may be helpful in providing additional support and improving understanding of the client's needs.</Text>
              </View>
            ) : null}
          </View>

          {/* Risk & Support card */}
          <View style={[cr.rfCard, { marginTop: 8 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: riskSupport === "Yes" ? 10 : 0 }}>
              <Text style={[cr.rfSubHeading, { marginBottom: 0 }]}>Risk & Support</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["Yes", "No"] as const).map(opt => {
                  const active = riskSupport === opt;
                  return (
                    <TouchableOpacity key={opt} style={[cr.rfToggleChip, active && cr.rfToggleChipActive, { paddingHorizontal: 12, paddingVertical: 5 }]} onPress={() => setRiskSupport(opt)} activeOpacity={0.8}>
                      <Text style={[cr.rfToggleChipText, active && cr.rfToggleChipTextActive, { fontSize: 11 }]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            {riskSupport === "Yes" ? (
              <View style={cr.rfSentenceBox}>
                <Text style={cr.ciSentence}>If at any point the client experiences a significant increase in distress, troubling thoughts, or difficulty coping, it is important to seek immediate professional support or reach out to a trusted support system.</Text>
              </View>
            ) : null}
          </View>

          {/* Progress Review card */}
          <View style={[cr.rfCard, { marginTop: 8 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: progressReview === "Yes" ? 10 : 0 }}>
              <Text style={[cr.rfSubHeading, { marginBottom: 0 }]}>Progress Review</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(["Yes", "No"] as const).map(opt => {
                  const active = progressReview === opt;
                  return (
                    <TouchableOpacity key={opt} style={[cr.rfToggleChip, active && cr.rfToggleChipActive, { paddingHorizontal: 12, paddingVertical: 5 }]} onPress={() => setProgressReview(opt)} activeOpacity={0.8}>
                      <Text style={[cr.rfToggleChipText, active && cr.rfToggleChipTextActive, { fontSize: 11 }]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
            {progressReview === "Yes" ? (
              <View style={cr.rfSentenceBox}>
                <Text style={cr.ciSentence}>Progress should be reviewed periodically, and the plan can be adjusted to ensure that the support remains relevant and helpful to the client's needs.</Text>
              </View>
            ) : null}
          </View>

          <View style={{ height: 16 }} />
        </ScrollView>

        {/* Footer action bar */}
        <View style={[cr.actionBar, { paddingBottom: insets.bottom + 8 }]}>
          <TouchableOpacity style={cr.draftBtn} onPress={() => handleSave("draft")} disabled={saving} activeOpacity={0.8}>
            <Text style={cr.draftBtnText}>{saving ? "Saving…" : "Save as Draft"}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={cr.submitBtn} onPress={() => handleSave("submitted")} disabled={saving} activeOpacity={0.8}>
            <Text style={cr.submitBtnText}>Submit</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F4F6F9" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#F4F6F9" },
  notFoundText: { fontSize: 16, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 12 },
  backLink: { marginTop: 16 },
  backLinkText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  // Hero
  hero: {
    backgroundColor: Colors.primary,
    paddingBottom: 24,
  },
  topBar: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6,
  },
  iconBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  heroMsgBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  heroTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: "#fff" },
  heroBody: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12, gap: 16 },
  avatar: { width: 80, height: 80, borderRadius: 40, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: "rgba(255,255,255,0.4)" },
  avatarText: { fontSize: 28, fontFamily: "Inter_700Bold", color: "#fff" },
  heroInfo: { flex: 1 },
  heroName: { fontSize: 20, fontFamily: "Inter_700Bold", color: "#fff" },
  heroSub: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", marginTop: 4 },
  heroDuration: { fontSize: 12, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.65)", marginTop: 4 },

  complaintInput: {
    fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary,
    minHeight: 130, paddingTop: 12, paddingBottom: 16,
  },
  complaintInputReadOnly: { color: Colors.textSecondary },
  complaintHeader: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 16, paddingBottom: 12 },
  complaintTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  complaintEditBtn: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: Colors.primary + "15" },
  complaintSavedBadge: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-end", marginTop: 4, marginBottom: 14 },
  complaintSavedText: { fontSize: 12, fontFamily: "Inter_500Medium", color: "#2E7D32" },

  // Tool card
  toolCard: { backgroundColor: "#fff", borderRadius: 16, paddingHorizontal: 20, paddingVertical: 18, marginBottom: 12, shadowColor: "#000", shadowOpacity: 0.04, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  toolCardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  toolIconWrap: { width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center" },
  toolCardTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  toolCardDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 17, marginBottom: 12 },
  lockedBadge: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#F5F5F5", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  lockedBadgeText: { fontSize: 12, fontFamily: "Inter_500Medium", color: "#666" },
  unlockedBadge: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#E8F5E9", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  unlockedBadgeText: { fontSize: 12, fontFamily: "Inter_500Medium", color: "#2E7D32" },
  unlockBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: Colors.primary, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 12 },
  unlockBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
  unlockedRow: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#E8F5E9", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  unlockedRowText: { fontSize: 13, fontFamily: "Inter_500Medium", color: "#2E7D32", flex: 1 },
  createReportBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingVertical: 11, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.primary, marginTop: 14 },
  createReportBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  reportRow: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#F8F9FA", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  reportRowTitle: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  reportRowDate: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },

  // Inline unlock confirmation panel
  confirmPanel: { marginTop: 14, backgroundColor: "#FFF8F5", borderRadius: 12, padding: 14, borderWidth: 1, borderColor: Colors.primary + "30" },
  confirmTitle: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10 },
  confirmRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 6 },
  confirmLabel: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  confirmValue: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  confirmError: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#C62828", marginTop: 6, marginBottom: 2 },
  confirmBtns: { flexDirection: "row", gap: 10, marginTop: 14 },
  confirmCancelBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: Colors.borderLight, alignItems: "center" },
  confirmCancelText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  confirmOkBtn: { flex: 2, paddingVertical: 10, borderRadius: 10, backgroundColor: Colors.primary, alignItems: "center" },
  confirmOkText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },

  editRowBtn: {
    flexDirection: "row", alignItems: "center", gap: 8,
    backgroundColor: "#fff", borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 13,
    marginBottom: 12,
    borderWidth: 1, borderColor: Colors.primary + "30",
  },
  editRowBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  // Tab bar — underline style
  tabBarWrap: { backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#EBEBEB" },
  tabBarContent: { paddingHorizontal: 8 },
  tabItem: { paddingHorizontal: 14, paddingVertical: 16, alignItems: "center", position: "relative" },
  tabLabel: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textLight },
  tabLabelActive: { color: Colors.primary },
  tabUnderline: { position: "absolute", bottom: 0, left: 14, right: 14, height: 2.5, borderRadius: 2, backgroundColor: Colors.primary },

  // Content
  scroll: { padding: 16 },
  sectionLabel: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textSecondary, marginBottom: 8, marginTop: 4, textTransform: "uppercase", letterSpacing: 0.6 },

  card: {
    backgroundColor: "#fff", borderRadius: 16, paddingHorizontal: 16,
    marginBottom: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1,
  },
  divider: { height: 1, backgroundColor: "#F0F0F0" },

  detailRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, gap: 14 },
  detailIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  detailLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textLight, marginBottom: 3, textTransform: "uppercase", letterSpacing: 0.5 },
  detailValue: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textPrimary },

  notesText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 22, paddingVertical: 14 },
  profilePhotoWrap: { alignItems: "center", marginBottom: 12 },
  profilePhotoImg: { width: 96, height: 96, borderRadius: 48, borderWidth: 2, borderColor: Colors.primary },

  apptCard: { backgroundColor: "#fff", borderRadius: 14, padding: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  apptCardHeader: { flexDirection: "row", alignItems: "center", marginBottom: 6 },
  apptCardName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  apptCardPhone: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 1 },
  apptStatusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  apptStatusText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  apptCardRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "nowrap" as const },
  apptCardDivider: { fontSize: 12, color: Colors.textSecondary, marginHorizontal: 2 },
  apptCardRowText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  apptNotesBox: { backgroundColor: "#FBF7F4", borderRadius: 8, padding: 8, marginTop: 8 },
  apptNotesText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  apptActionsRow: { flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" as const },
  apptActionBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1 },
  apptActionConfirm: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  apptActionConfirmText: { color: "#fff", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  apptActionReschedule: { backgroundColor: "#fff", borderColor: "#7B1FA2" },
  apptActionRescheduleText: { color: "#7B1FA2", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  apptActionNotes: { backgroundColor: "#fff", borderColor: "#1565C0" },
  apptActionNotesText: { color: "#1565C0", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  apptActionDone: { backgroundColor: "#fff", borderColor: "#2E7D32" },
  apptActionDoneText: { color: "#2E7D32", fontSize: 12, fontFamily: "Inter_600SemiBold" },
  apptActionCancel: { backgroundColor: "#fff", borderColor: "#C62828" },
  apptActionCancelText: { color: "#C62828", fontSize: 12, fontFamily: "Inter_600SemiBold" },

  // Bottom action bar (linked patients only)
  actionBar: {
    flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 10,
    backgroundColor: "#fff", borderTopWidth: 1, borderTopColor: Colors.borderLight,
  },
  actionBarBookBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 6, paddingVertical: 12, borderRadius: 12,
    borderWidth: 1.5, borderColor: Colors.primary,
  },
  actionBarBookText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  emptyCard: {
    backgroundColor: "#fff", borderRadius: 16, padding: 36,
    alignItems: "center", marginBottom: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1,
  },
  emptyIconWrap: { width: 56, height: 56, borderRadius: 28, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 14 },
  emptyTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 6, textAlign: "center" },
  emptyDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", lineHeight: 20, maxWidth: 240 },
});

// ── Expert Package Tab ────────────────────────────────────────────────────────

function ExpertPackageTab({ patient }: { patient: PrivatePatient }) {
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [togglingPhase, setTogglingPhase] = useState<string | null>(null);

  const { data: assignments = [], isLoading, refetch } = useQuery<any[]>({
    queryKey: ["/api/expert/private-patients", patient.id, "packages"],
    queryFn: async () => {
      const res = await apiRequestWithTimeout("GET", `/api/expert/private-patients/${patient.id}/packages`);
      return res.json();
    },
    refetchInterval: 15000,
  });

  const { data: availablePackages = [], isLoading: loadingAvailable } = useQuery<any[]>({
    queryKey: ["/api/expert/available-packages"],
    queryFn: async () => {
      const res = await apiRequestWithTimeout("GET", "/api/expert/available-packages");
      return res.json();
    },
    enabled: showAssignModal,
  });

  const assignedIds = new Set((assignments as any[]).map((a) => a.packageId));

  async function assignPackage(pkgId: number) {
    setAssigning(true);
    try {
      const res = await apiRequestWithTimeout("POST", `/api/expert/private-patients/${patient.id}/packages`, { packageId: pkgId });
      const json = await res.json();
      if (!res.ok) { Alert.alert("Error", json.error || "Failed to assign"); return; }
      await refetch();
      setShowAssignModal(false);
    } catch { Alert.alert("Error", "Network error"); }
    finally { setAssigning(false); }
  }

  function confirmRemove(assignmentId: number, pkgName: string) {
    if (Platform.OS === "web") {
      if (window.confirm(`Remove "${pkgName}" from this patient?`)) doRemove(assignmentId);
    } else {
      Alert.alert("Remove Package", `Remove "${pkgName}" from this patient?`, [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => doRemove(assignmentId) },
      ]);
    }
  }

  async function doRemove(assignmentId: number) {
    await apiRequestWithTimeout("DELETE", `/api/expert/private-patients/${patient.id}/packages/${assignmentId}`);
    await refetch();
  }

  async function togglePhase(assignmentId: number, phaseId: number, field: "isActive" | "isLocked", value: boolean) {
    const key = `${assignmentId}-${phaseId}-${field}`;
    setTogglingPhase(key);
    try {
      await apiRequestWithTimeout("PATCH", `/api/expert/private-patients/${patient.id}/packages/${assignmentId}/phases/${phaseId}`, { [field]: value });
      await refetch();
    } finally { setTogglingPhase(null); }
  }

  if (isLoading) return (
    <View style={{ alignItems: "center", paddingTop: 48 }}>
      <ActivityIndicator color={Colors.primary} />
    </View>
  );

  return (
    <View style={{ padding: 16 }}>
      {/* Header row */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
        <Text style={{ fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary }}>
          Assigned Packages ({(assignments as any[]).length})
        </Text>
      </View>

      {(assignments as any[]).length === 0 ? (
        <View style={{ alignItems: "center", paddingVertical: 48 }}>
          <Ionicons name="cube-outline" size={52} color={Colors.textLight} />
          <Text style={{ fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginTop: 12 }}>No packages assigned</Text>
          <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4, textAlign: "center" }}>
            No wellness programmes have been assigned yet
          </Text>
        </View>
      ) : (
        (assignments as any[]).map((a: any) => (
          <View key={a.id} style={{ backgroundColor: "#fff", borderRadius: 14, borderWidth: 1, borderColor: "#f0f0f0", marginBottom: 14, overflow: "hidden" }}>
            {/* Package header */}
            <View style={{ padding: 16, backgroundColor: Colors.primary + "0D" }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary }}>{a.packageName}</Text>
                  {!!a.packageDescription && (
                    <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4, lineHeight: 18 }}>
                      {a.packageDescription}
                    </Text>
                  )}
                </View>
                <TouchableOpacity onPress={() => confirmRemove(a.id, a.packageName)} style={{ padding: 6, marginLeft: 8 }}>
                  <Ionicons name="trash-outline" size={18} color="#E53935" />
                </TouchableOpacity>
              </View>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 10, alignItems: "center" }}>
                <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20, backgroundColor: a.packageIsActive !== false ? "#E8F5E9" : "#FFEBEE" }}>
                  <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: a.packageIsActive !== false ? "#2E7D32" : "#C62828" }}>
                    {a.packageIsActive !== false ? "Active" : "Inactive"}
                  </Text>
                </View>
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary }}>
                  {(a.phases || []).length} phase{(a.phases || []).length !== 1 ? "s" : ""}
                </Text>
              </View>
            </View>

            {/* Phases */}
            {(a.phases || []).length > 0 && (
              <View style={{ padding: 12, paddingTop: 10 }}>
                {(a.phases || []).map((ph: any, pi: number) => {
                  const isActive = ph.is_active !== false && ph.patient_is_active !== false;
                  const activeKey = `${a.id}-${ph.id}-isActive`;
                  const sessions: any[] = Array.isArray(ph.sessions) ? ph.sessions : [];
                  const totalSessions = sessions.reduce((s: number, x: any) => s + (x.session_count || x.sessionCount || 0), 0);
                  const totalCompleted = sessions.reduce((s: number, x: any) => s + (x.completed_count || x.completedCount || 0), 0);
                  const isPhaseComplete = sessions.length > 0 && sessions.every((s: any) => {
                    const cnt = s.session_count || s.sessionCount || 0;
                    const done = s.completed_count || s.completedCount || 0;
                    return cnt > 0 && done >= cnt;
                  });
                  return (
                    <View key={ph.id ?? pi} style={{
                      borderRadius: 10,
                      backgroundColor: isPhaseComplete ? "#F0FDF4" : isActive ? "#F0FDF4" : "#FAFAFA",
                      borderWidth: isPhaseComplete ? 1.5 : 1,
                      borderColor: isPhaseComplete ? "#16A34A" : isActive ? "#BBF7D0" : "#EFEFEF",
                      marginBottom: 8,
                      overflow: "hidden",
                    }}>
                      {/* Phase header row */}
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 10, paddingHorizontal: 12 }}>
                        <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: isPhaseComplete ? "#16A34A" : isActive ? "#22C55E" : "#E5E7EB", alignItems: "center", justifyContent: "center" }}>
                          {isPhaseComplete
                            ? <Ionicons name="checkmark" size={15} color="#fff" />
                            : <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: isActive ? "#fff" : "#9CA3AF" }}>{pi + 1}</Text>
                          }
                        </View>
                        <Text style={{ flex: 1, fontSize: 13, fontFamily: "Inter_700Bold", color: "#1A1A1A" }} numberOfLines={1}>{ph.name || `Phase ${pi + 1}`}</Text>
                        <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20, backgroundColor: isPhaseComplete ? "#DCFCE7" : isActive ? "#E8F5E9" : "#FEE2E2" }}>
                          <Text style={{ fontSize: 10, fontFamily: "Inter_700Bold", color: isPhaseComplete ? "#15803D" : isActive ? "#16A34A" : "#DC2626" }}>
                            {isPhaseComplete ? "Complete ✓" : isActive ? "Active" : "Inactive"}
                          </Text>
                        </View>
                      </View>
                      {/* Phase description — active phases only */}
                      {isActive && !!ph.description && (
                        <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: "#6B7280", paddingHorizontal: 12, paddingBottom: 8, marginTop: -4 }}>
                          {ph.description}
                        </Text>
                      )}

                      {/* Session rows — only for active phases */}
                      {isActive && sessions.length > 0 && (
                        <View style={{ marginHorizontal: 12, marginLeft: 48, marginBottom: 8, backgroundColor: "#fff", borderRadius: 8, borderWidth: 1, borderColor: "#E5E7EB", overflow: "hidden" }}>
                          {sessions.map((s: any, si: number) => {
                            const cnt = s.session_count || s.sessionCount || 0;
                            const done = s.completed_count || s.completedCount || 0;
                            const type = s.session_type || s.sessionType || "Session";
                            const sessionDone = cnt > 0 && done >= cnt;
                            const countColor = sessionDone ? "#16A34A" : done > 0 ? "#F59E0B" : Colors.primary;
                            return (
                              <View key={si} style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: si < sessions.length - 1 ? 1 : 0, borderBottomColor: "#F3F4F6" }}>
                                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: sessionDone ? "#16A34A" : Colors.primary, marginRight: 8 }} />
                                <Text style={{ flex: 1, fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#374151" }} numberOfLines={1}>{type}</Text>
                                <Text style={{ fontSize: 13, fontFamily: "Inter_700Bold", color: countColor }}>{done}/{cnt}</Text>
                                {sessionDone && <Ionicons name="checkmark-circle" size={14} color="#16A34A" style={{ marginLeft: 4 }} />}
                              </View>
                            );
                          })}
                          {totalSessions > 0 && (
                            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 7, backgroundColor: isPhaseComplete ? "#DCFCE7" : "#F9FAFB", borderTopWidth: 1.5, borderTopColor: isPhaseComplete ? "#BBF7D0" : "#E5E7EB" }}>
                              <Text style={{ flex: 1, fontSize: 11, fontFamily: "Inter_700Bold", color: "#6B7280", textTransform: "uppercase", letterSpacing: 0.5 }}>Total Sessions</Text>
                              <Text style={{ fontSize: 14, fontFamily: "Inter_700Bold", color: isPhaseComplete ? "#16A34A" : totalCompleted > 0 ? "#F59E0B" : "#374151" }}>{totalCompleted}/{totalSessions}</Text>
                            </View>
                          )}
                        </View>
                      )}

                      {/* Phase Complete banner */}
                      {isPhaseComplete && (
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "#16A34A", paddingVertical: 7 }}>
                          <Ionicons name="ribbon" size={14} color="#fff" />
                          <Text style={{ fontSize: 12, fontFamily: "Inter_700Bold", color: "#fff", letterSpacing: 0.5 }}>PHASE COMPLETE</Text>
                          <Ionicons name="ribbon" size={14} color="#fff" />
                        </View>
                      )}

                      {/* Active / Inactive toggle — expert only */}
                      {!isPhaseComplete && (
                        <TouchableOpacity
                          onPress={() => togglePhase(a.id, ph.id, "isActive", !isActive)}
                          disabled={togglingPhase === activeKey}
                          style={{ marginHorizontal: 12, marginLeft: 48, marginBottom: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 8, borderWidth: 1.5, borderColor: isActive ? "#43A047" : "#E0E0E0", backgroundColor: isActive ? "#E8F5E9" : "#F5F5F5" }}
                          activeOpacity={0.75}
                        >
                          {togglingPhase === activeKey
                            ? <ActivityIndicator size="small" color={Colors.primary} />
                            : <>
                                <Ionicons name={isActive ? "checkmark-circle" : "ellipse-outline"} size={15} color={isActive ? "#43A047" : "#999"} />
                                <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: isActive ? "#43A047" : "#999" }}>
                                  {isActive ? "Active" : "Inactive — tap to activate"}
                                </Text>
                              </>
                          }
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        ))
      )}

      {/* Assign Package Modal */}
      <Modal visible={showAssignModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowAssignModal(false)}>
        <View style={{ flex: 1, backgroundColor: "#fff" }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 20, borderBottomWidth: 1, borderBottomColor: "#f0f0f0" }}>
            <Text style={{ fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary }}>Assign Package</Text>
            <TouchableOpacity onPress={() => setShowAssignModal(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={24} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16 }}>
            {loadingAvailable ? (
              <View style={{ alignItems: "center", paddingTop: 48 }}>
                <ActivityIndicator color={Colors.primary} />
                <Text style={{ marginTop: 12, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary }}>Loading packages…</Text>
              </View>
            ) : (availablePackages as any[]).length === 0 ? (
              <View style={{ alignItems: "center", paddingTop: 48 }}>
                <Ionicons name="cube-outline" size={48} color={Colors.textLight} />
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginTop: 12 }}>No packages available</Text>
                <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4, textAlign: "center" }}>
                  Ask the admin to create packages first.
                </Text>
              </View>
            ) : (
              (availablePackages as any[]).map((pkg: any) => {
                const alreadyAssigned = assignedIds.has(pkg.id);
                const phaseCount = (pkg.phases || []).length;
                const totalSessions = (pkg.phases || []).reduce((sum: number, ph: any) =>
                  sum + (ph.sessions || []).reduce((s2: number, s: any) => s2 + (s.session_count || s.sessionCount || 0), 0), 0);
                return (
                  <TouchableOpacity
                    key={pkg.id}
                    onPress={() => !alreadyAssigned && !assigning && assignPackage(pkg.id)}
                    disabled={alreadyAssigned || assigning}
                    style={{ padding: 16, borderRadius: 13, borderWidth: 1.5, borderColor: alreadyAssigned ? "#E8E8E8" : Colors.primary + "40", backgroundColor: alreadyAssigned ? "#F9F9F9" : "#FFF8F5", marginBottom: 12 }}
                    activeOpacity={0.8}
                  >
                    <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 15, fontFamily: "Inter_700Bold", color: alreadyAssigned ? Colors.textLight : Colors.textPrimary }}>{pkg.name}</Text>
                        {!!pkg.description && (
                          <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4, lineHeight: 18 }} numberOfLines={2}>{pkg.description}</Text>
                        )}
                        <View style={{ flexDirection: "row", gap: 12, marginTop: 8 }}>
                          <Text style={{ fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary }}>
                            {phaseCount} phase{phaseCount !== 1 ? "s" : ""}
                          </Text>
                          {totalSessions > 0 && (
                            <Text style={{ fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary }}>
                              {totalSessions} session{totalSessions !== 1 ? "s" : ""}
                            </Text>
                          )}
                        </View>
                      </View>
                      {alreadyAssigned ? (
                        <View style={{ paddingHorizontal: 10, paddingVertical: 4, backgroundColor: "#E8F5E9", borderRadius: 20 }}>
                          <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: "#2E7D32" }}>Assigned</Text>
                        </View>
                      ) : assigning ? (
                        <ActivityIndicator size="small" color={Colors.primary} />
                      ) : (
                        <Ionicons name="add-circle" size={26} color={Colors.primary} />
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

// ── Modal / Booking styles ────────────────────────────────────────────────────

const m = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 20, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  title: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  body: { padding: 20, gap: 4 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 6, marginTop: 10 },
  input: { borderWidth: 1, borderColor: Colors.borderLight, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#FAFAFA" },
  textArea: { minHeight: 80, paddingTop: 12 },
  inputDisabled: { backgroundColor: "#F0F0F0", borderColor: "#E0E0E0", justifyContent: "center" },
  inputDisabledText: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textLight },
  sectionHeading: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary, marginTop: 20, marginBottom: 2, textTransform: "uppercase", letterSpacing: 0.5 },
  row: { flexDirection: "row", alignItems: "flex-start" },
  genderRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  genderChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: "#FAFAFA" },
  genderChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  genderText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  genderTextActive: { color: "#fff" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  photoRow: { flexDirection: "row", alignItems: "center", gap: 16, marginBottom: 8, marginTop: 8 },
  photoCircle: { width: 72, height: 72, borderRadius: 36, borderWidth: 2, borderColor: Colors.primary, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  photoImg: { width: 72, height: 72, borderRadius: 36 },
  photoLabel: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  photoHint: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginBottom: 4 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  footer: { flexDirection: "row", gap: 12, padding: 20, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  cancelBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderLight, alignItems: "center" },
  cancelText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flex: 2, paddingVertical: 13, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center" },
  saveText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
});

const bk = StyleSheet.create({
  nextAvailBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: Colors.primary + "12", borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, marginBottom: 14 },
  nextAvailText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  dateChip: { alignItems: "center", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: "#FAFAFA", minWidth: 60 },
  dateChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dateDay: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  dateSub: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 2 },
  dateTextActive: { color: "#fff" },
  timeChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: "#FAFAFA" },
  timeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  timeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  timeTextActive: { color: "#fff" },
  modeChip: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: "#FAFAFA" },
  modeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  modeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  modeTextActive: { color: "#fff" },
});

