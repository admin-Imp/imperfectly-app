import PDFDocument from "pdfkit";
import { existsSync, readFileSync } from "fs";
import path from "path";

export type InvoiceServiceLine = {
  label: string;
  detail?: string;
  amount: number;
};

export type InvoicePdfInput = {
  invoiceNumber: string;
  bookingId: number | string | null;
  issueDate: Date;
  paymentMethod: string;
  patient: {
    name: string;
    email?: string | null;
    phone?: string | null;
  };
  service: {
    title: string;
    subtitle?: string | null;
    expertName?: string | null;
    expertType?: string | null;
    appointmentDate?: string | null;
    appointmentTime?: string | null;
    mode?: string | null;
  };
  amounts: {
    base: number;
    discount: number;
    finalAmount: number;
    walletPaise: number;
    razorpayPaise: number;
    couponCode?: string | null;
  };
  brand: {
    name: string;
    address: string;
    email: string;
    phone: string;
    logoPath?: string | null;
    website?: string | null;
  };
};

const COLORS = {
  primary: "#5B4FE8",
  text: "#222222",
  muted: "#6B7280",
  hairline: "#E5E7EB",
  rowAlt: "#F9FAFB",
  badge: "#EEF0FF",
};

function fmtPaise(paise: number): string {
  const rupees = (paise || 0) / 100;
  return "INR " + rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function safe(s: string | null | undefined): string {
  if (s === null || s === undefined) return "-";
  const t = String(s).trim();
  return t.length === 0 ? "-" : t;
}

function prettyPaymentMethod(m: string | null | undefined): string {
  const v = (m || "").toLowerCase();
  if (v === "wallet") return "Imperfectly Wallet";
  if (v === "razorpay") return "Razorpay (Online)";
  if (v === "wallet+razorpay") return "Wallet + Razorpay";
  if (!v) return "-";
  return m as string;
}

/**
 * Streams an A4 invoice PDF to the response.
 * The PDFKit document is finalised here — caller just needs to provide a
 * writable stream (e.g. an Express response with the right headers set).
 */
export function buildInvoicePdf(input: InvoicePdfInput, output: NodeJS.WritableStream): void {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 48, bottom: 56, left: 48, right: 48 },
    info: {
      Title: `Invoice ${input.invoiceNumber}`,
      Author: input.brand.name,
      Subject: "Booking Invoice",
    },
  });

  doc.pipe(output);

  // ---------- Header ----------
  const headerTop = doc.y;
  let logoPlaced = false;
  if (input.brand.logoPath && existsSync(input.brand.logoPath)) {
    try {
      doc.image(input.brand.logoPath, 48, headerTop, { fit: [80, 60] });
      logoPlaced = true;
    } catch {
      logoPlaced = false;
    }
  }

  const brandX = logoPlaced ? 140 : 48;
  doc
    .font("Helvetica-Bold")
    .fontSize(22)
    .fillColor(COLORS.primary)
    .text(input.brand.name, brandX, headerTop, { lineBreak: false });

  doc
    .font("Helvetica")
    .fontSize(9)
    .fillColor(COLORS.muted)
    .text(input.brand.address, brandX, headerTop + 28, { width: 280 });
  doc.text(`Email: ${input.brand.email}`, brandX, doc.y + 2);
  doc.text(`Phone: ${input.brand.phone}`, brandX, doc.y + 2);

  // Right-side INVOICE meta block
  const rightX = 360;
  let rightY = headerTop;
  doc
    .font("Helvetica-Bold")
    .fontSize(28)
    .fillColor(COLORS.text)
    .text("INVOICE", rightX, rightY, { width: 200, align: "right" });

  rightY = doc.y + 6;
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor(COLORS.muted)
    .text("Invoice No.", rightX, rightY, { width: 200, align: "right" });
  doc
    .font("Helvetica-Bold")
    .fontSize(12)
    .fillColor(COLORS.text)
    .text(input.invoiceNumber, rightX, doc.y + 1, { width: 200, align: "right" });

  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor(COLORS.muted)
    .text("Issued", rightX, doc.y + 6, { width: 200, align: "right" });
  doc
    .font("Helvetica")
    .fontSize(11)
    .fillColor(COLORS.text)
    .text(
      input.issueDate.toLocaleString("en-IN", {
        day: "2-digit", month: "short", year: "numeric",
        hour: "2-digit", minute: "2-digit", hour12: true,
      }),
      rightX, doc.y + 1, { width: 200, align: "right" },
    );

  if (input.bookingId !== null && input.bookingId !== undefined) {
    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor(COLORS.muted)
      .text("Booking ID", rightX, doc.y + 6, { width: 200, align: "right" });
    doc
      .font("Helvetica-Bold")
      .fontSize(11)
      .fillColor(COLORS.text)
      .text(`#${input.bookingId}`, rightX, doc.y + 1, { width: 200, align: "right" });
  }

  // Move the cursor below the taller of the two header columns.
  const headerBottom = Math.max(doc.y, headerTop + 110);
  doc.y = headerBottom + 12;

  // Divider
  doc
    .moveTo(48, doc.y)
    .lineTo(547, doc.y)
    .lineWidth(0.6)
    .strokeColor(COLORS.hairline)
    .stroke();

  doc.moveDown(1.2);

  // ---------- Billed To + Service columns ----------
  const cardTop = doc.y;
  const colWidth = 240;
  const leftColX = 48;
  const rightColX = 48 + colWidth + 19;

  // Billed to
  doc
    .font("Helvetica-Bold")
    .fontSize(10)
    .fillColor(COLORS.muted)
    .text("BILLED TO", leftColX, cardTop);
  doc
    .font("Helvetica-Bold")
    .fontSize(13)
    .fillColor(COLORS.text)
    .text(safe(input.patient.name), leftColX, doc.y + 4, { width: colWidth });
  doc.font("Helvetica").fontSize(10).fillColor(COLORS.text);
  if (input.patient.email) {
    doc.text(input.patient.email, leftColX, doc.y + 2, { width: colWidth });
  }
  if (input.patient.phone) {
    doc.text(input.patient.phone, leftColX, doc.y + 2, { width: colWidth });
  }
  const leftBottom = doc.y;

  // Service / appointment
  doc
    .font("Helvetica-Bold")
    .fontSize(10)
    .fillColor(COLORS.muted)
    .text("SERVICE", rightColX, cardTop);
  doc
    .font("Helvetica-Bold")
    .fontSize(13)
    .fillColor(COLORS.text)
    .text(safe(input.service.title), rightColX, doc.y + 4, { width: colWidth });
  doc.font("Helvetica").fontSize(10).fillColor(COLORS.text);
  if (input.service.subtitle) {
    doc.fillColor(COLORS.muted).text(input.service.subtitle, rightColX, doc.y + 2, { width: colWidth });
    doc.fillColor(COLORS.text);
  }
  if (input.service.expertName) {
    const expertLine = input.service.expertType
      ? `Expert: ${input.service.expertName} (${input.service.expertType})`
      : `Expert: ${input.service.expertName}`;
    doc.text(expertLine, rightColX, doc.y + 4, { width: colWidth });
  }
  const dateLine = [input.service.appointmentDate, input.service.appointmentTime]
    .filter(Boolean)
    .join(" at ");
  if (dateLine) {
    doc.text(`When: ${dateLine}`, rightColX, doc.y + 2, { width: colWidth });
  }
  if (input.service.mode) {
    doc.text(`Mode: ${input.service.mode}`, rightColX, doc.y + 2, { width: colWidth });
  }
  const rightBottom = doc.y;

  doc.y = Math.max(leftBottom, rightBottom) + 16;

  // ---------- Charges table ----------
  const tableLeft = 48;
  const tableRight = 547;
  const tableWidth = tableRight - tableLeft;
  const colDescX = tableLeft + 14;
  const colAmtX = tableRight - 14;

  // Table header
  const headerY = doc.y;
  doc
    .rect(tableLeft, headerY, tableWidth, 28)
    .fill(COLORS.primary);
  doc
    .font("Helvetica-Bold")
    .fontSize(10)
    .fillColor("#FFFFFF")
    .text("DESCRIPTION", colDescX, headerY + 9, { lineBreak: false });
  doc
    .font("Helvetica-Bold")
    .fontSize(10)
    .fillColor("#FFFFFF")
    .text("AMOUNT", tableLeft, headerY + 9, { width: tableWidth - 14, align: "right" });

  doc.y = headerY + 28;

  const drawRow = (label: string, sub: string | null, amount: string, opts?: { strong?: boolean; muted?: boolean; alt?: boolean }) => {
    const rowTop = doc.y;
    const rowH = sub ? 36 : 24;
    if (opts?.alt) {
      doc.rect(tableLeft, rowTop, tableWidth, rowH).fill(COLORS.rowAlt);
    }
    doc
      .font(opts?.strong ? "Helvetica-Bold" : "Helvetica")
      .fontSize(11)
      .fillColor(opts?.muted ? COLORS.muted : COLORS.text)
      .text(label, colDescX, rowTop + 7, { width: tableWidth - 120, lineBreak: false });
    if (sub) {
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text(sub, colDescX, rowTop + 21, { width: tableWidth - 120, lineBreak: false });
    }
    doc
      .font(opts?.strong ? "Helvetica-Bold" : "Helvetica")
      .fontSize(11)
      .fillColor(opts?.muted ? COLORS.muted : COLORS.text)
      .text(amount, tableLeft, rowTop + 7, { width: tableWidth - 14, align: "right", lineBreak: false });
    doc.y = rowTop + rowH;
    doc
      .moveTo(tableLeft, doc.y)
      .lineTo(tableRight, doc.y)
      .lineWidth(0.5)
      .strokeColor(COLORS.hairline)
      .stroke();
  };

  drawRow(
    safe(input.service.title),
    input.service.expertName ? `with ${input.service.expertName}` : null,
    fmtPaise(input.amounts.base),
  );

  if (input.amounts.discount > 0) {
    drawRow(
      "Discount" + (input.amounts.couponCode ? ` (${input.amounts.couponCode})` : ""),
      null,
      "- " + fmtPaise(input.amounts.discount),
      { alt: true, muted: true },
    );
  }

  if (input.amounts.walletPaise > 0) {
    drawRow(
      "Paid via Wallet",
      null,
      fmtPaise(input.amounts.walletPaise),
      { muted: true },
    );
  }
  if (input.amounts.razorpayPaise > 0) {
    drawRow(
      "Paid via Razorpay",
      null,
      fmtPaise(input.amounts.razorpayPaise),
      { muted: true, alt: input.amounts.walletPaise > 0 },
    );
  }

  // Total row (highlighted)
  const totalTop = doc.y;
  doc.rect(tableLeft, totalTop, tableWidth, 36).fill(COLORS.badge);
  doc
    .font("Helvetica-Bold")
    .fontSize(13)
    .fillColor(COLORS.primary)
    .text("TOTAL PAID", colDescX, totalTop + 11, { lineBreak: false });
  doc
    .font("Helvetica-Bold")
    .fontSize(15)
    .fillColor(COLORS.primary)
    .text(fmtPaise(input.amounts.finalAmount), tableLeft, totalTop + 9, { width: tableWidth - 14, align: "right", lineBreak: false });
  doc.y = totalTop + 36;

  // Payment method line
  doc.moveDown(0.6);
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor(COLORS.muted)
    .text(`Payment method: `, tableLeft, doc.y, { continued: true })
    .font("Helvetica-Bold")
    .fillColor(COLORS.text)
    .text(prettyPaymentMethod(input.paymentMethod));

  // ---------- Footer ----------
  // 100pt above page bottom leaves room for two 9pt lines below the
  // divider without crossing the bottom margin (which would force PDFKit
  // to spawn an empty page 2).
  const footerY = doc.page.height - 100;
  doc
    .moveTo(48, footerY)
    .lineTo(547, footerY)
    .lineWidth(0.5)
    .strokeColor(COLORS.hairline)
    .stroke();

  // Both footer lines are positioned absolutely so they never spill onto a
  // second page even when the table grew tall.
  doc
    .font("Helvetica")
    .fontSize(9)
    .fillColor(COLORS.muted)
    .text(
      "Thank you for choosing Imperfectly. This is a system-generated invoice and does not require a signature.",
      48,
      footerY + 12,
      { width: 499, align: "center", lineBreak: false },
    );
  doc.text(
    `For support, contact ${input.brand.email} or call ${input.brand.phone}.`,
    48,
    footerY + 30,
    { width: 499, align: "center", lineBreak: false },
  );

  doc.end();
}

/**
 * Convenience wrapper that resolves the bundled brand logo path.
 * Returns null when no logo file is present (the PDF builder falls back to
 * a logo-free header).
 */
export function resolveBrandLogoPath(): string | null {
  const candidates = [
    path.join(process.cwd(), "assets", "logo.png"),
    path.join(process.cwd(), "assets", "logo.jpg"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        // Touch the file to ensure it's readable; we don't need the contents
        // here (PDFKit reads the file itself).
        readFileSync(p);
        return p;
      } catch {
        continue;
      }
    }
  }
  return null;
}
