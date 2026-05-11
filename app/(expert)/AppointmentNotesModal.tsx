import React, { useState, useEffect } from "react";
import {
  Modal, View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Platform, ActivityIndicator, KeyboardAvoidingView,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format, addDays } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

// ── Date / time / mode helpers ────────────────────────────────────────────────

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
export const APPT_NOTE_TIME_SLOTS = generateTimeSlots();

function getNextDates(days = 14) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(new Date(), i + 1);
    out.push({ label: format(d, "EEE"), sub: format(d, "d MMM"), value: format(d, "yyyy-MM-dd") });
  }
  return out;
}
export const APPT_NOTE_DATES = getNextDates();

// ── Types ─────────────────────────────────────────────────────────────────────

export type ApptNoteMode = "complete" | "edit";

export interface AppointmentNotesModalProps {
  visible: boolean;
  appt: { id: number; appointmentDate: string; appointmentTime: string } | null;
  mode: ApptNoteMode;
  onClose: () => void;
  /** Called after notes are saved (± status change). */
  onSaved: (didComplete: boolean) => void;
}

// ── Main modal ────────────────────────────────────────────────────────────────

export default function AppointmentNotesModal({
  visible, appt, mode, onClose, onSaved,
}: AppointmentNotesModalProps) {
  const qc = useQueryClient();

  // Form fields
  const [sessionDate, setSessionDate] = useState("");
  const [sessionTime, setSessionTime] = useState("");
  const [concernTargeted, setConcernTargeted] = useState("");
  const [subjectiveAccount, setSubjectiveAccount] = useState("");
  const [objectiveAccount, setObjectiveAccount] = useState("");
  const [interventionUtilised, setInterventionUtilised] = useState("");
  const [homework, setHomework] = useState("");
  const [nextDate, setNextDate] = useState("");
  const [nextTime, setNextTime] = useState("");
  const [error, setError] = useState("");

  // Fetch existing notes whenever the modal opens for a specific appointment
  const { data: existingNote, isLoading: noteLoading } = useQuery<any>({
    queryKey: [`/api/expert/appointments/${appt?.id}/notes`],
    enabled: visible && !!appt?.id,
  });

  // Pre-fill form from fetched note or from the appointment itself
  useEffect(() => {
    if (!visible) return;
    if (noteLoading) return;
    setError("");
    if (existingNote) {
      setSessionDate(existingNote.sessionDate ?? appt?.appointmentDate ?? "");
      setSessionTime(existingNote.sessionTime ?? appt?.appointmentTime ?? "");
      setConcernTargeted(existingNote.concernTargeted ?? "");
      setSubjectiveAccount(existingNote.subjectiveAccount ?? "");
      setObjectiveAccount(existingNote.objectiveAccount ?? "");
      setInterventionUtilised(existingNote.interventionUtilised ?? "");
      setHomework(existingNote.homework ?? "");
      setNextDate(existingNote.nextAppointmentDate ?? "");
      setNextTime(existingNote.nextAppointmentTime ?? "");
    } else {
      setSessionDate(appt?.appointmentDate ?? "");
      setSessionTime(appt?.appointmentTime ?? "");
      setConcernTargeted("");
      setSubjectiveAccount("");
      setObjectiveAccount("");
      setInterventionUtilised("");
      setHomework("");
      setNextDate("");
      setNextTime("");
    }
  }, [visible, noteLoading, existingNote, appt]);

  const saveNotesMutation = useMutation({
    mutationFn: async () => {
      if (!appt) throw new Error("No appointment");
      const res = await apiRequest("POST", `/api/expert/appointments/${appt.id}/notes`, {
        sessionDate: sessionDate || null,
        sessionTime: sessionTime || null,
        concernTargeted: concernTargeted.trim() || null,
        subjectiveAccount: subjectiveAccount.trim() || null,
        objectiveAccount: objectiveAccount.trim() || null,
        interventionUtilised: interventionUtilised.trim() || null,
        homework: homework.trim() || null,
        nextAppointmentDate: nextDate || null,
        nextAppointmentTime: nextTime || null,
      });
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error((b as any).error || "Failed to save notes"); }
      return res.json();
    },
  });

  const completeApptMutation = useMutation({
    mutationFn: async () => {
      if (!appt) throw new Error("No appointment");
      const res = await apiRequest("PUT", `/api/expert/appointments/${appt.id}`, { status: "Completed" });
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error((b as any).error || "Failed to mark complete"); }
      return res.json();
    },
  });

  const handleSave = async (andComplete: boolean) => {
    setError("");
    try {
      await saveNotesMutation.mutateAsync();
      if (andComplete) await completeApptMutation.mutateAsync();
      qc.invalidateQueries({ queryKey: ["/api/expert/appointments"] });
      qc.invalidateQueries({ queryKey: [`/api/expert/appointments/${appt?.id}/notes`] });
      onSaved(andComplete);
    } catch (e: any) {
      setError(e.message || "Something went wrong");
    }
  };

  const isBusy = saveNotesMutation.isPending || completeApptMutation.isPending;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={s.container}>
          {/* Header */}
          <View style={s.header}>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
            <Text style={s.title}>Appointment Notes</Text>
            <View style={{ width: 22 }} />
          </View>

          {noteLoading ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <ActivityIndicator color={Colors.primary} />
            </View>
          ) : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {error ? (
                <View style={s.errorBox}>
                  <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
                  <Text style={s.errorText}>{error}</Text>
                </View>
              ) : null}

              {/* Session Date */}
              <Text style={s.label}>Appointment Date</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
                {APPT_NOTE_DATES.map(d => (
                  <TouchableOpacity key={d.value} onPress={() => setSessionDate(d.value)} style={[s.dateChip, sessionDate === d.value && s.dateChipActive]} activeOpacity={0.85}>
                    <Text style={[s.dateDay, sessionDate === d.value && s.chipTextActive]}>{d.label}</Text>
                    <Text style={[s.dateSub, sessionDate === d.value && s.chipTextActive]}>{d.sub}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Session Time */}
              <Text style={[s.label, { marginTop: 14 }]}>Appointment Time</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
                {APPT_NOTE_TIME_SLOTS.map(t => (
                  <TouchableOpacity key={t} onPress={() => setSessionTime(t)} style={[s.timeChip, sessionTime === t && s.timeChipActive]} activeOpacity={0.85}>
                    <Text style={[s.timeText, sessionTime === t && s.chipTextActive]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <View style={s.divider} />

              {/* Text fields */}
              <NoteField label="Concern Targeted" value={concernTargeted} onChange={setConcernTargeted} placeholder="What was the main concern addressed in this session?" />
              <NoteField label="Subjective Account of the Patient" value={subjectiveAccount} onChange={setSubjectiveAccount} placeholder="What the patient reported — feelings, symptoms, events…" />
              <NoteField label="Objective Account / Observation of Expert" value={objectiveAccount} onChange={setObjectiveAccount} placeholder="Observable behaviour, affect, appearance, test results…" />
              <NoteField label="Intervention Utilised" value={interventionUtilised} onChange={setInterventionUtilised} placeholder="Techniques, modalities, or approaches used…" />
              <NoteField label="Homework" value={homework} onChange={setHomework} placeholder="Tasks or exercises assigned to the patient…" />

              <View style={s.divider} />

              {/* Next appointment */}
              <Text style={s.sectionTitle}>Next Appointment</Text>

              <Text style={s.label}>Date</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
                {APPT_NOTE_DATES.map(d => (
                  <TouchableOpacity key={d.value} onPress={() => setNextDate(d.value)} style={[s.dateChip, nextDate === d.value && s.dateChipActive]} activeOpacity={0.85}>
                    <Text style={[s.dateDay, nextDate === d.value && s.chipTextActive]}>{d.label}</Text>
                    <Text style={[s.dateSub, nextDate === d.value && s.chipTextActive]}>{d.sub}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Text style={[s.label, { marginTop: 14 }]}>Time</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
                {APPT_NOTE_TIME_SLOTS.map(t => (
                  <TouchableOpacity key={t} onPress={() => setNextTime(t)} style={[s.timeChip, nextTime === t && s.timeChipActive]} activeOpacity={0.85}>
                    <Text style={[s.timeText, nextTime === t && s.chipTextActive]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <View style={{ height: 20 }} />
            </ScrollView>
          )}

          {/* Footer */}
          {!noteLoading && (
            <View style={s.footer}>
              <TouchableOpacity
                style={[s.draftBtn, isBusy && { opacity: 0.5 }]}
                onPress={() => handleSave(false)}
                disabled={isBusy}
                activeOpacity={0.85}
              >
                {isBusy && !completeApptMutation.isPending
                  ? <ActivityIndicator color={Colors.primary} size="small" />
                  : <Text style={s.draftText}>Save Draft</Text>}
              </TouchableOpacity>
              {mode === "complete" && (
                <TouchableOpacity
                  style={[s.completeBtn, isBusy && { opacity: 0.5 }]}
                  onPress={() => handleSave(true)}
                  disabled={isBusy}
                  activeOpacity={0.85}
                >
                  {completeApptMutation.isPending
                    ? <ActivityIndicator color="#fff" size="small" />
                    : <Text style={s.completeText}>Save & Complete</Text>}
                </TouchableOpacity>
              )}
              {mode === "edit" && (
                <TouchableOpacity
                  style={[s.completeBtn, isBusy && { opacity: 0.5 }]}
                  onPress={() => handleSave(false)}
                  disabled={isBusy}
                  activeOpacity={0.85}
                >
                  {saveNotesMutation.isPending
                    ? <ActivityIndicator color="#fff" size="small" />
                    : <Text style={s.completeText}>Save Notes</Text>}
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── NoteField helper ──────────────────────────────────────────────────────────

function NoteField({ label, value, onChange, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        style={s.textArea}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={Colors.textLight}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
      />
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 20, paddingTop: Platform.OS === "ios" ? 56 : 20, paddingBottom: 14,
    borderBottomWidth: 1, borderBottomColor: "#F0EDE8", backgroundColor: "#fff",
  },
  title: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  body: { padding: 20 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 8, padding: 10, marginBottom: 14 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  sectionTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 8 },
  chipRow: { gap: 8, paddingBottom: 4 },
  dateChip: { width: 54, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff", alignItems: "center" },
  dateChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dateDay: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  dateSub: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 2 },
  chipTextActive: { color: "#fff" },
  timeChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  timeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  timeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  textArea: {
    borderWidth: 1, borderColor: Colors.border, borderRadius: 10, padding: 12,
    fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary,
    minHeight: 80, backgroundColor: "#FAFAF9",
  },
  divider: { height: 1, backgroundColor: "#F0EDE8", marginVertical: 20 },
  footer: { flexDirection: "row", gap: 10, padding: 20, borderTopWidth: 1, borderTopColor: "#F0EDE8", backgroundColor: "#fff" },
  draftBtn: { flex: 1, height: 46, borderRadius: 23, borderWidth: 1, borderColor: Colors.border, alignItems: "center", justifyContent: "center" },
  draftText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  completeBtn: { flex: 2, height: 46, borderRadius: 23, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  completeText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
