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

  const html = layout(
    `
    <h1 style="margin:0 0 16px;font-size:24px;font-weight:700;color:${BRAND.text};">
      Welcome aboard 🌿
    </h1>
    <p style="margin:0 0 14px;color:${BRAND.muted};font-size:15px;line-height:1.7;">
      We're excited to welcome you to <strong style="color:${BRAND.text};">${BRAND.name}</strong> — where your expertise can truly transform lives and support meaningful mental wellness journeys.
    </p>
    <p style="margin:0 0 14px;color:${BRAND.muted};font-size:15px;line-height:1.7;">
      Manage appointments, connect with patients, provide care, maintain patient records, and access ready-to-use built-in tools. Deep dive into holistic patient care with an integrated system designed to connect mental health professionals for enhanced patient outcomes. Create customized packages, streamline your workflow, and grow your practice — all in one seamless platform.
    </p>
    <p style="margin:0 0 28px;color:${BRAND.text};font-size:15px;font-weight:600;line-height:1.6;">
      Set up your profile, update your availability, and start creating impact from day one 💙
    </p>

    <h3 style="margin:0 0 8px;font-size:15px;font-weight:600;color:${BRAND.text};">Your Login Details</h3>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
      style="border:1px solid ${BRAND.border};border-radius:12px;border-collapse:separate;overflow:hidden;margin:0 0 24px;">
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};width:38%;border-bottom:1px solid ${BRAND.border};">Expert Name</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:14px;font-weight:600;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.name)}</td>
      </tr>
      <tr>
        <td style="padding:12px 16px;font-size:13px;color:${BRAND.muted};border-bottom:1px solid ${BRAND.border};">User ID (Email)</td>
        <td style="padding:12px 16px;font-size:14px;color:${BRAND.text};border-bottom:1px solid ${BRAND.border};">${escapeHtml(p.email)}</td>
      </tr>
      <tr>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:13px;color:${BRAND.muted};">Password</td>
        <td style="padding:12px 16px;background:#FAFAFA;font-size:15px;font-weight:700;color:${BRAND.primary};font-family:monospace,monospace;letter-spacing:1px;">${escapeHtml(p.password)}</td>
      </tr>
    </table>

    <h3 style="margin:0 0 12px;font-size:15px;font-weight:600;color:${BRAND.text};">Download the App</h3>
    <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
      <tr>
        <td style="padding-right:12px;">
          <a href="https://apps.apple.com/in/app/imperfectly/id6761806990"
            style="display:inline-block;background:${BRAND.text};color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px;">
            🍎 Download on App Store
          </a>
        </td>
        <td>
          <a href="https://play.google.com/store/apps/details?id=com.imperfectly.app&pcampaignid=web_share"
            style="display:inline-block;background:${BRAND.text};color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px;">
            🤖 Download on Google Play
          </a>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 24px;color:${BRAND.muted};font-size:13px;line-height:1.6;">
      Log in with your email and password above. We recommend updating your password from the Profile screen after your first login.
    </p>

    <p style="margin:0 0 4px;color:${BRAND.text};font-size:14px;font-weight:600;line-height:1.6;">
      Welcome to the Imperfectly expert community!
    </p>
    <p style="margin:0;color:${BRAND.muted};font-size:14px;line-height:1.6;">
      Team Imperfectly
    </p>
    `,
    {
      preheader: `Welcome aboard — your Imperfectly expert account is ready. Start creating impact from day one.`,
    },
  );

  const text = textWrap([
    `Welcome aboard 🌿`,
    ``,
    `We're excited to welcome you to ${BRAND.name} — where your expertise can truly transform lives and support meaningful mental wellness journeys.`,
    ``,
    `Manage appointments, connect with patients, provide care, maintain patient records, and access ready-to-use built-in tools. Deep dive into holistic patient care with an integrated system designed to connect mental health professionals for enhanced patient outcomes. Create customized packages, streamline your workflow, and grow your practice — all in one seamless platform.`,
    ``,
    `Set up your profile, update your availability, and start creating impact from day one 💙`,
    ``,
    `── Your Login Details ──`,
    ``,
    `Expert Name  : ${p.name}`,
    `User ID      : ${p.email}`,
    `Password     : ${p.password}`,
    ``,
    `Download the app:`,
    `iOS     → https://apps.apple.com/in/app/imperfectly/id6761806990`,
    `Android → https://play.google.com/store/apps/details?id=com.imperfectly.app`,
    ``,
    `We recommend changing your password after your first login.`,
    ``,
    `Welcome to the Imperfectly expert community!`,
    `Team Imperfectly`,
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
