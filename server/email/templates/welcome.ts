import fs from "fs";
import path from "path";
import { layout, escapeHtml, textWrap, BRAND } from "./layout";

export type WelcomePatientPayload = {
  fullName: string;
  email: string;
};

export function welcomePatient(p: WelcomePatientPayload) {
  const subject = `Welcome to ${BRAND.name}, ${p.fullName.split(" ")[0]}!`;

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
    `— The Imperfectly Team`,
  ]);

  return { subject, html, text };
}

export type ExpertPatientWelcomePayload = {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
  expertName?: string;
};

export function expertPatientWelcome(p: ExpertPatientWelcomePayload) {
  const subject = `Welcome to ${BRAND.name} — Your Account Details`;

  const html = layout(
    `
    <h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Welcome to ${escapeHtml(BRAND.name)}, ${escapeHtml(p.fullName.split(" ")[0])} 🌿
    </h1>
    <p style="margin:0 0 20px;color:${BRAND.muted};font-size:15px;line-height:1.6;">
      ${p.expertName ? `Your wellness expert, <strong style="color:${BRAND.text};">${escapeHtml(p.expertName)}</strong>, has registered you on ${BRAND.name}.` : `An expert has registered you on ${BRAND.name}.`}
      Here are your account details — please keep them safe.
    </p>
    <h3 style="margin:0 0 8px;font-size:15px;font-weight:600;color:${BRAND.text};">Your Registration Details</h3>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:12px;border-collapse:separate;overflow:hidden;margin:0 0 20px;">
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};width:38%;border-bottom:1px solid ${BRAND.border};">Name</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:14px;font-weight:600;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.fullName)}</td>
      </tr>
      <tr>
        <td style="padding:12px 16px;font-size:13px;color:${BRAND.muted};border-bottom:1px solid ${BRAND.border};">Email ID</td>
        <td style="padding:12px 16px;font-size:14px;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.email)}</td>
      </tr>
      ${p.phone ? `
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};border-bottom:1px solid ${BRAND.border};">Phone Number</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:14px;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.phone)}</td>
      </tr>` : ""}
      <tr>
        <td style="padding:12px 16px;font-size:13px;color:${BRAND.muted};">Password</td>
        <td style="padding:12px 16px;font-size:15px;font-weight:700;color:${BRAND.primary};font-family:monospace,monospace;letter-spacing:1px;">${escapeHtml(p.password)}</td>
      </tr>
    </table>
    <p style="margin:0 0 16px;color:${BRAND.muted};font-size:13px;line-height:1.6;">
      Download the <strong style="color:${BRAND.text};">Imperfectly</strong> app and log in with the credentials above.
      We recommend changing your password after your first login.
    </p>
    `,
    {
      preheader: `Your Imperfectly account is ready. Here are your login credentials.`,
      ctaLabel: "Open Imperfectly",
      ctaHref: BRAND.websiteUrl,
    },
  );

  const text = textWrap([
    `Welcome to ${BRAND.name}, ${p.fullName}!`,
    ``,
    p.expertName
      ? `Your wellness expert ${p.expertName} has registered you on ${BRAND.name}.`
      : `An expert has registered you on ${BRAND.name}.`,
    ``,
    `Your Registration Details`,
    `──────────────────────────`,
    `Name         : ${p.fullName}`,
    `Email ID     : ${p.email}`,
    p.phone ? `Phone Number : ${p.phone}` : "",
    `Password     : ${p.password}`,
    ``,
    `Download the Imperfectly app and log in with the above credentials.`,
    `We recommend changing your password after your first login.`,
    ``,
    `— The Imperfectly Team`,
  ]);

  return { subject, html, text };
}

export type WelcomeExpertPayload = {
  name: string;
  email: string;
  password: string;
};

export function welcomeExpert(p: WelcomeExpertPayload) {
  const subject = `Welcome to ${BRAND.name} — Your Expert Account Details`;

  // CID inline attachment — most reliable cross-client approach (Gmail, Outlook, Apple Mail)
  let logoBuf: Buffer | null = null;
  try { logoBuf = fs.readFileSync(path.join(process.cwd(), "assets", "imperfectly-logo.jpg")); } catch { /* optional */ }

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <meta name="x-apple-disable-message-reformatting"/>
  <title>Welcome to Imperfectly</title>
</head>
<body style="margin:0;padding:0;background:#F4F4F7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1A1A1A;-webkit-text-size-adjust:100%;">

  <!-- Preheader -->
  <div style="display:none;max-height:0;overflow:hidden;color:transparent;opacity:0;">
    Welcome aboard — your Imperfectly expert account is ready. Start creating impact from day one.
  </div>

  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#F4F4F7;">
    <tr>
      <td align="center" style="padding:32px 12px;">

        <!-- Outer card -->
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"
          style="max-width:600px;width:100%;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">

          <!-- ── HERO HEADER ── -->
          <tr>
            <td style="background:linear-gradient(135deg,#FF6B22 0%,#FF8C42 50%,#FFB347 100%);padding:0;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="center" style="padding:40px 32px 32px;">
                    <!-- Logo -->
                    ${logoBuf
                      ? `<img src="cid:imperfectly-logo" alt="Imperfectly" width="80" height="80"
                          style="display:block;border-radius:16px;border:3px solid rgba(255,255,255,0.4);margin:0 auto 20px;background:#fff;"/>`
                      : `<div style="width:80px;height:80px;border-radius:16px;background:rgba(255,255,255,0.25);margin:0 auto 20px;font-size:32px;text-align:center;line-height:80px;">🌿</div>`}
                    <!-- Brand name -->
                    <div style="font-size:13px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:rgba(255,255,255,0.85);margin-bottom:16px;">
                      IMPERFECTLY
                    </div>
                    <!-- Headline -->
                    <h1 style="margin:0;font-size:30px;font-weight:800;color:#ffffff;letter-spacing:-0.5px;line-height:1.25;">
                      Welcome aboard 🌿
                    </h1>
                    <p style="margin:12px 0 0;font-size:15px;color:rgba(255,255,255,0.88);line-height:1.5;">
                      Your expert account is ready
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- ── BODY ── -->
          <tr>
            <td style="padding:36px 36px 0;">

              <!-- Greeting -->
              <p style="margin:0 0 18px;font-size:16px;font-weight:600;color:#1A1A1A;">
                Hi ${escapeHtml(p.name)},
              </p>
              <p style="margin:0 0 16px;font-size:15px;color:#4B5563;line-height:1.75;">
                We're excited to welcome you to <strong style="color:#FF6B22;">Imperfectly</strong> — where your expertise can truly transform lives and support meaningful mental wellness journeys.
              </p>
              <p style="margin:0 0 24px;font-size:15px;color:#4B5563;line-height:1.75;">
                Manage appointments, connect with patients, provide care, maintain patient records, and access ready-to-use built-in tools. Deep dive into holistic patient care with an integrated system designed to connect mental health professionals for enhanced patient outcomes. Create customized packages, streamline your workflow, and grow your practice — all in one seamless platform.
              </p>

              <!-- CTA highlight box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 32px;">
                <tr>
                  <td style="background:linear-gradient(135deg,#FFF7F3 0%,#FFF3EC 100%);border-left:4px solid #FF6B22;border-radius:0 10px 10px 0;padding:16px 20px;">
                    <p style="margin:0;font-size:15px;font-weight:600;color:#FF6B22;line-height:1.6;">
                      Set up your profile, update your availability, and start creating impact from day one 🧡
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Credentials heading -->
              <p style="margin:0 0 10px;font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#9CA3AF;">
                Your Login Details
              </p>

              <!-- Credentials table -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
                style="border:1px solid #E5E7EB;border-radius:12px;border-collapse:separate;overflow:hidden;margin:0 0 28px;">
                <tr>
                  <td style="padding:13px 18px;background:#F9FAFB;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#9CA3AF;width:36%;border-bottom:1px solid #E5E7EB;">Expert Name</td>
                  <td style="padding:13px 18px;background:#F9FAFB;font-size:14px;font-weight:600;color:#1A1A1A;border-bottom:1px solid #E5E7EB;">${escapeHtml(p.name)}</td>
                </tr>
                <tr>
                  <td style="padding:13px 18px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#9CA3AF;border-bottom:1px solid #E5E7EB;">Email (Login ID)</td>
                  <td style="padding:13px 18px;font-size:14px;color:#1A1A1A;border-bottom:1px solid #E5E7EB;">${escapeHtml(p.email)}</td>
                </tr>
                <tr>
                  <td style="padding:13px 18px;background:#F9FAFB;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#9CA3AF;">Password</td>
                  <td style="padding:13px 18px;background:#F9FAFB;font-size:15px;font-weight:700;color:#FF6B22;font-family:'Courier New',Courier,monospace;letter-spacing:1.5px;">${escapeHtml(p.password)}</td>
                </tr>
              </table>

              <!-- Password tip -->
              <p style="margin:0 0 32px;font-size:13px;color:#9CA3AF;line-height:1.6;">
                🔒 We recommend updating your password from the Profile screen after your first login.
              </p>

              <!-- Download heading -->
              <p style="margin:0 0 12px;font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#9CA3AF;">
                Download the App
              </p>

              <!-- App store buttons -->
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 36px;">
                <tr>
                  <td style="padding-right:10px;padding-bottom:8px;">
                    <a href="https://apps.apple.com/in/app/imperfectly/id6761806990"
                      style="display:inline-block;background:#1A1A1A;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:11px 20px;border-radius:10px;letter-spacing:0.2px;">
                      🍎 App Store
                    </a>
                  </td>
                  <td style="padding-bottom:8px;">
                    <a href="https://play.google.com/store/apps/details?id=com.imperfectly.app&pcampaignid=web_share"
                      style="display:inline-block;background:#1A1A1A;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:11px 20px;border-radius:10px;letter-spacing:0.2px;">
                      🤖 Google Play
                    </a>
                  </td>
                </tr>
              </table>

            </td>
          </tr>

          <!-- ── SIGN-OFF ── -->
          <tr>
            <td style="padding:28px 36px;background:linear-gradient(135deg,#FFF7F3 0%,#FFFAF7 100%);border-top:1px solid #FFE8D9;">
              <p style="margin:0 0 4px;font-size:15px;font-weight:700;color:#FF6B22;">
                Welcome to the Imperfectly expert community!
              </p>
              <p style="margin:0;font-size:14px;color:#6B7280;">
                Team Imperfectly
              </p>
            </td>
          </tr>

          <!-- ── FOOTER ── -->
          <tr>
            <td style="padding:20px 36px;background:#F9FAFB;border-top:1px solid #E5E7EB;" align="center">
              <p style="margin:0 0 4px;font-size:12px;font-weight:600;color:#1A1A1A;">Imperfectly Tech Pvt. Ltd.</p>
              <p style="margin:0 0 8px;font-size:11px;color:#9CA3AF;">Imperfectly • Mental Wellness Platform</p>
              <p style="margin:0 0 10px;font-size:11px;color:#9CA3AF;">
                <a href="mailto:admin@imperfectly.co" style="color:#FF6B22;text-decoration:none;">admin@imperfectly.co</a>
                &nbsp;·&nbsp;
                <a href="https://imperfectly.co" style="color:#FF6B22;text-decoration:none;">imperfectly.co</a>
              </p>
              <p style="margin:0;font-size:10px;color:#D1D5DB;line-height:1.6;">
                You are receiving this email because an expert account was created for you on Imperfectly.<br/>
                To stop receiving these emails, please reply with "unsubscribe".
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = textWrap([
    `Welcome aboard 🌿`,
    ``,
    `Hi ${p.name},`,
    ``,
    `We're excited to welcome you to ${BRAND.name} — where your expertise can truly transform lives and support meaningful mental wellness journeys.`,
    ``,
    `Manage appointments, connect with patients, provide care, maintain patient records, and access ready-to-use built-in tools. Deep dive into holistic patient care with an integrated system designed to connect mental health professionals for enhanced patient outcomes. Create customized packages, streamline your workflow, and grow your practice — all in one seamless platform.`,
    ``,
    `Set up your profile, update your availability, and start creating impact from day one 🧡`,
    ``,
    `── Your Login Details ──`,
    ``,
    `Expert Name  : ${p.name}`,
    `Email        : ${p.email}`,
    `Password     : ${p.password}`,
    ``,
    `🔒 We recommend changing your password after your first login.`,
    ``,
    `── Download the App ──`,
    ``,
    `iOS     → https://apps.apple.com/in/app/imperfectly/id6761806990`,
    `Android → https://play.google.com/store/apps/details?id=com.imperfectly.app`,
    ``,
    `Welcome to the Imperfectly expert community!`,
    `Team Imperfectly`,
  ]);

  const attachments = logoBuf
    ? [{ filename: "imperfectly-logo.jpg", content: logoBuf, contentType: "image/jpeg", cid: "imperfectly-logo" }]
    : [];

  return { subject, html, text, attachments };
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
