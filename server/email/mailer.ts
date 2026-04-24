import nodemailer, { type Transporter } from "nodemailer";

export const FROM_ADDRESS = `Imperfectly <notifications@imperfectlytech.com>`;
export const ADMIN_BCC = ["tisqhealth24@gmail.com", "admin@imperfectly.co"];

export type SendArgs = {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  bcc?: string | string[];
  replyTo?: string;
  // When true, the global ADMIN_BCC is NOT applied. Use for security-sensitive
  // mail (password resets, anything containing one-time auth tokens) so the
  // recipient is the only party who sees the link. Defaults to false to keep
  // the existing operational BCC behavior for routine notifications.
  suppressAdminBcc?: boolean;
};

export type SendResult = {
  ok: boolean;
  messageId?: string;
  skipped?: boolean;
  error?: string;
};

let cachedTransport: Transporter | null = null;
let warnedNoCreds = false;

function buildTransport(): Transporter | null {
  const host = process.env.SMTP_HOST;
  const portStr = process.env.SMTP_PORT;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !portStr || !user || !pass) {
    if (!warnedNoCreds) {
      console.warn(
        "[email] SMTP credentials not set (SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS) — outgoing emails will be logged but not sent.",
      );
      warnedNoCreds = true;
    }
    return null;
  }

  const port = parseInt(portStr, 10);
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
}

function getTransport(): Transporter | null {
  if (cachedTransport) return cachedTransport;
  cachedTransport = buildTransport();
  return cachedTransport;
}

function uniq(arr: string[]): string[] {
  return Array.from(new Set(arr.filter(Boolean).map((s) => s.trim())));
}

export async function sendMail(args: SendArgs): Promise<SendResult> {
  const toList = Array.isArray(args.to) ? args.to : [args.to];
  const bccExtra = args.bcc
    ? Array.isArray(args.bcc)
      ? args.bcc
      : [args.bcc]
    : [];
  // Sensitive mail (e.g. password reset) opts out of the global admin BCC so
  // one-time auth links never land in shared operational inboxes.
  const baseBcc = args.suppressAdminBcc ? [] : ADMIN_BCC;
  const bcc = uniq([...baseBcc, ...bccExtra]);
  const to = uniq(toList);

  const transport = getTransport();
  if (!transport) {
    console.log(
      `[email:noop] would send "${args.subject}" → to=${to.join(",")} bcc=${bcc.join(",")}`,
    );
    return { ok: false, skipped: true };
  }

  try {
    const info = await transport.sendMail({
      from: FROM_ADDRESS,
      to,
      bcc,
      replyTo: args.replyTo,
      subject: args.subject,
      html: args.html,
      text: args.text,
    });
    console.log(`[email] sent "${args.subject}" id=${info.messageId}`);
    return { ok: true, messageId: info.messageId };
  } catch (err: any) {
    console.error(`[email] FAILED "${args.subject}": ${err?.message || err}`);
    return { ok: false, error: err?.message || String(err) };
  }
}

export function fireAndForget(p: Promise<SendResult>, label = "email"): void {
  p.catch((err) => console.error(`[${label}] unexpected error:`, err));
}

export function getAppBaseUrl(): string {
  const explicit = process.env.APP_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  const replitDomains = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
  if (replitDomains) return `https://${replitDomains}`;
  const dev = process.env.REPLIT_DEV_DOMAIN;
  if (dev) return `https://${dev}`;
  return "https://imperfectly.co";
}
