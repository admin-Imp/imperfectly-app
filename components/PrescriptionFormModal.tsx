import React, { useState, useEffect } from "react";
import {
  View, Text, Modal, TouchableOpacity, TextInput, ScrollView,
  KeyboardAvoidingView, Platform, Share, Alert, StyleSheet, ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";
import Colors from "@/constants/colors";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import type { BasicPatientInfo, RxItem, MedRow } from "@/lib/prescription-pdf";

export type { BasicPatientInfo, RxItem, MedRow };

export function newMedRow(): MedRow {
  return {
    id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
    name: "", strength: "", dose: "", frequency: "", duration: "", instructions: "",
  };
}

const COMORBIDITY_OPTIONS = ["Diabetes", "Hypertension", "Thyroid Disorder", "Asthma", "Epilepsy", "Cardiac Issues", "Other"] as const;
const INVESTIGATION_OPTIONS = ["Blood Test", "Thyroid Profile", "Vitamin D", "Vitamin B12", "MRI", "CT Scan", "ECG", "Other"] as const;
const THERAPY_OPTIONS = ["CBT", "DBT", "Family Therapy", "Speech Therapy", "Occupational Therapy", "Behaviour Therapy", "Other"] as const;
const FOLLOWUP_PRESETS = ["+3 Days", "+7 Days", "+15 Days", "+1 Month"] as const;

export const rxStyles = StyleSheet.create({
  tabHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  tabTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10 },
  addBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  rxCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 12, borderWidth: 1.5, borderColor: Colors.primary + "30", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  rxCardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  rxCardLeft: { flexDirection: "row", alignItems: "center", gap: 7 },
  rxCardType: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  rxCardDate: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginBottom: 2 },
  rxCardCC: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  rxCardFollowUp: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  rxCardFooter: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#E5E7EB" },
  rxFooterBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 9, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primary + "10" },
  rxFooterBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  rxFooterApproveBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 9, backgroundColor: Colors.primary },
  rxFooterApproveBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
  rxFooterApproved: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 9, backgroundColor: "#E8F5E9", borderWidth: 1.5, borderColor: "#A5D6A7" },
  rxFooterApprovedText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  rxBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20 },
  rxBadgeDraft: { backgroundColor: "#F5F5F5", borderWidth: 1, borderColor: "#E0E0E0" },
  rxBadgeSubmitted: { backgroundColor: "#E3F2FD", borderWidth: 1, borderColor: "#90CAF9" },
  rxBadgeApproved: { backgroundColor: "#E8F5E9", borderWidth: 1, borderColor: "#A5D6A7" },
  rxBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  rxBadgeTextDraft: { color: "#757575" },
  rxBadgeTextSubmitted: { color: "#1565C0" },
  rxBadgeTextApproved: { color: "#2E7D32" },
  pdfPreviewContainer: { flex: 1, backgroundColor: "#fff" },
  pdfPreviewHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.primary, paddingHorizontal: 16, paddingVertical: 14, paddingTop: 48 },
  pdfPreviewTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  pdfPreviewClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  modalContainer: { flex: 1, backgroundColor: "#F6F2EF" },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 14, backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#E5E7EB" },
  modalTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  modalBody: { padding: 14 },
  sectionCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: "#E5E7EB" },
  sectionCardTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10 },
  sectionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  detailsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 14 },
  detailItem: { minWidth: 72 },
  detailItemLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textLight, marginBottom: 2, textTransform: "uppercase" },
  detailItemValue: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  toggleRow: { flexDirection: "row", gap: 8 },
  consultChip: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.primary + "50", alignItems: "center", backgroundColor: "#fff" },
  consultChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  consultChipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  consultChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  ynChip: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1.5, borderColor: "#E5E7EB", backgroundColor: "#fff" },
  ynChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  ynText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  ynTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  vitalsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  vitalItem: { width: "47%" },
  vitalLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 4, textTransform: "uppercase" },
  vitalInput: { borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff" },
  textInput: { borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff" },
  textArea: { borderWidth: 1.5, borderColor: Colors.primary + "50", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff", minHeight: 80, textAlignVertical: "top" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, borderWidth: 1.5, borderColor: Colors.primary + "50", backgroundColor: "#fff" },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  addMedBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1.5, borderColor: Colors.primary, borderRadius: 10, paddingVertical: 11, marginTop: 10 },
  addMedBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  medCard: { backgroundColor: "#FFF8F4", borderRadius: 10, padding: 12, marginTop: 10, borderWidth: 1, borderColor: Colors.primary + "30", overflow: "hidden" },
  medCardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  medCardNum: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.primary },
  medInput: { borderWidth: 1.5, borderColor: Colors.primary + "40", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff", marginBottom: 8 },
  medRow2: { flexDirection: "row", gap: 8, marginBottom: 8 },
  followUpChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  followUpChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1.5, borderColor: Colors.primary + "50", backgroundColor: "#fff" },
  followUpChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  followUpChipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  followUpChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginBottom: 8 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },
  actionBar: { flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingTop: 10, backgroundColor: "#fff", borderTopWidth: 1, borderTopColor: "#E5E7EB" },
  draftBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: "#F0F0F0", alignItems: "center" },
  draftBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  submitBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: Colors.primary, alignItems: "center" },
  submitBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
});

function YNToggle({ value, onChange }: { value: "Yes" | "No"; onChange: (v: "Yes" | "No") => void }) {
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      {(["No", "Yes"] as const).map(opt => (
        <TouchableOpacity key={opt} style={[rxStyles.ynChip, value === opt && rxStyles.ynChipActive]} onPress={() => onChange(opt)} activeOpacity={0.8}>
          <Text style={[rxStyles.ynText, value === opt && rxStyles.ynTextActive]}>{opt}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function RxChips({ options, selected, onToggle }: { options: readonly string[]; selected: string[]; onToggle: (v: string) => void }) {
  return (
    <View style={rxStyles.chipWrap}>
      {(options as string[]).map(opt => {
        const active = selected.includes(opt);
        return (
          <TouchableOpacity key={opt} style={[rxStyles.chip, active && rxStyles.chipActive]} onPress={() => onToggle(opt)} activeOpacity={0.75}>
            <Text style={[rxStyles.chipText, active && rxStyles.chipTextActive]}>{opt}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function PrescriptionFormModal({ visible, patientInfo, editRx, createUrl, onClose, onSaved }: {
  visible: boolean;
  patientInfo: BasicPatientInfo | null;
  editRx?: RxItem | null;
  createUrl: string;
  onClose: () => void;
  onSaved: () => void;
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
  const [expiryDate, setExpiryDate] = useState("");
  const [expiryDateError, setExpiryDateError] = useState("");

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
    setExpiryDate("");
    setExpiryDateError("");
  };

  const validateExpiryDateClient = (raw: string): string => {
    const s = raw.trim();
    if (!s) return "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "Use YYYY-MM-DD format (e.g. 2026-12-31)";
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      isNaN(dt.getTime()) ||
      dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() + 1 !== m ||
      dt.getUTCDate() !== d
    ) return "Not a valid calendar date";
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    if (dt < todayUtc) return "Expiry date must be today or a future date";
    return "";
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
      setExpiryDate(editRx.expiryDate || "");
    } else if (patientInfo?.chiefComplaint) {
      setShowCC("Yes"); setChiefComplaint(patientInfo.chiefComplaint);
    }
  }, [visible, patientInfo?.name, editRx?.id]);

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
    expiryDate: expiryDate.trim() || null,
  });

  const handleSave = async (status: "draft" | "submitted") => {
    const expiryErr = validateExpiryDateClient(expiryDate);
    if (expiryErr) { setExpiryDateError(expiryErr); return; }
    setSaving(true); setError("");
    try {
      let res;
      if (editRx) {
        res = await apiRequestWithTimeout("PATCH", `/api/expert/prescriptions/${editRx.id}`, buildPayload(status));
      } else {
        res = await apiRequestWithTimeout("POST", createUrl, buildPayload(status));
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
      `Patient : ${patientInfo?.name || "—"}`,
      `Age     : ${patientInfo?.age ?? "—"}   Gender: ${patientInfo?.gender || "—"}`,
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
        <View style={[rxStyles.modalContainer, { paddingTop: insets.top }]}>
          <View style={rxStyles.modalHeader}>
            <TouchableOpacity onPress={() => { reset(); onClose(); }} activeOpacity={0.7}>
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={rxStyles.modalTitle}>{editRx ? "Edit Prescription" : "New Prescription"}</Text>
            <View style={{ width: 24 }} />
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={rxStyles.modalBody} keyboardShouldPersistTaps="handled">

            <View style={rxStyles.sectionCard}>
              <Text style={rxStyles.sectionCardTitle}>1. Patient Details</Text>
              <View style={rxStyles.detailsGrid}>
                <View style={rxStyles.detailItem}><Text style={rxStyles.detailItemLabel}>Name</Text><Text style={rxStyles.detailItemValue}>{patientInfo?.name || "—"}</Text></View>
                <View style={rxStyles.detailItem}><Text style={rxStyles.detailItemLabel}>Age</Text><Text style={rxStyles.detailItemValue}>{patientInfo?.age ?? "—"}</Text></View>
                <View style={rxStyles.detailItem}><Text style={rxStyles.detailItemLabel}>Gender</Text><Text style={rxStyles.detailItemValue}>{patientInfo?.gender || "—"}</Text></View>
              </View>
            </View>

            <View style={rxStyles.sectionCard}>
              <Text style={rxStyles.sectionCardTitle}>2. Consultation Type</Text>
              <View style={rxStyles.toggleRow}>
                {(["In-Clinic Consultation", "Tele Consultation"] as const).map(opt => (
                  <TouchableOpacity key={opt} style={[rxStyles.consultChip, consultationType === opt && rxStyles.consultChipActive]} onPress={() => setConsultationType(opt)} activeOpacity={0.8}>
                    <Text style={[rxStyles.consultChipText, consultationType === opt && rxStyles.consultChipTextActive]}>{opt}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>3. Patient Vitals</Text>
                <YNToggle value={showVitals} onChange={setShowVitals} />
              </View>
              {showVitals === "Yes" ? (
                <View style={rxStyles.vitalsGrid}>
                  {(["height", "weight", "temperature", "pulse", "spo2", "bp"] as const).map(field => (
                    <View key={field} style={rxStyles.vitalItem}>
                      <Text style={rxStyles.vitalLabel}>{field === "spo2" ? "SpO2" : field === "bp" ? "BP" : field.charAt(0).toUpperCase() + field.slice(1)}</Text>
                      <TextInput style={rxStyles.vitalInput} value={vitals[field]} onChangeText={v => setVitals(prev => ({ ...prev, [field]: v }))} placeholder="—" placeholderTextColor={Colors.textLight} />
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>4. C/O Chief Complaint</Text>
                <YNToggle value={showCC} onChange={setShowCC} />
              </View>
              {showCC === "Yes" ? (
                <TextInput style={rxStyles.textArea} value={chiefComplaint} onChangeText={setChiefComplaint} placeholder="Chief complaint…" placeholderTextColor={Colors.textLight} multiline numberOfLines={3} textAlignVertical="top" />
              ) : null}
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>5. Physical Comorbidities</Text>
                <YNToggle value={showCo} onChange={setShowCo} />
              </View>
              {showCo === "Yes" ? (
                <>
                  <RxChips options={COMORBIDITY_OPTIONS} selected={comorbidities} onToggle={opt => toggleChip(comorbidities, setComorbidities, opt)} />
                  {comorbidities.includes("Other") ? (
                    <TextInput style={[rxStyles.textInput, { marginTop: 10 }]} value={coOther} onChangeText={setCoOther} placeholder="Specify other…" placeholderTextColor={Colors.textLight} />
                  ) : null}
                </>
              ) : null}
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>6. Past Treatment History</Text>
                <YNToggle value={showPastTx} onChange={setShowPastTx} />
              </View>
              {showPastTx === "Yes" ? (
                <TextInput style={rxStyles.textArea} value={pastTreatment} onChangeText={setPastTreatment} placeholder="Previous treatments…" placeholderTextColor={Colors.textLight} multiline numberOfLines={3} textAlignVertical="top" />
              ) : null}
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>7. Provisional Diagnosis</Text>
                <YNToggle value={showDx} onChange={setShowDx} />
              </View>
              {showDx === "Yes" ? (
                <TextInput style={rxStyles.textArea} value={provDiagnosis} onChangeText={setProvDiagnosis} placeholder="Provisional diagnosis…" placeholderTextColor={Colors.textLight} multiline numberOfLines={3} textAlignVertical="top" />
              ) : null}
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>8. Medications</Text>
              </View>
              {meds.map((med, i) => (
                <View key={med.id} style={rxStyles.medCard}>
                  <View style={rxStyles.medCardHeader}>
                    <Text style={rxStyles.medCardNum}>Medicine {i + 1}</Text>
                    {meds.length > 1 ? (
                      <TouchableOpacity onPress={() => removeMed(med.id)} activeOpacity={0.7}>
                        <Ionicons name="close-circle" size={18} color="#E53935" />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  <TextInput style={rxStyles.medInput} value={med.name} onChangeText={v => updateMed(med.id, "name", v)} placeholder="Medicine name" placeholderTextColor={Colors.textLight} />
                  <View style={rxStyles.medRow2}>
                    <TextInput style={[rxStyles.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.strength} onChangeText={v => updateMed(med.id, "strength", v)} placeholder="Strength" placeholderTextColor={Colors.textLight} />
                    <TextInput style={[rxStyles.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.dose} onChangeText={v => updateMed(med.id, "dose", v)} placeholder="Dose" placeholderTextColor={Colors.textLight} />
                  </View>
                  <View style={rxStyles.medRow2}>
                    <TextInput style={[rxStyles.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.frequency} onChangeText={v => updateMed(med.id, "frequency", v)} placeholder="Frequency" placeholderTextColor={Colors.textLight} />
                    <TextInput style={[rxStyles.medInput, { flex: 1, minWidth: 0, marginBottom: 0 }]} value={med.duration} onChangeText={v => updateMed(med.id, "duration", v)} placeholder="Duration" placeholderTextColor={Colors.textLight} />
                  </View>
                  <TextInput style={rxStyles.medInput} value={med.instructions} onChangeText={v => updateMed(med.id, "instructions", v)} placeholder="Instructions (optional)" placeholderTextColor={Colors.textLight} />
                </View>
              ))}
              <TouchableOpacity style={rxStyles.addMedBtn} onPress={addMed} activeOpacity={0.8}>
                <Ionicons name="add" size={15} color={Colors.primary} />
                <Text style={rxStyles.addMedBtnText}>Add Medicine</Text>
              </TouchableOpacity>
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>9. Investigations Advised</Text>
                <YNToggle value={showInv} onChange={setShowInv} />
              </View>
              {showInv === "Yes" ? (
                <>
                  <RxChips options={INVESTIGATION_OPTIONS} selected={investigations} onToggle={opt => toggleChip(investigations, setInvestigations, opt)} />
                  {investigations.includes("Other") ? (
                    <TextInput style={[rxStyles.textInput, { marginTop: 10 }]} value={invOther} onChangeText={setInvOther} placeholder="Specify investigation…" placeholderTextColor={Colors.textLight} />
                  ) : null}
                </>
              ) : null}
            </View>

            <View style={rxStyles.sectionCard}>
              <View style={rxStyles.sectionRow}>
                <Text style={rxStyles.sectionCardTitle}>10. Therapy Advised</Text>
                <YNToggle value={showTherapy} onChange={setShowTherapy} />
              </View>
              {showTherapy === "Yes" ? (
                <>
                  <RxChips options={THERAPY_OPTIONS} selected={therapies} onToggle={opt => toggleChip(therapies, setTherapies, opt)} />
                  {therapies.includes("Other") ? (
                    <TextInput style={[rxStyles.textInput, { marginTop: 10 }]} value={therapyOther} onChangeText={setTherapyOther} placeholder="Specify therapy…" placeholderTextColor={Colors.textLight} />
                  ) : null}
                </>
              ) : null}
            </View>

            <View style={rxStyles.sectionCard}>
              <Text style={rxStyles.sectionCardTitle}>11. Prescription Expiry Date</Text>
              <TextInput
                style={[rxStyles.textInput, { marginTop: 8, borderColor: expiryDateError ? "#C62828" : undefined }]}
                value={expiryDate}
                onChangeText={(v) => { setExpiryDate(v); if (expiryDateError) setExpiryDateError(""); }}
                placeholder="YYYY-MM-DD (optional)"
                placeholderTextColor={Colors.textLight}
                keyboardType="numeric"
              />
              {expiryDateError ? (
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: "#C62828", marginTop: 4 }}>
                  {expiryDateError}
                </Text>
              ) : (
                <Text style={{ fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4 }}>
                  Patient receives a push reminder 3 days before this date.
                </Text>
              )}
            </View>

            <View style={rxStyles.sectionCard}>
              <Text style={rxStyles.sectionCardTitle}>12. Next Follow-up</Text>
              <View style={rxStyles.followUpChips}>
                {([...FOLLOWUP_PRESETS, "Custom"] as string[]).map(opt => (
                  <TouchableOpacity key={opt} style={[rxStyles.followUpChip, followUpPreset === opt && rxStyles.followUpChipActive]} onPress={() => setFollowUpPreset(prev => prev === opt ? null : opt)} activeOpacity={0.8}>
                    <Text style={[rxStyles.followUpChipText, followUpPreset === opt && rxStyles.followUpChipTextActive]}>{opt}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {followUpPreset === "Custom" ? (
                <TextInput style={[rxStyles.textInput, { marginTop: 10 }]} value={followUpCustom} onChangeText={setFollowUpCustom} placeholder="YYYY-MM-DD" placeholderTextColor={Colors.textLight} />
              ) : null}
            </View>

            {error ? (
              <View style={rxStyles.errorBox}>
                <Ionicons name="alert-circle-outline" size={16} color="#C62828" />
                <Text style={rxStyles.errorText}>{error}</Text>
              </View>
            ) : null}

            <View style={{ height: 100 }} />
          </ScrollView>

          <View style={[rxStyles.actionBar, { paddingBottom: insets.bottom + 8 }]}>
            {!editRx ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, width: "100%", marginBottom: 8 }}>
                <Ionicons name="wallet-outline" size={13} color="#888" />
                <Text style={{ fontSize: 12, color: "#888", fontFamily: "Inter_400Regular" }}>₹10 was deducted from your wallet</Text>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", gap: 10, width: "100%" }}>
              <TouchableOpacity style={rxStyles.draftBtn} onPress={() => handleSave("draft")} disabled={saving} activeOpacity={0.8}>
                <Text style={rxStyles.draftBtnText}>{saving ? "Saving…" : "Save as Draft"}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={rxStyles.submitBtn} onPress={() => handleSave("submitted")} disabled={saving} activeOpacity={0.8}>
                <Text style={rxStyles.submitBtnText}>Submit</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
