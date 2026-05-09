import React, { useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Modal, Platform, RefreshControl,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";
import { useRouter } from "expo-router";
import Colors from "@/constants/colors";

type MedRow = { id?: number; name: string; strength?: string; dose?: string; frequency?: string; duration?: string; instructions?: string };

type RxItem = {
  id: number;
  privatePatientId: number;
  doctorId: number;
  status: string;
  consultationType: string | null;
  vitals: string | null;
  chiefComplaint: string | null;
  comorbidities: string | null;
  pastTreatmentHistory: string | null;
  provisionalDiagnosis: string | null;
  medications: string | null;
  investigationsAdvised: string | null;
  therapyAdvised: string | null;
  nextFollowUp: string | null;
  createdAt: string;
  updatedAt: string;
  doctorName: string | null;
  doctorExpertType: string | null;
};

function parseJson(v: string | null | undefined): any {
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

function MedicationsSummary({ medications }: { medications: string | null }) {
  const meds: MedRow[] = parseJson(medications) ?? [];
  if (meds.length === 0) return <Text style={styles.rxCardMeds}>No medications listed</Text>;
  const preview = meds.slice(0, 2).map(m => m.name).filter(Boolean).join(", ");
  const extra = meds.length > 2 ? ` +${meds.length - 2} more` : "";
  return <Text style={styles.rxCardMeds} numberOfLines={1}>{preview}{extra}</Text>;
}

function DetailRow({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function RxDetailModal({ rx, onClose }: { rx: RxItem; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const vitals = parseJson(rx.vitals);
  const comorbData = parseJson(rx.comorbidities);
  const medsData: MedRow[] = parseJson(rx.medications) ?? [];
  const invData = parseJson(rx.investigationsAdvised);
  const therapyData = parseJson(rx.therapyAdvised);

  const vitalsLabels: Record<string, string> = {
    height: "Height", weight: "Weight", temperature: "Temperature",
    pulse: "Pulse", spo2: "SpO2", bp: "BP",
  };

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.modalContainer, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
        <View style={styles.modalHeader}>
          <TouchableOpacity onPress={onClose} activeOpacity={0.7} testID="rx-detail-back">
            <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.modalTitle}>Prescription</Text>
          <View style={styles.badgeSubmitted}>
            <Text style={styles.badgeText}>Submitted</Text>
          </View>
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.modalBody}>

          <View style={styles.sectionCard}>
            <Text style={styles.sectionCardTitle}>Consultation Details</Text>
            <DetailRow label="Date" value={format(new Date(rx.createdAt), "dd MMM yyyy, hh:mm a")} />
            <DetailRow label="Type" value={rx.consultationType} />
            {rx.doctorName ? <DetailRow label="Doctor" value={rx.doctorName} /> : null}
            {rx.doctorExpertType ? <DetailRow label="Specialty" value={rx.doctorExpertType} /> : null}
          </View>

          {vitals && Object.values(vitals).some(Boolean) ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Vitals</Text>
              {Object.entries(vitals).filter(([, v]) => v).map(([k, v]) => (
                <DetailRow key={k} label={vitalsLabels[k] || k} value={v as string} />
              ))}
            </View>
          ) : null}

          {rx.chiefComplaint ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Chief Complaint</Text>
              <Text style={styles.sectionBody}>{rx.chiefComplaint}</Text>
            </View>
          ) : null}

          {comorbData ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Physical Comorbidities</Text>
              <Text style={styles.sectionBody}>
                {[...(comorbData.selected || []).filter((s: string) => s !== "Other"), comorbData.other].filter(Boolean).join(", ") || "—"}
              </Text>
            </View>
          ) : null}

          {rx.pastTreatmentHistory ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Past Treatment History</Text>
              <Text style={styles.sectionBody}>{rx.pastTreatmentHistory}</Text>
            </View>
          ) : null}

          {rx.provisionalDiagnosis ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Provisional Diagnosis</Text>
              <Text style={styles.sectionBody}>{rx.provisionalDiagnosis}</Text>
            </View>
          ) : null}

          {medsData.length > 0 ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Medications</Text>
              {medsData.map((med, i) => (
                <View key={med.id ?? i} style={[styles.medRow, i > 0 && styles.medRowBorder]}>
                  <Text style={styles.medName}>{i + 1}. {med.name || "—"}</Text>
                  <Text style={styles.medDetail}>
                    {[med.strength, med.dose, med.frequency, med.duration].filter(Boolean).join(" · ")}
                  </Text>
                  {med.instructions ? <Text style={styles.medDetailLight}>{med.instructions}</Text> : null}
                </View>
              ))}
            </View>
          ) : null}

          {invData ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Investigations Advised</Text>
              <Text style={styles.sectionBody}>
                {[...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") || "—"}
              </Text>
            </View>
          ) : null}

          {therapyData ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Therapy Advised</Text>
              <Text style={styles.sectionBody}>
                {[...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") || "—"}
              </Text>
            </View>
          ) : null}

          {rx.nextFollowUp ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Next Follow-Up</Text>
              <Text style={styles.sectionBody}>{rx.nextFollowUp}</Text>
            </View>
          ) : null}

          <View style={{ height: 32 }} />
        </ScrollView>
      </View>
    </Modal>
  );
}

export default function PrescriptionsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [selectedRx, setSelectedRx] = useState<RxItem | null>(null);

  const { data: rxList = [], isLoading, isError, refetch } = useQuery<RxItem[]>({
    queryKey: ["/api/prescriptions"],
  });

  return (
    <View style={[styles.container, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} activeOpacity={0.7} testID="prescriptions-back">
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Prescriptions</Text>
        <View style={{ width: 24 }} />
      </View>

      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : isError ? (
        <View style={styles.centered}>
          <Ionicons name="alert-circle-outline" size={48} color={Colors.textLight} />
          <Text style={styles.emptyTitle}>Could not load prescriptions</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => refetch()} activeOpacity={0.8}>
            <Text style={styles.retryText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : rxList.length === 0 ? (
        <View style={styles.centered}>
          <View style={styles.emptyIconWrap}>
            <Ionicons name="receipt-outline" size={40} color={Colors.primary} />
          </View>
          <Text style={styles.emptyTitle}>No prescriptions yet</Text>
          <Text style={styles.emptyDesc}>
            Prescriptions submitted by your expert will appear here.
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isLoading}
              onRefresh={() => refetch()}
              tintColor={Colors.primary}
              colors={[Colors.primary]}
            />
          }
        >
          {rxList.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={styles.rxCard}
              onPress={() => setSelectedRx(item)}
              activeOpacity={0.85}
              testID={`rx-card-${item.id}`}
            >
              <View style={styles.rxCardTop}>
                <View style={styles.rxCardLeft}>
                  <View style={styles.rxIconWrap}>
                    <Ionicons name="receipt-outline" size={18} color={Colors.primary} />
                  </View>
                  <View>
                    <Text style={styles.rxCardType}>{item.consultationType || "Prescription"}</Text>
                    <Text style={styles.rxCardDate}>
                      {format(new Date(item.createdAt), "dd MMM yyyy")}
                    </Text>
                  </View>
                </View>
                <View style={styles.rxBadge}>
                  <Text style={styles.rxBadgeText}>Submitted</Text>
                </View>
              </View>

              {item.doctorName ? (
                <View style={styles.rxDoctorRow}>
                  <Ionicons name="person-circle-outline" size={14} color={Colors.textSecondary} />
                  <Text style={styles.rxDoctorText}>{item.doctorName}</Text>
                </View>
              ) : null}

              {item.chiefComplaint ? (
                <Text style={styles.rxCC} numberOfLines={1}>C/O: {item.chiefComplaint}</Text>
              ) : null}

              <View style={styles.rxMedsRow}>
                <Ionicons name="medkit-outline" size={13} color={Colors.textSecondary} />
                <MedicationsSummary medications={item.medications} />
              </View>

              <View style={styles.rxCardFooter}>
                <Text style={styles.rxViewMore}>View details</Text>
                <Ionicons name="chevron-forward" size={14} color={Colors.primary} />
              </View>
            </TouchableOpacity>
          ))}
          <View style={{ height: Platform.OS === "web" ? 34 : insets.bottom + 16 }} />
        </ScrollView>
      )}

      {selectedRx ? (
        <RxDetailModal rx={selectedRx} onClose={() => setSelectedRx(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 20, paddingVertical: 14,
    backgroundColor: "#FBF7F4",
    borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  headerTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyIconWrap: {
    width: 80, height: 80, borderRadius: 24,
    backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center",
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary,
    marginBottom: 8, textAlign: "center",
  },
  emptyDesc: {
    fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary,
    textAlign: "center", lineHeight: 20,
  },
  retryBtn: {
    marginTop: 16, backgroundColor: Colors.primary, borderRadius: 12,
    paddingHorizontal: 24, paddingVertical: 12,
  },
  retryText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  listContent: { padding: 20, gap: 14 },
  rxCard: {
    backgroundColor: "#fff", borderRadius: 18, padding: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 8, elevation: 2,
    gap: 8,
  },
  rxCardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rxCardLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  rxIconWrap: {
    width: 38, height: 38, borderRadius: 12,
    backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center",
  },
  rxCardType: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  rxCardDate: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  rxBadge: {
    backgroundColor: "#E8F5E9", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20,
  },
  rxBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  rxDoctorRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  rxDoctorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  rxCC: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  rxMedsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  rxCardMeds: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  rxCardFooter: {
    flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4,
    paddingTop: 4, borderTopWidth: 1, borderTopColor: Colors.borderLight, marginTop: 4,
  },
  rxViewMore: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  modalContainer: { flex: 1, backgroundColor: "#FBF7F4" },
  modalHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 20, paddingVertical: 14,
    backgroundColor: "#FBF7F4",
    borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  modalTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  badgeSubmitted: {
    backgroundColor: "#E8F5E9", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20,
  },
  badgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  modalBody: { padding: 20, gap: 12 },

  sectionCard: {
    backgroundColor: "#fff", borderRadius: 16, padding: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 6, elevation: 1, gap: 8,
  },
  sectionCardTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary, textTransform: "uppercase", letterSpacing: 0.5 },
  sectionBody: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 20 },
  detailRow: { flexDirection: "row", gap: 8 },
  detailLabel: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, width: 80 },
  detailValue: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, flex: 1, lineHeight: 18 },
  medRow: { paddingVertical: 8, gap: 2 },
  medRowBorder: { borderTopWidth: 1, borderTopColor: Colors.borderLight },
  medName: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  medDetail: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 18 },
  medDetailLight: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, lineHeight: 17, fontStyle: "italic" },
});
