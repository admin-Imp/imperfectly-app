import { storage } from "../storage";
import { sendMail, fireAndForget } from "./mailer";
import {
  welcomePatient,
  welcomeAdminNotice,
  bookingPatient,
  bookingExpert,
  bookingAdmin,
  walletRechargePatient,
  walletRechargeAdmin,
  reminderPatient,
  reminderExpert,
  reminderStartingSoonPatient,
  reminderStartingSoonExpert,
  passwordReset,
  type BookingKind,
  type BookingPayload,
} from "./templates";

export type NotifyBookingArgs = {
  appointmentId: number;
  paymentMethod?: "wallet" | "razorpay" | "free";
  // All monetary fields below are in PAISE (1 INR = 100 paise) to match the
  // rest of the booking/payment pipeline (feePaise, Razorpay payData.amount,
  // wallet balance arithmetic). Templates convert to INR for display.
  amount?: number;
  discount?: number;
  finalAmount?: number;
  transactionId?: string;
};

export async function buildBookingPayload(
  args: NotifyBookingArgs,
): Promise<BookingPayload | null> {
  const appt = await storage.getAppointmentById(args.appointmentId);
  if (!appt) return null;

  const patient = await storage.getUserById(appt.userId);
  if (!patient) return null;

  // Resolve doctor — directly via doctorId, or indirectly via service/package
  let doctorId: number | null = appt.doctorId ?? null;
  let kind: BookingKind = "expert";
  let itemName = "Consultation";

  if (appt.serviceId) {
    kind = "service";
    const svc = await storage.getServiceById(appt.serviceId);
    if (svc) {
      itemName = svc.name || "Service";
      if (!doctorId && svc.doctorId) doctorId = svc.doctorId;
    }
  } else if (appt.packageId) {
    kind = "package";
    const pk = await storage.getPackageById(appt.packageId);
    if (pk) {
      itemName = pk.name || "Package";
      if (!doctorId && pk.doctorId) doctorId = pk.doctorId;
    }
  }

  let expertName = "Imperfectly Expert";
  let expertEmail: string | undefined;

  if (doctorId) {
    const doc = await storage.getDoctorById(doctorId);
    if (doc) {
      expertName = doc.name || expertName;
      expertEmail = doc.email || undefined;
      if (kind === "expert") {
        itemName = doc.expertType ? `${doc.expertType} Consultation` : "Consultation";
      }
    }
  }

  return {
    kind,
    bookingId: appt.id,
    patientName: patient.fullName,
    patientEmail: patient.email,
    patientPhone: patient.phone || undefined,
    expertName,
    expertEmail,
    itemName,
    appointmentDate: appt.appointmentDate,
    appointmentTime: appt.appointmentTime,
    mode: appt.mode,
    meetingLink: appt.meetingLink,
    notes: appt.notes,
    paymentMethod: args.paymentMethod,
    amount: args.amount,
    discount: args.discount,
    finalAmount: args.finalAmount,
    transactionId: args.transactionId,
  };
}

export function notifyBookingCreated(args: NotifyBookingArgs): void {
  fireAndForget(
    (async () => {
      const payload = await buildBookingPayload(args);
      if (!payload) return { ok: false, error: "no payload" } as const;

      // patient
      const pat = bookingPatient(payload);
      const patSend = sendMail({
        to: payload.patientEmail,
        subject: pat.subject,
        html: pat.html,
        text: pat.text,
      });

      // expert (only if email present)
      const expSend = payload.expertEmail
        ? sendMail({
            to: payload.expertEmail,
            subject: bookingExpert(payload).subject,
            html: bookingExpert(payload).html,
            text: bookingExpert(payload).text,
          })
        : Promise.resolve({ ok: false, skipped: true } as const);

      // admin
      const adm = bookingAdmin(payload);
      const admSend = sendMail({
        to: "admin@imperfectly.co",
        subject: adm.subject,
        html: adm.html,
        text: adm.text,
      });

      await Promise.all([patSend, expSend, admSend]);
      return { ok: true } as const;
    })(),
    "email:booking",
  );
}

export function notifyWelcome(user: {
  fullName: string;
  email: string;
  phone?: string;
  city?: string;
}): void {
  fireAndForget(
    (async () => {
      const w = welcomePatient({ fullName: user.fullName, email: user.email });
      await sendMail({
        to: user.email,
        subject: w.subject,
        html: w.html,
        text: w.text,
      });
      const adm = welcomeAdminNotice({
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        city: user.city,
      });
      await sendMail({
        to: "admin@imperfectly.co",
        subject: adm.subject,
        html: adm.html,
        text: adm.text,
      });
      return { ok: true } as const;
    })(),
    "email:welcome",
  );
}

export function notifyWalletRecharge(args: {
  userId: string;
  amount: number; // in INR
  newBalance: number; // in INR
  transactionId?: string;
  orderId?: string;
  paymentMethod?: "razorpay" | "wallet";
}): void {
  fireAndForget(
    (async () => {
      const u = await storage.getUserById(args.userId);
      if (!u) return { ok: false } as const;
      const payload = {
        patientName: u.fullName,
        patientEmail: u.email,
        amount: args.amount,
        newBalance: args.newBalance,
        transactionId: args.transactionId,
        orderId: args.orderId,
        paymentMethod: args.paymentMethod,
      };
      const pat = walletRechargePatient(payload);
      const adm = walletRechargeAdmin(payload);
      await Promise.all([
        sendMail({ to: u.email, subject: pat.subject, html: pat.html, text: pat.text }),
        sendMail({
          to: "admin@imperfectly.co",
          subject: adm.subject,
          html: adm.html,
          text: adm.text,
        }),
      ]);
      return { ok: true } as const;
    })(),
    "email:wallet-recharge",
  );
}

export type NotifyPasswordResetArgs = {
  to: string;
  fullName: string;
  resetUrl: string;
  // Optional native app deep link variant (e.g. imperfectly://reset-password?token=...)
  // surfaced as a secondary CTA so users with the app installed can open it directly
  // instead of bouncing through the browser.
  appResetUrl?: string;
  expiresInMinutes: number;
};

// Awaitable so the calling route can decide what to do on SMTP failure (e.g.
// log it server-side and still return a generic anti-enumeration response).
// Returns the underlying SendResult — caller picks the policy.
export async function notifyPasswordReset(
  args: NotifyPasswordResetArgs,
): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const tpl = passwordReset({
    fullName: args.fullName,
    resetUrl: args.resetUrl,
    appResetUrl: args.appResetUrl,
    expiresInMinutes: args.expiresInMinutes,
  });
  return sendMail({
    to: args.to,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    // Critical: password reset emails carry a live single-use auth token.
    // Never copy them to operational/admin BCC inboxes — anyone with access
    // there could otherwise reset the user's password.
    suppressAdminBcc: true,
  });
}

// Returns true only if EVERY required send actually succeeded (or was a no-op
// because a recipient was missing). Returns false if SMTP is unconfigured or
// any required recipient failed — the caller uses this to decide whether to
// flip the reminderSent flag, so transient failures get retried on the next tick.
export async function sendReminderForAppointment(appointmentId: number): Promise<boolean> {
  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return false;

  const pat = reminderPatient(payload);
  const exp = reminderExpert(payload);

  const results: Array<{ ok: boolean; skipped?: boolean }> = [];
  results.push(await sendMail({ to: payload.patientEmail, subject: pat.subject, html: pat.html, text: pat.text }));
  if (payload.expertEmail) {
    results.push(
      await sendMail({ to: payload.expertEmail, subject: exp.subject, html: exp.html, text: exp.text }),
    );
  }
  // If SMTP isn't configured (skipped) we treat the tick as "did not deliver"
  // so we keep retrying until creds appear; we also fail closed on any !ok.
  return results.every((r) => r.ok === true);
}

// Same contract as sendReminderForAppointment but for the "starting soon"
// (~1 hour) reminder. Returns true only if every required send succeeded;
// the caller uses this to decide whether to revert the startingSoonReminderSent
// claim on failure so the next tick can retry.
export async function sendStartingSoonReminderForAppointment(appointmentId: number): Promise<boolean> {
  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return false;

  const pat = reminderStartingSoonPatient(payload);
  const exp = reminderStartingSoonExpert(payload);

  const results: Array<{ ok: boolean; skipped?: boolean }> = [];
  results.push(await sendMail({ to: payload.patientEmail, subject: pat.subject, html: pat.html, text: pat.text }));
  if (payload.expertEmail) {
    results.push(
      await sendMail({ to: payload.expertEmail, subject: exp.subject, html: exp.html, text: exp.text }),
    );
  }
  return results.every((r) => r.ok === true);
}
