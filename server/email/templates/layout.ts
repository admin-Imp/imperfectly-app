import { getAppBaseUrl } from "../mailer";

export const BRAND = {
  name: "Imperfectly",
  primary: "#FF6B2C",
  primaryDark: "#F97316",
  text: "#1A1A1A",
  muted: "#6B7280",
  border: "#E5E7EB",
  bg: "#F8F8F8",
  cardBg: "#FFFFFF",
  contactEmail: "admin@imperfectly.co",
  websiteUrl: "https://imperfectly.co",
  address: "Imperfectly • Mental Wellness Platform",
};

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function ctaButton(href: string, label: string): string {
  return `
    <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:24px 0;">
      <tr>
        <td bgcolor="${BRAND.primary}" style="border-radius:10px;">
          <a href="${escapeHtml(href)}" target="_blank" rel="noopener"
             style="display:inline-block;padding:14px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
            ${escapeHtml(label)}
          </a>
        </td>
      </tr>
    </table>
  `;
}

export function detailsTable(rows: { label: string; value: string }[]): string {
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:12px;border-collapse:separate;overflow:hidden;margin:8px 0 16px;">
      ${rows
        .map(
          (r, i) => `
        <tr>
          <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:13px;color:${BRAND.muted};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;width:38%;border-bottom:1px solid ${BRAND.border};">
            ${escapeHtml(r.label)}
          </td>
          <td style="padding:12px 16px;background:${i % 2 === 0 ? "#FAFAFA" : "#FFFFFF"};font-size:14px;color:${BRAND.text};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-weight:500;border-bottom:1px solid ${BRAND.border};">
            ${escapeHtml(r.value)}
          </td>
        </tr>
      `,
        )
        .join("")}
    </table>
  `;
}

export type LayoutOpts = {
  preheader?: string;
  ctaLabel?: string;
  ctaHref?: string;
};

export function layout(bodyHtml: string, opts: LayoutOpts = {}): string {
  const baseUrl = getAppBaseUrl();
  const logoUrl = `${baseUrl}/assets/logo.png`;
  const preheader = opts.preheader ?? "";
  const cta =
    opts.ctaHref && opts.ctaLabel ? ctaButton(opts.ctaHref, opts.ctaLabel) : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="x-apple-disable-message-reformatting" />
    <title>${escapeHtml(BRAND.name)}</title>
  </head>
  <body style="margin:0;padding:0;background:${BRAND.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND.text};-webkit-text-size-adjust:100%;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      ${escapeHtml(preheader)}
    </div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${BRAND.bg};">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"
            style="max-width:600px;width:100%;background:${BRAND.cardBg};border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.04);">
            <tr>
              <td style="background:linear-gradient(135deg, ${BRAND.primary} 0%, ${BRAND.primaryDark} 100%);padding:28px 32px;" align="left">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td align="left">
                      <img src="${logoUrl}" alt="${escapeHtml(BRAND.name)}" width="48" height="48"
                        style="display:block;border:0;border-radius:10px;background:#ffffff;padding:6px;" />
                    </td>
                    <td align="right" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#ffffff;font-size:18px;font-weight:600;letter-spacing:0.2px;">
                      ${escapeHtml(BRAND.name)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND.text};font-size:15px;line-height:1.55;">
                ${bodyHtml}
                ${cta}
              </td>
            </tr>
            <tr>
              <td style="padding:24px 32px;background:#FAFAFA;border-top:1px solid ${BRAND.border};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND.muted};font-size:12px;line-height:1.6;" align="center">
                <div style="margin-bottom:6px;font-weight:600;color:${BRAND.text};">${escapeHtml(BRAND.name)}</div>
                <div>${escapeHtml(BRAND.address)}</div>
                <div style="margin-top:6px;">
                  Need help? <a href="mailto:${BRAND.contactEmail}" style="color:${BRAND.primary};text-decoration:none;">${BRAND.contactEmail}</a>
                  &nbsp;·&nbsp;
                  <a href="${BRAND.websiteUrl}" style="color:${BRAND.primary};text-decoration:none;">imperfectly.co</a>
                </div>
                <div style="margin-top:12px;color:#9CA3AF;">
                  You are receiving this email because you have an account or active booking with ${escapeHtml(BRAND.name)}.
                  To stop receiving these emails, please reply with "unsubscribe".
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function textWrap(lines: string[]): string {
  return lines.filter((l) => l !== undefined && l !== null).join("\n");
}
