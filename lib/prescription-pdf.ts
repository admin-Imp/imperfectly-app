import { Platform } from "react-native";
import { format } from "date-fns";
import * as FileSystem from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Asset } from "expo-asset";
import { getApiUrl } from "@/lib/query-client";

export type RxItem = {
  id: number; status: string; consultationType?: string | null;
  chiefComplaint?: string | null; medications?: string | null;
  nextFollowUp?: string | null; expiryDate?: string | null; createdAt: string;
  vitals?: string | null; comorbidities?: string | null;
  pastTreatmentHistory?: string | null; provisionalDiagnosis?: string | null;
  investigationsAdvised?: string | null; therapyAdvised?: string | null;
  notificationHistory?: { sentAt: Date | string; sentToEmail: string }[];
  expiryReminderSentAt?: string | null;
};

export type ExpertProfile = {
  name: string;
  expertType?: string | null;
  qualifications?: string[] | null;
  registrationNumber?: string | null;
  stampUrl?: string | null;
  area?: string | null;
  city?: string | null;
  email?: string | null;
};

export type MedRow = {
  id: string; name: string; strength: string;
  dose: string; frequency: string; duration: string; instructions: string;
};

export type BasicPatientInfo = {
  name?: string | null;
  age?: number | string | null;
  gender?: string | null;
  chiefComplaint?: string | null;
};

export async function generateAndSharePrescriptionPdf(
  rxItem: RxItem,
  patient: BasicPatientInfo | null,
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

  let logoSrc = "";
  try {
    const logoAsset = Asset.fromModule(require("../assets/imperfectly-logo.jpg"));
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
  } catch { /* omit */ }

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
    ? expertProfile!.qualifications!.join(", ") : "";
  const specialty = expertProfile?.expertType || "Consultant";
  const regNo = expertProfile?.registrationNumber || "";
  const consultShort = rxItem.consultationType || "Tele-Consultation";

  const vitalsHtml = vitals
    ? (["height", "weight", "temperature", "pulse", "spo2", "bp"] as const)
        .filter(k => vitals[k])
        .map(k => `<div class="vital-chip"><span class="vk">${vitalsLabels[k]}</span><span class="vv">${vitals[k]}</span></div>`)
        .join("") : "";

  const medsRows = medsData.length > 0
    ? medsData.map((m, i) => `
      <tr class="${i % 2 === 1 ? "alt" : ""}">
        <td class="med-name">${m.name || "—"}</td>
        <td>${(m as any).strength || "—"}</td>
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
*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;color-adjust:exact !important;}
body{font-family:'Helvetica Neue',Arial,Helvetica,sans-serif;font-size:10px;color:#1a1a1a;background:#fff;-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;}
.page{width:100%;max-width:794px;margin:0 auto;}
.top-bar{height:3px;background-color:#1a1a1a !important;width:100%;}
.hdr{display:flex;justify-content:center;align-items:center;padding:20px 36px 16px;}
.logo-img{width:80px;height:auto;display:block;}
.logo-fallback{font-size:17px;font-weight:bold;color:#1a1a1a !important;letter-spacing:1px;line-height:1.2;}
.logo-tag{font-size:7px;color:#999;letter-spacing:0.5px;margin-top:2px;}
.clinic-block{text-align:right;}
.clinic-name{font-size:13px;font-weight:bold;color:#1a1a1a !important;margin-bottom:4px;}
.clinic-line{font-size:8.5px;color:#555;line-height:1.9;}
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
</style></head><body>
<div class="page">
  <div class="top-bar"></div>
  <div class="hdr">
    ${logoSrc
      ? `<img src="${logoSrc}" class="logo-img" alt="Imperfectly"/>`
      : `<div class="logo-fallback">IMPERFECTLY</div><div class="logo-tag">FOR PERFECT MIND WISDOM</div>`}
  </div>
  <div class="hdr-divider"></div>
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
  <div class="body">
    ${vitalsHtml ? `<div class="sec-hdr"><div class="sec-title">Vitals</div><div class="sec-line"></div></div><div class="vitals-grid">${vitalsHtml}</div>` : ""}
    ${rxItem.chiefComplaint ? `<div class="sec-hdr"><div class="sec-title">Chief Complaint</div><div class="sec-line"></div></div><div class="sec-body">${rxItem.chiefComplaint}</div>` : ""}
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
    </div>` : ""}
    <div class="rx-sym">&#x211E;</div>
    <table class="mt">
      <thead><tr><th>Medicine</th><th>Strength</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead>
      <tbody>${medsRows}</tbody>
    </table>
    ${(invData || therapyData) ? `
    <div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Advice &amp; Investigations</div><div class="sec-line"></div></div>
    <div class="two-col">
      ${invData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Investigations Advised:</span> ${[...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}
      ${therapyData ? `<div class="col"><div class="sec-body"><span class="sec-lbl">Therapy Advised:</span> ${[...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") || "—"}</div></div>` : "<div class='col'></div>"}
    </div>` : ""}
    ${rxItem.nextFollowUp ? `<div class="sec-hdr" style="margin-top:16px;"><div class="sec-title">Follow-Up</div><div class="sec-line"></div></div><div class="sec-body">Next follow-up: <strong>${rxItem.nextFollowUp}</strong></div>` : ""}
  </div>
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
  <div class="disclaimer">
    <div class="disc-title">Important Notice &mdash; Not Valid for Medico-Legal Cases (Identity Not Verified)</div>
    <div class="disc-body">Psycho education has been provided regarding the nature of the illness and its outcome. The patient has been counselled on possible side effects of medicines and necessary precautions. Attendants are advised to closely observe the patient at all times and not leave them alone due to the risk of self-harm or aggression. Medicines are prescribed only for the mentioned period or until the next visit, whichever is earlier, and should be kept away from the patient and given under proper supervision. In case of any side effects, deterioration or adverse reactions, the patient should be taken to the nearest hospital immediately. Kindly inform your doctor if pregnant, breastfeeding or having any known illness or allergies. Do not drive or operate heavy machinery.</div>
  </div>
  <div class="co-foot">
    <div class="co-name">Imperfectly Tech Pvt. Ltd.</div>
    <div class="co-sub">C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017 &nbsp;&middot;&nbsp; +91 8448073838 &nbsp;&middot;&nbsp; hello@imperfectly.co &nbsp;&middot;&nbsp; www.imperfectly.co</div>
  </div>
</div>
</body></html>`;

  if (Platform.OS === "web") {
    if (mode === "download") {
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `prescription-${rxNo}.html`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else {
      if (onHtml) {
        onHtml(html);
      } else {
        const win = window.open("", "_blank");
        if (win) { win.document.write(html); win.document.close(); }
      }
    }
  } else {
    const { uri } = await Print.printToFileAsync({ html, base64: false });
    await Sharing.shareAsync(uri, {
      mimeType: "application/pdf",
      dialogTitle: "View Prescription",
      UTI: "com.adobe.pdf",
    });
  }
}
