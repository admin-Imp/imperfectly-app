import React, { useState, useEffect } from "react";
import {
  Modal, View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Platform, ActivityIndicator, KeyboardAvoidingView,
} from "react-native";
import DateTimePicker, { DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { format, parse, isValid } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ManualSessionNote {
  id: number;
  expertPrivatePatientId: number;
  doctorId: number;
  sessionDate: string | null;
  sessionTime: string | null;
  concernTargeted: string | null;
  subjectiveAccount: string | null;
  objectiveAccount: string | null;
  interventionUtilised: string | null;
  homework: string | null;
  nextAppointmentDate: string | null;
  nextAppointmentTime: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ManualSessionNoteModalProps {
  visible: boolean;
  patientId: number;
  editNote: ManualSessionNote | null;
  onClose: () => void;
  onSaved: () => void;
}

interface PickerCfg {
  mode: "date" | "time";
  value: Date;
  minimumDate?: Date;
  onConfirm: (d: Date) => void;
  chainTo?: Omit<PickerCfg, "chainTo">;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseDateStr(s: string | null | undefined): Date {
  if (!s) return new Date();
  const d = parse(s, "yyyy-MM-dd", new Date());
  return isValid(d) ? d : new Date();
}

function parseTimeStr(s: string | null | undefined): Date {
  const base = new Date(); base.setSeconds(0, 0);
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

// ── DateTimeField ─────────────────────────────────────────────────────────────

interface DateTimeFieldProps {
  label: string;
  dateValue: Date;
  timeValue: Date;
  minimumDate?: Date;
  onOpenPicker: (cfg: PickerCfg) => void;
  onDateChange?: (d: Date) => void;
  onTimeChange?: (d: Date) => void;
}

function DateTimeField({ label, dateValue, timeValue, minimumDate, onOpenPicker, onDateChange, onTimeChange }: DateTimeFieldProps) {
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
          onConfirm: () => {},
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

// ── NoteField ─────────────────────────────────────────────────────────────────

function NoteField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        style={s.textArea}
        value={value}
        onChangeText={onChange}
        multiline
        numberOfLines={3}
        placeholder={placeholder ?? ""}
        placeholderTextColor="#aaa"
        textAlignVertical="top"
      />
    </View>
  );
}

// ── Main modal ────────────────────────────────────────────────────────────────

export default function ManualSessionNoteModal({ visible, patientId, editNote, onClose, onSaved }: ManualSessionNoteModalProps) {
  const qc = useQueryClient();

  const [sessionDate, setSessionDate] = useState<Date>(new Date());
  const [sessionTime, setSessionTime] = useState<Date>(() => { const d = new Date(); d.setHours(9, 0, 0, 0); return d; });
  const [concernTargeted, setConcernTargeted] = useState("");
  const [subjectiveAccount, setSubjectiveAccount] = useState("");
  const [objectiveAccount, setObjectiveAccount] = useState("");
  const [interventionUtilised, setInterventionUtilised] = useState("");
  const [homework, setHomework] = useState("");
  const [nextDate, setNextDate] = useState<Date>(new Date());
  const [nextTime, setNextTime] = useState<Date>(() => { const d = new Date(); d.setHours(9, 0, 0, 0); return d; });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [pickerCfg, setPickerCfg] = useState<PickerCfg | null>(null);
  const [stagedDate, setStagedDate] = useState<Date>(new Date());

  const openPicker = (cfg: PickerCfg) => { setStagedDate(cfg.value); setPickerCfg(cfg); };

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

  const sessionOpener = (cfg: PickerCfg) => openPicker({
    mode: "date", value: sessionDate,
    onConfirm: setSessionDate,
    chainTo: { mode: "time", value: sessionTime, onConfirm: setSessionTime },
  });

  const nextOpener = (cfg: PickerCfg) => openPicker({
    mode: "date", value: nextDate, minimumDate: new Date(),
    onConfirm: setNextDate,
    chainTo: { mode: "time", value: nextTime, onConfirm: setNextTime },
  });

  useEffect(() => {
    if (!visible) return;
    setError(""); setPickerCfg(null);
    if (editNote) {
      setSessionDate(parseDateStr(editNote.sessionDate));
      setSessionTime(parseTimeStr(editNote.sessionTime));
      setConcernTargeted(editNote.concernTargeted ?? "");
      setSubjectiveAccount(editNote.subjectiveAccount ?? "");
      setObjectiveAccount(editNote.objectiveAccount ?? "");
      setInterventionUtilised(editNote.interventionUtilised ?? "");
      setHomework(editNote.homework ?? "");
      setNextDate(parseDateStr(editNote.nextAppointmentDate));
      setNextTime(parseTimeStr(editNote.nextAppointmentTime));
    } else {
      setSessionDate(new Date());
      const t = new Date(); t.setHours(9, 0, 0, 0);
      setSessionTime(t);
      setConcernTargeted(""); setSubjectiveAccount(""); setObjectiveAccount("");
      setInterventionUtilised(""); setHomework("");
      setNextDate(new Date());
      const t2 = new Date(); t2.setHours(9, 0, 0, 0);
      setNextTime(t2);
    }
  }, [visible, editNote]);

  const handleSave = async () => {
    setError(""); setSaving(true);
    try {
      const payload = {
        sessionDate: fmtDateStore(sessionDate),
        sessionTime: fmtTimeStore(sessionTime),
        concernTargeted: concernTargeted.trim() || null,
        subjectiveAccount: subjectiveAccount.trim() || null,
        objectiveAccount: objectiveAccount.trim() || null,
        interventionUtilised: interventionUtilised.trim() || null,
        homework: homework.trim() || null,
        nextAppointmentDate: fmtDateStore(nextDate),
        nextAppointmentTime: fmtTimeStore(nextTime),
      };
      let res: Response;
      if (editNote) {
        res = await apiRequestWithTimeout("PATCH", `/api/expert/private-patients/${patientId}/session-notes/${editNote.id}`, payload);
      } else {
        res = await apiRequestWithTimeout("POST", `/api/expert/private-patients/${patientId}/session-notes`, payload);
      }
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error((b as any).error || "Failed to save note");
      }
      qc.invalidateQueries({ queryKey: ["/api/expert/private-patients", patientId, "session-notes"] });
      qc.invalidateQueries({ queryKey: ["/api/expert/wallet"] });
      onSaved();
    } catch (e: any) {
      setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not save. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <View style={s.header}>
          <TouchableOpacity onPress={onClose} style={s.closeBtn}>
            <Ionicons name="close" size={22} color="#333" />
          </TouchableOpacity>
          <Text style={s.headerTitle}>{editNote ? "Edit Session Note" : "New Session Note"}</Text>
          <TouchableOpacity onPress={handleSave} disabled={saving} style={[s.saveBtn, saving && { opacity: 0.6 }]}>
            {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.saveBtnText}>Save</Text>}
          </TouchableOpacity>
        </View>

        {!editNote && (
          <View style={s.noticeBanner}>
            <Ionicons name="wallet-outline" size={14} color="#F57F17" />
            <Text style={s.noticeText}>₹50 was deducted from your wallet for this session note.</Text>
          </View>
        )}

        <ScrollView style={s.scroll} contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <DateTimeField
            label="Session Date & Time"
            dateValue={sessionDate}
            timeValue={sessionTime}
            onOpenPicker={sessionOpener}
            onDateChange={setSessionDate}
            onTimeChange={setSessionTime}
          />

          <NoteField label="Concern Targeted" value={concernTargeted} onChange={setConcernTargeted} placeholder="Main focus of this session…" />
          <NoteField label="Subjective Account" value={subjectiveAccount} onChange={setSubjectiveAccount} placeholder="Patient's own account of their experience…" />
          <NoteField label="Objective Account" value={objectiveAccount} onChange={setObjectiveAccount} placeholder="Clinician's observations…" />
          <NoteField label="Intervention Utilised" value={interventionUtilised} onChange={setInterventionUtilised} placeholder="Techniques or methods used…" />
          <NoteField label="Homework / Tasks" value={homework} onChange={setHomework} placeholder="Exercises or tasks assigned for next session…" />

          <DateTimeField
            label="Next Appointment"
            dateValue={nextDate}
            timeValue={nextTime}
            minimumDate={new Date()}
            onOpenPicker={nextOpener}
            onDateChange={setNextDate}
            onTimeChange={setNextTime}
          />

          {error ? (
            <View style={s.errorRow}>
              <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
              <Text style={s.errorText}>{error}</Text>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      {pickerCfg && Platform.OS !== "web" && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setPickerCfg(null)}>
          <View style={s.pickerOverlay}>
            <View style={s.pickerCard}>
              <DateTimePicker
                value={stagedDate}
                mode={pickerCfg.mode}
                display="spinner"
                minimumDate={pickerCfg.minimumDate}
                onChange={(_: DateTimePickerEvent, d?: Date) => { if (d) setStagedDate(d); }}
                style={{ width: "100%" }}
                textColor="#000"
              />
              <View style={s.pickerBtns}>
                <TouchableOpacity onPress={() => setPickerCfg(null)} style={s.pickerCancel}>
                  <Text style={s.pickerCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={confirmPicker} style={s.pickerConfirm}>
                  <Text style={s.pickerConfirmText}>OK</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </Modal>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: Platform.OS === "ios" ? 16 : 12, paddingBottom: 12, borderBottomWidth: 1, borderColor: "#eee", backgroundColor: "#fff" },
  closeBtn: { padding: 4 },
  headerTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: "#1a1a1a" },
  saveBtn: { backgroundColor: Colors.primary, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 7 },
  saveBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  noticeBanner: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFF8E1", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderColor: "#FFD54F" },
  noticeText: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#F57F17", flex: 1 },
  scroll: { flex: 1, backgroundColor: "#fff" },
  label: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#555", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.4 },
  textArea: { borderWidth: 1, borderColor: "#e0e0e0", borderRadius: 8, padding: 10, fontSize: 14, fontFamily: "Inter_400Regular", color: "#1a1a1a", minHeight: 80, backgroundColor: "#fafafa" },
  dtComboBtn: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: "#e0e0e0", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: "#fafafa" },
  dtSep: { width: 1, height: 16, backgroundColor: "#e0e0e0" },
  dtBtnText: { fontSize: 14, fontFamily: "Inter_400Regular", color: "#1a1a1a" },
  errorRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  pickerOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  pickerCard: { backgroundColor: "#fff", borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: 32 },
  pickerBtns: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8 },
  pickerCancel: { paddingVertical: 10, paddingHorizontal: 16 },
  pickerCancelText: { fontSize: 16, fontFamily: "Inter_500Medium", color: "#666" },
  pickerConfirm: { paddingVertical: 10, paddingHorizontal: 16 },
  pickerConfirmText: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.primary },
});
