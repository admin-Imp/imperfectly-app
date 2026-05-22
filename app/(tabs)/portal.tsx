import React, { useState, useEffect } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, Alert, Platform,
  TextInput, KeyboardAvoidingView, ScrollView, ActivityIndicator, Image, Linking,
  RefreshControl, Modal,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery, useMutation, keepPreviousData } from "@tanstack/react-query";
import { format, isPast, parseISO } from "date-fns";
import { router } from "expo-router";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system";
import { Asset } from "expo-asset";
import * as DocumentPicker from "expo-document-picker";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient, getApiUrl } from "@/lib/query-client";
import { getAuthToken } from "@/lib/auth-token";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { QueryError } from "@/components/QueryError";
import DocumentViewer, { type ViewerDoc } from "@/components/DocumentViewer";

const LOCK_KEY = "portal_lock_password_v1";

const STATUS_COLOR: Record<string, { bg: string; text: string }> = {
  Pending:   { bg: "#FFF8E1", text: "#F57F17" },
  Confirmed: { bg: "#E8F5E9", text: "#2E7D32" },
  Completed: { bg: "#E3F2FD", text: "#1565C0" },
  Cancelled: { bg: "#FFEBEE", text: "#C62828" },
};

async function getStoredPw(): Promise<string | null> {
  try { return await AsyncStorage.getItem(LOCK_KEY); } catch { return null; }
}
async function saveStoredPw(pw: string) {
  await AsyncStorage.setItem(LOCK_KEY, pw);
}
async function clearStoredPw() {
  await AsyncStorage.removeItem(LOCK_KEY);
}

type LockState = "loading" | "set-password" | "locked" | "unlocked";

const TABS = [
  "Appointments",
  "MH History",
  "Medical History",
  "Assessment",
  "Home Work",
  "eRx",
  "Documents",
  "Package",
] as const;
type Tab = (typeof TABS)[number];

function initials(name: string) {
  return name.split(" ").filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase();
}

// ── Appointments tab ─────────────────────────────────────────────────────────
function AppointmentsTab({ user }: { user: any }) {
  const [showHistory, setShowHistory] = useState(false);

  const { data: appointments = [], isLoading, isError, error, refetch } = useQuery<any[]>({
    queryKey: ["/api/appointments/user", user?.id],
    queryFn: async ({ signal }) => {
      if (!user?.id) return [];
      const res = await apiRequestWithTimeout("GET", `/api/appointments/user/${user.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const cancelAppointment = useMutation({
    mutationFn: async (id: number) => {
      await apiRequestWithTimeout("DELETE", `/api/appointments/${id}?userId=${user?.id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/user", user?.id] });
    },
  });

  const upcoming = appointments.filter((a: any) => {
    const past = isPast(parseISO(a.appointmentDate));
    return !past && a.status !== "Cancelled" && a.status !== "Completed";
  });
  const history = appointments.filter((a: any) => {
    const past = isPast(parseISO(a.appointmentDate));
    return past || a.status === "Cancelled" || a.status === "Completed";
  });

  const label = (a: any) =>
    a.doctorDisplayCode || a.doctorId || a.subcategoryName || a.serviceName || a.packageName || "Booking";

  const handleCancel = (id: number) => {
    if (Platform.OS === "web") {
      if (window.confirm("Cancel this appointment?")) cancelAppointment.mutate(id);
    } else {
      Alert.alert("Cancel Appointment", "Are you sure?", [
        { text: "No", style: "cancel" },
        { text: "Cancel", style: "destructive", onPress: () => cancelAppointment.mutate(id) },
      ]);
    }
  };

  if (isLoading) {
    return (
      <View style={ap.center}>
        <ActivityIndicator color={Colors.primary} />
      </View>
    );
  }

  if (isError) {
    return (
      <QueryError
        error={error}
        onRetry={refetch}
        title="Couldn't load appointments"
        style={ap.center}
      />
    );
  }

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={ap.scroll} showsVerticalScrollIndicator={false}>

      {/* Upcoming */}
      <Text style={ap.sectionHeader}>UPCOMING</Text>
      {upcoming.length === 0 ? (
        <View style={ap.emptyCard}>
          <Ionicons name="calendar-outline" size={28} color={Colors.textLight} />
          <Text style={ap.emptyText}>No upcoming appointments</Text>
        </View>
      ) : (
        <View style={ap.card}>
          {upcoming.map((item: any, i: number) => {
            const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Pending"];
            return (
              <View key={item.id}>
                {i > 0 && <View style={ap.divider} />}
                <View style={ap.row}>
                  <View style={ap.iconWrap}>
                    <Ionicons name="calendar" size={17} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={ap.apptName} numberOfLines={1}>{label(item)}</Text>
                    <Text style={ap.apptSub}>{item.appointmentDate} · {item.appointmentTime} · {item.mode}</Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                      <View style={[ap.badge, { backgroundColor: sc.bg }]}>
                        <Text style={[ap.badgeText, { color: sc.text }]}>{item.status}</Text>
                      </View>
                      {!!item.mode && /online|video|audio|chat|phone/i.test(item.mode) && item.status === "Confirmed" && !!item.meetingLink && (
                        <TouchableOpacity
                          style={[ap.actionChip, { borderColor: "#1A73E8", backgroundColor: "#E8F0FE" }]}
                          onPress={() => {
                            if (item.meetingLink) Linking.openURL(item.meetingLink);
                          }}
                        >
                          <Ionicons name="videocam-outline" size={12} color="#1A73E8" />
                          <Text style={[ap.actionChipText, { color: "#1A73E8" }]}>Join Now</Text>
                        </TouchableOpacity>
                      )}
                      {(item.status === "Pending" || item.status === "Confirmed") && (
                        <>
                          <TouchableOpacity
                            style={ap.actionChip}
                            onPress={() => {
                              const p: Record<string, string> =
                                item.doctorId      ? { doctorId:      String(item.doctorId)      }
                              : item.subcategoryId ? { subcategoryId: String(item.subcategoryId) }
                              : item.serviceId     ? { serviceId:     String(item.serviceId)     }
                              : item.packageId     ? { packageId:     String(item.packageId)     }
                              : {};
                              router.push({ pathname: "/appointments/book", params: p });
                            }}
                          >
                            <Ionicons name="pencil-outline" size={12} color={Colors.primary} />
                            <Text style={[ap.actionChipText, { color: Colors.primary }]}>Reschedule</Text>
                          </TouchableOpacity>
                          <TouchableOpacity style={[ap.actionChip, { borderColor: "#FFCDD2" }]} onPress={() => handleCancel(item.id)}>
                            <Ionicons name="close-outline" size={12} color={Colors.error} />
                            <Text style={[ap.actionChipText, { color: Colors.error }]}>Cancel</Text>
                          </TouchableOpacity>
                        </>
                      )}
                    </View>
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* History */}
      <TouchableOpacity style={ap.historyHeader} onPress={() => setShowHistory(v => !v)} activeOpacity={0.75}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Ionicons name="time-outline" size={16} color={Colors.textSecondary} />
          <Text style={ap.sectionHeader}>HISTORY</Text>
          {history.length > 0 && (
            <View style={ap.countBadge}>
              <Text style={ap.countText}>{history.length}</Text>
            </View>
          )}
        </View>
        <Ionicons name={showHistory ? "chevron-up" : "chevron-down"} size={16} color={Colors.textSecondary} />
      </TouchableOpacity>

      {showHistory && (
        history.length === 0 ? (
          <View style={ap.emptyCard}>
            <Text style={ap.emptyText}>No past appointments</Text>
          </View>
        ) : (
          <View style={ap.card}>
            {history.map((item: any, i: number) => {
              const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Completed"];
              return (
                <View key={item.id}>
                  {i > 0 && <View style={ap.divider} />}
                  <View style={[ap.row, { opacity: 0.75 }]}>
                    <View style={[ap.iconWrap, { backgroundColor: "#F5F0ED" }]}>
                      <Ionicons name="calendar-outline" size={17} color={Colors.textSecondary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={ap.apptName} numberOfLines={1}>{label(item)}</Text>
                      <Text style={ap.apptSub}>{item.appointmentDate} · {item.appointmentTime}</Text>
                    </View>
                    <View style={[ap.badge, { backgroundColor: sc.bg }]}>
                      <Text style={[ap.badgeText, { color: sc.text }]}>{item.status}</Text>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )
      )}

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}
const ap = StyleSheet.create({
  scroll:       { padding: 16, paddingBottom: 40 },
  center:       { flex: 1, alignItems: "center", justifyContent: "center" },
  bookBtn:      { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, marginBottom: 22,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.25, shadowRadius: 6, elevation: 3 },
  bookBtnText:  { fontSize: 15, fontFamily: "Inter_700Bold", color: "#fff" },
  sectionHeader:{ fontSize: 11, fontFamily: "Inter_700Bold", color: Colors.textSecondary, letterSpacing: 1, marginBottom: 8, paddingLeft: 2 },
  historyHeader:{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10, marginBottom: 8, paddingHorizontal: 2 },
  card:         { backgroundColor: "#fff", borderRadius: 16, paddingHorizontal: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1 },
  divider:      { height: 1, backgroundColor: "#F2F2F2" },
  row:          { flexDirection: "row", alignItems: "flex-start", paddingVertical: 14, gap: 14 },
  iconWrap:     { width: 38, height: 38, borderRadius: 19, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center", marginTop: 2 },
  apptName:     { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 3 },
  apptSub:      { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  badge:        { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20 },
  badgeText:    { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  actionChip:   { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  actionChipText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  emptyCard:    { backgroundColor: "#fff", borderRadius: 16, paddingVertical: 28, alignItems: "center", gap: 8, marginBottom: 16 },
  emptyText:    { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  countBadge:   { backgroundColor: Colors.primary + "18", borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  countText:    { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  errorText:    { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 12, textAlign: "center" },
  retryBtn:     { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 16, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  retryBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
});

// ── eRx Tab ──────────────────────────────────────────────────────────────────

type RxMedRow = { id?: number; name: string; strength?: string; dose?: string; frequency?: string; duration?: string; instructions?: string };
type RxItem = {
  id: number; privatePatientId: number; doctorId: number; status: string;
  consultationType: string | null; vitals: string | null; chiefComplaint: string | null;
  comorbidities: string | null; pastTreatmentHistory: string | null; provisionalDiagnosis: string | null;
  medications: string | null; investigationsAdvised: string | null; therapyAdvised: string | null;
  nextFollowUp: string | null; expiryDate: string | null; createdAt: string; updatedAt: string;
  doctorName: string | null; doctorExpertType: string | null;
  doctorQualifications: string[] | null; doctorRegistrationNumber: string | null; doctorStampUrl: string | null;
  patientName: string | null; patientAge: number | null; patientGender: string | null;
};

function parseRxJson(v: string | null | undefined): any {
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

async function generatePortalPrescriptionPdf(
  item: RxItem,
  mode: "view" | "download",
  onHtml?: (html: string) => void,
): Promise<void> {
  const parseJ = (v: string | null | undefined) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  const vitals = parseJ(item.vitals);
  const comorbData = parseJ(item.comorbidities);
  const medsData: RxMedRow[] = parseJ(item.medications) ?? [];
  const invData = parseJ(item.investigationsAdvised);
  const therapyData = parseJ(item.therapyAdvised);
  const vitalsLabels: Record<string, string> = { height: "Height", weight: "Weight", temperature: "Temp.", pulse: "Pulse", spo2: "SpO2", bp: "B.P." };

  let logoSrc = "";
  try {
    const logoAsset = Asset.fromModule(require("../../assets/imperfectly-logo.jpg"));
    await logoAsset.downloadAsync();
    if (Platform.OS === "web") {
      const resp = await fetch(logoAsset.uri);
      if (resp.ok) { const blob = await resp.blob(); logoSrc = await new Promise<string>((res) => { const r = new FileReader(); r.onloadend = () => res(r.result as string); r.readAsDataURL(blob); }); }
    } else if (logoAsset.localUri) {
      const b64 = await FileSystem.readAsStringAsync(logoAsset.localUri, { encoding: "base64" });
      logoSrc = `data:image/jpeg;base64,${b64}`;
    }
  } catch { /* omit */ }

  let stampSrc = "";
  if (item.doctorStampUrl) {
    try {
      const stampUrl = item.doctorStampUrl.startsWith("http") ? item.doctorStampUrl : new URL(item.doctorStampUrl, getApiUrl()).toString();
      const mime = stampUrl.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
      if (Platform.OS === "web") {
        const resp = await fetch(stampUrl);
        if (resp.ok) { const blob = await resp.blob(); stampSrc = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onloadend = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(blob); }); }
      } else {
        const tmpPath = (FileSystem as any).cacheDirectory + "portal_stamp_tmp.jpg";
        const dl = await FileSystem.downloadAsync(stampUrl, tmpPath);
        if (dl.status === 200) { const b64 = await FileSystem.readAsStringAsync(dl.uri, { encoding: "base64" }); stampSrc = `data:${mime};base64,${b64}`; }
      }
    } catch { /* omit */ }
  }

  const rxYear = new Date(item.createdAt).getFullYear();
  const rxNo = `IMP-${rxYear}-${String(item.id).padStart(4, "0")}`;
  const doctorName = item.doctorName || "—";
  const quals = Array.isArray(item.doctorQualifications) && item.doctorQualifications.length > 0 ? item.doctorQualifications.join(", ") : "";
  const specialty = item.doctorExpertType || "Consultant";
  const regNo = item.doctorRegistrationNumber || "";
  const rxDate = new Date(item.createdAt);
  const rxDateStr = format(rxDate, "dd MMMM yyyy");
  const rxTimeStr = format(rxDate, "hh:mm a");
  const expiryDateStr = item.expiryDate ? format(new Date(item.expiryDate), "dd MMMM yyyy") : null;

  const vitalsHtml = vitals
    ? (["height", "weight", "temperature", "pulse", "spo2", "bp"] as const).filter(k => vitals[k])
        .map(k => `<div class="vital-chip"><span class="vk">${vitalsLabels[k]}</span><span class="vv">${vitals[k]}</span></div>`).join("")
    : "";

  const medsRows = medsData.length > 0
    ? medsData.map((m, i) => `<tr class="${i % 2 === 1 ? "alt" : ""}"><td class="med-name">${m.name || "—"}</td><td>${m.strength || "—"}</td><td>${m.dose || "—"}</td><td>${m.frequency || "—"}</td><td>${m.duration || "—"}</td><td>${m.instructions || "—"}</td></tr>`).join("")
    : `<tr><td colspan="6" class="no-data">No medications recorded</td></tr>`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}
body{font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;font-size:10px;color:#1a1a1a;background:#fff;}
.page{width:100%;max-width:794px;margin:0 auto;}
.top-bar{height:3px;background-color:#1a1a1a !important;width:100%;}
.hdr{display:flex;justify-content:center;align-items:center;padding:20px 36px 16px;}
.logo-img{width:80px;height:auto;display:block;}
.logo-fallback{font-size:17px;font-weight:bold;color:#1a1a1a !important;letter-spacing:1px;line-height:1.2;}
.hdr-divider{height:1px;background-color:#ccc !important;margin:0 36px;}
.patient-strip{background-color:#f5f5f5 !important;padding:14px 36px;border-top:1.5px solid #1a1a1a !important;border-bottom:1.5px solid #1a1a1a !important;}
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
.rx-expiry-line{font-size:8.5px;color:#c0392b;margin-top:3px;font-weight:600;}
.body{padding:14px 36px 4px;}
.sec-hdr{display:flex;align-items:center;gap:8px;margin:16px 0 8px;}
.sec-title{font-size:7.5px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a1a1a !important;white-space:nowrap;}
.sec-line{flex:1;height:1px;background-color:#ccc !important;}
.sec-body{font-size:10px;line-height:1.7;color:#333;margin-bottom:4px;}
.sec-lbl{font-weight:700;color:#1a1a1a;}
.vitals-grid{display:flex;flex-wrap:wrap;gap:6px 16px;}
.vital-chip{display:flex;align-items:center;gap:6px;border:1px solid #bbb !important;border-radius:5px;padding:4px 10px;background-color:#fff !important;}
.vk{font-size:8.5px;color:#777;min-width:46px;}.vv{font-size:9.5px;font-weight:700;color:#1a1a1a;}
.two-col{display:flex;gap:28px;}.col{flex:1;}
.rx-sym{font-size:28px;font-style:italic;font-family:Georgia,serif;color:#1a1a1a !important;line-height:1;margin:16px 0 8px;}
table.mt{width:100%;border-collapse:collapse;font-size:9px;margin-top:0;border:1px solid #ccc !important;}
table.mt thead tr{background-color:#1a1a1a !important;}
table.mt th{font-size:8px;font-weight:bold;text-transform:uppercase;letter-spacing:0.6px;padding:8px 9px;color:#fff !important;text-align:left;background-color:#1a1a1a !important;}
table.mt td{padding:7px 9px;border-bottom:1px solid #eee !important;vertical-align:top;}
table.mt tr.alt td{background-color:#f9f9f9 !important;}
.med-name{font-weight:700;color:#1a1a1a;}.no-data{text-align:center;color:#bbb;padding:16px 0 !important;}
.footer-bar{height:3px;background-color:#1a1a1a !important;margin-top:22px;}
.footer{padding:16px 36px 10px;display:flex;justify-content:flex-end;}
.sig-box{text-align:center;min-width:185px;}
.sig-img{max-width:155px;height:68px;object-fit:contain;display:block;margin:0 auto 6px;}
.sig-underline{border-top:1.5px solid #1a1a1a !important;padding-top:6px;margin-top:2px;}
.sig-name{font-size:11.5px;font-weight:bold;color:#1a1a1a;}
.sig-qual{font-size:8.5px;color:#555;margin-top:3px;line-height:1.6;}
.sig-reg{font-size:8px;color:#888;margin-top:3px;}
.disclaimer{padding:10px 36px;border-top:1px solid #ddd !important;}
.disc-title{font-size:7.5px;font-weight:bold;color:#1a1a1a !important;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;}
.disc-body{font-size:7.5px;color:#888;line-height:1.75;}
.co-foot{text-align:center;padding:8px 36px 16px;border-top:1px solid #ddd !important;}
.co-name{font-size:10px;font-weight:bold;color:#1a1a1a !important;}
.co-sub{font-size:8px;color:#aaa;margin-top:3px;}
@media print{html,body{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}@page{margin:10mm;size:A4;}}
</style></head><body><div class="page">
<div class="top-bar"></div>
<div class="hdr">${logoSrc ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>` : `<div class="logo-fallback">IMPERFECTLY</div>`}</div>
<div class="hdr-divider"></div>
<div class="patient-strip"><div class="strip-inner">
  <div>
    <div class="strip-section-lbl">Patient &amp; Consultation Details</div>
    <div class="patient-cols">
      <div><div class="pr"><span class="pk">Patient Name</span><span class="pv">${item.patientName || "—"}</span></div><div class="pr"><span class="pk">Age</span><span class="pv">${item.patientAge ? item.patientAge + " yrs" : "—"}</span></div><div class="pr"><span class="pk">Gender</span><span class="pv">${item.patientGender || "—"}</span></div></div>
      <div><div class="pr"><span class="pk">Prescriber</span><span class="pv">${doctorName}</span></div><div class="pr"><span class="pk">Speciality</span><span class="pv">${specialty}</span></div><div class="pr"><span class="pk">Consultation</span><span class="pv">${item.consultationType || "Tele-Consultation"}</span></div></div>
    </div>
  </div>
  <div class="rx-badge-wrap"><div class="rx-num">${rxNo}</div><div class="rx-date-line">${rxDateStr}</div><div class="rx-time-line">${rxTimeStr}</div>${expiryDateStr ? `<div class="rx-expiry-line">Valid until: ${expiryDateStr}</div>` : ""}</div>
</div></div>
<div class="body">
  ${vitalsHtml ? `<div class="sec-hdr"><div class="sec-title">Vitals</div><div class="sec-line"></div></div><div class="vitals-grid">${vitalsHtml}</div>` : ""}
  ${item.chiefComplaint ? `<div class="sec-hdr"><div class="sec-title">Chief Complaint</div><div class="sec-line"></div></div><div class="sec-body">${item.chiefComplaint}</div>` : ""}
  ${(comorbData || item.pastTreatmentHistory || item.provisionalDiagnosis) ? `<div class="sec-hdr"><div class="sec-title">Clinical Assessment</div><div class="sec-line"></div></div><div class="two-col"><div class="col">${comorbData ? `<div class="sec-body"><span class="sec-lbl">Physical Comorbidities:</span> ${[...(comorbData.selected || []).filter((s: string) => s !== "Other"), comorbData.other].filter(Boolean).join(", ") || "—"}</div>` : ""}${item.pastTreatmentHistory ? `<div class="sec-body" style="margin-top:5px;"><span class="sec-lbl">Past Treatment History:</span> ${item.pastTreatmentHistory}</div>` : ""}</div><div class="col">${item.provisionalDiagnosis ? `<div class="sec-body"><span class="sec-lbl">Provisional Diagnosis:</span> ${item.provisionalDiagnosis}</div>` : ""}</div></div>` : ""}
  <div class="rx-sym">&#x211E;</div>
  <table class="mt"><thead><tr><th>Medicine</th><th>Strength</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${medsRows}</tbody></table>
  ${(invData || therapyData) ? `<div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Advice &amp; Investigations</div><div class="sec-line"></div></div><div class="two-col">${invData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Investigations Advised:</span> ${[...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}${therapyData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Therapy Advised:</span> ${[...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}</div>` : ""}
  ${item.nextFollowUp ? `<div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Follow-Up</div><div class="sec-line"></div></div><div class="sec-body">Next follow-up: <strong>${item.nextFollowUp}</strong></div>` : ""}
</div>
<div class="footer-bar"></div>
<div class="footer"><div class="sig-box">${stampSrc ? `<img src="${stampSrc}" class="sig-img" alt="Signature"/>` : `<div style="height:64px;"></div>`}<div class="sig-underline"><div class="sig-name">${doctorName}</div>${quals ? `<div class="sig-qual">${quals}</div>` : ""}<div class="sig-qual">${specialty}</div>${regNo ? `<div class="sig-reg">Reg. No.: ${regNo}</div>` : ""}</div></div></div>
<div class="disclaimer"><div class="disc-title">Important Notice &mdash; Not Valid for Medico-Legal Cases (Identity Not Verified)</div><div class="disc-body">Psycho education has been provided regarding the nature of the illness and its outcome. The patient has been counselled on possible side effects of medicines and necessary precautions. Attendants are advised to closely observe the patient at all times and not leave them alone due to the risk of self-harm or aggression. Medicines are prescribed only for the mentioned period or until the next visit, whichever is earlier, and should be kept away from the patient and given under proper supervision. In case of any side effects, deterioration or adverse reactions, the patient should be taken to the nearest hospital immediately. Kindly inform your doctor if pregnant, breastfeeding or having any known illness or allergies. Do not drive or operate heavy machinery.</div></div>
<div class="co-foot"><div class="co-name">Imperfectly Tech Pvt. Ltd.</div><div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div></div>
</div></body></html>`;

  if (Platform.OS === "web") {
    if (mode === "download") {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `prescription-${rxNo}.html`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
    } else if (onHtml) {
      onHtml(html);
    }
  } else {
    const { uri } = await Print.printToFileAsync({ html, base64: false });
    await Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "Prescription", UTI: "com.adobe.pdf" });
  }
}

function ERxTab() {
  const insets = useSafeAreaInsets();
  const [viewingId, setViewingId] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [detailRx, setDetailRx] = useState<RxItem | null>(null);

  const { data: rawRxList = [], isLoading, isError, error, refetch } = useQuery<RxItem[]>({
    queryKey: ["/api/prescriptions"],
  });
  const rxList = rawRxList.filter(item => item.status === "approved");

  const handleView = async (item: RxItem) => {
    if (viewingId) return;
    setViewingId(item.id);
    try {
      if (Platform.OS === "web") {
        await generatePortalPrescriptionPdf(item, "view", (html) => {
          const viewerHtml = html
            .replace('<meta charset="utf-8"/>', '<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/>')
            .replace("</head>", `<style>
html,body{margin:0!important;padding:0!important;background:#525659!important;overflow-x:hidden!important;overflow-y:auto!important;}
.page{width:794px!important;max-width:794px!important;background:#fff!important;box-shadow:0 6px 32px rgba(0,0,0,.5)!important;border-radius:2px!important;}
</style><script>(function(){function fit(){var p=document.querySelector('.page');if(!p)return;var vw=window.innerWidth;var s=Math.min(1,(vw-16)/794);p.style.transform='scale('+s+')';p.style.transformOrigin='top left';p.style.marginLeft=Math.round((vw-794*s)/2)+'px';p.style.marginBottom=Math.round(p.scrollHeight*(s-1))+'px';p.style.marginTop='20px';}window.addEventListener('DOMContentLoaded',fit);window.addEventListener('load',fit);window.addEventListener('resize',fit);})();</script></head>`);
          const blob = new Blob([viewerHtml], { type: "text/html" });
          setPdfPreviewUrl(URL.createObjectURL(blob));
        });
      } else {
        await generatePortalPrescriptionPdf(item, "view");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not open prescription.");
    } finally { setViewingId(null); }
  };

  const handleDownload = async (item: RxItem) => {
    if (downloadingId) return;
    setDownloadingId(item.id);
    try { await generatePortalPrescriptionPdf(item, "download"); }
    catch (e: any) { if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not download prescription."); }
    finally { setDownloadingId(null); }
  };

  const closePdf = () => {
    if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    setPdfPreviewUrl(null);
  };

  if (isLoading) {
    return <View style={erx.center}><ActivityIndicator size="large" color={Colors.primary} /></View>;
  }
  if (isError) {
    return <QueryError error={error} onRetry={refetch} title="Could not load prescriptions" style={erx.center} />;
  }
  if (rxList.length === 0) {
    return (
      <View style={erx.center}>
        <View style={erx.emptyIcon}><Ionicons name="receipt-outline" size={38} color={Colors.primary} /></View>
        <Text style={erx.emptyTitle}>No prescriptions yet</Text>
        <Text style={erx.emptySub}>Approved prescriptions from your expert will appear here.</Text>
      </View>
    );
  }

  return (
    <>
      <ScrollView
        contentContainerStyle={erx.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => refetch()} tintColor={Colors.primary} colors={[Colors.primary]} />}
      >
        {rxList.map((item) => {
          const isApproved = item.status === "approved";
          const isExpired = item.expiryDate ? new Date() > new Date(item.expiryDate) : false;
          const meds: RxMedRow[] = parseRxJson(item.medications) ?? [];
          const medPreview = meds.length > 0
            ? meds.slice(0, 2).map(m => m.name).filter(Boolean).join(", ") + (meds.length > 2 ? ` +${meds.length - 2} more` : "")
            : "No medications listed";

          return (
            <TouchableOpacity
              key={item.id}
              style={erx.card}
              onPress={() => !isApproved ? setDetailRx(item) : undefined}
              activeOpacity={isApproved ? 1 : 0.85}
              testID={`portal-rx-card-${item.id}`}
            >
              {/* Top row */}
              <View style={erx.cardTop}>
                <View style={erx.cardLeft}>
                  <View style={erx.iconWrap}>
                    <Ionicons name="receipt-outline" size={17} color={Colors.primary} />
                  </View>
                  <View>
                    <Text style={erx.cardType}>{item.consultationType || "Prescription"}</Text>
                    <Text style={erx.cardDate}>{format(new Date(item.createdAt), "dd MMM yyyy")}</Text>
                  </View>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {isExpired && (
                    <View style={erx.expiredBadge}>
                      <Text style={erx.expiredBadgeText}>Expired</Text>
                    </View>
                  )}
                  <View style={[erx.badge, isApproved ? erx.badgeApproved : erx.badgeSubmitted]}>
                    <Text style={[erx.badgeText, isApproved ? erx.badgeTextApproved : erx.badgeTextSubmitted]}>
                      {isApproved ? "Approved" : "Submitted"}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Doctor */}
              {item.doctorName ? (
                <View style={erx.doctorRow}>
                  <Ionicons name="person-circle-outline" size={13} color={Colors.textSecondary} />
                  <Text style={erx.doctorText}>{item.doctorName}</Text>
                </View>
              ) : null}

              {/* Chief complaint */}
              {item.chiefComplaint ? <Text style={erx.cc} numberOfLines={1}>C/O: {item.chiefComplaint}</Text> : null}

              {/* Meds preview */}
              <View style={erx.medsRow}>
                <Ionicons name="medkit-outline" size={12} color={Colors.textSecondary} />
                <Text style={erx.medsText} numberOfLines={1}>{medPreview}</Text>
              </View>

              {/* Expiry date */}
              {item.expiryDate ? (
                <View style={erx.expiryRow}>
                  <Ionicons name="time-outline" size={12} color={isExpired ? "#C62828" : Colors.textSecondary} />
                  <Text style={[erx.expiryText, isExpired && { color: "#C62828" }]} numberOfLines={1}>
                    {isExpired ? "Expired" : "Expires"}: {format(new Date(item.expiryDate), "dd MMM yyyy")}
                  </Text>
                </View>
              ) : null}

              {/* Footer */}
              {isApproved ? (
                <View style={erx.footerActions}>
                  <TouchableOpacity
                    style={erx.btnOutline}
                    onPress={() => handleView(item)}
                    disabled={viewingId === item.id}
                    activeOpacity={0.75}
                  >
                    {viewingId === item.id
                      ? <ActivityIndicator size={12} color={Colors.primary} />
                      : <Ionicons name="eye-outline" size={13} color={Colors.primary} />}
                    <Text style={erx.btnOutlineText}>{viewingId === item.id ? "Loading…" : "View"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={erx.btnSolid}
                    onPress={() => handleDownload(item)}
                    disabled={downloadingId === item.id}
                    activeOpacity={0.75}
                  >
                    {downloadingId === item.id
                      ? <ActivityIndicator size={12} color="#fff" />
                      : <Ionicons name="download-outline" size={13} color="#fff" />}
                    <Text style={erx.btnSolidText}>{downloadingId === item.id ? "Saving…" : "Download"}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={erx.footerLink}>
                  <Text style={erx.footerLinkText}>View details</Text>
                  <Ionicons name="chevron-forward" size={13} color={Colors.primary} />
                </View>
              )}
            </TouchableOpacity>
          );
        })}
        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Detail modal for submitted prescriptions */}
      {detailRx ? (
        <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setDetailRx(null)}>
          <View style={[erx.detailContainer, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
            <View style={erx.detailHeader}>
              <TouchableOpacity onPress={() => setDetailRx(null)} activeOpacity={0.7}>
                <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
              <Text style={erx.detailTitle}>Prescription</Text>
              <View style={erx.badgeSubmitted}><Text style={erx.badgeTextSubmitted}>Submitted</Text></View>
            </View>
            <ScrollView contentContainerStyle={erx.detailBody}>
              {[
                { label: "Date", value: format(new Date(detailRx.createdAt), "dd MMM yyyy, hh:mm a") },
                { label: "Type", value: detailRx.consultationType },
                { label: "Doctor", value: detailRx.doctorName },
                { label: "Specialty", value: detailRx.doctorExpertType },
              ].filter(r => r.value).map(r => (
                <View key={r.label} style={erx.detailRow}>
                  <Text style={erx.detailLabel}>{r.label}</Text>
                  <Text style={erx.detailValue}>{r.value}</Text>
                </View>
              ))}
              {detailRx.expiryDate ? (() => {
                const expired = new Date() > new Date(detailRx.expiryDate!);
                return (
                  <View style={erx.detailRow}>
                    <Text style={erx.detailLabel}>Expires</Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                      <Text style={[erx.detailValue, expired && { color: "#C62828" }]}>
                        {format(new Date(detailRx.expiryDate!), "dd MMM yyyy")}
                      </Text>
                      {expired && (
                        <View style={erx.expiredBadge}>
                          <Text style={erx.expiredBadgeText}>Expired</Text>
                        </View>
                      )}
                    </View>
                  </View>
                );
              })() : null}
              {detailRx.chiefComplaint ? <View style={erx.detailSection}><Text style={erx.detailSectionTitle}>Chief Complaint</Text><Text style={erx.detailSectionBody}>{detailRx.chiefComplaint}</Text></View> : null}
              {detailRx.provisionalDiagnosis ? <View style={erx.detailSection}><Text style={erx.detailSectionTitle}>Provisional Diagnosis</Text><Text style={erx.detailSectionBody}>{detailRx.provisionalDiagnosis}</Text></View> : null}
              {(parseRxJson(detailRx.medications) ?? []).length > 0 ? (
                <View style={erx.detailSection}>
                  <Text style={erx.detailSectionTitle}>Medications</Text>
                  {(parseRxJson(detailRx.medications) as RxMedRow[]).map((m, i) => (
                    <View key={i} style={[erx.medRow, i > 0 && erx.medRowBorder]}>
                      <Text style={erx.medName}>{i + 1}. {m.name}</Text>
                      <Text style={erx.medDetail}>{[m.strength, m.dose, m.frequency, m.duration].filter(Boolean).join(" · ")}</Text>
                      {m.instructions ? <Text style={erx.medInstr}>{m.instructions}</Text> : null}
                    </View>
                  ))}
                </View>
              ) : null}
              {detailRx.nextFollowUp ? <View style={erx.detailSection}><Text style={erx.detailSectionTitle}>Next Follow-Up</Text><Text style={erx.detailSectionBody}>{detailRx.nextFollowUp}</Text></View> : null}
              <View style={{ height: 40 }} />
            </ScrollView>
          </View>
        </Modal>
      ) : null}

      {/* PDF preview modal (web) */}
      <Modal visible={!!pdfPreviewUrl} animationType="slide" transparent={false} onRequestClose={closePdf} statusBarTranslucent>
        <View style={erx.pdfContainer}>
          <View style={[erx.pdfHeader, { paddingTop: Platform.OS === "web" ? 67 : insets.top + 14 }]}>
            <Text style={erx.pdfTitle}>Prescription Preview</Text>
            <TouchableOpacity style={erx.pdfClose} onPress={closePdf} activeOpacity={0.75}>
              <Ionicons name="close" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
          {pdfPreviewUrl && Platform.OS === "web" ? (
            // @ts-ignore
            <iframe src={pdfPreviewUrl} style={{ flex: 1, border: "none", width: "100%", height: "100%" }} title="Prescription Preview" />
          ) : null}
        </View>
      </Modal>
    </>
  );
}

const erx = StyleSheet.create({
  center:        { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  scroll:        { padding: 16, paddingBottom: 40 },
  emptyIcon:     { width: 72, height: 72, borderRadius: 22, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 14 },
  emptyTitle:    { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 6, textAlign: "center" },
  emptySub:      { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 19 },
  retryBtn:      { marginTop: 16, backgroundColor: Colors.primary, borderRadius: 12, paddingHorizontal: 22, paddingVertical: 11 },
  retryText:     { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  card:          { backgroundColor: "#fff", borderRadius: 18, padding: 15, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 8, elevation: 2, gap: 7, borderWidth: 1.5, borderColor: Colors.primary + "20" },
  cardTop:       { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardLeft:      { flexDirection: "row", alignItems: "center", gap: 10 },
  iconWrap:      { width: 36, height: 36, borderRadius: 11, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  cardType:      { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  cardDate:      { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 1 },
  badge:         { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 20, borderWidth: 1 },
  badgeApproved: { backgroundColor: "#FFF0E6", borderColor: Colors.primary + "70" },
  badgeSubmitted:{ backgroundColor: "#E8F5E9", borderColor: "#A5D6A7" },
  badgeText:     { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  badgeTextApproved:  { color: Colors.primary },
  badgeTextSubmitted: { color: "#2E7D32" },
  doctorRow:     { flexDirection: "row", alignItems: "center", gap: 5 },
  doctorText:    { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  cc:            { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  medsRow:       { flexDirection: "row", alignItems: "center", gap: 6 },
  medsText:      { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  expiryRow:     { flexDirection: "row", alignItems: "center", gap: 6 },
  expiryText:    { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  expiredBadge:  { backgroundColor: "#FFEBEE", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20, borderWidth: 1, borderColor: "#FFCDD2" },
  expiredBadgeText: { fontSize: 10, fontFamily: "Inter_600SemiBold", color: "#C62828" },
  footerActions: { flexDirection: "row", gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F0EBE8", marginTop: 3 },
  btnOutline:    { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 9, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primary + "10" },
  btnOutlineText:{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  btnSolid:      { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 9, borderRadius: 10, backgroundColor: Colors.primary },
  btnSolidText:  { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  footerLink:    { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 3, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#F0EBE8", marginTop: 3 },
  footerLinkText:{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  detailContainer: { flex: 1, backgroundColor: "#FBF7F4" },
  detailHeader:  { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 14, backgroundColor: "#FBF7F4", borderBottomWidth: 1, borderBottomColor: "#EDE8E4" },
  detailTitle:   { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  detailBody:    { padding: 20, gap: 12 },
  detailRow:     { flexDirection: "row", gap: 8, paddingVertical: 3 },
  detailLabel:   { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, width: 78 },
  detailValue:   { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, flex: 1, lineHeight: 18 },
  detailSection: { backgroundColor: "#fff", borderRadius: 14, padding: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 1, gap: 6 },
  detailSectionTitle: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.primary, textTransform: "uppercase", letterSpacing: 0.5 },
  detailSectionBody:  { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 19 },
  medRow:        { paddingVertical: 7, gap: 2 },
  medRowBorder:  { borderTopWidth: 1, borderTopColor: "#F2EEE9" },
  medName:       { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  medDetail:     { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 17 },
  medInstr:      { fontSize: 11, fontFamily: "Inter_400Regular", color: "#aaa", lineHeight: 16, fontStyle: "italic" },
  pdfContainer:  { flex: 1, backgroundColor: "#fff" },
  pdfHeader:     { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.primary, paddingHorizontal: 16, paddingBottom: 14 },
  pdfTitle:      { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  pdfClose:      { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
});

// ── Shared helpers ────────────────────────────────────────────────────────────
function TabEmptyState({ icon, title, sub }: { icon: any; title: string; sub: string }) {
  return (
    <View style={ph.wrap}>
      <View style={ph.iconCircle}><Ionicons name={icon} size={32} color={Colors.primary} /></View>
      <Text style={ph.title}>{title}</Text>
      <Text style={ph.sub}>{sub}</Text>
    </View>
  );
}

function TabLoadError({ onRetry, error }: { onRetry: () => void; error?: unknown }) {
  return <QueryError error={error} onRetry={onRetry} style={ph.wrap} />;
}

const ph = StyleSheet.create({
  wrap:      { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60, paddingHorizontal: 32 },
  iconCircle:{ width: 72, height: 72, borderRadius: 36, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginBottom: 18 },
  title:     { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8, textAlign: "center" },
  sub:       { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 20 },
  retryBtn:  { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 18, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  retryText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
});

// ── Shared read-only info card ─────────────────────────────────────────────
function InfoCard({ icon, label, value }: { icon: any; label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={ic.card}>
      <View style={ic.hdr}>
        <View style={ic.iconWrap}><Ionicons name={icon} size={15} color={Colors.primary} /></View>
        <Text style={ic.label}>{label}</Text>
      </View>
      <Text style={ic.body}>{value}</Text>
    </View>
  );
}
const ic = StyleSheet.create({
  card:    { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  hdr:     { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  iconWrap:{ width: 28, height: 28, borderRadius: 14, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center" },
  label:   { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.8 },
  body:    { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 21 },
});

// ── MH History tab ────────────────────────────────────────────────────────────
function MHHistoryTab() {
  const { data: profile, isLoading, isError, error, refetch } = useQuery<any>({
    queryKey: ["/api/patient/profile"],
    refetchInterval: 20_000,
  });

  if (isLoading) return <View style={ph.wrap}><ActivityIndicator color={Colors.primary} /></View>;
  if (isError) return <TabLoadError onRetry={refetch} error={error} />;
  if (!profile) return <TabEmptyState icon="document-text-outline" title="No history yet" sub="Your doctor hasn't added mental health history yet." />;

  const hasAny = profile.chiefComplaint || profile.historyOfIllness || profile.treatmentPlan || profile.currentDiagnosis
    || profile.previousHospitalizations || profile.traumaHistory || profile.sleepPatterns
    || profile.appetiteChanges || profile.substanceAbuseHistory || profile.copingMechanisms
    || profile.supportSystem || profile.currentStressors || profile.treatmentGoals
    || profile.suicidalIdeation || profile.selfHarmHistory;
  if (!hasAny) return <TabEmptyState icon="document-text-outline" title="No history yet" sub="Your doctor hasn't added mental health history yet." />;

  return (
    <ScrollView
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} tintColor={Colors.primary} colors={[Colors.primary]} />}
    >
      <InfoCard icon="document-text-outline" label="Chief Complaint"              value={profile.chiefComplaint} />
      <InfoCard icon="time-outline"          label="Previous Diagnoses"            value={profile.historyOfIllness} />
      <InfoCard icon="medkit-outline"        label="Previous Therapy"              value={profile.treatmentPlan} />
      <InfoCard icon="pulse-outline"         label="Current Diagnosis"             value={profile.currentDiagnosis} />
      <InfoCard icon="business-outline"      label="Previous Hospitalizations"     value={profile.previousHospitalizations} />
      <InfoCard icon="shield-outline"        label="Trauma History"                value={profile.traumaHistory} />
      <InfoCard icon="moon-outline"          label="Sleep Patterns"                value={profile.sleepPatterns} />
      <InfoCard icon="restaurant-outline"    label="Appetite Changes"              value={profile.appetiteChanges} />
      <InfoCard icon="leaf-outline"          label="Substance Abuse History"       value={profile.substanceAbuseHistory} />
      <InfoCard icon="flash-outline"         label="Coping Mechanisms"             value={profile.copingMechanisms} />
      <InfoCard icon="people-outline"        label="Support System"                value={profile.supportSystem} />
      <InfoCard icon="alert-outline"         label="Current Stressors"             value={profile.currentStressors} />
      <InfoCard icon="trophy-outline"        label="Treatment Goals"               value={profile.treatmentGoals} />
      <InfoCard icon="warning-outline"       label="Suicidal Ideation"             value={profile.suicidalIdeation} />
      <InfoCard icon="bandage-outline"       label="Self-Harm History"             value={profile.selfHarmHistory} />
    </ScrollView>
  );
}

// ── Medical History tab ────────────────────────────────────────────────────────
function MedicalHistoryTab() {
  const { data: profile, isLoading, isError, error, refetch } = useQuery<any>({
    queryKey: ["/api/patient/profile"],
    refetchInterval: 20_000,
  });

  if (isLoading) return <View style={ph.wrap}><ActivityIndicator color={Colors.primary} /></View>;
  if (isError) return <TabLoadError onRetry={refetch} error={error} />;
  if (!profile) return <TabEmptyState icon="clipboard-outline" title="No records yet" sub="Your doctor hasn't added medical history yet." />;

  const hasAny = profile.pastPsychiatricHistory || profile.medicalConditions || profile.allergies
    || profile.currentMedications || profile.familyHistory || profile.substanceUseHistory;
  if (!hasAny) return <TabEmptyState icon="clipboard-outline" title="No records yet" sub="Your doctor hasn't added medical history yet." />;

  return (
    <ScrollView
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} tintColor={Colors.primary} colors={[Colors.primary]} />}
    >
      <InfoCard icon="clipboard-outline" label="Past Psychiatric History" value={profile.pastPsychiatricHistory} />
      <InfoCard icon="fitness-outline" label="Medical Conditions" value={profile.medicalConditions} />
      <InfoCard icon="alert-circle-outline" label="Allergies" value={profile.allergies} />
      <InfoCard icon="medkit-outline" label="Current Medications" value={profile.currentMedications} />
      <InfoCard icon="people-outline" label="Family History" value={profile.familyHistory} />
      <InfoCard icon="leaf-outline" label="Substance Use History" value={profile.substanceUseHistory} />
    </ScrollView>
  );
}

// ── Assessment (Case Reports) tab ─────────────────────────────────────────────
async function buildCaseReportHtml(r: any): Promise<string> {
  const safe = (v: any) => !v ? "" : String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");

  const doctorName = r.doctorName || "—";
  const quals = Array.isArray(r.doctorQualifications) ? (r.doctorQualifications as string[]).join(", ") : "";
  const specialty = r.doctorExpertType || "Consultant";
  const regNo = r.doctorRegistrationNumber || "";

  // ── Load logo as base64 ──
  let logoSrc = "";
  try {
    const logoAsset = Asset.fromModule(require("../../assets/imperfectly-logo.jpg"));
    await logoAsset.downloadAsync();
    if (Platform.OS === "web") {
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
  } catch { /* use text fallback */ }

  // ── Load stamp as base64 ──
  let stampSrc = "";
  if (r.doctorStampUrl) {
    try {
      const stampUrl = r.doctorStampUrl.startsWith("http")
        ? r.doctorStampUrl
        : new URL(r.doctorStampUrl, getApiUrl()).toString();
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
    } catch { /* omit stamp */ }
  }

  const crDate = new Date(r.createdAt);
  const crDateStr = format(crDate, "dd MMMM yyyy");
  const crTimeStr = format(crDate, "hh:mm a");
  const crYear = crDate.getFullYear();
  const crNo = `CR-${crYear}-${String(r.id).padStart(4, "0")}`;

  const patientName = r.patientName || "";
  const patientAge = r.patientAge ? `${r.patientAge} yrs` : "—";
  const patientGender = r.patientGender || "—";

  const sec = (title: string, body: string) =>
    body.trim()
      ? `<div class="sec-hdr"><div class="sec-title">${title}</div><div class="sec-line"></div></div><div class="sec-body">${body}</div>`
      : "";

  const renderClinicalImpression = (raw: string | null | undefined): string => {
    if (!raw) return "";
    try {
      const ci = JSON.parse(raw);
      const lines: string[] = [];
      if (ci.ciSeverity || ci.ciDuration || ci.ciFunctioningArea)
        lines.push(`The patient presents with <strong>${safe(ci.ciSeverity)}</strong> severity of symptoms`
          + (ci.ciDuration ? `, <strong>${safe(ci.ciDuration)}</strong> in duration` : "")
          + (ci.ciFunctioningArea ? `. Primary area of functioning affected: <strong>${safe(ci.ciFunctioningArea)}</strong>` : "") + ".");
      if (ci.ciDiagnosis) lines.push(`Clinical impression: <strong>${safe(ci.ciDiagnosis)}</strong>.`);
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
      return rows.length ? rows.join("<br/>") : safe(raw);
    } catch { return safe(raw); }
  };

  const renderAssessmentScores = (raw: string | null | undefined): string => {
    if (!raw) return "";
    try {
      const scores = JSON.parse(raw);
      if (typeof scores !== "object" || Array.isArray(scores)) return safe(raw);
      return Object.entries(scores)
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => `<span class="sec-lbl">${safe(k)}:</span> ${safe(String(v))}`)
        .join("<br/>");
    } catch { return safe(raw); }
  };

  const renderRecommendations = (raw: string | null | undefined): Array<{title:string;body:string}> => {
    if (!raw) return [];
    try {
      const pp = JSON.parse(raw);
      const items: Array<{title:string;body:string}> = [];
      if (pp.include === "Yes") {
        const sessions = pp.sessionPlan ? safe(pp.sessionPlan) : "10–12 Sessions";
        items.push({ title: "Psychotherapy Plan", body: `Based on the clinical interview and initial screening, the client appears to be experiencing concerns that are currently affecting their emotional well-being and day-to-day functioning. It is recommended that the client begin regular psychotherapy. An initial plan of <strong>${sessions}</strong> (approximately one session every 5–7 days) is suggested.` });
      }
      if (pp.furtherEvaluation === "Yes")
        items.push({ title: "Further Evaluation", body: "Based on the current screening, a more detailed psychological assessment may be helpful to better understand the client's concerns and guide intervention more specifically." });
      if (pp.psychiatricConsult === "Yes") {
        const consult = pp.psychiatricOption ? safe(pp.psychiatricOption) : "is recommended";
        items.push({ title: "Psychiatric Consultation", body: `A psychiatric consultation ${consult} to assess the need for medication as part of the overall treatment plan. This is advised given the current severity and impact of symptoms on functioning.` });
      }
      if (pp.familyInvolvement === "Yes")
        items.push({ title: "Family Involvement", body: "Where appropriate, involving family members or significant others in the process may be helpful in providing additional support and improving understanding of the client's needs." });
      if (pp.riskSupport === "Yes")
        items.push({ title: "Risk &amp; Support", body: "If at any point the client experiences a significant increase in distress, troubling thoughts, or difficulty coping, it is important to seek immediate professional support or reach out to a trusted support system." });
      if (pp.progressReview === "Yes")
        items.push({ title: "Progress Review", body: "Progress should be reviewed periodically, and the plan can be adjusted to ensure that the support remains relevant and helpful to the client's needs." });
      return items;
    } catch { return []; }
  };

  const rfItems = renderRecommendations(r.psychotherapyPlan);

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
    <div class="rf-disclaimer">These recommendations are based on a brief screening and may be refined as more information emerges during the course of therapy.</div>
  </div>
  ${sigFooter}
</div>`
    : "";

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<style>
*{margin:0;padding:0;box-sizing:border-box;
  -webkit-print-color-adjust:exact !important;
  print-color-adjust:exact !important;
  color-adjust:exact !important;}
html,body{margin:0 !important;padding:0 !important;background:#525659 !important;
  overflow-x:hidden !important;overflow-y:auto !important;
  -webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}
body{font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;font-size:10px;color:#1a1a1a;}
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
@media print{
  html,body{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;background:#fff !important;}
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
#doc-wrap{width:794px;transform-origin:top left;}
.page-wrap{width:794px;background:#fff;box-shadow:0 6px 32px rgba(0,0,0,.45);border-radius:2px;}
.rf-page{page-break-before:always;width:794px;margin:24px 0 0;background:#fff;box-shadow:0 6px 32px rgba(0,0,0,.45);border-radius:2px;}
.rf-body{padding:20px 36px 4px;}
.rf-sec-bar{display:flex;align-items:center;gap:10px;margin:0 0 22px;padding-bottom:10px;border-bottom:1px solid #eee !important;}
.rf-sec-accent{width:4px;height:20px;background-color:#FF6B22 !important;border-radius:2px;flex-shrink:0;}
.rf-sec-title{font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#1a1a1a !important;}
.rf-list{display:flex;flex-direction:column;gap:18px;}
.rf-item{display:flex;gap:10px;align-items:flex-start;}
.rf-item-num{font-size:10.5px;font-weight:700;color:#1a1a1a;min-width:16px;padding-top:1px;flex-shrink:0;}
.rf-item-title{font-size:10.5px;font-weight:700;color:#1a1a1a;margin-bottom:5px;}
.rf-item-body{font-size:10px;line-height:1.75;color:#444;}
.rf-disclaimer{margin-top:28px;font-size:9px;font-style:italic;color:#888;line-height:1.65;border-top:1px solid #ddd !important;padding-top:12px;}
</style></head><body>

<div id="doc-wrap">
<div class="page-wrap">
<div class="top-bar"></div>
<table class="pt">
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
                <div class="pr"><span class="pk">Patient Name</span><span class="pv">${safe(patientName)}</span></div>
                <div class="pr"><span class="pk">Age</span><span class="pv">${patientAge}</span></div>
                <div class="pr"><span class="pk">Gender</span><span class="pv">${patientGender}</span></div>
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
  <tfoot><tr><td></td></tr></tfoot>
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
        <div class="disc-title">Confidential Clinical Document</div>
        <div class="disc-body">This case report is a confidential clinical document prepared by the treating clinician. It is intended solely for use by authorised healthcare professionals and the patient. Unauthorised disclosure, copying, or distribution is strictly prohibited. This document does not constitute a medico-legal certificate and has not been prepared for use in legal proceedings. The information herein reflects the clinical assessment at the time of consultation and may be subject to revision.</div>
      </div>
      <div class="co-foot">
        <div class="co-name">Imperfectly Tech Pvt. Ltd.</div>
        <div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div>
      </div>
    </td></tr>
  </tbody>
</table>
</div>

${rfPageHtml}
</div>

<script>(function(){function fit(){var w=document.getElementById('doc-wrap');if(!w)return;var vw=window.innerWidth;var s=Math.min(1,(vw-16)/794);w.style.transform='scale('+s+')';w.style.transformOrigin='top left';w.style.marginLeft=Math.round((vw-794*s)/2)+'px';w.style.marginBottom=Math.round(w.offsetHeight*(s-1))+'px';document.body.style.paddingBottom='20px';}window.addEventListener('DOMContentLoaded',fit);window.addEventListener('load',fit);window.addEventListener('resize',fit);})();</script>
</body></html>`;
}

function AssessmentTab() {
  const insets = useSafeAreaInsets();
  const [viewingId, setViewingId] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);

  const { data: reports = [], isLoading, isError, error, refetch } = useQuery<any[]>({
    queryKey: ["/api/patient/case-reports"],
    refetchInterval: 20_000,
  });

  const closePdfPreview = () => {
    if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    setPdfPreviewUrl(null);
  };

  const handleView = async (r: any) => {
    if (viewingId) return;
    setViewingId(r.id);
    try {
      const html = await buildCaseReportHtml(r);
      if (Platform.OS === "web") {
        const blob = new Blob([html], { type: "text/html" });
        setPdfPreviewUrl(URL.createObjectURL(blob));
      } else {
        const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: "application/pdf" });
        else Alert.alert("Saved", "Report saved to device.");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not open report.");
    } finally {
      setViewingId(null);
    }
  };

  const handleDownload = async (r: any) => {
    if (downloadingId) return;
    setDownloadingId(r.id);
    try {
      const html = await buildCaseReportHtml(r);
      if (Platform.OS === "web") {
        const blob = new Blob([html], { type: "text/html" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = `case-report-${r.reportDate || r.id}.html`;
        a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      } else {
        const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "Save Report" });
        else Alert.alert("Saved", "Report saved to device.");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not download report.");
    } finally {
      setDownloadingId(null);
    }
  };

  if (isLoading) return <View style={ph.wrap}><ActivityIndicator color={Colors.primary} /></View>;
  if (isError) return <TabLoadError onRetry={refetch} error={error} />;
  if (reports.length === 0) {
    return <TabEmptyState icon="document-outline" title="No approved reports" sub="Your assessment reports will appear here once your doctor approves them." />;
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} tintColor={Colors.primary} colors={[Colors.primary]} />}
      >
        {reports.map((r: any) => (
          <View key={r.id} style={ca.card}>
            {/* Card header */}
            <View style={ca.cardTop}>
              <View style={ca.iconWrap}>
                <Ionicons name="document-text-outline" size={17} color={Colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={ca.cardTitle} numberOfLines={1}>
                  {r.title && r.title !== r.reportDate ? r.title : "Case Report"}
                </Text>
                <Text style={ca.cardSub}>{r.reportDate}{r.doctorName ? ` · ${r.doctorName}` : ""}</Text>
              </View>
              <View style={ca.badgeApproved}>
                <Ionicons name="checkmark-circle" size={11} color="#1c7c47" />
                <Text style={ca.badgeApprovedText}>Approved</Text>
              </View>
            </View>

            {/* Button row */}
            <View style={ca.btnRow}>
              <TouchableOpacity
                style={[ca.btn, ca.btnOutline]}
                onPress={() => handleView(r)}
                activeOpacity={0.75}
                disabled={viewingId === r.id}
              >
                {viewingId === r.id
                  ? <ActivityIndicator size={13} color={Colors.primary} />
                  : <Ionicons name="eye-outline" size={14} color={Colors.primary} />}
                <Text style={[ca.btnText, { color: Colors.primary }]}>
                  {viewingId === r.id ? "Opening…" : "View Report"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[ca.btn, ca.btnFilled]}
                onPress={() => handleDownload(r)}
                activeOpacity={0.75}
                disabled={downloadingId === r.id}
              >
                {downloadingId === r.id
                  ? <ActivityIndicator size={13} color="#fff" />
                  : <Ionicons name="download-outline" size={14} color="#fff" />}
                <Text style={[ca.btnText, { color: "#fff" }]}>
                  {downloadingId === r.id ? "Saving…" : "Download"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* PDF Preview Modal (web only) */}
      <Modal visible={!!pdfPreviewUrl} animationType="slide" transparent={false} onRequestClose={closePdfPreview} statusBarTranslucent>
        <View style={ca.pdfContainer}>
          <View style={[ca.pdfHeader, { paddingTop: Platform.OS === "web" ? 67 : insets.top + 14 }]}>
            <Text style={ca.pdfTitle}>Assessment Report</Text>
            <TouchableOpacity style={ca.pdfClose} onPress={closePdfPreview} activeOpacity={0.75}>
              <Ionicons name="close" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
          {pdfPreviewUrl && Platform.OS === "web"
            // @ts-ignore
            ? <iframe src={pdfPreviewUrl} style={{ flex: 1, border: "none", width: "100%", height: "100%" }} title="Report Preview" />
            : null}
        </View>
      </Modal>
    </View>
  );
}
const ca = StyleSheet.create({
  card:             { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2, borderWidth: 1, borderColor: "#f0f0f0" },
  cardTop:          { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 14 },
  iconWrap:         { width: 38, height: 38, borderRadius: 12, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginTop: 2 },
  cardTitle:        { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 3 },
  cardSub:          { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  badgeApproved:    { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#edfaf3", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: "#34c47c40" },
  badgeApprovedText:{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#1c7c47" },
  btnRow:           { flexDirection: "row", gap: 10, borderTopWidth: 1, borderTopColor: "#f5f5f5", paddingTop: 14 },
  btn:              { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 10 },
  btnOutline:       { borderWidth: 1.5, borderColor: Colors.primary + "60", backgroundColor: Colors.primary + "08" },
  btnFilled:        { backgroundColor: Colors.primary },
  btnText:          { fontSize: 13, fontFamily: "Inter_600SemiBold" },
  pdfContainer:     { flex: 1, backgroundColor: "#1a1a1a" },
  pdfHeader:        { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 14, backgroundColor: "#1a1a1a" },
  pdfTitle:         { fontSize: 17, fontFamily: "Inter_700Bold", color: "#fff" },
  pdfClose:         { width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center" },
});

// ── Main component ───────────────────────────────────────────────────────────
type PatientDocItem = {
  id: number;
  title: string;
  fileName: string;
  fileType: string;
  createdAt: string;
};

type SharedWorksheetItem = {
  id: number;
  title: string;
  description: string;
  fileName: string;
  fileType: string;
  sharedAt: string;
  expertName: string;
};

// ── HomeworkTab (patient portal) ─────────────────────────────────────────────
function HomeworkTab({ user }: { user: any }) {
  const [submitting, setSubmitting] = useState<any | null>(null);
  const [response, setResponse] = useState("");
  const [pickedFile, setPickedFile] = useState<{ name: string; type: string; uri: string; base64?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [expandedSubsHwId, setExpandedSubsHwId] = useState<number | null>(null);
  const [loadedSubs, setLoadedSubs] = useState<Record<number, any[]>>({});
  const [loadingSubs, setLoadingSubs] = useState<number | null>(null);

  const { data: homework = [], isLoading, refetch } = useQuery<any[]>({
    queryKey: ["/api/homework"],
    queryFn: async () => {
      const token = await AsyncStorage.getItem("userToken");
      const res = await fetch(new URL("/api/homework", getApiUrl()).toString(), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Failed to load homework");
      return res.json();
    },
    enabled: !!user?.id,
  });

  async function pickAttachment() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/png", "image/jpeg", "image/jpg"],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      let base64: string | undefined;
      if (Platform.OS !== "web") {
        base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
      }
      setPickedFile({ name: asset.name, type: asset.mimeType ?? "application/octet-stream", uri: asset.uri, base64 });
    } catch {
      Alert.alert("Error", "Could not pick file.");
    }
  }

  async function toggleSubs(hwId: number) {
    if (expandedSubsHwId === hwId) { setExpandedSubsHwId(null); return; }
    setExpandedSubsHwId(hwId);
    if (loadedSubs[hwId] !== undefined) return;
    setLoadingSubs(hwId);
    try {
      const token = await AsyncStorage.getItem("userToken");
      const res = await fetch(new URL(`/api/homework/${hwId}/submissions`, getApiUrl()).toString(), {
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

  async function submitResponse() {
    if (!submitting) return;
    if (!response.trim()) { Alert.alert("Missing", "Please write a response before submitting."); return; }
    setSaving(true);
    try {
      const token = await AsyncStorage.getItem("userToken");
      const fd = new FormData();
      fd.append("response", response.trim());
      if (pickedFile) {
        if (Platform.OS === "web") {
          const fetchResp = await fetch(pickedFile.uri);
          const blob = await fetchResp.blob();
          fd.append("file", blob, pickedFile.name);
        } else {
          type RNFile = { uri: string; name: string; type: string };
          const rnFile: RNFile = { uri: pickedFile.uri, name: pickedFile.name, type: pickedFile.type };
          fd.append("file", rnFile as unknown as Blob);
        }
      }
      const isMulti = !!submitting.allowMultipleSubmissions;
      const endpoint = isMulti ? `/api/homework/${submitting.id}/submissions` : `/api/homework/${submitting.id}/submit`;
      const method = isMulti ? "POST" : "PATCH";
      const res = await fetch(new URL(endpoint, getApiUrl()).toString(), {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      if (!res.ok) throw new Error("Submission failed");
      const submittingId = submitting.id;
      setSubmitting(null);
      setResponse("");
      setPickedFile(null);
      queryClient.invalidateQueries({ queryKey: ["/api/homework"] });
      if (isMulti) {
        setLoadedSubs(prev => { const u = { ...prev }; delete u[submittingId]; return u; });
        setExpandedSubsHwId(submittingId);
      }
    } catch (e: any) {
      Alert.alert("Error", e.message ?? "Could not submit response.");
    } finally {
      setSaving(false);
    }
  }

  const HW_STATUS: Record<string, { bg: string; text: string }> = {
    pending:   { bg: "#FFF3CD", text: "#856404" },
    submitted: { bg: "#D1ECF1", text: "#0C5460" },
    reviewed:  { bg: "#D4EDDA", text: "#155724" },
  };

  if (isLoading) {
    return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={Colors.primary} /></View>;
  }

  if (homework.length === 0) {
    return <TabEmptyState icon="home-outline" title="No homework yet" sub="Homework assigned by your doctor will appear here." />;
  }

  return (
    <>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
        {homework.map((hw: any) => {
          const sc = HW_STATUS[hw.status] ?? HW_STATUS.pending;
          return (
            <View key={hw.id} style={hwPortalS.card}>
              <View style={hwPortalS.cardTop}>
                <View style={[hwPortalS.typeIcon, { backgroundColor: hw.type === "activity" ? Colors.primary + "15" : "#F59E0B20" }]}>
                  <Ionicons
                    name={hw.type === "activity" ? "flash-outline" : "layers-outline"}
                    size={18}
                    color={hw.type === "activity" ? Colors.primary : "#F59E0B"}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={hwPortalS.cardTitle} numberOfLines={1}>
                    {hw.title || (hw.type === "worksheet" ? "Worksheet" : "Activity")}
                  </Text>
                  <Text style={hwPortalS.cardMeta}>
                    {hw.type === "activity" ? "Activity" : "Worksheet"}
                    {hw.frequency ? ` · ${hw.frequency}` : ""}
                    {hw.createdAt ? ` · ${format(parseISO(hw.createdAt), "d MMM")}` : ""}
                  </Text>
                </View>
                <View style={{ backgroundColor: sc.bg, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20 }}>
                  <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: sc.text, textTransform: "capitalize" }}>
                    {hw.status}
                  </Text>
                </View>
              </View>

              {!!hw.description && (
                <Text style={hwPortalS.cardDesc} numberOfLines={3}>{hw.description}</Text>
              )}

              {!hw.allowMultipleSubmissions && (hw.status === "submitted" || hw.status === "reviewed") && (
                <>
                  {!!hw.submittedAt && (
                    <Text style={hwPortalS.submittedAt}>
                      Submitted {format(parseISO(hw.submittedAt), "d MMM yyyy, h:mm a")}
                    </Text>
                  )}
                  {!!hw.patientResponse && (
                    <View style={hwPortalS.responseBox}>
                      <Text style={hwPortalS.responseLabel}>Your Response</Text>
                      <Text style={hwPortalS.responseText}>{hw.patientResponse}</Text>
                    </View>
                  )}
                </>
              )}

              {hw.status === "reviewed" && !hw.allowMultipleSubmissions && (
                <View style={hwPortalS.reviewedBadge}>
                  <Ionicons name="checkmark-circle" size={14} color="#155724" />
                  <Text style={hwPortalS.reviewedText}>Reviewed by your doctor</Text>
                </View>
              )}

              {(hw.status === "pending" && !hw.allowMultipleSubmissions) && (
                <TouchableOpacity
                  style={hwPortalS.submitBtn}
                  onPress={() => { setSubmitting(hw); setResponse(""); setPickedFile(null); }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="send-outline" size={14} color={Colors.primary} />
                  <Text style={hwPortalS.submitBtnText}>Submit Response</Text>
                </TouchableOpacity>
              )}

              {!!hw.allowMultipleSubmissions && (
                <>
                  <View style={hwPortalS.multiActionRow}>
                    <TouchableOpacity
                      style={hwPortalS.addHWBtn}
                      onPress={() => { setSubmitting(hw); setResponse(""); setPickedFile(null); }}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="add-circle-outline" size={16} color="#fff" />
                      <Text style={hwPortalS.addHWBtnText}>Add Home Work</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={hwPortalS.viewReportsBtn}
                      onPress={() => toggleSubs(hw.id)}
                      activeOpacity={0.8}
                    >
                      {loadingSubs === hw.id
                        ? <ActivityIndicator size="small" color={Colors.primary} />
                        : <>
                            <Ionicons name="time-outline" size={15} color={Colors.primary} />
                            <Text style={hwPortalS.viewReportsBtnText}>My Reports</Text>
                            {loadedSubs[hw.id]?.length
                              ? <View style={hwPortalS.reportCountBadge}><Text style={hwPortalS.reportCountText}>{loadedSubs[hw.id].length}</Text></View>
                              : null
                            }
                            <Ionicons name={expandedSubsHwId === hw.id ? "chevron-up" : "chevron-down"} size={13} color={Colors.primary} />
                          </>
                      }
                    </TouchableOpacity>
                  </View>

                  {expandedSubsHwId === hw.id && (
                    <View style={hwPortalS.subsList}>
                      {!loadedSubs[hw.id] && loadingSubs !== hw.id && (
                        <ActivityIndicator size="small" color={Colors.primary} style={{ marginVertical: 12 }} />
                      )}
                      {loadedSubs[hw.id]?.length === 0 && (
                        <View style={hwPortalS.subsEmpty}>
                          <Ionicons name="document-text-outline" size={28} color={Colors.textLight} />
                          <Text style={hwPortalS.subsEmptyText}>No submissions yet</Text>
                        </View>
                      )}
                      {(loadedSubs[hw.id] ?? []).map((sub: any, idx: number) => (
                        <View key={sub.id} style={hwPortalS.subItem}>
                          <View style={hwPortalS.subItemTop}>
                            <View style={hwPortalS.subItemBadge}>
                              <Text style={hwPortalS.subItemBadgeText}>#{(loadedSubs[hw.id]?.length ?? 0) - idx}</Text>
                            </View>
                            <View style={hwPortalS.subItemDateRow}>
                              <Ionicons name="calendar-outline" size={11} color={Colors.textLight} />
                              <Text style={hwPortalS.subItemDate}>
                                {format(parseISO(sub.submittedAt), "d MMM yyyy, h:mm a")}
                              </Text>
                            </View>
                          </View>
                          <Text style={hwPortalS.subItemText}>{sub.response}</Text>
                          {!!sub.fileUrl && (
                            <TouchableOpacity
                              style={hwPortalS.subItemFile}
                              onPress={() => Linking.openURL(new URL(sub.fileUrl, getApiUrl()).toString())}
                              activeOpacity={0.8}
                            >
                              <Ionicons name="document-attach-outline" size={13} color={Colors.primary} />
                              <Text style={hwPortalS.subItemFileText}>View Attachment</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      ))}
                    </View>
                  )}
                </>
              )}
            </View>
          );
        })}
      </ScrollView>

      <Modal visible={!!submitting} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { setSubmitting(null); setPickedFile(null); }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={{ flex: 1, backgroundColor: "#fff", paddingTop: Platform.OS === "web" ? 60 : 0 }}>
            <View style={hwPortalS.modalHeader}>
              <TouchableOpacity onPress={() => setSubmitting(null)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={24} color="#1a1a1a" />
              </TouchableOpacity>
              <Text style={hwPortalS.modalTitle}>Submit Response</Text>
              <View style={{ width: 24 }} />
            </View>
            <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
              {!!submitting?.title && (
                <Text style={hwPortalS.modalHWTitle}>{submitting.title}</Text>
              )}
              {!!submitting?.description && (
                <Text style={hwPortalS.modalHWDesc}>{submitting.description}</Text>
              )}
              <Text style={hwPortalS.modalLabel}>Your Response *</Text>
              <TextInput
                style={hwPortalS.modalInput}
                placeholder="Write your response here…"
                placeholderTextColor="#9CA3AF"
                value={response}
                onChangeText={setResponse}
                multiline
                numberOfLines={6}
                textAlignVertical="top"
              />
              <Text style={[hwPortalS.modalLabel, { marginTop: 16 }]}>Attachment (optional)</Text>
              {pickedFile ? (
                <View style={hwPortalS.fileRow}>
                  <Ionicons name="document-attach-outline" size={18} color={Colors.primary} />
                  <Text style={hwPortalS.fileName} numberOfLines={1}>{pickedFile.name}</Text>
                  <TouchableOpacity onPress={() => setPickedFile(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Ionicons name="close-circle" size={18} color="#9CA3AF" />
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity style={hwPortalS.attachBtn} onPress={pickAttachment} activeOpacity={0.8}>
                  <Ionicons name="attach-outline" size={16} color={Colors.primary} />
                  <Text style={hwPortalS.attachBtnText}>Attach Image or PDF</Text>
                </TouchableOpacity>
              )}
            </ScrollView>
            <View style={hwPortalS.modalFooter}>
              <TouchableOpacity style={hwPortalS.modalCancelBtn} onPress={() => { setSubmitting(null); setPickedFile(null); }} activeOpacity={0.8}>
                <Text style={hwPortalS.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[hwPortalS.modalSubmitBtn, (saving || !response.trim()) && { opacity: 0.5 }]}
                onPress={submitResponse}
                disabled={saving || !response.trim()}
                activeOpacity={0.8}
              >
                {saving
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={hwPortalS.modalSubmitText}>Submit</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const hwPortalS = StyleSheet.create({
  card: {
    backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2,
  },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 6 },
  typeIcon: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#1a1a1a" },
  cardMeta: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#9CA3AF", marginTop: 2 },
  cardDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#374151", marginBottom: 10, lineHeight: 19 },
  responseBox: { backgroundColor: "#F0FDF4", borderRadius: 10, padding: 12, marginBottom: 8 },
  responseLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#155724", marginBottom: 4 },
  responseText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#155724", lineHeight: 18 },
  reviewedBadge: { flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 6 },
  reviewedText: { fontSize: 12, fontFamily: "Inter_500Medium", color: "#155724" },
  submitBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    borderWidth: 1, borderColor: Colors.primary + "50", backgroundColor: Colors.primary + "0C",
    paddingVertical: 9, borderRadius: 10, marginTop: 6,
  },
  submitBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  submittedAt: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginBottom: 6 },
  multiActionRow: {
    flexDirection: "row", gap: 8, marginTop: 10,
  },
  addHWBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    backgroundColor: Colors.primary, borderRadius: 12,
    paddingVertical: 11,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.25, shadowRadius: 6, elevation: 3,
  },
  addHWBtnText: { fontSize: 13, fontFamily: "Inter_700Bold", color: "#fff" },
  viewReportsBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5,
    backgroundColor: Colors.primary + "10", borderRadius: 12,
    paddingVertical: 11, borderWidth: 1.5, borderColor: Colors.primary + "30",
  },
  viewReportsBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  reportCountBadge: {
    backgroundColor: Colors.primary, borderRadius: 10,
    paddingHorizontal: 6, paddingVertical: 1, minWidth: 18, alignItems: "center",
  },
  reportCountText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  subsList: { marginTop: 10, gap: 8 },
  subsEmpty: { alignItems: "center", paddingVertical: 16, gap: 6 },
  subsEmptyText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight },
  subItem: {
    backgroundColor: "#fff", borderRadius: 12, padding: 14,
    borderWidth: 1.5, borderColor: "#F0F0F0",
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  subItemTop: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 },
  subItemBadge: {
    backgroundColor: Colors.primary, borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  subItemBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  subItemDateRow: { flexDirection: "row", alignItems: "center", gap: 4, flex: 1 },
  subItemDate: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight },
  subItemText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#374151", lineHeight: 20 },
  subItemFile: {
    flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8,
    backgroundColor: Colors.primary + "0C", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7,
    alignSelf: "flex-start", borderWidth: 1, borderColor: Colors.primary + "30",
  },
  subItemFileText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  fileRow: {
    flexDirection: "row", alignItems: "center", gap: 8,
    borderWidth: 1, borderColor: Colors.primary + "50", borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, backgroundColor: Colors.primary + "08",
  },
  fileName: { flex: 1, fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary },
  attachBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    borderWidth: 1.5, borderColor: Colors.primary + "60", borderStyle: "dashed",
    borderRadius: 10, paddingVertical: 12, backgroundColor: Colors.primary + "05",
  },
  attachBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  modalHeader: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    padding: 20, borderBottomWidth: 1, borderBottomColor: "#F0F0F0",
  },
  modalTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: "#1a1a1a" },
  modalHWTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#1a1a1a", marginBottom: 6 },
  modalHWDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#374151", marginBottom: 16, lineHeight: 20 },
  modalLabel: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#374151", marginBottom: 8, marginTop: 4 },
  modalInput: {
    borderWidth: 1, borderColor: "#E5E7EB", borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 15, fontFamily: "Inter_400Regular", color: "#1a1a1a",
    backgroundColor: "#FAFAFA", minHeight: 150,
  },
  modalFooter: {
    flexDirection: "row", gap: 12, padding: 20, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: "#F0F0F0",
  },
  modalCancelBtn: {
    flex: 1, paddingVertical: 13, borderRadius: 12,
    borderWidth: 1, borderColor: "#E5E7EB", alignItems: "center",
  },
  modalCancelText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#6B7280" },
  modalSubmitBtn: { flex: 2, paddingVertical: 13, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center" },
  modalSubmitText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
});

function PatientDocumentsTab() {
  const insets = useSafeAreaInsets();
  const [downloading, setDownloading] = useState<number | null>(null);
  const [downloadingWs, setDownloadingWs] = useState<number | null>(null);
  const [viewingDoc, setViewingDoc] = useState<number | null>(null);
  const [viewingWs, setViewingWs] = useState<number | null>(null);
  const [viewerDoc, setViewerDoc] = useState<ViewerDoc | null>(null);

  const { data: docs = [], isLoading: docsLoading } = useQuery<PatientDocItem[]>({
    queryKey: ["/api/patient/documents"],
  });

  const { data: worksheets = [], isLoading: wsLoading } = useQuery<SharedWorksheetItem[]>({
    queryKey: ["/api/patient/worksheets"],
  });

  const isLoading = docsLoading || wsLoading;

  async function streamDocToLocalFile(docId: number, cacheKey: string, knownFileType: string): Promise<{ uri: string; fileType: string; fileName: string }> {
    const apiUrl = new URL(`/api/patient/documents/${docId}/download`, getApiUrl()).toString();
    const token = getAuthToken();
    if (Platform.OS === "web") {
      const resp = await fetch(apiUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: "include" });
      if (!resp.ok) throw new Error(`${resp.status}: ${resp.statusText}`);
      const contentDisposition = resp.headers.get("Content-Disposition") ?? "";
      const nameMatch = contentDisposition.match(/filename="?([^"]+)"?/);
      const fileName = nameMatch?.[1] ? decodeURIComponent(nameMatch[1]) : `document_${docId}`;
      const fileType = resp.headers.get("Content-Type") ?? knownFileType;
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      return { uri: blobUrl, fileType, fileName };
    }
    const localUri = `${FileSystem.cacheDirectory ?? ""}${cacheKey}`;
    const { uri } = await FileSystem.downloadAsync(apiUrl, localUri, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return { uri, fileType: knownFileType, fileName: cacheKey };
  }

  async function viewDoc(doc: PatientDocItem) {
    setViewingDoc(doc.id);
    try {
      const cacheKey = `doc_view_${doc.id}.${doc.fileName.split(".").pop() ?? "bin"}`;
      const { uri, fileType, fileName } = await streamDocToLocalFile(doc.id, cacheKey, doc.fileType);
      if (Platform.OS === "web") {
        const link = document.createElement("a");
        link.href = uri; link.download = doc.fileName;
        document.body.appendChild(link); link.click(); document.body.removeChild(link);
        URL.revokeObjectURL(uri);
      } else {
        setViewerDoc({ uri, fileType, title: doc.title, fileName: fileName || doc.fileName });
      }
    } catch (e: any) {
      Alert.alert("Error", "Could not open file.");
    } finally {
      setViewingDoc(null);
    }
  }

  async function downloadDoc(doc: PatientDocItem) {
    setDownloading(doc.id);
    try {
      const cacheKey = `doc_dl_${doc.id}.${doc.fileName.split(".").pop() ?? "bin"}`;
      const { uri, fileType, fileName } = await streamDocToLocalFile(doc.id, cacheKey, doc.fileType);
      if (Platform.OS === "web") {
        const link = document.createElement("a");
        link.href = uri; link.download = doc.fileName;
        document.body.appendChild(link); link.click(); document.body.removeChild(link);
        URL.revokeObjectURL(uri);
      } else {
        await Sharing.shareAsync(uri, { mimeType: fileType, dialogTitle: doc.title });
      }
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setDownloading(null);
    }
  }

  async function viewWorksheet(ws: SharedWorksheetItem) {
    setViewingWs(ws.id);
    try {
      const url = new URL(`/api/worksheets/${ws.id}/download`, getApiUrl()).toString();
      if (Platform.OS === "web") {
        const a = document.createElement("a");
        a.href = url; a.download = ws.fileName; a.target = "_blank";
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
      } else {
        const ext = ws.fileName.split(".").pop() ?? "pdf";
        const localUri = `${FileSystem.cacheDirectory ?? ""}ws_view_${ws.id}.${ext}`;
        const token = getAuthToken();
        const { uri } = await FileSystem.downloadAsync(url, localUri, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
        setViewerDoc({ uri, fileType: ws.fileType, title: ws.title, fileName: ws.fileName });
      }
    } catch (e: any) {
      Alert.alert("Error", "Could not open worksheet.");
    } finally {
      setViewingWs(null);
    }
  }

  async function downloadWorksheet(ws: SharedWorksheetItem) {
    setDownloadingWs(ws.id);
    try {
      const url = new URL(`/api/worksheets/${ws.id}/download`, getApiUrl()).toString();
      if (Platform.OS === "web") {
        const a = document.createElement("a");
        a.href = url; a.download = ws.fileName; a.target = "_blank";
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
      } else {
        const ext = ws.fileName.split(".").pop() ?? "pdf";
        const localUri = `${FileSystem.cacheDirectory ?? ""}ws_dl_${ws.id}.${ext}`;
        const token = getAuthToken();
        const { uri } = await FileSystem.downloadAsync(url, localUri, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
        await Sharing.shareAsync(uri, { mimeType: ws.fileType, dialogTitle: ws.title });
      }
    } catch (e: any) {
      Alert.alert("Error", "Could not download worksheet.");
    } finally {
      setDownloadingWs(null);
    }
  }

  function docIcon(fileType: string): any {
    if (fileType === "application/pdf") return "document-text-outline";
    if (fileType.startsWith("image/")) return "image-outline";
    return "document-outline";
  }

  function docLabel(fileType: string): string {
    if (fileType === "application/pdf") return "PDF";
    if (fileType === "image/png") return "PNG";
    if (fileType.includes("jpeg") || fileType.includes("jpg")) return "JPEG";
    return (fileType.split("/")[1] ?? "FILE").toUpperCase();
  }

  if (isLoading) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={Colors.primary} />
      </View>
    );
  }

  if (docs.length === 0 && worksheets.length === 0) {
    return (
      <TabEmptyState
        icon="document-attach-outline"
        title="No documents yet"
        sub="Documents and worksheets shared by your doctor will appear here."
      />
    );
  }

  function DocCard({ doc }: { doc: PatientDocItem }) {
    return (
      <View style={docStyles.card}>
        <View style={docStyles.cardTop}>
          <View style={[docStyles.iconBox, { backgroundColor: Colors.primary + "15" }]}>
            <Ionicons name={docIcon(doc.fileType)} size={22} color={Colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={docStyles.cardTitle} numberOfLines={1}>{doc.title}</Text>
            <Text style={docStyles.cardMeta}>{docLabel(doc.fileType)} · {format(parseISO(doc.createdAt), "d MMM yyyy")}</Text>
          </View>
        </View>
        <View style={docStyles.actions}>
          <TouchableOpacity
            style={[docStyles.actionBtn, { borderColor: Colors.primary + "50", backgroundColor: Colors.primary + "0C" }]}
            onPress={() => viewDoc(doc)}
            activeOpacity={0.75}
            disabled={viewingDoc === doc.id}
          >
            {viewingDoc === doc.id
              ? <ActivityIndicator size="small" color={Colors.primary} />
              : <><Ionicons name="eye-outline" size={15} color={Colors.primary} /><Text style={[docStyles.actionTxt, { color: Colors.primary }]}>View</Text></>
            }
          </TouchableOpacity>
          <TouchableOpacity
            style={[docStyles.actionBtn, { borderColor: "#6B7280", backgroundColor: "#6B728010" }]}
            onPress={() => downloadDoc(doc)}
            activeOpacity={0.75}
            disabled={downloading === doc.id}
          >
            {downloading === doc.id
              ? <ActivityIndicator size="small" color="#6B7280" />
              : <><Ionicons name="download-outline" size={15} color="#6B7280" /><Text style={[docStyles.actionTxt, { color: "#6B7280" }]}>Download</Text></>
            }
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  function WsCard({ ws }: { ws: SharedWorksheetItem }) {
    return (
      <View style={docStyles.card}>
        <View style={docStyles.cardTop}>
          <View style={[docStyles.iconBox, { backgroundColor: "#F59E0B20" }]}>
            <Ionicons name="layers-outline" size={22} color="#F59E0B" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={docStyles.cardTitle} numberOfLines={1}>{ws.title}</Text>
            <Text style={docStyles.cardMeta}>Worksheet · {format(parseISO(ws.sharedAt), "d MMM yyyy")}</Text>
            {!!ws.expertName && (
              <Text style={docStyles.cardFrom} numberOfLines={1}>From {ws.expertName}</Text>
            )}
          </View>
        </View>
        <View style={docStyles.actions}>
          <TouchableOpacity
            style={[docStyles.actionBtn, { borderColor: "#F59E0B80", backgroundColor: "#F59E0B10" }]}
            onPress={() => viewWorksheet(ws)}
            activeOpacity={0.75}
            disabled={viewingWs === ws.id}
          >
            {viewingWs === ws.id
              ? <ActivityIndicator size="small" color="#F59E0B" />
              : <><Ionicons name="eye-outline" size={15} color="#F59E0B" /><Text style={[docStyles.actionTxt, { color: "#F59E0B" }]}>View</Text></>
            }
          </TouchableOpacity>
          <TouchableOpacity
            style={[docStyles.actionBtn, { borderColor: "#6B7280", backgroundColor: "#6B728010" }]}
            onPress={() => downloadWorksheet(ws)}
            activeOpacity={0.75}
            disabled={downloadingWs === ws.id}
          >
            {downloadingWs === ws.id
              ? <ActivityIndicator size="small" color="#6B7280" />
              : <><Ionicons name="download-outline" size={15} color="#6B7280" /><Text style={[docStyles.actionTxt, { color: "#6B7280" }]}>Download</Text></>
            }
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
        {docs.map(doc => <DocCard key={doc.id} doc={doc} />)}

        {worksheets.length > 0 && (
          <>
            {docs.length > 0 && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 14 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: "#E5E7EB" }} />
                <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.7 }}>
                  Worksheets
                </Text>
                <View style={{ flex: 1, height: 1, backgroundColor: "#E5E7EB" }} />
              </View>
            )}
            {worksheets.map(ws => <WsCard key={ws.id} ws={ws} />)}
          </>
        )}
      </ScrollView>

      <DocumentViewer doc={viewerDoc} onClose={() => setViewerDoc(null)} />
    </>
  );
}

const docStyles = StyleSheet.create({
  card: {
    backgroundColor: "#fff", borderRadius: 16, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
    overflow: "hidden",
  },
  cardTop: {
    flexDirection: "row", alignItems: "center", padding: 14, gap: 12,
  },
  iconBox: {
    width: 44, height: 44, borderRadius: 12,
    alignItems: "center", justifyContent: "center",
  },
  cardTitle: {
    fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary,
  },
  cardMeta: {
    fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2,
  },
  cardFrom: {
    fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 1,
  },
  actions: {
    flexDirection: "row", gap: 10, paddingHorizontal: 14, paddingBottom: 14,
  },
  actionBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 5, paddingVertical: 9, borderRadius: 10, borderWidth: 1.5,
  },
  actionTxt: {
    fontSize: 13, fontFamily: "Inter_600SemiBold",
  },
});

export default function PortalScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [lockState, setLockState]     = useState<LockState>("loading");
  const [pw, setPw]                   = useState("");
  const [confirmPw, setConfirmPw]     = useState("");
  const [pwError, setPwError]         = useState("");
  const [showPw, setShowPw]           = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [activeTab, setActiveTab]     = useState<Tab>("Appointments");
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalError, setPortalError]     = useState<string | null>(null);

  const {
    data: activationData,
    isLoading: activationLoading,
    isError: activationError,
    refetch: refetchActivation,
  } = useQuery<{ activated: boolean }>({
    queryKey: ["/api/portal/activation", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", "/api/portal/activation", undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user,
    staleTime: 1000 * 60, // 1 minute
  });

  useEffect(() => {
    if (activationData?.activated) {
      getStoredPw().then(stored => setLockState(stored ? "locked" : "set-password"));
    }
  }, [activationData?.activated]);

  const handleSetPassword = async () => {
    setPwError("");
    if (pw.trim().length < 4) { setPwError("Password must be at least 4 characters."); return; }
    if (pw !== confirmPw)      { setPwError("Passwords do not match."); return; }
    await saveStoredPw(pw.trim());
    setPw(""); setConfirmPw("");
    setLockState("unlocked");
  };

  const handleUnlock = async () => {
    setPwError("");
    const stored = await getStoredPw();
    if (pw.trim() === stored) {
      setPw("");
      setLockState("unlocked");
    } else {
      setPwError("Incorrect password. Please try again.");
    }
  };

  const handleReset = () => {
    Alert.alert(
      "Reset Portal Password",
      "Your portal password will be removed. You will need to set a new one.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset", style: "destructive",
          onPress: async () => {
            await clearStoredPw();
            setPw(""); setConfirmPw(""); setPwError("");
            setLockState("set-password");
          },
        },
      ]
    );
  };

  const handleLock = () => {
    setPw(""); setPwError("");
    setLockState("locked");
  };

  const PORTAL_URL = "https://portal.imperfectly.co";

  /**
   * Fetches a short-lived SSO token before opening the external patient portal,
   * so the user is logged in automatically.  Uses apiRequestWithTimeout so the
   * button cannot spin indefinitely — the fetch is aborted after 9 seconds and
   * falls back to the direct portal URL rather than leaving a stuck spinner.
   */
  const handleOpenPortal = async () => {
    if (portalLoading) return;
    setPortalLoading(true);
    setPortalError(null);
    try {
      const res  = await apiRequestWithTimeout("GET", "/api/portal/sso-token");
      const body = await res.json() as { token: string | null };
      const url  = body.token
        ? `${PORTAL_URL}/bridge/sso?token=${encodeURIComponent(body.token)}`
        : PORTAL_URL;
      if (Platform.OS === "web") {
        window.open(url, "_blank", "noopener,noreferrer");
      } else {
        await Linking.openURL(url);
      }
    } catch (err: any) {
      if (Platform.OS === "web") {
        window.open(PORTAL_URL, "_blank", "noopener,noreferrer");
      } else if (isTimeoutError(err)) {
        setPortalError(TIMEOUT_MESSAGE);
      } else {
        setPortalError("Couldn't connect to the portal. Please try again.");
      }
    } finally {
      setPortalLoading(false);
    }
  };

  // ── Activation loading ───────────────────────────────────────────────────────
  if (activationLoading) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={Colors.primary} size="large" />
      </View>
    );
  }

  // ── Activation error ─────────────────────────────────────────────────────────
  if (activationError) {
    return (
      <View style={[styles.center, { paddingTop: insets.top, paddingHorizontal: 36 }]}>
        <View style={styles.errorIconCircle}>
          <Ionicons name="cloud-offline-outline" size={38} color={Colors.primary} />
        </View>
        <Text style={styles.inactiveTitle}>Couldn't Load Portal</Text>
        <Text style={styles.inactiveSub}>
          There was a problem connecting to the portal. Please check your connection and try again.
        </Text>
        <TouchableOpacity
          style={styles.inactiveBtn}
          onPress={() => refetchActivation()}
          activeOpacity={0.85}
        >
          <Ionicons name="refresh-outline" size={18} color="#fff" />
          <Text style={styles.inactiveBtnText}>Try Again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── Not activated ────────────────────────────────────────────────────────────
  if (!activationData?.activated) {
    return (
      <View style={[styles.center, { paddingTop: insets.top, paddingHorizontal: 36 }]}>
        <LinearGradient
          colors={[Colors.primary + "22", Colors.primary + "08"]}
          style={styles.inactiveIconCircle}
        >
          <Ionicons name="lock-closed-outline" size={38} color={Colors.primary} />
        </LinearGradient>
        <Text style={styles.inactiveTitle}>Portal Not Activated</Text>
        <Text style={styles.inactiveSub}>
          Book any service to explore our Portal.
        </Text>
        <TouchableOpacity
          style={styles.inactiveBtn}
          onPress={() => router.push("/(tabs)/")}
          activeOpacity={0.85}
        >
          <Ionicons name="calendar-outline" size={18} color="#fff" />
          <Text style={styles.inactiveBtnText}>Book a Service</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── Lock-state loading (activated but AsyncStorage not yet read) ─────────────
  if (lockState === "loading") {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={Colors.primary} size="large" />
      </View>
    );
  }

  // ── Set Password ────────────────────────────────────────────────────────────
  if (lockState === "set-password") {
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "#FBF7F4" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={[styles.lockScroll, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 36 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <LinearGradient colors={[Colors.primary, "#FF9A5C"]} style={styles.lockIconGrad}>
            <Ionicons name="lock-closed-outline" size={38} color="#fff" />
          </LinearGradient>

          <Text style={styles.lockTitle}>Secure Your Portal</Text>
          <Text style={styles.lockSubtitle}>
            Set a password to protect this section. You'll need to enter it each time you open the Portal.
          </Text>

          <Text style={styles.inputLabel}>New Password</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="At least 4 characters"
              placeholderTextColor={Colors.textLight}
              secureTextEntry={!showPw}
              value={pw}
              onChangeText={v => { setPw(v); setPwError(""); }}
              autoCapitalize="none"
              returnKeyType="next"
            />
            <TouchableOpacity onPress={() => setShowPw(p => !p)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name={showPw ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.inputLabel, { marginTop: 16 }]}>Confirm Password</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="Re-enter password"
              placeholderTextColor={Colors.textLight}
              secureTextEntry={!showConfirm}
              value={confirmPw}
              onChangeText={v => { setConfirmPw(v); setPwError(""); }}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={handleSetPassword}
            />
            <TouchableOpacity onPress={() => setShowConfirm(p => !p)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name={showConfirm ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {!!pwError && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
              <Text style={styles.errorText}>{pwError}</Text>
            </View>
          )}

          <TouchableOpacity style={styles.primaryBtn} onPress={handleSetPassword} activeOpacity={0.85}>
            <Ionicons name="lock-closed" size={16} color="#fff" />
            <Text style={styles.primaryBtnText}>Set Password</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ── Locked ──────────────────────────────────────────────────────────────────
  if (lockState === "locked") {
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "#FBF7F4" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={[styles.lockScroll, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 36 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <LinearGradient colors={[Colors.primary, "#FF9A5C"]} style={styles.lockIconGrad}>
            <Ionicons name="lock-closed" size={38} color="#fff" />
          </LinearGradient>

          <Text style={styles.lockTitle}>Portal Locked</Text>
          <Text style={styles.lockSubtitle}>Enter your password to access the portal.</Text>

          <Text style={styles.inputLabel}>Password</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="Enter your password"
              placeholderTextColor={Colors.textLight}
              secureTextEntry={!showPw}
              value={pw}
              onChangeText={v => { setPw(v); setPwError(""); }}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={handleUnlock}
              autoFocus
            />
            <TouchableOpacity onPress={() => setShowPw(p => !p)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name={showPw ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {!!pwError && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
              <Text style={styles.errorText}>{pwError}</Text>
            </View>
          )}

          <TouchableOpacity style={styles.primaryBtn} onPress={handleUnlock} activeOpacity={0.85}>
            <Ionicons name="lock-open-outline" size={16} color="#fff" />
            <Text style={styles.primaryBtnText}>Unlock</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={handleReset} style={styles.resetBtn} activeOpacity={0.7}>
            <Ionicons name="refresh-outline" size={14} color={Colors.textSecondary} />
            <Text style={styles.resetBtnText}>Forgot password? Reset</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ── Unlocked ─────────────────────────────────────────────────────────────────
  return (
    <View style={{ flex: 1, backgroundColor: "#F2F2F7" }}>

      {/* Orange hero header */}
      <View style={[styles.hero, { paddingTop: insets.top + 10 }]}>
        {/* Top row: title + portal button + lock */}
        <View style={styles.heroTopRow}>
          <Text style={styles.heroPageTitle}>Patient Profile</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, position: "absolute", right: 0 }}>
            <TouchableOpacity onPress={handleLock} style={styles.lockBtn} activeOpacity={0.7}>
              <Ionicons name="lock-closed-outline" size={15} color="#fff" />
              <Text style={styles.lockBtnText}>Lock</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Avatar + info row */}
        <View style={styles.heroInfoRow}>
          {user?.profileImage ? (
            <Image source={{ uri: user.profileImage }} style={styles.heroAvatar} />
          ) : (
            <View style={styles.heroAvatarFallback}>
              <Text style={styles.heroAvatarInitials}>{user ? initials(user.fullName) : "?"}</Text>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.heroName}>{user?.fullName ?? "—"}</Text>
            {!!user?.age && (
              <Text style={styles.heroMeta}>{user.age} yrs</Text>
            )}
            {!!user?.email && (
              <Text style={styles.heroMeta} numberOfLines={1}>{user.email}</Text>
            )}
          </View>
        </View>
      </View>

      {/* Portal error card */}
      {!!portalError && (
        <View style={styles.portalErrorCard}>
          <TouchableOpacity style={styles.portalErrorDismissBtn} onPress={() => setPortalError(null)} activeOpacity={0.7} hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}>
            <Ionicons name="close" size={16} color="#9CA3AF" />
          </TouchableOpacity>
          <View style={styles.portalErrorIconWrap}>
            <Ionicons name="cloud-offline-outline" size={22} color={Colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.portalErrorTitle}>Portal Unavailable</Text>
            <Text style={styles.portalErrorMsg}>{portalError}</Text>
          </View>
          <View style={{ gap: 6 }}>
            <TouchableOpacity style={[styles.portalErrorRetryBtn, portalLoading && { opacity: 0.5 }]} onPress={handleOpenPortal} activeOpacity={0.8} disabled={portalLoading}>
              {portalLoading
                ? <ActivityIndicator size="small" color={Colors.primary} style={{ width: 13, height: 13 }} />
                : <Ionicons name="refresh-outline" size={13} color={Colors.primary} />
              }
              <Text style={styles.portalErrorRetryText}>{portalLoading ? "Connecting…" : "Try again"}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.portalErrorDirectBtn} onPress={() => { setPortalError(null); Linking.openURL(PORTAL_URL).catch(() => {}); }} activeOpacity={0.8}>
              <Ionicons name="open-outline" size={13} color="#6B7280" />
              <Text style={styles.portalErrorDirectText}>Open directly</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Sliding tab bar */}
      <View style={styles.tabBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabBarScroll}
        >
          {TABS.map(tab => {
            const active = tab === activeTab;
            return (
              <TouchableOpacity
                key={tab}
                style={styles.tabItem}
                onPress={() => setActiveTab(tab)}
                activeOpacity={0.75}
              >
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab}</Text>
                {active && <View style={styles.tabUnderline} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Tab content */}
      <View style={{ flex: 1 }}>
        {activeTab === "Appointments"    ? <AppointmentsTab user={user} />
        : activeTab === "MH History"    ? <MHHistoryTab />
        : activeTab === "Medical History" ? <MedicalHistoryTab />
        : activeTab === "Assessment"    ? <AssessmentTab />
        : activeTab === "Home Work"     ? <HomeworkTab user={user} />
        : activeTab === "eRx"           ? <ERxTab />
        : activeTab === "Documents"     ? <PatientDocumentsTab />
        : activeTab === "Package"       ? <PatientPackagePortalTab user={user} />
        : null}
      </View>
    </View>
  );
}

// ── Patient Package Portal Tab ────────────────────────────────────────────────

function PatientPackagePortalTab({ user }: { user: any }) {
  const [chatLoading, setChatLoading] = useState(false);

  const { data: pkgData, isLoading } = useQuery<{ assignments: any[]; assignedTeam: any[] }>({
    queryKey: ["/api/patient/packages", "v2"],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", "/api/patient/packages", undefined, DEFAULT_TIMEOUT_MS, signal);
      const json = await res.json();
      // Normalize: old cache was a raw array, new shape is { assignments, assignedTeam }
      if (Array.isArray(json)) return { assignments: json, assignedTeam: [] };
      return {
        assignments: Array.isArray(json?.assignments) ? json.assignments : [],
        assignedTeam: Array.isArray(json?.assignedTeam) ? json.assignedTeam : [],
      };
    },
    refetchInterval: 15000,
    staleTime: 10000,
    placeholderData: keepPreviousData,
  });

  const assignments: any[] = pkgData?.assignments ?? [];
  const assignedTeam: any[] = pkgData?.assignedTeam ?? [];

  async function openChat(doctorId: number) {
    setChatLoading(true);
    try {
      const res = await apiRequest("POST", "/api/dm/conversations/start", { doctorId });
      const conv = await res.json();
      router.push({ pathname: "/dm/[id]", params: { id: String(conv.id) } });
    } catch { /* silent */ } finally { setChatLoading(false); }
  }

  if (isLoading) return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <ActivityIndicator color={Colors.primary} />
    </View>
  );

  if (assignments.length === 0) return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
      <Ionicons name="cube-outline" size={52} color="#C8C8C8" />
      <Text style={{ fontSize: 16, fontFamily: "Inter_600SemiBold", color: "#999", marginTop: 14 }}>No packages yet</Text>
      <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: "#BBB", marginTop: 6, textAlign: "center" }}>
        Packages assigned by your therapist will appear here.
      </Text>
    </View>
  );

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      {assignments.map((a: any) => (
        <View key={a.id} style={{ backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#F0F0F0", marginBottom: 14, overflow: "hidden", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 }}>
          {/* Package header */}
          <View style={{ padding: 16, backgroundColor: Colors.primary + "0D" }}>
            <Text style={{ fontSize: 16, fontFamily: "Inter_700Bold", color: "#1A1A1A" }}>{a.packageName}</Text>
            {!!a.packageDescription && (
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: "#666", marginTop: 4, lineHeight: 20 }}>{a.packageDescription}</Text>
            )}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }}>
              <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20, backgroundColor: "#E8F5E9" }}>
                <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: "#2E7D32" }}>
                  {(a.phases || []).length} Phase{(a.phases || []).length !== 1 ? "s" : ""}
                </Text>
              </View>
              <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: "#888" }}>Assigned to you</Text>
            </View>
          </View>

          {/* Phases — admin-dashboard style */}
          {(a.phases || []).length > 0 && (
            <View style={{ padding: 12, paddingTop: 10 }}>
              {(a.phases || []).map((ph: any, pi: number) => {
                const isActive = ph.is_active !== false && ph.patient_is_active !== false;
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
                      {/* Number badge — checkmark when complete */}
                      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: isPhaseComplete ? "#16A34A" : isActive ? "#22C55E" : "#E5E7EB", alignItems: "center", justifyContent: "center" }}>
                        {isPhaseComplete
                          ? <Ionicons name="checkmark" size={15} color="#fff" />
                          : <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: isActive ? "#fff" : "#9CA3AF" }}>{pi + 1}</Text>
                        }
                      </View>
                      {/* Name */}
                      <Text style={{ flex: 1, fontSize: 13, fontFamily: "Inter_700Bold", color: "#1A1A1A" }} numberOfLines={1}>{ph.name || `Phase ${pi + 1}`}</Text>
                      {/* Status badge */}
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

                    {/* Session pills — only for active phases */}
                    {isActive && sessions.length > 0 && (
                      <View style={{ marginHorizontal: 12, marginBottom: isPhaseComplete ? 0 : 10, marginLeft: 48, backgroundColor: "#fff", borderRadius: 8, borderWidth: 1, borderColor: "#E5E7EB", overflow: "hidden" }}>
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

                    {/* Phase Complete stamp banner */}
                    {isPhaseComplete && (
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "#16A34A", paddingVertical: 7, marginTop: 8 }}>
                        <Ionicons name="ribbon" size={14} color="#fff" />
                        <Text style={{ fontSize: 12, fontFamily: "Inter_700Bold", color: "#fff", letterSpacing: 0.5 }}>PHASE COMPLETE</Text>
                        <Ionicons name="ribbon" size={14} color="#fff" />
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ))}

      {/* ── Assigned Care Team ── */}
      {assignedTeam.length > 0 && (
        <View style={{ backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#F0F0F0", marginBottom: 14, overflow: "hidden", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 10, elevation: 3 }}>
          {/* Section header */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: "#F3F4F6" }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: Colors.primary + "18", alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="people" size={16} color={Colors.primary} />
            </View>
            <View>
              <Text style={{ fontSize: 14, fontFamily: "Inter_700Bold", color: "#1A1A1A" }}>Your Care Team</Text>
              <Text style={{ fontSize: 11, fontFamily: "Inter_400Regular", color: "#9CA3AF", marginTop: 1 }}>
                {assignedTeam.length} expert{assignedTeam.length !== 1 ? "s" : ""} assigned to you
              </Text>
            </View>
          </View>

          {/* Team members */}
          {assignedTeam.map((member: any, idx: number) => (
            <View key={`${member.doctor_id}-${idx}`} style={{ flexDirection: "row", alignItems: "center", padding: 14, paddingHorizontal: 16, borderBottomWidth: idx < assignedTeam.length - 1 ? 1 : 0, borderBottomColor: "#F9FAFB" }}>
              {/* Avatar */}
              {member.photo_url ? (
                <Image source={{ uri: member.photo_url }} style={{ width: 52, height: 52, borderRadius: 26 }} />
              ) : (
                <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: Colors.primary + "20", alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.primary }}>
                    {(member.name || "E").charAt(0).toUpperCase()}
                  </Text>
                </View>
              )}

              {/* Info */}
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ fontSize: 14, fontFamily: "Inter_700Bold", color: "#1A1A1A" }} numberOfLines={1}>
                  {member.name}
                </Text>
                {!!member.specialization && (
                  <Text style={{ fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 2 }} numberOfLines={1}>
                    {member.specialization}
                  </Text>
                )}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 }}>
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: member.role === "primary" ? "#22C55E" : "#F59E0B" }} />
                  <Text style={{ fontSize: 10, fontFamily: "Inter_500Medium", color: "#9CA3AF" }}>
                    {member.role === "primary" ? "Primary Expert" : "Referred Expert"}
                  </Text>
                </View>
              </View>

              {/* Chat button */}
              <TouchableOpacity
                onPress={() => openChat(member.doctor_id)}
                disabled={chatLoading}
                activeOpacity={0.8}
                style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: Colors.primary + "12", borderWidth: 1, borderColor: Colors.primary + "30", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={14} color={Colors.primary} />
                <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary }}>Chat</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FBF7F4" },

  lockScroll:   { flexGrow: 1, paddingHorizontal: 28, alignItems: "center" },
  lockIconGrad: { width: 88, height: 88, borderRadius: 44, alignItems: "center", justifyContent: "center", marginBottom: 28,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.35, shadowRadius: 12, elevation: 6 },
  lockTitle:    { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 10 },
  lockSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 21, marginBottom: 32, paddingHorizontal: 8 },

  inputLabel: { alignSelf: "flex-start", fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 8, width: "100%" },
  inputRow:   { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderWidth: 1, borderColor: "#E8E8E8", borderRadius: 14, paddingHorizontal: 16, width: "100%", marginBottom: 4 },
  input:      { flex: 1, height: 52, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },

  errorBox:  { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginTop: 8, width: "100%" },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },

  primaryBtn:     { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, marginTop: 24, width: "100%",
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  primaryBtnText: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },

  resetBtn:     { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 20, paddingVertical: 8 },
  resetBtnText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  // Hero header
  hero:          { backgroundColor: Colors.primary, paddingHorizontal: 20, paddingBottom: 22 },
  heroTopRow:    { flexDirection: "row", alignItems: "center", justifyContent: "center", marginBottom: 18, position: "relative" },
  heroPageTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: "#fff" },
  portalBtn:     { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: "rgba(255,255,255,0.45)", backgroundColor: "rgba(255,255,255,0.15)" },
  lockBtn:       { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: "rgba(255,255,255,0.45)", backgroundColor: "rgba(255,255,255,0.15)" },
  lockBtnText:   { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },

  heroInfoRow:          { flexDirection: "row", alignItems: "center", gap: 16 },
  heroAvatar:           { width: 72, height: 72, borderRadius: 36, borderWidth: 2, borderColor: "rgba(255,255,255,0.5)" },
  heroAvatarFallback:   { width: 72, height: 72, borderRadius: 36, backgroundColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "rgba(255,255,255,0.4)" },
  heroAvatarInitials:   { fontSize: 26, fontFamily: "Inter_700Bold", color: "#fff" },
  heroName:             { fontSize: 20, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 4 },
  heroMeta:             { fontSize: 13, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", marginBottom: 2 },

  // Inactive (not activated) screen
  inactiveIconCircle: { width: 88, height: 88, borderRadius: 44, alignItems: "center", justifyContent: "center", marginBottom: 24 },
  errorIconCircle:    { width: 88, height: 88, borderRadius: 44, backgroundColor: Colors.primary + "18", alignItems: "center", justifyContent: "center", marginBottom: 24 },
  inactiveTitle:      { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10, textAlign: "center" },
  inactiveSub:        { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22, marginBottom: 32 },
  inactiveBtn:        { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 28 },
  inactiveBtnText:    { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Portal error card
  portalErrorCard: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: "#fff", marginHorizontal: 16, marginTop: 12,
    borderRadius: 16, padding: 14,
    borderLeftWidth: 3, borderLeftColor: Colors.primary,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 8, elevation: 2,
    position: "relative",
  },
  portalErrorDismissBtn: {
    position: "absolute", top: 8, right: 8,
    width: 22, height: 22, alignItems: "center", justifyContent: "center",
    zIndex: 1,
  },
  portalErrorIconWrap: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: Colors.primary + "14",
    alignItems: "center", justifyContent: "center",
    flexShrink: 0,
  },
  portalErrorTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 2 },
  portalErrorMsg:   { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 16 },
  portalErrorRetryBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10,
    borderWidth: 1, borderColor: Colors.primary + "50",
    backgroundColor: Colors.primary + "0C",
  },
  portalErrorRetryText:  { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  portalErrorDirectBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10,
    borderWidth: 1, borderColor: "#E5E7EB",
    backgroundColor: "#F9FAFB",
  },
  portalErrorDirectText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#6B7280" },

  // Tab bar
  tabBarWrap:   { backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#EBEBEB" },
  tabBarScroll: { paddingHorizontal: 16, gap: 4 },
  tabItem:      { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 0, alignItems: "center", minWidth: 80 },
  tabLabel:     { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 10 },
  tabLabelActive: { color: Colors.primary, fontFamily: "Inter_700Bold" },
  tabUnderline: { height: 3, borderRadius: 2, backgroundColor: Colors.primary, alignSelf: "stretch", marginTop: -2 },
});
