import { layout, escapeHtml, textWrap, BRAND } from "./layout";
import { getAppBaseUrl, getAppOpenUrl } from "../mailer";

export type WelcomePatientPayload = {
  fullName: string;
  email: string;
};

export function welcomePatient(p: WelcomePatientPayload) {
  const subject = `Welcome to ${BRAND.name}, ${p.fullName.split(" ")[0]}!`;
  const cta = getAppOpenUrl("/");

  const html = layout(
    `
    <h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Welcome aboard, ${escapeHtml(p.fullName.split(" ")[0])} 🌿
    </h1>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:15px;">
      Thanks for joining ${BRAND.name} — your space to track moods, journal your thoughts,
      listen to calm music, take self-assessments, and book sessions with verified mental wellness experts.
    </p>
    <p style="margin:0 0 8px;font-size:15px;">Here are a few ways to get started:</p>
    <ul style="margin:0 0 16px;padding-left:20px;color:${BRAND.text};">
      <li style="margin-bottom:6px;">Log your first mood and start a streak</li>
      <li style="margin-bottom:6px;">Write a private journal entry</li>
      <li style="margin-bottom:6px;">Browse and book a verified expert</li>
      <li style="margin-bottom:6px;">Try a quick self-assessment (PHQ-9 / GAD-7)</li>
    </ul>
    <p style="margin:0;color:${BRAND.muted};font-size:14px;">
      Your account email: <strong style="color:${BRAND.text};">${escapeHtml(p.email)}</strong>
    </p>
    `,
    {
      preheader: `Welcome to Imperfectly. Your wellness journey starts here.`,
      ctaLabel: "Open the App",
      ctaHref: cta,
    },
  );

  const text = textWrap([
    `Welcome to ${BRAND.name}, ${p.fullName}!`,
    ``,
    `Thanks for joining Imperfectly — your space to track moods, journal, listen to calm music, take self-assessments, and book sessions with verified experts.`,
    ``,
    `Get started:`,
    `• Log your first mood`,
    `• Write a private journal entry`,
    `• Browse and book a verified expert`,
    `• Try a quick self-assessment (PHQ-9 / GAD-7)`,
    ``,
    `Account email: ${p.email}`,
    ``,
    `Open the app: ${cta}`,
    ``,
    `— The Imperfectly Team`,
  ]);

  return { subject, html, text };
}

export function welcomeAdminNotice(p: WelcomePatientPayload & { phone?: string; city?: string }) {
  const subject = `New patient signup: ${p.fullName}`;
  const html = layout(
    `
    <h2 style="margin:0 0 12px;font-size:20px;font-weight:700;color:${BRAND.text};">New patient registered</h2>
    <p style="margin:0 0 12px;color:${BRAND.muted};">A new user just created an account on Imperfectly.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid ${BRAND.border};border-radius:12px;overflow:hidden;">
      <tr><td style="padding:10px 14px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};width:35%;">Name</td><td style="padding:10px 14px;background:#FAFAFA;font-size:14px;font-weight:600;">${escapeHtml(p.fullName)}</td></tr>
      <tr><td style="padding:10px 14px;font-size:13px;color:${BRAND.muted};">Email</td><td style="padding:10px 14px;font-size:14px;">${escapeHtml(p.email)}</td></tr>
      ${p.phone ? `<tr><td style="padding:10px 14px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};">Phone</td><td style="padding:10px 14px;background:#FAFAFA;font-size:14px;">${escapeHtml(p.phone)}</td></tr>` : ""}
      ${p.city ? `<tr><td style="padding:10px 14px;font-size:13px;color:${BRAND.muted};">City</td><td style="padding:10px 14px;font-size:14px;">${escapeHtml(p.city)}</td></tr>` : ""}
    </table>
    `,
    { preheader: `New signup: ${p.fullName}` },
  );
  const text = textWrap([
    `New patient registered`,
    `Name: ${p.fullName}`,
    `Email: ${p.email}`,
    p.phone ? `Phone: ${p.phone}` : "",
    p.city ? `City: ${p.city}` : "",
  ]);
  return { subject, html, text };
}
