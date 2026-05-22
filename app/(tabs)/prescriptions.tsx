import React, { useState, useEffect } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Modal, Platform, RefreshControl, Alert,
  TextInput, KeyboardAvoidingView,
} from "react-native";
import { WebView } from "react-native-webview";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";
import { useRouter } from "expo-router";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system";
import { Asset } from "expo-asset";
import AsyncStorage from "@react-native-async-storage/async-storage";

import Colors from "@/constants/colors";
import { getApiUrl, apiRequest } from "@/lib/query-client";
import { useAuth } from "@/contexts/AuthContext";
import { markPrescriptionsAsSeen } from "@/hooks/usePrescriptionBadge";

type MedRow = { id?: number; name: string; strength?: string; dose?: string; frequency?: string; duration?: string; instructions?: string };

type NotificationRecord = { sentAt: string; sentToEmail: string };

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
  expiryDate: string | null;
  createdAt: string;
  updatedAt: string;
  doctorName: string | null;
  doctorExpertType: string | null;
  doctorQualifications: string[] | null;
  doctorRegistrationNumber: string | null;
  doctorStampUrl: string | null;
  patientName: string | null;
  patientAge: number | null;
  patientGender: string | null;
  notificationHistory: NotificationRecord[];
};

type WebShareData = { files?: File[]; title?: string; text?: string; url?: string };
interface WebNavigatorWithShare extends Navigator {
  share(data?: WebShareData): Promise<void>;
  canShare(data?: WebShareData): boolean;
}
function hasWebShare(nav: Navigator): nav is WebNavigatorWithShare {
  return "share" in nav && typeof (nav as Record<string, unknown>).share === "function"
    && "canShare" in nav && typeof (nav as Record<string, unknown>).canShare === "function";
}

function parseJson(v: string | null | undefined): any {
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

const RECENT_EMAILS_MAX = 5;

function recentEmailsKey(userId: number | string) {
  return `rx_recent_emails_${userId}`;
}

async function loadRecentEmails(userId: number | string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(recentEmailsKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e): e is string => typeof e === "string" && e.trim().length > 0)
      .slice(0, RECENT_EMAILS_MAX);
  } catch {
    return [];
  }
}

async function saveRecentEmail(userId: number | string, email: string): Promise<void> {
  try {
    const existing = await loadRecentEmails(userId);
    const filtered = existing.filter((e) => e.toLowerCase() !== email.toLowerCase());
    const updated = [email, ...filtered].slice(0, RECENT_EMAILS_MAX);
    await AsyncStorage.setItem(recentEmailsKey(userId), JSON.stringify(updated));
  } catch {
    // silently ignore storage errors
  }
}

async function removeRecentEmail(userId: number | string, email: string): Promise<string[]> {
  try {
    const existing = await loadRecentEmails(userId);
    const updated = existing.filter((e) => e.toLowerCase() !== email.toLowerCase());
    await AsyncStorage.setItem(recentEmailsKey(userId), JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

async function clearAllRecentEmails(userId: number | string): Promise<void> {
  try {
    await AsyncStorage.removeItem(recentEmailsKey(userId));
  } catch {
    // silently ignore storage errors
  }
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

// ── PDF generation ─────────────────────────────────────────────────────────────

async function generatePrescriptionPdf(
  item: RxItem,
  mode: "view" | "download" = "view",
  onHtml?: (html: string) => void | Promise<void>,
): Promise<void> {
  const parseJ = (v: string | null | undefined) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  const vitals = parseJ(item.vitals);
  const comorbData = parseJ(item.comorbidities);
  const medsData: MedRow[] = parseJ(item.medications) ?? [];
  const invData = parseJ(item.investigationsAdvised);
  const therapyData = parseJ(item.therapyAdvised);
  const vitalsLabels: Record<string, string> = { height: "Height", weight: "Weight", temperature: "Temp.", pulse: "Pulse", spo2: "SpO2", bp: "B.P." };

  // Logo
  let logoSrc = "";
  try {
    const logoAsset = Asset.fromModule(require("../../assets/imperfectly-logo.jpg"));
    await logoAsset.downloadAsync();
    if (Platform.OS === "web") {
      const resp = await fetch(logoAsset.uri);
      if (resp.ok) {
        const blob = await resp.blob();
        logoSrc = await new Promise<string>((res) => { const r = new FileReader(); r.onloadend = () => res(r.result as string); r.readAsDataURL(blob); });
      }
    } else if (logoAsset.localUri) {
      const b64 = await FileSystem.readAsStringAsync(logoAsset.localUri, { encoding: "base64" });
      logoSrc = `data:image/jpeg;base64,${b64}`;
    }
  } catch { /* omit */ }

  // Stamp
  let stampSrc = "";
  if (item.doctorStampUrl) {
    try {
      const stampUrl = item.doctorStampUrl.startsWith("http")
        ? item.doctorStampUrl
        : new URL(item.doctorStampUrl, getApiUrl()).toString();
      const mime = stampUrl.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
      if (Platform.OS === "web") {
        const resp = await fetch(stampUrl);
        if (resp.ok) {
          const blob = await resp.blob();
          stampSrc = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onloadend = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(blob); });
        }
      } else {
        const tmpPath = (FileSystem as any).cacheDirectory + "pt_stamp_tmp.jpg";
        const dl = await FileSystem.downloadAsync(stampUrl, tmpPath);
        if (dl.status === 200) {
          const b64 = await FileSystem.readAsStringAsync(dl.uri, { encoding: "base64" });
          stampSrc = `data:${mime};base64,${b64}`;
        }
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
    ? (["height", "weight", "temperature", "pulse", "spo2", "bp"] as const)
        .filter(k => vitals[k])
        .map(k => `<div class="vital-chip"><span class="vk">${vitalsLabels[k]}</span><span class="vv">${vitals[k]}</span></div>`)
        .join("") : "";

  const medsRows = medsData.length > 0
    ? medsData.map((m, i) => `<tr class="${i % 2 === 1 ? "alt" : ""}"><td class="med-name">${m.name || "—"}</td><td>${m.strength || "—"}</td><td>${m.dose || "—"}</td><td>${m.frequency || "—"}</td><td>${m.duration || "—"}</td><td>${m.instructions || "—"}</td></tr>`).join("")
    : `<tr><td colspan="6" class="no-data">No medications recorded</td></tr>`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;color-adjust:exact !important;}
body{font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;font-size:10px;color:#1a1a1a;background:#fff;-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}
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
.vk{font-size:8.5px;color:#777;min-width:46px;}
.vv{font-size:9.5px;font-weight:700;color:#1a1a1a;}
.two-col{display:flex;gap:28px;}
.col{flex:1;}
.rx-sym{font-size:28px;font-style:italic;font-family:Georgia,serif;color:#1a1a1a !important;line-height:1;margin:16px 0 8px;}
table.mt{width:100%;border-collapse:collapse;font-size:9px;margin-top:0;border:1px solid #ccc !important;}
table.mt thead tr{background-color:#1a1a1a !important;}
table.mt th{font-size:8px;font-weight:bold;text-transform:uppercase;letter-spacing:0.6px;padding:8px 9px;color:#fff !important;text-align:left;background-color:#1a1a1a !important;}
table.mt td{padding:7px 9px;border-bottom:1px solid #eee !important;vertical-align:top;}
table.mt tr.alt td{background-color:#f9f9f9 !important;}
.med-name{font-weight:700;color:#1a1a1a;}
.no-data{text-align:center;color:#bbb;padding:16px 0 !important;}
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
@media print{html,body{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}@page{margin:10mm;size:A4;}.page-break{page-break-before:always;}}
</style></head><body><div class="page">
<div class="top-bar"></div>
<div class="hdr">${logoSrc ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>` : `<div class="logo-fallback">IMPERFECTLY</div>`}</div>
<div class="hdr-divider"></div>
<div class="patient-strip"><div class="strip-inner">
  <div>
    <div class="strip-section-lbl">Patient &amp; Consultation Details</div>
    <div class="patient-cols">
      <div class="patient-col">
        <div class="pr"><span class="pk">Patient Name</span><span class="pv">${item.patientName || "—"}</span></div>
        <div class="pr"><span class="pk">Age</span><span class="pv">${item.patientAge ? item.patientAge + " yrs" : "—"}</span></div>
        <div class="pr"><span class="pk">Gender</span><span class="pv">${item.patientGender || "—"}</span></div>
      </div>
      <div class="patient-col">
        <div class="pr"><span class="pk">Prescriber</span><span class="pv">${doctorName}</span></div>
        <div class="pr"><span class="pk">Speciality</span><span class="pv">${specialty}</span></div>
        <div class="pr"><span class="pk">Consultation</span><span class="pv">${item.consultationType || "Tele-Consultation"}</span></div>
      </div>
    </div>
  </div>
  <div class="rx-badge-wrap">
    <div class="rx-num">${rxNo}</div>
    <div class="rx-date-line">${rxDateStr}</div>
    <div class="rx-time-line">${rxTimeStr}</div>
    ${expiryDateStr ? `<div class="rx-expiry-line">Valid until: ${expiryDateStr}</div>` : ""}
  </div>
</div></div>
<div class="body">
  ${vitalsHtml ? `<div class="sec-hdr"><div class="sec-title">Vitals</div><div class="sec-line"></div></div><div class="vitals-grid">${vitalsHtml}</div>` : ""}
  ${item.chiefComplaint ? `<div class="sec-hdr"><div class="sec-title">Chief Complaint</div><div class="sec-line"></div></div><div class="sec-body">${item.chiefComplaint}</div>` : ""}
  ${(comorbData || item.pastTreatmentHistory || item.provisionalDiagnosis) ? `
  <div class="sec-hdr"><div class="sec-title">Clinical Assessment</div><div class="sec-line"></div></div>
  <div class="two-col">
    <div class="col">
      ${comorbData ? `<div class="sec-body"><span class="sec-lbl">Physical Comorbidities:</span> ${[...(comorbData.selected || []).filter((s: string) => s !== "Other"), comorbData.other].filter(Boolean).join(", ") || "—"}</div>` : ""}
      ${item.pastTreatmentHistory ? `<div class="sec-body" style="margin-top:5px;"><span class="sec-lbl">Past Treatment History:</span> ${item.pastTreatmentHistory}</div>` : ""}
    </div>
    <div class="col">
      ${item.provisionalDiagnosis ? `<div class="sec-body"><span class="sec-lbl">Provisional Diagnosis:</span> ${item.provisionalDiagnosis}</div>` : ""}
    </div>
  </div>` : ""}
  <div class="rx-sym">&#x211E;</div>
  <table class="mt"><thead><tr><th>Medicine</th><th>Strength</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${medsRows}</tbody></table>
  ${(invData || therapyData) ? `
  <div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Advice &amp; Investigations</div><div class="sec-line"></div></div>
  <div class="two-col">
    ${invData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Investigations Advised:</span> ${[...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}
    ${therapyData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Therapy Advised:</span> ${[...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}
  </div>` : ""}
  ${item.nextFollowUp ? `<div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Follow-Up</div><div class="sec-line"></div></div><div class="sec-body">Next follow-up: <strong>${item.nextFollowUp}</strong></div>` : ""}
</div>
<div class="footer-bar"></div>
<div class="footer"><div class="sig-box">
  ${stampSrc ? `<img src="${stampSrc}" class="sig-img" alt="Signature"/>` : `<div style="height:64px;"></div>`}
  <div class="sig-underline">
    <div class="sig-name">${doctorName}</div>
    ${quals ? `<div class="sig-qual">${quals}</div>` : ""}
    <div class="sig-qual">${specialty}</div>
    ${regNo ? `<div class="sig-reg">Reg. No.: ${regNo}</div>` : ""}
  </div>
</div></div>
<div class="disclaimer">
  <div class="disc-title">Important Notice &mdash; Not Valid for Medico-Legal Cases (Identity Not Verified)</div>
  <div class="disc-body">Psycho education has been provided regarding the nature of the illness and its outcome. The patient has been counselled on possible side effects of medicines and necessary precautions. Attendants are advised to closely observe the patient at all times and not leave them alone due to the risk of self-harm or aggression. Medicines are prescribed only for the mentioned period or until the next visit, whichever is earlier, and should be kept away from the patient and given under proper supervision. In case of any side effects, deterioration or adverse reactions, the patient should be taken to the nearest hospital immediately. Kindly inform your doctor if pregnant, breastfeeding or having any known illness or allergies. Do not drive or operate heavy machinery.</div>
</div>
<div class="co-foot">
  <div class="co-name">Imperfectly Tech Pvt. Ltd.</div>
  <div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div>
</div>
</div></body></html>`;

  if (Platform.OS === "web") {
    if (mode === "download") {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `prescription-${rxNo}.html`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
    } else if (onHtml) {
      await onHtml(html);
    }
  } else {
    if (onHtml) {
      await onHtml(html);
    } else {
      const { uri } = await Print.printToFileAsync({ html, base64: false });
      await Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "Prescription", UTI: "com.adobe.pdf" });
    }
  }
}

// ── RxDetailModal (submitted prescriptions) ────────────────────────────────────

function NotificationHistory({ history }: { history: NotificationRecord[] }) {
  const [expanded, setExpanded] = useState(false);
  if (history.length === 0) return null;
  const last = history[0];
  const lastDate = format(new Date(last.sentAt), "dd MMM yyyy");
  const label = history.length === 1
    ? `Notified once — ${lastDate}`
    : `Notified ${history.length} times — last: ${lastDate}`;

  return (
    <View style={styles.notifHistoryContainer}>
      <TouchableOpacity onPress={() => setExpanded((e) => !e)} activeOpacity={0.7} style={styles.notifHistoryToggle}>
        <Ionicons name="mail-outline" size={15} color={Colors.primary} style={{ marginRight: 6 }} />
        <Text style={styles.notifHistorySummary}>{label}</Text>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={Colors.textSecondary} style={{ marginLeft: "auto" }} />
      </TouchableOpacity>
      {expanded && (
        <View style={styles.notifHistoryList}>
          {history.map((n, i) => (
            <View key={i} style={styles.notifHistoryRow}>
              <Ionicons name="checkmark-circle-outline" size={14} color={Colors.primary} style={{ marginRight: 6, marginTop: 1 }} />
              <Text style={styles.notifHistoryText}>
                {format(new Date(n.sentAt), "dd MMM yyyy, hh:mm a")} → {n.sentToEmail}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function buildViewerHtml(html: string): string {
  return html
    .replace('<meta charset="utf-8"/>', '<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0,minimum-scale=0.3,maximum-scale=5.0"/>')
    .replace("</head>", `<style>
html,body{margin:0!important;padding:0!important;background:#525659!important;overflow-x:hidden!important;overflow-y:auto!important;}
.page{width:794px!important;max-width:794px!important;background:#fff!important;box-shadow:0 6px 32px rgba(0,0,0,.5)!important;border-radius:2px!important;}
#rx-zoom-bar{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:4px;background:rgba(20,20,20,0.82);border-radius:40px;padding:6px 12px;z-index:9999;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 4px 20px rgba(0,0,0,0.45);user-select:none;}
#rx-zoom-bar button{background:none;border:none;color:#fff;font-size:22px;line-height:1;cursor:pointer;padding:3px 10px;border-radius:20px;transition:background 0.15s;}
#rx-zoom-bar button:hover,#rx-zoom-bar button:active{background:rgba(255,255,255,0.18);}
#rx-zoom-pct{color:#fff;font-size:13px;font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;min-width:46px;text-align:center;font-weight:600;letter-spacing:0.2px;}
#rx-zoom-reset{font-size:12px!important;padding:3px 9px!important;opacity:0.75;}
</style><script>(function(){var BASE=1,CUR=1;
function calcBase(){var vw=window.innerWidth;return Math.min(1,(vw-16)/794);}
function applyScale(){var p=document.querySelector('.page');if(!p)return;p.style.transform='scale('+CUR+')';p.style.transformOrigin='top left';p.style.marginLeft=Math.round((window.innerWidth-794*CUR)/2)+'px';p.style.marginBottom=Math.round(p.scrollHeight*(CUR-1))+'px';p.style.marginTop='20px';var el=document.getElementById('rx-zoom-pct');if(el)el.textContent=Math.round(CUR*100)+'%';}
function fit(){BASE=calcBase();CUR=BASE;applyScale();}
window.rxZoomIn=function(){CUR=Math.min(3,parseFloat((CUR+0.15).toFixed(2)));applyScale();};
window.rxZoomOut=function(){CUR=Math.max(0.2,parseFloat((CUR-0.15).toFixed(2)));applyScale();};
window.rxZoomReset=function(){CUR=BASE;applyScale();};
window.addEventListener('DOMContentLoaded',function(){
  fit();
  var bar=document.createElement('div');bar.id='rx-zoom-bar';
  bar.innerHTML='<button onclick="rxZoomOut()" title="Zoom out">&#8722;</button><span id="rx-zoom-pct"></span><button onclick="rxZoomIn()" title="Zoom in">+</button><button id="rx-zoom-reset" onclick="rxZoomReset()" title="Reset zoom">Reset</button>';
  document.body.appendChild(bar);
  applyScale();
});
window.addEventListener('load',fit);
window.addEventListener('resize',fit);
})();</script></head>`);
}

function ShareByEmailModal({
  rx,
  onClose,
  onSent,
  userId,
}: {
  rx: RxItem;
  onClose: () => void;
  onSent: () => void;
  userId?: number | string;
}) {
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [recentEmails, setRecentEmails] = useState<string[]>([]);
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    if (!userId) return;
    loadRecentEmails(userId).then(setRecentEmails);
  }, [userId]);

  const visibleSuggestions = recentEmails.filter(
    (e) => !email.trim() || e.toLowerCase().includes(email.trim().toLowerCase()),
  );

  const validateEmail = (): string | null => {
    const trimmed = email.trim();
    if (!trimmed) { Alert.alert("Email required", "Please enter a recipient email address first."); return null; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) { Alert.alert("Invalid email", "Please enter a valid email address."); return null; }
    return trimmed;
  };

  const send = async () => {
    const trimmed = validateEmail();
    if (!trimmed) return;
    setSending(true);
    try {
      await apiRequest("POST", `/api/patient/prescriptions/${rx.id}/share-email`, { recipientEmail: trimmed });
      if (userId) await saveRecentEmail(userId, trimmed);
      setPreviewVisible(false);
      setPreviewHtml(null);
      Alert.alert("Sent!", `Prescription has been emailed to ${trimmed}.`);
      onSent();
      onClose();
    } catch (e: any) {
      const msg = e.message?.includes(":") ? e.message.split(":").slice(1).join(":").trim() : (e.message || "Could not send email.");
      Alert.alert("Error", msg || "Could not send email.");
    } finally {
      setSending(false);
    }
  };

  const handlePreview = async () => {
    const trimmed = validateEmail();
    if (!trimmed) return;
    setPreviewLoading(true);
    try {
      await generatePrescriptionPdf(rx, "view", async (html) => {
        setPreviewHtml(buildViewerHtml(html));
        setPreviewVisible(true);
      });
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not generate preview.");
    } finally {
      setPreviewLoading(false);
    }
  };

  const closePreview = () => {
    setPreviewHtml(null);
    setPreviewVisible(false);
  };

  return (
    <>
      <Modal visible={!previewVisible} animationType="slide" transparent onRequestClose={onClose}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.emailModalOverlay}
        >
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
          <View style={[styles.emailModalSheet, { paddingBottom: Platform.OS === "web" ? 34 : insets.bottom + 16 }]}>
            <View style={styles.emailModalHandle} />
            <Text style={styles.emailModalTitle}>Share via Email</Text>
            <Text style={styles.emailModalSubtitle}>
              Enter the recipient's email address (e.g. pharmacy, clinic). The prescription PDF will be attached.
            </Text>
            <TextInput
              style={styles.emailModalInput}
              placeholder="recipient@example.com"
              placeholderTextColor={Colors.textLight}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="send"
              onSubmitEditing={send}
              autoFocus
              testID="rx-email-input"
            />
            {visibleSuggestions.length > 0 && (
              <View style={styles.emailSuggestionsContainer}>
                <View style={styles.emailSuggestionsHeader}>
                  <Text style={styles.emailSuggestionsLabel}>Recent recipients</Text>
                  <TouchableOpacity
                    onPress={async () => {
                      if (!userId) return;
                      await clearAllRecentEmails(userId);
                      setRecentEmails([]);
                    }}
                    activeOpacity={0.7}
                    testID="rx-email-clear-all"
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.emailSuggestionsClearAll}>Clear all</Text>
                  </TouchableOpacity>
                </View>
                {visibleSuggestions.map((addr, idx) => (
                  <View
                    key={addr}
                    style={[styles.emailSuggestionRow, idx === visibleSuggestions.length - 1 && { borderBottomWidth: 0 }]}
                  >
                    <TouchableOpacity
                      style={styles.emailSuggestionMain}
                      onPress={() => setEmail(addr)}
                      activeOpacity={0.7}
                      testID={`rx-email-suggestion-${addr}`}
                    >
                      <Ionicons name="time-outline" size={14} color={Colors.textSecondary} style={{ marginRight: 8 }} />
                      <Text style={styles.emailSuggestionText} numberOfLines={1}>{addr}</Text>
                      <Ionicons name="arrow-up-outline" size={14} color={Colors.textLight} style={{ marginLeft: 8, transform: [{ rotate: "45deg" }] }} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={async () => {
                        if (!userId) return;
                        const updated = await removeRecentEmail(userId, addr);
                        setRecentEmails(updated);
                      }}
                      activeOpacity={0.7}
                      testID={`rx-email-remove-${addr}`}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      style={styles.emailSuggestionDeleteBtn}
                    >
                      <Ionicons name="close-circle" size={17} color={Colors.textLight} />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
            <View style={styles.emailModalActions}>
              <TouchableOpacity
                style={[styles.emailPreviewBtn, previewLoading && { opacity: 0.6 }]}
                onPress={handlePreview}
                disabled={previewLoading || sending}
                activeOpacity={0.8}
                testID="rx-email-preview"
              >
                {previewLoading
                  ? <ActivityIndicator size="small" color={Colors.primary} />
                  : <>
                      <Ionicons name="eye-outline" size={16} color={Colors.primary} />
                      <Text style={styles.emailPreviewBtnText}>Preview</Text>
                    </>}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.emailModalBtn, { flex: 2 }, sending && { opacity: 0.6 }]}
                onPress={send}
                disabled={sending || previewLoading}
                activeOpacity={0.8}
                testID="rx-email-send"
              >
                {sending
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <>
                      <Ionicons name="send-outline" size={16} color="#fff" />
                      <Text style={styles.emailModalBtnText}>Send</Text>
                    </>}
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={styles.emailModalCancel} onPress={onClose} activeOpacity={0.7}>
              <Text style={styles.emailModalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={previewVisible} animationType="slide" transparent={false} onRequestClose={closePreview} statusBarTranslucent>
        <View style={styles.rxPreviewContainer}>
          <View style={[styles.rxPreviewHeader, { paddingTop: Platform.OS === "web" ? 67 : insets.top + 14 }]}>
            <TouchableOpacity onPress={closePreview} activeOpacity={0.75} style={styles.rxPreviewBackBtn} testID="rx-preview-back">
              <Ionicons name="arrow-back" size={20} color="#fff" />
            </TouchableOpacity>
            <View style={styles.rxPreviewTitleWrapper}>
              <Text style={styles.rxPreviewTitle} numberOfLines={1}>Prescription Preview</Text>
              {email ? <Text style={styles.rxPreviewRecipient} numberOfLines={1}>To: {email}</Text> : null}
            </View>
            <TouchableOpacity
              style={[styles.rxPreviewSendBtn, sending && { opacity: 0.6 }]}
              onPress={send}
              disabled={sending}
              activeOpacity={0.8}
              testID="rx-preview-send"
            >
              {sending
                ? <ActivityIndicator size="small" color="#fff" />
                : <>
                    <Ionicons name="send-outline" size={14} color="#fff" />
                    <Text style={styles.rxPreviewSendText}>Send</Text>
                  </>}
            </TouchableOpacity>
          </View>
          {previewHtml && Platform.OS === "web"
            // @ts-ignore
            ? <iframe srcDoc={previewHtml} style={{ flex: 1, border: "none", width: "100%", height: "100%" }} title="Prescription Preview" />
            : Platform.OS !== "web" && previewHtml
              ? <WebView
                  source={{ html: previewHtml }}
                  style={{ flex: 1 }}
                  scalesPageToFit
                  scrollEnabled
                  showsVerticalScrollIndicator
                  showsHorizontalScrollIndicator={false}
                  originWhitelist={["*"]}
                />
              : null}
        </View>
      </Modal>
    </>
  );
}

function RxDetailModal({ rx, onClose, onShare, onEmailShare, isSharing }: { rx: RxItem; onClose: () => void; onShare: (item: RxItem) => void; onEmailShare: (item: RxItem) => void; isSharing: boolean }) {
  const insets = useSafeAreaInsets();
  const vitals = parseJson(rx.vitals);
  const comorbData = parseJson(rx.comorbidities);
  const medsData: MedRow[] = parseJson(rx.medications) ?? [];
  const invData = parseJson(rx.investigationsAdvised);
  const therapyData = parseJson(rx.therapyAdvised);
  const vitalsLabels: Record<string, string> = { height: "Height", weight: "Weight", temperature: "Temperature", pulse: "Pulse", spo2: "SpO2", bp: "BP" };

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.modalContainer, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
        <View style={styles.modalHeader}>
          <TouchableOpacity onPress={onClose} activeOpacity={0.7}><Ionicons name="arrow-back" size={24} color={Colors.textPrimary} /></TouchableOpacity>
          <Text style={styles.modalTitle}>Prescription</Text>
          <View style={styles.modalHeaderRight}>
            <View style={styles.badgeSubmitted}><Text style={styles.badgeText}>Submitted</Text></View>
            <TouchableOpacity
              onPress={() => onEmailShare(rx)}
              activeOpacity={0.7}
              style={styles.modalShareBtn}
              testID="rx-detail-email-share"
            >
              <Ionicons name="mail-outline" size={21} color={Colors.primary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => onShare(rx)}
              disabled={isSharing}
              activeOpacity={0.7}
              style={styles.modalShareBtn}
              testID="rx-detail-share"
            >
              {isSharing
                ? <ActivityIndicator size={18} color={Colors.primary} />
                : <Ionicons name="share-social-outline" size={22} color={Colors.primary} />}
            </TouchableOpacity>
          </View>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.modalBody}>
          <View style={styles.sectionCard}>
            <Text style={styles.sectionCardTitle}>Consultation Details</Text>
            <DetailRow label="Date" value={format(new Date(rx.createdAt), "dd MMM yyyy, hh:mm a")} />
            <DetailRow label="Type" value={rx.consultationType} />
            {rx.doctorName ? <DetailRow label="Doctor" value={rx.doctorName} /> : null}
            {rx.doctorExpertType ? <DetailRow label="Specialty" value={rx.doctorExpertType} /> : null}
            {rx.expiryDate ? (() => {
              const expired = new Date() > new Date(rx.expiryDate!);
              return (
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Expires</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                    <Text style={[styles.detailValue, expired && { color: "#C62828" }]}>
                      {format(new Date(rx.expiryDate!), "dd MMM yyyy")}
                    </Text>
                    {expired && (
                      <View style={styles.rxExpiredBadge}>
                        <Text style={styles.rxExpiredBadgeText}>Expired</Text>
                      </View>
                    )}
                  </View>
                </View>
              );
            })() : null}
            <NotificationHistory history={rx.notificationHistory ?? []} />
          </View>
          {vitals && Object.values(vitals).some(Boolean) ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Vitals</Text>
              {Object.entries(vitals).filter(([, v]) => v).map(([k, v]) => (
                <DetailRow key={k} label={vitalsLabels[k] || k} value={v as string} />
              ))}
            </View>
          ) : null}
          {rx.chiefComplaint ? <View style={styles.sectionCard}><Text style={styles.sectionCardTitle}>Chief Complaint</Text><Text style={styles.sectionBody}>{rx.chiefComplaint}</Text></View> : null}
          {comorbData ? <View style={styles.sectionCard}><Text style={styles.sectionCardTitle}>Physical Comorbidities</Text><Text style={styles.sectionBody}>{[...(comorbData.selected || []).filter((s: string) => s !== "Other"), comorbData.other].filter(Boolean).join(", ") || "—"}</Text></View> : null}
          {rx.pastTreatmentHistory ? <View style={styles.sectionCard}><Text style={styles.sectionCardTitle}>Past Treatment History</Text><Text style={styles.sectionBody}>{rx.pastTreatmentHistory}</Text></View> : null}
          {rx.provisionalDiagnosis ? <View style={styles.sectionCard}><Text style={styles.sectionCardTitle}>Provisional Diagnosis</Text><Text style={styles.sectionBody}>{rx.provisionalDiagnosis}</Text></View> : null}
          {medsData.length > 0 ? (
            <View style={styles.sectionCard}>
              <Text style={styles.sectionCardTitle}>Medications</Text>
              {medsData.map((med, i) => (
                <View key={med.id ?? i} style={[styles.medRow, i > 0 && styles.medRowBorder]}>
                  <Text style={styles.medName}>{i + 1}. {med.name || "—"}</Text>
                  <Text style={styles.medDetail}>{[med.strength, med.dose, med.frequency, med.duration].filter(Boolean).join(" · ")}</Text>
                  {med.instructions ? <Text style={styles.medDetailLight}>{med.instructions}</Text> : null}
                </View>
              ))}
            </View>
          ) : null}
          {invData ? <View style={styles.sectionCard}><Text style={styles.sectionCardTitle}>Investigations Advised</Text><Text style={styles.sectionBody}>{[...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") || "—"}</Text></View> : null}
          {therapyData ? <View style={styles.sectionCard}><Text style={styles.sectionCardTitle}>Therapy Advised</Text><Text style={styles.sectionBody}>{[...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") || "—"}</Text></View> : null}
          {rx.nextFollowUp ? <View style={styles.sectionCard}><Text style={styles.sectionCardTitle}>Next Follow-Up</Text><Text style={styles.sectionBody}>{rx.nextFollowUp}</Text></View> : null}
          <View style={{ height: 32 }} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ── Main screen ────────────────────────────────────────────────────────────────

export default function PrescriptionsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedRx, setSelectedRx] = useState<RxItem | null>(null);
  const [viewingId, setViewingId] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [sharingId, setSharingId] = useState<number | null>(null);
  const [emailShareRx, setEmailShareRx] = useState<RxItem | null>(null);
  const [pdfPreviewHtml, setPdfPreviewHtml] = useState<string | null>(null);

  const { data: rxList = [], isLoading, isError, refetch } = useQuery<RxItem[]>({
    queryKey: ["/api/patient/prescriptions"],
  });

  useEffect(() => {
    if (!user?.id || isLoading || isError) return;
    markPrescriptionsAsSeen(user.id, queryClient);
  }, [user?.id, isLoading, isError, queryClient]);

  const handleView = async (item: RxItem) => {
    if (viewingId) return;
    setViewingId(item.id);
    try {
      if (Platform.OS === "web") {
        await generatePrescriptionPdf(item, "view", (html) => {
          setPdfPreviewHtml(buildViewerHtml(html));
        });
      } else {
        await generatePrescriptionPdf(item, "view");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not open prescription.");
    } finally {
      setViewingId(null);
    }
  };

  const handleDownload = async (item: RxItem) => {
    if (downloadingId) return;
    setDownloadingId(item.id);
    try {
      await generatePrescriptionPdf(item, "download");
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not download prescription.");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleShare = async (item: RxItem) => {
    if (sharingId) return;
    setSharingId(item.id);
    try {
      if (Platform.OS === "web") {
        await generatePrescriptionPdf(item, "view", async (html) => {
          const rxYear = new Date(item.createdAt).getFullYear();
          const rxNo = `IMP-${rxYear}-${String(item.id).padStart(4, "0")}`;
          const blob = new Blob([html], { type: "text/html" });
          if (typeof navigator !== "undefined" && hasWebShare(navigator)) {
            try {
              const file = new File([blob], `prescription-${rxNo}.html`, { type: "text/html" });
              if (navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: `Prescription ${rxNo}`, text: "My prescription from Imperfectly" });
                return;
              }
            } catch { /* fall through to download */ }
          }
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url; a.download = `prescription-${rxNo}.html`;
          document.body.appendChild(a); a.click();
          document.body.removeChild(a); URL.revokeObjectURL(url);
        });
      } else {
        await generatePrescriptionPdf(item, "view");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not share prescription.");
    } finally {
      setSharingId(null);
    }
  };

  const closePdfPreview = () => {
    setPdfPreviewHtml(null);
  };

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
        <View style={styles.centered}><ActivityIndicator size="large" color={Colors.primary} /></View>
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
          <View style={styles.emptyIconWrap}><Ionicons name="receipt-outline" size={40} color={Colors.primary} /></View>
          <Text style={styles.emptyTitle}>No prescriptions yet</Text>
          <Text style={styles.emptyDesc}>Prescriptions approved by your expert will appear here.</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => refetch()} tintColor={Colors.primary} colors={[Colors.primary]} />}
        >
          {rxList.map((item) => {
            const statusLabel = item.status === "submitted" ? "Submitted" : item.status.charAt(0).toUpperCase() + item.status.slice(1);
            const isExpired = item.expiryDate ? new Date() > new Date(item.expiryDate) : false;
            return (
              <View key={item.id} style={styles.rxCard} testID={`rx-card-${item.id}`}>
                {/* Tappable body — opens detail */}
                <TouchableOpacity onPress={() => setSelectedRx(item)} activeOpacity={0.85}>
                  {/* Header */}
                  <View style={styles.rxCardTop}>
                    <View style={styles.rxCardLeft}>
                      <View style={styles.rxIconWrap}>
                        <Ionicons name="receipt-outline" size={18} color={Colors.primary} />
                      </View>
                      <View>
                        <Text style={styles.rxCardType}>{item.consultationType || "Prescription"}</Text>
                        <Text style={styles.rxCardDate}>{format(new Date(item.createdAt), "dd MMM yyyy")}</Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      {isExpired && (
                        <View style={styles.rxExpiredBadge}>
                          <Text style={styles.rxExpiredBadgeText}>Expired</Text>
                        </View>
                      )}
                      <View style={styles.rxBadge}>
                        <Text style={styles.rxBadgeText}>{statusLabel}</Text>
                      </View>
                    </View>
                  </View>

                  {/* Meta */}
                  {item.doctorName ? (
                    <View style={[styles.rxDoctorRow, { marginTop: 8 }]}>
                      <Ionicons name="person-circle-outline" size={14} color={Colors.textSecondary} />
                      <Text style={styles.rxDoctorText}>{item.doctorName}</Text>
                    </View>
                  ) : null}
                  {item.chiefComplaint ? <Text style={[styles.rxCC, { marginTop: 4 }]} numberOfLines={1}>C/O: {item.chiefComplaint}</Text> : null}
                  <View style={[styles.rxMedsRow, { marginTop: 4 }]}>
                    <Ionicons name="medkit-outline" size={13} color={Colors.textSecondary} />
                    <MedicationsSummary medications={item.medications} />
                  </View>
                  {item.nextFollowUp ? (
                    <View style={[styles.rxFollowUpRow, { marginTop: 4 }]}>
                      <Ionicons name="calendar-outline" size={13} color={Colors.textSecondary} />
                      <Text style={styles.rxFollowUpText} numberOfLines={1}>Follow-up: {item.nextFollowUp}</Text>
                    </View>
                  ) : null}
                  {item.expiryDate ? (
                    <View style={[styles.rxFollowUpRow, { marginTop: 4 }]}>
                      <Ionicons name="time-outline" size={13} color={isExpired ? "#C62828" : Colors.textSecondary} />
                      <Text style={[styles.rxFollowUpText, isExpired && { color: "#C62828" }]} numberOfLines={1}>
                        {isExpired ? "Expired" : "Expires"}: {format(new Date(item.expiryDate), "dd MMM yyyy")}
                      </Text>
                    </View>
                  ) : null}
                  {item.notificationHistory.length > 0 ? (
                    <View style={[styles.rxNotifiedRow, { marginTop: 4 }]}>
                      <Ionicons name="mail-outline" size={13} color="#4CAF50" />
                      <Text style={styles.rxNotifiedText} numberOfLines={1}>
                        Email sent {format(new Date(item.notificationHistory[0].sentAt), "dd MMM yyyy, hh:mm a")}
                      </Text>
                    </View>
                  ) : null}
                </TouchableOpacity>

                {/* Footer actions — independent press targets */}
                <View style={styles.rxCardFooterActions}>
                  <TouchableOpacity
                    style={styles.footerBtn}
                    onPress={() => handleView(item)}
                    disabled={viewingId === item.id}
                    activeOpacity={0.75}
                  >
                    {viewingId === item.id
                      ? <ActivityIndicator size={13} color={Colors.primary} />
                      : <Ionicons name="eye-outline" size={13} color={Colors.primary} />}
                    <Text style={styles.footerBtnText}>{viewingId === item.id ? "Loading…" : "View"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.footerBtn}
                    onPress={() => setEmailShareRx(item)}
                    activeOpacity={0.75}
                    testID={`rx-email-${item.id}`}
                  >
                    <Ionicons name="mail-outline" size={13} color={Colors.primary} />
                    <Text style={styles.footerBtnText}>Email</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.footerBtnSolid}
                    onPress={() => handleDownload(item)}
                    disabled={downloadingId === item.id}
                    activeOpacity={0.75}
                  >
                    {downloadingId === item.id
                      ? <ActivityIndicator size={13} color="#fff" />
                      : <Ionicons name="download-outline" size={13} color="#fff" />}
                    <Text style={styles.footerBtnSolidText}>{downloadingId === item.id ? "Saving…" : "Download"}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
          <View style={{ height: Platform.OS === "web" ? 34 : insets.bottom + 16 }} />
        </ScrollView>
      )}

      {selectedRx ? (
        <RxDetailModal
          rx={selectedRx}
          onClose={() => setSelectedRx(null)}
          onShare={handleShare}
          onEmailShare={(item) => { setSelectedRx(null); setEmailShareRx(item); }}
          isSharing={sharingId === selectedRx.id}
        />
      ) : null}

      {emailShareRx ? (
        <ShareByEmailModal
          rx={emailShareRx}
          onClose={() => setEmailShareRx(null)}
          onSent={() => queryClient.invalidateQueries({ queryKey: ["/api/patient/prescriptions"] })}
          userId={user?.id}
        />
      ) : null}

      {/* PDF Preview Modal */}
      <Modal visible={!!pdfPreviewHtml} animationType="slide" transparent={false} onRequestClose={closePdfPreview} statusBarTranslucent>
        <View style={styles.pdfContainer}>
          <View style={[styles.pdfHeader, { paddingTop: Platform.OS === "web" ? 67 : insets.top + 14 }]}>
            <Text style={styles.pdfTitle}>Prescription Preview</Text>
            <TouchableOpacity style={styles.pdfClose} onPress={closePdfPreview} activeOpacity={0.75}>
              <Ionicons name="close" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
          {pdfPreviewHtml && Platform.OS === "web" ? (
            // @ts-ignore
            <iframe srcDoc={pdfPreviewHtml} style={{ flex: 1, border: "none", width: "100%", height: "100%" }} title="Prescription Preview" />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 14, backgroundColor: "#FBF7F4", borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  headerTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyIconWrap: { width: 80, height: 80, borderRadius: 24, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 16 },
  emptyTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8, textAlign: "center" },
  emptyDesc: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 20 },
  retryBtn: { marginTop: 16, backgroundColor: Colors.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
  retryText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  listContent: { padding: 20, gap: 14 },

  rxCard: { backgroundColor: "#fff", borderRadius: 18, padding: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 8, elevation: 2, gap: 8, borderWidth: 1.5, borderColor: Colors.primary + "20" },
  rxCardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rxCardLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  rxIconWrap: { width: 38, height: 38, borderRadius: 12, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  rxCardType: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  rxCardDate: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  rxBadge: { backgroundColor: "#E8F5E9", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: "#A5D6A7" },
  rxBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  rxBadgeApproved: { backgroundColor: "#FFF0E6", borderColor: Colors.primary + "80" },
  rxBadgeTextApproved: { color: Colors.primary },
  rxDoctorRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  rxDoctorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  rxCC: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  rxMedsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  rxCardMeds: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  rxFollowUpRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  rxFollowUpText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  rxNotifiedRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  rxNotifiedText: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#4CAF50", flex: 1 },
  rxExpiredBadge: { backgroundColor: "#FFEBEE", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20, borderWidth: 1, borderColor: "#FFCDD2" },
  rxExpiredBadgeText: { fontSize: 10, fontFamily: "Inter_600SemiBold", color: "#C62828" },

  rxCardFooterActions: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.borderLight, marginTop: 4 },
  footerBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 9, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primary + "10" },
  footerBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  footerBtnShare: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 9, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: Colors.primary + "10" },
  footerBtnSolid: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 9, borderRadius: 10, backgroundColor: Colors.primary },
  footerBtnSolidText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },

  modalContainer: { flex: 1, backgroundColor: "#FBF7F4" },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 14, backgroundColor: "#FBF7F4", borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  modalTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  modalHeaderRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  modalShareBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: Colors.primary + "12" },
  badgeSubmitted: { backgroundColor: "#E8F5E9", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  badgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  modalBody: { padding: 20, gap: 12 },
  sectionCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1, gap: 8 },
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

  notifHistoryContainer: { borderTopWidth: 1, borderTopColor: Colors.borderLight, paddingTop: 8, marginTop: 4 },
  notifHistoryToggle: { flexDirection: "row", alignItems: "center" },
  notifHistorySummary: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, flex: 1 },
  notifHistoryList: { marginTop: 8, gap: 6 },
  notifHistoryRow: { flexDirection: "row", alignItems: "flex-start" },
  notifHistoryText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1, lineHeight: 17 },

  pdfContainer: { flex: 1, backgroundColor: "#fff" },
  pdfHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.primary, paddingHorizontal: 16, paddingBottom: 14 },
  pdfTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  pdfClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },

  emailModalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  emailModalSheet: { backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 24, paddingTop: 16 },
  emailModalHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.borderLight, alignSelf: "center", marginBottom: 16 },
  emailModalTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8 },
  emailModalSubtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 19, marginBottom: 16 },
  emailModalInput: { borderWidth: 1.5, borderColor: Colors.borderLight, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 8, backgroundColor: "#FAFAFA" },
  emailSuggestionsContainer: { borderWidth: 1, borderColor: Colors.borderLight, borderRadius: 12, marginBottom: 14, overflow: "hidden" },
  emailSuggestionsHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#F7F7F7", borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  emailSuggestionsLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textLight, textTransform: "uppercase" as const, letterSpacing: 0.5 },
  emailSuggestionsClearAll: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.primary },
  emailSuggestionRow: { flexDirection: "row", alignItems: "center", paddingLeft: 12, paddingRight: 8, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  emailSuggestionMain: { flex: 1, flexDirection: "row", alignItems: "center" },
  emailSuggestionText: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  emailSuggestionDeleteBtn: { paddingHorizontal: 6, paddingVertical: 4, marginLeft: 8 },
  emailModalActions: { flexDirection: "row", gap: 10, marginBottom: 10 },
  emailPreviewBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1.5, borderColor: Colors.primary, borderRadius: 14, paddingVertical: 14 },
  emailPreviewBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  emailModalBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14 },
  emailModalBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  emailModalCancel: { alignItems: "center", paddingVertical: 10, marginBottom: 4 },
  emailModalCancelText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  rxPreviewContainer: { flex: 1, backgroundColor: "#fff" },
  rxPreviewHeader: { flexDirection: "row", alignItems: "center", backgroundColor: Colors.primary, paddingHorizontal: 16, paddingBottom: 14, gap: 12 },
  rxPreviewBackBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  rxPreviewTitleWrapper: { flex: 1, justifyContent: "center" },
  rxPreviewTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
  rxPreviewRecipient: { fontSize: 12, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.8)", marginTop: 1 },
  rxPreviewSendBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(255,255,255,0.25)", borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  rxPreviewSendText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
