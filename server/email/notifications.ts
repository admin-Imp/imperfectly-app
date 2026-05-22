import { storage } from "../storage";
import { sendMail, fireAndForget, type IcalEventAttachment } from "./mailer";
import { sendExpoPushMessages } from "../push/notifications";
import {
  welcomePatient,
  welcomeAdminNotice,
  welcomeExpert,
  expertPatientWelcome,
  bookingPatient,
  bookingExpert,
  bookingAdmin,
  bookingRescheduledPatient,
  bookingRescheduledExpert,
  walletRechargePatient,
  walletRechargeAdmin,
  portalToolRefundPatient,
  reminderPatient,
  reminderExpert,
  reminderStartingSoonPatient,
  reminderStartingSoonExpert,
  passwordReset,
  prescriptionSubmitted,
  prescriptionUpdated,
  type BookingKind,
  type BookingPayload,
} from "./templates";
import { buildIcsForBooking, rescheduleSequence } from "./ics";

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
    status: appt.status,
    meetingLink: appt.meetingLink,
    notes: appt.notes,
    paymentMethod: args.paymentMethod,
    amount: args.amount,
    discount: args.discount,
    finalAmount: args.finalAmount,
    transactionId: args.transactionId,
  };
}

// Build the iCalendar invite for a booking payload. Returns undefined when
// the date/time can't be parsed — callers fall back to sending the email
// without the calendar attachment rather than failing the whole notification.
function buildBookingIcalEvent(
  payload: BookingPayload,
  opts?: { sequence?: number },
): IcalEventAttachment | undefined {
  const ics = buildIcsForBooking(payload, { sequence: opts?.sequence });
  if (!ics) return undefined;
  return { filename: ics.filename, content: ics.content, method: ics.method };
}

export function notifyBookingCreated(args: NotifyBookingArgs): void {
  fireAndForget(
    (async () => {
      const payload = await buildBookingPayload(args);
      if (!payload) return { ok: false, error: "no payload" } as const;

      // Same .ics goes to both patient and expert so calendar invites stay
      // in sync. SEQUENCE=0 marks the initial invite — reschedule sends
      // bump it via `rescheduleSequence()`.
      const icalEvent = buildBookingIcalEvent(payload);

      // patient
      const pat = bookingPatient(payload);
      const patSend = sendMail({
        to: payload.patientEmail,
        subject: pat.subject,
        html: pat.html,
        text: pat.text,
        icalEvent,
      });

      // expert (only if email present)
      const expSend = payload.expertEmail
        ? sendMail({
            to: payload.expertEmail,
            subject: bookingExpert(payload).subject,
            html: bookingExpert(payload).html,
            text: bookingExpert(payload).text,
            icalEvent,
          })
        : Promise.resolve({ ok: false, skipped: true } as const);

      // admin — no calendar invite (ops inbox, not a participant).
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

// Sends "your appointment was rescheduled" emails to patient + expert with
// an UPDATED .ics that shares the same UID as the original invite but with
// a higher SEQUENCE — compliant calendar clients will replace the prior
// event in place rather than create a duplicate.
//
// Caller passes the previous date/time (snapshot taken BEFORE the DB write)
// so the email can show "Previously: <old> → Now: <new>". If the new and
// old slot match (no actual change) this becomes a no-op so PUT routes can
// call it unconditionally on any update without sending spurious mail.
export type NotifyBookingRescheduledArgs = {
  appointmentId: number;
  previousAppointmentDate?: string;
  previousAppointmentTime?: string;
};

export function notifyBookingRescheduled(args: NotifyBookingRescheduledArgs): void {
  fireAndForget(
    (async () => {
      const payload = await buildBookingPayload({ appointmentId: args.appointmentId });
      if (!payload) return { ok: false, error: "no payload" } as const;

      // Skip when the slot didn't actually change. Lets routes call this
      // unconditionally on PUT without worrying about over-notifying.
      const sameDate =
        args.previousAppointmentDate === undefined ||
        args.previousAppointmentDate === payload.appointmentDate;
      const sameTime =
        args.previousAppointmentTime === undefined ||
        args.previousAppointmentTime === payload.appointmentTime;
      if (sameDate && sameTime) return { ok: true, skipped: true } as const;

      const prev = {
        appointmentDate: args.previousAppointmentDate,
        appointmentTime: args.previousAppointmentTime,
      };

      // Bump the SEQUENCE so calendar clients treat this as an UPDATE for
      // the existing UID and replace the old slot rather than duplicating.
      const icalEvent = buildBookingIcalEvent(payload, { sequence: rescheduleSequence() });

      const pat = bookingRescheduledPatient(payload, prev);
      const patSend = sendMail({
        to: payload.patientEmail,
        subject: pat.subject,
        html: pat.html,
        text: pat.text,
        icalEvent,
      });

      const expSend = payload.expertEmail
        ? (() => {
            const exp = bookingRescheduledExpert(payload, prev);
            return sendMail({
              to: payload.expertEmail,
              subject: exp.subject,
              html: exp.html,
              text: exp.text,
              icalEvent,
            });
          })()
        : Promise.resolve({ ok: false, skipped: true } as const);

      await Promise.all([patSend, expSend]);
      return { ok: true } as const;
    })(),
    "email:booking-rescheduled",
  );
}

export function notifyWelcomeExpert(expert: {
  name: string;
  email: string;
  password: string;
}): void {
  fireAndForget(
    (async () => {
      const w = welcomeExpert({ name: expert.name, email: expert.email, password: expert.password });
      await sendMail({ to: expert.email, subject: w.subject, html: w.html, text: w.text, attachments: w.attachments });
      return { ok: true } as const;
    })(),
    "email:welcome-expert",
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

export function notifyExpertPatientWelcome(p: {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
  expertName?: string;
}): void {
  fireAndForget(
    (async () => {
      const tpl = expertPatientWelcome(p);
      const result = await sendMail({
        to: p.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        suppressAdminBcc: true, // contains plain-text password — never bcc admin
      });
      return result;
    })(),
    "email:expert-patient-welcome",
  );
}

export function notifyPortalToolRefund(args: {
  buyerUserId: string;
  toolName: string;
  amountRefunded: number;
  newBalance: number;
}): void {
  fireAndForget(
    (async () => {
      const u = await storage.getUserById(args.buyerUserId);
      if (!u) return { ok: false } as const;
      const tpl = portalToolRefundPatient({
        patientName: u.fullName,
        patientEmail: u.email,
        toolName: args.toolName,
        amountRefunded: args.amountRefunded,
        newBalance: args.newBalance,
      });
      const emailResult = await sendMail({
        to: u.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
      });

      const pushTokens = await storage.getUserPushTokens(args.buyerUserId);
      if (pushTokens.length > 0) {
        const pushResult = await sendExpoPushMessages(
          pushTokens.map((to) => ({
            to,
            title: "Purchase Refunded",
            body: `Your purchase of '${args.toolName}' has been refunded. The amount has been credited back to your wallet.`,
            data: {
              type: "portal-tool-refund",
              toolName: args.toolName,
              deepLink: "/(tabs)/profile?view=wallet",
            },
            sound: "default" as const,
            priority: "high" as const,
            channelId: "wallet",
          })),
        );
        if (!pushResult.ok) {
          console.error(`[push:portal-tool-refund] send failed for user ${args.buyerUserId}: ${pushResult.error}`);
        } else {
          console.log(`[push:portal-tool-refund] sent ${pushResult.delivered}/${pushTokens.length} for user ${args.buyerUserId}`);
        }
      }

      return emailResult;
    })(),
    "email:portal-tool-refund",
  );
}

export function notifyPrescriptionSubmitted(args: {
  prescriptionId: number;
  privatePatientId: number;
  doctorId: number;
  consultationType?: string | null;
  medications?: string | null;
  nextFollowUp?: string | null;
  createdAt: Date;
}): void {
  fireAndForget(
    (async () => {
      const patient = await storage.getExpertPrivatePatientById(args.privatePatientId, args.doctorId);
      if (!patient) return { ok: false, skipped: true } as const;

      const doctor = await storage.getDoctorById(args.doctorId);
      const expertName = doctor?.name || "Your Expert";

      if (!patient.email) return { ok: false, skipped: true } as const;

      const date = args.createdAt.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });

      const tpl = prescriptionSubmitted({
        patientName: patient.name,
        patientEmail: patient.email,
        expertName,
        prescriptionId: args.prescriptionId,
        date,
        consultationType: args.consultationType,
        medications: args.medications,
        nextFollowUp: args.nextFollowUp,
      });

      const result = await sendMail({
        to: patient.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
      });
      if (result.ok) {
        await storage.logPrescriptionNotification(args.prescriptionId, patient.email);

        if (patient.linkedUserId) {
          const tokens = await storage.getUserPushTokens(patient.linkedUserId);
          if (tokens.length > 0) {
            const messages = tokens.map((to) => ({
              to,
              title: "New Prescription Ready",
              body: "Your expert has submitted a new prescription for you.",
              data: {
                type: "prescription-submitted",
                prescriptionId: args.prescriptionId,
                deepLink: "/(tabs)/prescriptions",
              },
              sound: "default" as const,
              priority: "high" as const,
              channelId: "prescriptions",
            }));
            const pushResult = await sendExpoPushMessages(messages).catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err);
              console.error(`[push:prescription-submitted] send threw: ${msg}`);
              return { ok: false as const, error: msg };
            });
            if (!pushResult.ok) {
              console.error(`[push:prescription-submitted] delivery failed: ${(pushResult as { ok: false; error?: string }).error ?? "unknown"}`);
            } else {
              console.log(`[push:prescription-submitted] sent ${pushResult.delivered}/${tokens.length} for patient ${patient.linkedUserId}`);
            }
          }
        }
      }
      return result;
    })(),
    "email:prescription-submitted",
  );
}

export function notifyPrescriptionUpdated(args: {
  prescriptionId: number;
  privatePatientId: number;
  doctorId: number;
  consultationType?: string | null;
  medications?: string | null;
  nextFollowUp?: string | null;
  updatedAt: Date;
}): void {
  fireAndForget(
    (async () => {
      const patient = await storage.getExpertPrivatePatientById(args.privatePatientId, args.doctorId);
      if (!patient) return { ok: false, skipped: true } as const;

      const doctor = await storage.getDoctorById(args.doctorId);
      const expertName = doctor?.name || "Your Expert";

      if (!patient.email) return { ok: false, skipped: true } as const;

      const updatedAt = args.updatedAt.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });

      const tpl = prescriptionUpdated({
        patientName: patient.name,
        patientEmail: patient.email,
        expertName,
        prescriptionId: args.prescriptionId,
        updatedAt,
        consultationType: args.consultationType,
        medications: args.medications,
        nextFollowUp: args.nextFollowUp,
      });

      const result = await sendMail({
        to: patient.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
      });
      if (result.ok) {
        await storage.logPrescriptionNotification(args.prescriptionId, patient.email);
        if (patient.linkedUserId) {
          const tokens = await storage.getUserPushTokens(patient.linkedUserId);
          if (tokens.length > 0) {
            const messages = tokens.map((to) => ({
              to,
              title: "Prescription Updated",
              body: "Your expert has updated your prescription.",
              data: {
                type: "prescription-updated",
                prescriptionId: args.prescriptionId,
                deepLink: "/(tabs)/prescriptions",
              },
              sound: "default" as const,
              priority: "high" as const,
              channelId: "prescriptions",
            }));
            const pushResult = await sendExpoPushMessages(messages).catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err);
              console.error(`[push:prescription-updated] send threw: ${msg}`);
              return { ok: false as const, error: msg };
            });
            if (!pushResult.ok) {
              console.error(`[push:prescription-updated] delivery failed: ${(pushResult as { ok: false; error?: string }).error ?? "unknown"}`);
            } else {
              console.log(`[push:prescription-updated] sent ${pushResult.delivered}/${tokens.length} for patient ${patient.linkedUserId}`);
            }
          }
        }
      }
      return result;
    })(),
    "email:prescription-updated",
  );
}

export async function notifyPrescriptionExpiringSoon(args: {
  prescriptionId: number;
  linkedUserId: string;
  patientName: string;
  expiryDate: string;
  doctorName: string;
}): Promise<{ ok: boolean; skipped?: boolean }> {
  const tokens = await storage.getUserPushTokens(args.linkedUserId);
  if (tokens.length === 0) {
    return { ok: false, skipped: true };
  }

  const displayDate = (() => {
    const [y, m, d] = args.expiryDate.split("-").map(Number);
    if (!y || !m || !d) return args.expiryDate;
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  })();

  const messages = tokens.map((to) => ({
    to,
    title: "Prescription Expiring Soon",
    body: `Your prescription expires on ${displayDate}. Contact your expert to renew.`,
    data: {
      type: "prescription-expiry",
      prescriptionId: args.prescriptionId,
      deepLink: "/(tabs)/prescriptions",
    },
    sound: "default" as const,
    priority: "high" as const,
    channelId: "prescriptions",
  }));

  const pushResult = await sendExpoPushMessages(messages).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[push:prescription-expiry] send threw: ${msg}`);
    return { ok: false as const, error: msg };
  });

  if (!pushResult.ok) {
    console.error(`[push:prescription-expiry] delivery failed for prescription #${args.prescriptionId}: ${(pushResult as { ok: false; error?: string }).error ?? "unknown"}`);
    return { ok: false };
  }

  console.log(`[push:prescription-expiry] sent ${pushResult.delivered}/${tokens.length} for patient ${args.linkedUserId} (prescription #${args.prescriptionId}, expires ${args.expiryDate})`);
  return { ok: true };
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
  expiresInMinutes: number;
};

// Awaitable so the calling route can decide what to do on SMTP failure (e.g.
// log it server-side and still return a generic anti-enumeration response).
// Returns the underlying SendResult — caller picks the policy.
//
// The `resetUrl` is now an https:// URL that Apple Universal Links / Android
// App Links will route directly into the installed native app (configured in
// `app.json` and verified via `/.well-known/{apple-app-site-association,
// assetlinks.json}`), with the same web URL serving as the fallback when the
// app isn't installed. No secondary deep-link CTA is needed.
export async function notifyPasswordReset(
  args: NotifyPasswordResetArgs,
): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const tpl = passwordReset({
    fullName: args.fullName,
    resetUrl: args.resetUrl,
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

// Tagged result for reminder sends. `ok: true` means at least one email was
// dispatched and every required recipient succeeded. `ok: false` reasons:
//   - "send_failed": SMTP unconfigured or a recipient send returned !ok.
//     Caller should RELEASE the claim so the next tick can retry.
//   - "missing": the appointment row vanished between claim and send. Caller
//     should LEAVE the claim flipped (the row is gone, no point retrying).
//   - "cancelled": status is no longer Pending/Confirmed. Caller should LEAVE
//     the claim flipped — we never want to remind a non-active appointment.
//   - "rescheduled": appointmentDate/Time differs from the claimed snapshot.
//     Caller should RELEASE the claim so the cron re-evaluates the new slot.
export type ReminderSendResult =
  | { ok: true }
  | { ok: false; reason: "send_failed" | "missing" | "cancelled" | "rescheduled" };

// Defensive recheck shared by both reminder send functions. Returns null if
// the row is still remindable (caller should proceed); returns a non-null
// `{ ok:false, reason }` to abort the send.
async function precheckReminderTarget(
  appointmentId: number,
  expected: { appointmentDate: string; appointmentTime: string } | undefined,
  logTag: string,
): Promise<ReminderSendResult | null> {
  const live = await storage.getAppointmentById(appointmentId);
  if (!live) {
    console.log(`${logTag} aborting send for appt #${appointmentId} — appointment no longer exists`);
    return { ok: false, reason: "missing" };
  }
  if (live.status !== "Pending" && live.status !== "Confirmed") {
    console.log(`${logTag} aborting send for appt #${appointmentId} — status=${live.status}`);
    return { ok: false, reason: "cancelled" };
  }
  if (
    expected &&
    (live.appointmentDate !== expected.appointmentDate ||
      live.appointmentTime !== expected.appointmentTime)
  ) {
    console.log(
      `${logTag} aborting send for appt #${appointmentId} — rescheduled from ${expected.appointmentDate} ${expected.appointmentTime} to ${live.appointmentDate} ${live.appointmentTime}`,
    );
    return { ok: false, reason: "rescheduled" };
  }
  return null;
}

// Sends the 24h reminder for an appointment. The cron passes the expected
// date/time it claimed so we can recheck — at the send moment — that nothing
// was cancelled or rescheduled in the tiny window since the cron's last check.
// Returns a tagged ReminderSendResult so the caller can decide whether to
// release or leave the claim flag (see ReminderSendResult comment).
export async function sendReminderForAppointment(
  appointmentId: number,
  expected?: { appointmentDate: string; appointmentTime: string },
): Promise<ReminderSendResult> {
  const skip = await precheckReminderTarget(appointmentId, expected, "[email:reminder]");
  if (skip) return skip;

  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return { ok: false, reason: "missing" };

  const pat = reminderPatient(payload);
  const exp = reminderExpert(payload);
  // Re-attach the .ics with the same UID and SEQUENCE=0 — for clients that
  // already accepted the invite this is a harmless no-op; for anyone who
  // missed the booking email it's a second chance to add it to calendar.
  const icalEvent = buildBookingIcalEvent(payload);

  const results: Array<{ ok: boolean; skipped?: boolean }> = [];
  results.push(await sendMail({ to: payload.patientEmail, subject: pat.subject, html: pat.html, text: pat.text, icalEvent }));
  if (payload.expertEmail) {
    results.push(
      await sendMail({ to: payload.expertEmail, subject: exp.subject, html: exp.html, text: exp.text, icalEvent }),
    );
  }
  // If SMTP isn't configured (skipped) we treat the tick as "did not deliver"
  // so we keep retrying until creds appear; we also fail closed on any !ok.
  return results.every((r) => r.ok === true) ? { ok: true } : { ok: false, reason: "send_failed" };
}

// Same contract as sendReminderForAppointment but for the "starting soon"
// (~1 hour) reminder.
export async function sendStartingSoonReminderForAppointment(
  appointmentId: number,
  expected?: { appointmentDate: string; appointmentTime: string },
): Promise<ReminderSendResult> {
  const skip = await precheckReminderTarget(appointmentId, expected, "[email:starting-soon]");
  if (skip) return skip;

  const payload = await buildBookingPayload({ appointmentId });
  if (!payload) return { ok: false, reason: "missing" };

  const pat = reminderStartingSoonPatient(payload);
  const exp = reminderStartingSoonExpert(payload);
  // Same .ics re-attach pattern as the 24h reminder — harmless for clients
  // that already added the invite, useful for anyone who missed it.
  const icalEvent = buildBookingIcalEvent(payload);

  const results: Array<{ ok: boolean; skipped?: boolean }> = [];
  results.push(await sendMail({ to: payload.patientEmail, subject: pat.subject, html: pat.html, text: pat.text, icalEvent }));
  if (payload.expertEmail) {
    results.push(
      await sendMail({ to: payload.expertEmail, subject: exp.subject, html: exp.html, text: exp.text, icalEvent }),
    );
  }
  return results.every((r) => r.ok === true) ? { ok: true } : { ok: false, reason: "send_failed" };
}
