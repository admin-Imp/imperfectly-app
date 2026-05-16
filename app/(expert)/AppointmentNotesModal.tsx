import React, { useState, useEffect } from "react";
import {
  Modal, View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Platform, ActivityIndicator, KeyboardAvoidingView,
} from "react-native";
import DateTimePicker, { DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format, parse, isValid } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";

// ── Types ─────────────────────────────────────────────────────────────────────

export type ApptNoteMode = "complete" | "edit";

export interface AppointmentNotesModalProps {
  visible: boolean;
  appt: { id: number; appointmentDate: string; appointmentTime: string } | null;
  mode: ApptNoteMode;
  onClose: () => void;
  onSaved: (didComplete: boolean) => void;
}

interface PickerCfg {
  mode: "date" | "time";
  value: Date;
  minimumDate?: Date;
  onConfirm: (d: Date) => void;
  /** If set, automatically open this picker after the current one is confirmed */
  chainTo?: Omit<PickerCfg, "chainTo">;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseDateStr(s: string | null | undefined): Date {
  if (!s) return new Date();
  const d = parse(s, "yyyy-MM-dd", new Date());
  return isValid(d) ? d : new Date();
}

function parseTimeStr(s: string | null | undefined): Date {
  const base = new Date();
  base.setSeconds(0, 0);
  if (!s) { base.setHours(9, 0); return base; }
  const d = parse(s, "h:mm a", base);
  if (isValid(d)) return d;
  const d2 = parse(s, "hh:mm a", base);
  return isValid(d2) ? d2 : (() => { base.setHours(9, 0); return base; })();
}

function fmtDateDisplay(d: Date) { return format(d, "EEE, d MMM yyyy"); }
function fmtTimeDisplay(d: Date) { return format(d, "h:mm a"); }
function fmtDateStore(d: Date)   { return format(d, "yyyy-MM-dd"); }
function fmtTimeStore(d: Date)   { return format(d, "h:mm a"); }

// ── DateTimeField — single combined button, opens date then auto-chains time ──

interface DateTimeFieldProps {
  label: string;
  dateValue: Date;
  timeValue: Date;
  minimumDate?: Date;
  onOpenPicker: (cfg: PickerCfg) => void;
  /** Web only: called directly with updated date value */
  onDateChange?: (d: Date) => void;
  /** Web only: called directly with updated time value */
  onTimeChange?: (d: Date) => void;
}

function DateTimeField({ label, dateValue, timeValue, minimumDate, onOpenPicker, onDateChange, onTimeChange }: DateTimeFieldProps) {
  // Web: single datetime-local input overlaid on the combo button (no hooks needed)
  const webDateTimeValue = `${fmtDateStore(dateValue)}T${format(timeValue, "HH:mm")}`;
  const webMinValue = minimumDate ? `${fmtDateStore(minimumDate)}T00:00` : undefined;

  if (Platform.OS === "web") {
    return (
      <View style={{ marginBottom: 16 }}>
        <Text style={s.label}>{label}</Text>
        <View style={[s.dtComboBtn, { position: "relative" } as any]}>
          <Ionicons name="calendar-outline" size={16} color={Colors.primary} />
          <Text style={s.dtBtnText}>{fmtDateDisplay(dateValue)}</Text>
          <View style={s.dtSep} />
          <Ionicons name="time-outline" size={16} color={Colors.primary} />
          <Text style={s.dtBtnText}>{fmtTimeDisplay(timeValue)}</Text>
          <input
            type="datetime-local"
            value={webDateTimeValue}
            min={webMinValue}
            onChange={(e: any) => {
              if (!e.target.value) return;
              const [datePart, timePart] = e.target.value.split("T");
              if (datePart) onDateChange?.(parseDateStr(datePart));
              if (timePart) {
                const [h, m] = timePart.split(":").map(Number);
                const d = new Date(timeValue); d.setHours(h, m, 0, 0);
                onTimeChange?.(d);
              }
            }}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", border: "none" } as any}
          />
        </View>
      </View>
    );
  }

  // Native: single combined button — opens date picker, which chains to time picker
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={s.label}>{label}</Text>
      <TouchableOpacity
        style={s.dtComboBtn}
        activeOpacity={0.85}
        onPress={() => onOpenPicker({
          mode: "date",
          value: dateValue,
          minimumDate,
          onConfirm: () => {},   // wired in parent opener
          chainTo: { mode: "time", value: timeValue, onConfirm: () => {} },
        })}
      >
        <Ionicons name="calendar-outline" size={16} color={Colors.primary} />
        <Text style={s.dtBtnText}>{fmtDateDisplay(dateValue)}</Text>
        <View style={s.dtSep} />
        <Ionicons name="time-outline" size={16} color={Colors.primary} />
        <Text style={s.dtBtnText}>{fmtTimeDisplay(timeValue)}</Text>
      </TouchableOpacity>
    </View>
  );
}

// ── Main modal ────────────────────────────────────────────────────────────────

export default function AppointmentNotesModal({
  visible, appt, mode, onClose, onSaved,
}: AppointmentNotesModalProps) {
  const qc = useQueryClient();

  // Form state
  const [sessionDate, setSessionDate] = useState<Date>(new Date());
  const [sessionTime, setSessionTime] = useState<Date>(() => { const d = new Date(); d.setHours(9, 0, 0, 0); return d; });
  const [concernTargeted, setConcernTargeted] = useState("");
  const [subjectiveAccount, setSubjectiveAccount] = useState("");
  const [objectiveAccount, setObjectiveAccount] = useState("");
  const [interventionUtilised, setInterventionUtilised] = useState("");
  const [homework, setHomework] = useState("");
  const [nextDate, setNextDate] = useState<Date>(new Date());
  const [nextTime, setNextTime] = useState<Date>(() => { const d = new Date(); d.setHours(9, 0, 0, 0); return d; });
  const [error, setError] = useState("");

  // Picker overlay state — lifted here so it renders inside this full-screen modal
  const [pickerCfg, setPickerCfg] = useState<PickerCfg | null>(null);
  const [stagedDate, setStagedDate] = useState<Date>(new Date());

  const openPicker = (cfg: PickerCfg) => {
    setStagedDate(cfg.value);
    setPickerCfg(cfg);
  };

  // Confirm current picker; if it has a chainTo, open that next automatically
  const confirmPicker = () => {
    if (!pickerCfg) return;
    pickerCfg.onConfirm(stagedDate);
    if (pickerCfg.chainTo) {
      const next = pickerCfg.chainTo;
      setStagedDate(next.value);
      setPickerCfg({ ...next });
    } else {
      setPickerCfg(null);
    }
  };

  // Session openers: date confirms → setSessionDate, chains to time → setSessionTime
  const sessionOpener = (cfg: PickerCfg) => {
    openPicker({
      mode: "date",
      value: sessionDate,
      minimumDate: cfg.minimumDate,
      onConfirm: setSessionDate,
      chainTo: { mode: "time", value: sessionTime, onConfirm: setSessionTime },
    });
  };

  // Next appointment openers: same pattern
  const nextOpener = (cfg: PickerCfg) => {
    openPicker({
      mode: "date",
      value: nextDate,
      minimumDate: new Date(),
      onConfirm: setNextDate,
      chainTo: { mode: "time", value: nextTime, onConfirm: setNextTime },
    });
  };

  const { data: existingNote, isLoading: noteLoading } = useQuery<any>({
    queryKey: [`/api/expert/appointments/${appt?.id}/notes`],
    enabled: visible && !!appt?.id,
  });

  useEffect(() => {
    if (!visible || noteLoading) return;
    setError("");
    setPickerCfg(null);
    if (existingNote) {
      setSessionDate(parseDateStr(existingNote.sessionDate ?? appt?.appointmentDate));
      setSessionTime(parseTimeStr(existingNote.sessionTime ?? appt?.appointmentTime));
      setConcernTargeted(existingNote.concernTargeted ?? "");
      setSubjectiveAccount(existingNote.subjectiveAccount ?? "");
      setObjectiveAccount(existingNote.objectiveAccount ?? "");
      setInterventionUtilised(existingNote.interventionUtilised ?? "");
      setHomework(existingNote.homework ?? "");
      setNextDate(parseDateStr(existingNote.nextAppointmentDate));
      setNextTime(parseTimeStr(existingNote.nextAppointmentTime));
    } else {
      setSessionDate(parseDateStr(appt?.appointmentDate));
      setSessionTime(parseTimeStr(appt?.appointmentTime));
      setConcernTargeted(""); setSubjectiveAccount(""); setObjectiveAccount("");
      setInterventionUtilised(""); setHomework("");
      setNextDate(new Date());
      setNextTime(() => { const d = new Date(); d.setHours(9, 0, 0, 0); return d; });
    }
  }, [visible, noteLoading, existingNote, appt]);

  const saveNotesMutation = useMutation({
    mutationFn: async () => {
      if (!appt) throw new Error("No appointment");
      const res = await apiRequestWithTimeout("POST", `/api/expert/appointments/${appt.id}/notes`, {
        sessionDate: fmtDateStore(sessionDate),
        sessionTime: fmtTimeStore(sessionTime),
        concernTargeted: concernTargeted.trim() || null,
        subjectiveAccount: subjectiveAccount.trim() || null,
        objectiveAccount: objectiveAccount.trim() || null,
        interventionUtilised: interventionUtilised.trim() || null,
        homework: homework.trim() || null,
        nextAppointmentDate: fmtDateStore(nextDate),
        nextAppointmentTime: fmtTimeStore(nextTime),
      });
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error((b as any).error || "Failed to save notes"); }
      return res.json();
    },
  });

  const completeApptMutation = useMutation({
    mutationFn: async () => {
      if (!appt) throw new Error("No appointment");
      const res = await apiRequestWithTimeout("PUT", `/api/expert/appointments/${appt.id}`, { status: "Completed" });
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
      setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message || "Something went wrong"));
    }
  };

  const isBusy = saveNotesMutation.isPending || completeApptMutation.isPending;

  // Android: OS dialog — after date confirm, automatically open time dialog
  const handleAndroidChange = (_: DateTimePickerEvent, selected?: Date) => {
    if (!selected || !pickerCfg) { setPickerCfg(null); return; }
    pickerCfg.onConfirm(selected);
    if (pickerCfg.chainTo) {
      const next = pickerCfg.chainTo;
      setStagedDate(next.value);
      setPickerCfg({ ...next });
    } else {
      setPickerCfg(null);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {/* Root container — picker overlay is absolute-positioned inside here */}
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

              <DateTimeField
                label="Appointment Date & Time"
                dateValue={sessionDate}
                timeValue={sessionTime}
                onOpenPicker={sessionOpener}
                onDateChange={setSessionDate}
                onTimeChange={setSessionTime}
              />

              <View style={s.divider} />

              <NoteField label="Concern Targeted" value={concernTargeted} onChange={setConcernTargeted} placeholder="What was the main concern addressed in this session?" />
              <NoteField label="Subjective Account of the Patient" value={subjectiveAccount} onChange={setSubjectiveAccount} placeholder="What the patient reported — feelings, symptoms, events…" />
              <NoteField label="Objective Account / Observation of Expert" value={objectiveAccount} onChange={setObjectiveAccount} placeholder="Observable behaviour, affect, appearance, test results…" />
              <NoteField label="Intervention Utilised" value={interventionUtilised} onChange={setInterventionUtilised} placeholder="Techniques, modalities, or approaches used…" />
              <NoteField label="Homework" value={homework} onChange={setHomework} placeholder="Tasks or exercises assigned to the patient…" />

              <View style={s.divider} />

              <Text style={s.sectionTitle}>Next Appointment</Text>
              <DateTimeField
                label="Next Appointment Date & Time"
                dateValue={nextDate}
                timeValue={nextTime}
                minimumDate={new Date()}
                onOpenPicker={nextOpener}
                onDateChange={setNextDate}
                onTimeChange={setNextTime}
              />

              <View style={{ height: 20 }} />
            </ScrollView>
          )}

          {/* Footer */}
          {!noteLoading && (
            <View style={s.footer}>
              {mode === "complete" && (
                <TouchableOpacity style={[s.completeBtn, isBusy && { opacity: 0.5 }]} onPress={() => handleSave(true)} disabled={isBusy} activeOpacity={0.85}>
                  {completeApptMutation.isPending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.completeText}>Save & Complete</Text>}
                </TouchableOpacity>
              )}
              {mode === "edit" && (
                <TouchableOpacity style={[s.completeBtn, isBusy && { opacity: 0.5 }]} onPress={() => handleSave(false)} disabled={isBusy} activeOpacity={0.85}>
                  {saveNotesMutation.isPending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.completeText}>Save Notes</Text>}
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* ── iOS picker overlay — absolutely positioned INSIDE the full-screen modal ── */}
          {Platform.OS === "ios" && pickerCfg !== null && (
            <View style={ps.overlay}>
              <TouchableOpacity style={ps.backdrop} activeOpacity={1} onPress={() => setPickerCfg(null)} />
              <View style={ps.sheet}>
                <View style={ps.sheetHeader}>
                  <TouchableOpacity onPress={() => setPickerCfg(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Text style={ps.cancel}>Cancel</Text>
                  </TouchableOpacity>
                  <Text style={ps.sheetTitle}>{pickerCfg.mode === "date" ? "Select Date" : "Select Time"}</Text>
                  <TouchableOpacity onPress={confirmPicker} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Text style={ps.done}>Done</Text>
                  </TouchableOpacity>
                </View>
                <DateTimePicker
                  value={stagedDate}
                  mode={pickerCfg.mode}
                  display={pickerCfg.mode === "date" ? "inline" : "spinner"}
                  minimumDate={pickerCfg.mode === "date" ? pickerCfg.minimumDate : undefined}
                  onChange={(_, d) => { if (d) setStagedDate(d); }}
                  themeVariant="light"
                  accentColor={Colors.primary}
                  style={{ alignSelf: "center" }}
                />
              </View>
            </View>
          )}

          {/* Android OS dialog — rendered inline, shows as native system dialog */}
          {Platform.OS === "android" && pickerCfg !== null && (
            <DateTimePicker
              value={stagedDate}
              mode={pickerCfg.mode}
              display="default"
              minimumDate={pickerCfg.mode === "date" ? pickerCfg.minimumDate : undefined}
              onChange={handleAndroidChange}
            />
          )}

        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── NoteField ─────────────────────────────────────────────────────────────────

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

// ── Picker overlay styles ─────────────────────────────────────────────────────

const ps = StyleSheet.create({
  overlay: {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  sheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingBottom: 36, overflow: "hidden",
  },
  sheetHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: "#F0EDE8",
  },
  sheetTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#111" },
  cancel: { fontSize: 15, fontFamily: "Inter_400Regular", color: "#888" },
  done: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },
});

// ── Main styles ───────────────────────────────────────────────────────────────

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
  dtComboBtn: {
    flexDirection: "row", alignItems: "center", gap: 8,
    borderWidth: 1, borderColor: Colors.border, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 13, backgroundColor: "#FAFAF9",
  },
  dtSep: { width: 1, height: 16, backgroundColor: Colors.border, marginHorizontal: 4 },
  dtBtnText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textPrimary, flexShrink: 1 },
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
