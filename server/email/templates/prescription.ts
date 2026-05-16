import { layout, escapeHtml, textWrap, detailsTable, BRAND } from "./layout";

export type PrescriptionSharePayload = {
  recipientEmail: string;
  patientName: string;
  expertName: string;
  prescriptionId: number;
  date: string;
  consultationType?: string | null;
  nextFollowUp?: string | null;
};

export function prescriptionShare(p: PrescriptionSharePayload) {
  const subject = `Prescription from Imperfectly — ${p.date}`;

  const rows: { label: string; value: string }[] = [
    { label: "Prescription ID", value: `#${p.prescriptionId}` },
    { label: "Date", value: p.date },
    { label: "Patient", value: p.patientName },
    { label: "Prescribing Expert", value: p.expertName },
    ...(p.consultationType ? [{ label: "Consultation Type", value: p.consultationType }] : []),
    ...(p.nextFollowUp ? [{ label: "Next Follow-Up", value: p.nextFollowUp }] : []),
  ];

  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Prescription enclosed 📋</h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};">
      <strong style="color:${BRAND.text};">${escapeHtml(p.patientName)}</strong> has shared a prescription
      from <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong> via Imperfectly.
      The prescription PDF is attached to this email.
    </p>
    ${detailsTable(rows)}
    <p style="margin:20px 0 0;color:${BRAND.muted};font-size:13px;">
      This prescription was shared by the patient. For queries, contact
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    { preheader: `Prescription from ${p.expertName} shared by ${p.patientName}` },
  );

  const textLines = [
    `Prescription from Imperfectly`,
    ``,
    `${p.patientName} has shared a prescription from ${p.expertName}.`,
    `The prescription PDF is attached to this email.`,
    ``,
    `Prescription ID: #${p.prescriptionId}`,
    `Date: ${p.date}`,
    `Patient: ${p.patientName}`,
    `Prescribing Expert: ${p.expertName}`,
  ];
  if (p.consultationType) textLines.push(`Consultation Type: ${p.consultationType}`);
  if (p.nextFollowUp) textLines.push(`Next Follow-Up: ${p.nextFollowUp}`);
  textLines.push(``, `Questions? Contact us at ${BRAND.contactEmail}`);

  return { subject, html, text: textWrap(textLines) };
}

export type PrescriptionPayload = {
  patientName: string;
  patientEmail: string;
  expertName: string;
  prescriptionId: number;
  date: string;
  consultationType?: string | null;
  medications?: string | null;
  nextFollowUp?: string | null;
};

export type PrescriptionUpdatedPayload = {
  patientName: string;
  patientEmail: string;
  expertName: string;
  prescriptionId: number;
  updatedAt: string;
  consultationType?: string | null;
  medications?: string | null;
  nextFollowUp?: string | null;
};

export function prescriptionSubmitted(p: PrescriptionPayload) {
  const subject = `Your prescription is ready — ${p.date}`;

  const rows: { label: string; value: string }[] = [
    { label: "Prescription ID", value: `#${p.prescriptionId}` },
    { label: "Date", value: p.date },
    { label: "Prescribing Expert", value: p.expertName },
    ...(p.consultationType ? [{ label: "Consultation Type", value: p.consultationType }] : []),
    ...(p.nextFollowUp ? [{ label: "Next Follow-Up", value: p.nextFollowUp }] : []),
  ];

  const medicationsHtml = p.medications
    ? `
    <div style="margin:16px 0 0;">
      <p style="margin:0 0 6px;font-size:14px;font-weight:600;color:${BRAND.text};">Medications</p>
      <div style="background:#FAFAFA;border:1px solid ${BRAND.border};border-radius:10px;padding:14px 16px;font-size:14px;color:${BRAND.text};white-space:pre-wrap;line-height:1.6;">
        ${escapeHtml(p.medications)}
      </div>
    </div>`
    : "";

  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Your prescription is ready 📋</h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your expert
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong>
      has submitted a prescription for you. Please review the details below.
    </p>
    ${detailsTable(rows)}
    ${medicationsHtml}
    <p style="margin:20px 0 0;color:${BRAND.muted};font-size:13px;">
      If you have questions about your prescription, please reach out to your expert or contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `${p.expertName} has submitted a new prescription for you`,
    },
  );

  const textLines = [
    `Your prescription is ready`,
    ``,
    `Hi ${p.patientName},`,
    ``,
    `${p.expertName} has submitted a prescription for you.`,
    ``,
    `Prescription ID: #${p.prescriptionId}`,
    `Date: ${p.date}`,
    `Prescribing Expert: ${p.expertName}`,
  ];
  if (p.consultationType) textLines.push(`Consultation Type: ${p.consultationType}`);
  if (p.medications) {
    textLines.push(``, `Medications:`, p.medications);
  }
  if (p.nextFollowUp) textLines.push(``, `Next Follow-Up: ${p.nextFollowUp}`);
  textLines.push(``, `Questions? Contact us at ${BRAND.contactEmail}`);

  return { subject, html, text: textWrap(textLines) };
}

export function prescriptionUpdated(p: PrescriptionUpdatedPayload) {
  const subject = `Your prescription has been updated — ${p.updatedAt}`;

  const rows: { label: string; value: string }[] = [
    { label: "Prescription ID", value: `#${p.prescriptionId}` },
    { label: "Updated On", value: p.updatedAt },
    { label: "Prescribing Expert", value: p.expertName },
    ...(p.consultationType ? [{ label: "Consultation Type", value: p.consultationType }] : []),
    ...(p.nextFollowUp ? [{ label: "Next Follow-Up", value: p.nextFollowUp }] : []),
  ];

  const medicationsHtml = p.medications
    ? `
    <div style="margin:16px 0 0;">
      <p style="margin:0 0 6px;font-size:14px;font-weight:600;color:${BRAND.text};">Updated Medications</p>
      <div style="background:#FAFAFA;border:1px solid ${BRAND.border};border-radius:10px;padding:14px 16px;font-size:14px;color:${BRAND.text};white-space:pre-wrap;line-height:1.6;">
        ${escapeHtml(p.medications)}
      </div>
    </div>`
    : "";

  const html = layout(
    `
    <h1 style="margin:0 0 8px;font-size:22px;font-weight:700;">Your prescription has been updated ✏️</h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};">
      Hi ${escapeHtml(p.patientName.split(" ")[0])}, your expert
      <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong>
      has made changes to your prescription. Please review the updated details below.
    </p>
    ${detailsTable(rows)}
    ${medicationsHtml}
    <p style="margin:20px 0 0;color:${BRAND.muted};font-size:13px;">
      If you have questions about these changes, please reach out to your expert or contact us at
      <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};">${BRAND.contactEmail}</a>.
    </p>
    `,
    {
      preheader: `${p.expertName} has updated your prescription`,
    },
  );

  const textLines = [
    `Your prescription has been updated`,
    ``,
    `Hi ${p.patientName},`,
    ``,
    `${p.expertName} has made changes to your prescription.`,
    ``,
    `Prescription ID: #${p.prescriptionId}`,
    `Updated On: ${p.updatedAt}`,
    `Prescribing Expert: ${p.expertName}`,
  ];
  if (p.consultationType) textLines.push(`Consultation Type: ${p.consultationType}`);
  if (p.medications) {
    textLines.push(``, `Updated Medications:`, p.medications);
  }
  if (p.nextFollowUp) textLines.push(``, `Next Follow-Up: ${p.nextFollowUp}`);
  textLines.push(``, `Questions? Contact us at ${BRAND.contactEmail}`);

  return { subject, html, text: textWrap(textLines) };
}
