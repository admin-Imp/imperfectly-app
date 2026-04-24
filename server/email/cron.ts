import cron from "node-cron";
import { storage } from "../storage";
import { sendReminderForAppointment } from "./notifications";

// Parse "9:00 AM" / "14:30" into a Date relative to YYYY-MM-DD.
function parseAppointmentDateTime(dateStr: string, timeStr: string): Date | null {
  if (!dateStr || !timeStr) return null;
  const t = timeStr.trim();
  let hours = 0;
  let minutes = 0;
  const ampmMatch = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const h24Match = t.match(/^(\d{1,2}):(\d{2})$/);
  if (ampmMatch) {
    hours = parseInt(ampmMatch[1], 10);
    minutes = parseInt(ampmMatch[2], 10);
    const ampm = ampmMatch[3].toUpperCase();
    if (ampm === "PM" && hours < 12) hours += 12;
    if (ampm === "AM" && hours === 12) hours = 0;
  } else if (h24Match) {
    hours = parseInt(h24Match[1], 10);
    minutes = parseInt(h24Match[2], 10);
  } else {
    return null;
  }
  const [y, m, d] = dateStr.split("-").map((s) => parseInt(s, 10));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, hours, minutes, 0, 0);
}

// Picks appointments scheduled to start ~24h from now (window [+23h, +25h]) and
// sends reminderPatient + reminderExpert. Idempotent via reminderSent flag.
async function runReminderTick(): Promise<void> {
  try {
    const candidates = await storage.getAppointmentsNeedingReminder();
    if (candidates.length === 0) return;
    const now = Date.now();
    const windowStart = now + 23 * 3600 * 1000;
    const windowEnd = now + 25 * 3600 * 1000;

    for (const appt of candidates) {
      const when = parseAppointmentDateTime(appt.appointmentDate, appt.appointmentTime);
      if (!when) continue;
      const ts = when.getTime();
      if (ts < windowStart || ts > windowEnd) continue;

      // Atomic "claim then send then commit-or-rollback" pattern. We flip
      // reminderSent=true BEFORE sending so concurrent ticks/instances can't
      // race and double-deliver. If the actual send fails we revert the flag
      // so the next tick retries it.
      const won = await storage.claimAppointmentForReminder(appt.id);
      if (!won) continue;

      let ok = false;
      try {
        ok = await sendReminderForAppointment(appt.id);
      } catch (err: any) {
        console.error(`[email:reminder] failed for appointment #${appt.id}:`, err?.message || err);
        ok = false;
      }
      if (!ok) {
        try {
          await storage.releaseAppointmentReminderClaim(appt.id);
        } catch (err: any) {
          console.error(`[email:reminder] failed to release claim for #${appt.id}:`, err?.message || err);
        }
      }
    }
  } catch (err: any) {
    console.error("[email:reminder] tick error:", err?.message || err);
  }
}

export function startReminderCron(): void {
  // Run every 30 minutes, on the hour and half-hour, to keep the 23-25h window snug.
  cron.schedule("*/30 * * * *", () => {
    void runReminderTick();
  });
  // First-run tick a few seconds after boot to catch anything immediately.
  setTimeout(() => {
    void runReminderTick();
  }, 5_000);
  console.log("[email:reminder] cron scheduled (every 30 min)");
}
