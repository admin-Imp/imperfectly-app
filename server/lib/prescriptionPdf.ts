import PDFDocument from "pdfkit";
import { format } from "date-fns";
import { existsSync } from "fs";
import path from "path";

type MedRow = { name?: string; strength?: string; dose?: string; frequency?: string; duration?: string; instructions?: string };

export type PrescriptionPdfInput = {
  id: number;
  createdAt: Date | string;
  consultationType?: string | null;
  vitals?: string | null;
  chiefComplaint?: string | null;
  comorbidities?: string | null;
  pastTreatmentHistory?: string | null;
  provisionalDiagnosis?: string | null;
  medications?: string | null;
  investigationsAdvised?: string | null;
  therapyAdvised?: string | null;
  nextFollowUp?: string | null;
  doctorName?: string | null;
  doctorExpertType?: string | null;
  doctorQualifications?: string[] | null;
  doctorRegistrationNumber?: string | null;
  patientName?: string | null;
  patientAge?: number | null;
  patientGender?: string | null;
};

const C = {
  primary: "#FF6B2C",
  text: "#1A1A1A",
  muted: "#6B7280",
  hairline: "#E5E7EB",
  light: "#F5F5F5",
};

function safeJson(v: string | null | undefined): any {
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

function safe(s: string | null | undefined): string {
  const t = String(s ?? "").trim();
  return t.length > 0 ? t : "—";
}

function drawHairline(doc: PDFKit.PDFDocument, y?: number): void {
  const yy = y ?? doc.y;
  doc.moveTo(48, yy).lineTo(doc.page.width - 48, yy).strokeColor(C.hairline).lineWidth(0.5).stroke();
}

export function buildPrescriptionPdf(input: PrescriptionPdfInput, output: NodeJS.WritableStream): void {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 48, bottom: 56, left: 48, right: 48 },
    info: { Title: `Prescription IMP-${new Date(input.createdAt).getFullYear()}-${String(input.id).padStart(4, "0")}`, Author: "Imperfectly" },
  });
  doc.pipe(output);

  const pageW = doc.page.width;
  const contentW = pageW - 96;
  const rxDate = new Date(input.createdAt);
  const rxYear = rxDate.getFullYear();
  const rxNo = `IMP-${rxYear}-${String(input.id).padStart(4, "0")}`;
  const doctorName = safe(input.doctorName);
  const specialty = safe(input.doctorExpertType) === "—" ? "Consultant" : safe(input.doctorExpertType);
  const quals = Array.isArray(input.doctorQualifications) && input.doctorQualifications.length > 0
    ? input.doctorQualifications.join(", ") : "";
  const regNo = input.doctorRegistrationNumber || "";

  const meds: MedRow[] = safeJson(input.medications) ?? [];
  const vitals = safeJson(input.vitals);
  const comorbData = safeJson(input.comorbidities);
  const invData = safeJson(input.investigationsAdvised);
  const therapyData = safeJson(input.therapyAdvised);

  const logoPath = path.join(process.cwd(), "assets", "imperfectly-logo.jpg");

  // ── Top bar ──
  doc.rect(0, 0, pageW, 4).fill(C.text);
  let y = 14;

  // ── Header ──
  if (existsSync(logoPath)) {
    try { doc.image(logoPath, 48, y, { width: 64 }); } catch { /* skip */ }
  }
  doc.font("Helvetica-Bold").fontSize(18).fillColor(C.text).text("IMPERFECTLY", 48, y + 2, { align: "center", width: contentW });

  y = 82;
  drawHairline(doc, y);
  y += 6;

  // ── Patient strip ──
  doc.rect(48, y, contentW, 68).fillColor(C.light).fill();
  doc.rect(48, y, contentW, 68).strokeColor(C.hairline).lineWidth(0.5).stroke();
  y += 10;

  doc.font("Helvetica-Bold").fontSize(8).fillColor(C.muted).text("PATIENT & CONSULTATION DETAILS", 58, y);
  y += 14;

  const col1 = 58;
  const col2 = 230;
  const col3 = 400;
  const labelW = 80;
  const lineH = 13;

  function kv(label: string, value: string, x: number, yy: number): void {
    doc.font("Helvetica").fontSize(8.5).fillColor(C.muted).text(label, x, yy, { width: labelW, lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(C.text).text(value, x + labelW, yy, { width: 120, lineBreak: false });
  }

  kv("Patient:", safe(input.patientName), col1, y);
  kv("Prescriber:", doctorName, col2, y);
  doc.font("Helvetica-Bold").fontSize(10).fillColor(C.text).text(rxNo, col3, y, { width: 140, align: "right", lineBreak: false });
  y += lineH;

  kv("Age:", input.patientAge ? `${input.patientAge} yrs` : "—", col1, y);
  kv("Specialty:", specialty, col2, y);
  doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(format(rxDate, "dd MMMM yyyy"), col3, y, { width: 140, align: "right", lineBreak: false });
  y += lineH;

  kv("Gender:", safe(input.patientGender), col1, y);
  kv("Type:", safe(input.consultationType) === "—" ? "Tele-Consultation" : safe(input.consultationType), col2, y);
  doc.font("Helvetica").fontSize(7.5).fillColor(C.muted).text(format(rxDate, "hh:mm a"), col3, y, { width: 140, align: "right", lineBreak: false });

  y = 160;
  drawHairline(doc, y);
  y += 14;

  function section(title: string): void {
    doc.font("Helvetica-Bold").fontSize(8).fillColor(C.muted).text(title.toUpperCase(), 48, y);
    const tw = doc.widthOfString(title.toUpperCase());
    const lx = 48 + tw + 6;
    doc.moveTo(lx, y + 4).lineTo(pageW - 48, y + 4).strokeColor(C.hairline).lineWidth(0.5).stroke();
    y += 16;
  }

  function bodyText(text: string): void {
    doc.font("Helvetica").fontSize(9.5).fillColor(C.text).text(text, 48, y, { width: contentW, lineBreak: true });
    y = doc.y + 6;
  }

  // ── Vitals ──
  if (vitals && Object.values(vitals).some(Boolean)) {
    section("Vitals");
    const vitalsLabels: Record<string, string> = { height: "Height", weight: "Weight", temperature: "Temperature", pulse: "Pulse", spo2: "SpO2", bp: "Blood Pressure" };
    const entries = Object.entries(vitals).filter(([, v]) => v);
    let vx = 48;
    entries.forEach(([k, v]) => {
      doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(vitalsLabels[k] || k, vx, y, { lineBreak: false });
      doc.font("Helvetica-Bold").fontSize(9).fillColor(C.text).text(String(v), vx, y + 11, { lineBreak: false });
      vx += 90;
      if (vx + 80 > pageW - 48) { vx = 48; y += 28; }
    });
    y += 28;
  }

  // ── Chief Complaint ──
  if (input.chiefComplaint) { section("Chief Complaint"); bodyText(input.chiefComplaint); }

  // ── Clinical Assessment ──
  const comorbStr = comorbData
    ? [...(comorbData.selected || []).filter((s: string) => s !== "Other"), comorbData.other].filter(Boolean).join(", ")
    : null;
  if (comorbStr || input.pastTreatmentHistory || input.provisionalDiagnosis) {
    section("Clinical Assessment");
    if (comorbStr) { doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Physical Comorbidities: ", 48, y, { lineBreak: false }).font("Helvetica").text(comorbStr); y = doc.y + 4; }
    if (input.pastTreatmentHistory) { doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Past Treatment History: ", 48, y, { lineBreak: false }).font("Helvetica").text(input.pastTreatmentHistory); y = doc.y + 4; }
    if (input.provisionalDiagnosis) { doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Provisional Diagnosis: ", 48, y, { lineBreak: false }).font("Helvetica").text(input.provisionalDiagnosis); y = doc.y + 4; }
    y += 4;
  }

  // ── Medications ──
  section("Medications");
  doc.font("Helvetica-Oblique").fontSize(22).fillColor(C.text).text("℞", 48, y);
  y = doc.y + 4;

  if (meds.length > 0) {
    const colWidths = [160, 60, 60, 80, 60, contentW - 420];
    const headers = ["Medicine", "Strength", "Dose", "Frequency", "Duration", "Instructions"];
    const rowH = 18;

    doc.rect(48, y, contentW, rowH).fill(C.text);
    let hx = 48;
    headers.forEach((h, i) => {
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#ffffff")
        .text(h.toUpperCase(), hx + 4, y + 5, { width: colWidths[i] - 6, lineBreak: false });
      hx += colWidths[i];
    });
    y += rowH;

    meds.forEach((m, idx) => {
      const cells = [m.name || "—", m.strength || "—", m.dose || "—", m.frequency || "—", m.duration || "—", m.instructions || "—"];
      const rowBg = idx % 2 === 1 ? C.light : "#ffffff";
      const maxCellLines = cells.reduce((max, cell, ci) => {
        const lines = Math.ceil(doc.font("Helvetica").fontSize(8.5).widthOfString(cell) / (colWidths[ci] - 8));
        return Math.max(max, lines);
      }, 1);
      const dynamicH = Math.max(rowH, maxCellLines * 11 + 8);
      doc.rect(48, y, contentW, dynamicH).fill(rowBg);
      doc.rect(48, y, contentW, dynamicH).strokeColor(C.hairline).lineWidth(0.3).stroke();
      let cx = 48;
      cells.forEach((cell, ci) => {
        doc.font("Helvetica").fontSize(8.5).fillColor(ci === 0 ? C.text : C.muted)
          .text(cell, cx + 4, y + 5, { width: colWidths[ci] - 8, lineBreak: true });
        cx += colWidths[ci];
      });
      y += dynamicH;
    });
    y += 8;
  } else {
    bodyText("No medications recorded.");
  }

  // ── Investigations & Therapy ──
  const invStr = invData ? [...(invData.selected || []).filter((s: string) => s !== "Other"), invData.other].filter(Boolean).join(", ") : null;
  const therapyStr = therapyData ? [...(therapyData.selected || []).filter((s: string) => s !== "Other"), therapyData.other].filter(Boolean).join(", ") : null;
  if (invStr || therapyStr) {
    section("Advice & Investigations");
    if (invStr) { doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Investigations Advised: ", 48, y, { lineBreak: false }).font("Helvetica").text(invStr); y = doc.y + 4; }
    if (therapyStr) { doc.font("Helvetica-Bold").fontSize(9.5).fillColor(C.text).text("Therapy Advised: ", 48, y, { lineBreak: false }).font("Helvetica").text(therapyStr); y = doc.y + 4; }
    y += 4;
  }

  // ── Follow-up ──
  if (input.nextFollowUp) {
    section("Follow-Up");
    bodyText(`Next follow-up: ${input.nextFollowUp}`);
  }

  // ── Signature ──
  y = doc.y + 16;
  drawHairline(doc, y);
  y += 10;

  const sigX = pageW - 48 - 180;
  doc.font("Helvetica-Bold").fontSize(10).fillColor(C.text).text(doctorName, sigX, y, { width: 180, align: "center" });
  if (quals) { doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(quals, sigX, doc.y + 2, { width: 180, align: "center" }); }
  doc.font("Helvetica").fontSize(8).fillColor(C.muted).text(specialty, sigX, doc.y + 2, { width: 180, align: "center" });
  if (regNo) { doc.font("Helvetica").fontSize(7.5).fillColor(C.muted).text(`Reg. No.: ${regNo}`, sigX, doc.y + 2, { width: 180, align: "center" }); }

  // ── Disclaimer ──
  const discY = doc.page.height - 110;
  doc.rect(0, discY - 2, pageW, 4).fill(C.text);
  doc.font("Helvetica-Bold").fontSize(7).fillColor(C.text)
    .text("IMPORTANT NOTICE — Not Valid for Medico-Legal Cases (Identity Not Verified)", 48, discY + 8, { width: contentW });
  doc.font("Helvetica").fontSize(6.5).fillColor(C.muted)
    .text("Psycho education has been provided regarding the nature of the illness and its outcome. Medicines are prescribed only for the mentioned period. In case of side effects, please visit the nearest hospital immediately. Do not drive or operate heavy machinery.", 48, doc.y + 3, { width: contentW });

  doc.font("Helvetica-Bold").fontSize(8).fillColor(C.text).text("Imperfectly Tech Pvt. Ltd.", 48, doc.page.height - 36, { width: contentW, align: "center" });
  doc.font("Helvetica").fontSize(7).fillColor(C.muted).text("C-140, Sector 2, Palam Vihar, Gurugram, Haryana 122017  ·  +91 8448073838  ·  hello@imperfectly.co", 48, doc.y + 2, { width: contentW, align: "center" });

  doc.end();
}
