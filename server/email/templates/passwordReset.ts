import { layout, escapeHtml, textWrap, BRAND } from "./layout";

export type PasswordResetPayload = {
  fullName: string;
  resetUrl: string;
  // Optional deep-link variant (e.g. imperfectly://reset-password?token=...)
  // that opens the native app when installed. Surfaced as a secondary CTA so
  // users who tap the email on a phone with the app can land directly in the
  // reset screen instead of bouncing through a browser tab.
  appResetUrl?: string;
  expiresInMinutes: number;
};

export function passwordReset(p: PasswordResetPayload) {
  const firstName = (p.fullName || "there").split(" ")[0];
  const subject = `Reset your ${BRAND.name} password`;

  const appLinkHtml = p.appResetUrl
    ? `
    <p style="margin:18px 0 6px;font-size:13px;color:${BRAND.muted};">
      On your phone with the ${BRAND.name} app installed? Open it directly:
    </p>
    <p style="margin:0 0 8px;font-size:13px;word-break:break-all;">
      <a href="${escapeHtml(p.appResetUrl)}" style="color:${BRAND.primary};text-decoration:none;">
        ${escapeHtml(p.appResetUrl)}
      </a>
    </p>
    `
    : "";

  const html = layout(
    `
    <h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Reset your password 🔐
    </h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:15px;">
      Hi ${escapeHtml(firstName)}, we received a request to reset the password
      for your ${BRAND.name} account. Tap the button below to choose a new password.
    </p>
    <p style="margin:0 0 4px;font-size:14px;color:${BRAND.text};">
      This link will expire in
      <strong style="color:${BRAND.text};">${p.expiresInMinutes} minutes</strong>
      and can only be used once.
    </p>
    <p style="margin:18px 0 6px;font-size:13px;color:${BRAND.muted};">
      If the button doesn't work, copy and paste this link into your browser:
    </p>
    <p style="margin:0 0 8px;font-size:13px;word-break:break-all;">
      <a href="${escapeHtml(p.resetUrl)}" style="color:${BRAND.primary};text-decoration:none;">
        ${escapeHtml(p.resetUrl)}
      </a>
    </p>
    ${appLinkHtml}
    <p style="margin:24px 0 0;color:${BRAND.muted};font-size:13px;">
      Didn't request a password reset? You can safely ignore this email —
      your password won't change unless you use the link above.
    </p>
    `,
    {
      preheader: `Reset your Imperfectly password. This link expires in ${p.expiresInMinutes} minutes.`,
      ctaLabel: "Reset Password",
      ctaHref: p.resetUrl,
    },
  );

  const textLines = [
    `Reset your ${BRAND.name} password`,
    ``,
    `Hi ${firstName},`,
    ``,
    `We received a request to reset the password for your ${BRAND.name} account.`,
    `Open this link to choose a new password:`,
    ``,
    p.resetUrl,
  ];
  if (p.appResetUrl) {
    textLines.push(
      ``,
      `On your phone with the ${BRAND.name} app installed, you can open it directly:`,
      p.appResetUrl,
    );
  }
  textLines.push(
    ``,
    `This link will expire in ${p.expiresInMinutes} minutes and can only be used once.`,
    ``,
    `If you didn't request a password reset, you can safely ignore this email — your password won't change.`,
    ``,
    `— The ${BRAND.name} Team`,
  );
  const text = textWrap(textLines);

  return { subject, html, text };
}
