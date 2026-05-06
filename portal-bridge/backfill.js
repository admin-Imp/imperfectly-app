#!/usr/bin/env node
/**
 * portal-bridge/backfill.js
 *
 * One-shot backfill tool. Run this ONCE at cutover to replay every existing
 * user, doctor, appointment, and wallet transaction from the app into the
 * portal's /api/sync/intake endpoint (same handler as the live outbox).
 *
 * Usage:
 *   node portal-bridge/backfill.js \
 *     --app-url   https://<your-repl>.replit.app \
 *     --app-token <admin-jwt-from-app-login> \
 *     [--portal-url https://portal.imperfectly.co] \
 *     [--dry-run]
 *
 * The script reads from four paginated app endpoints, builds a synthetic
 * event envelope for each record, signs it with PORTAL_SYNC_SECRET (env var),
 * and POSTs to the portal's intake.  It outputs progress to stdout and writes
 * a JSON summary to backfill-results-<timestamp>.json.
 *
 * Required env var:
 *   PORTAL_SYNC_SECRET   — HMAC signing key (same as app's PORTAL_SYNC_SECRET)
 *
 * The portal intake handler is idempotent (dedups on eventId), so re-running
 * this script is safe even if it was interrupted.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');

// ── CLI args ─────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);

function getArg(flag) {
  const i = args.indexOf(flag);
  return i !== -1 ? args[i + 1] : undefined;
}

const APP_URL = (getArg('--app-url') || process.env.BACKFILL_APP_URL || '').replace(/\/$/, '');
const APP_TOKEN = getArg('--app-token') || process.env.BACKFILL_APP_TOKEN || '';
const PORTAL_URL = (getArg('--portal-url') || process.env.PORTAL_BASE_URL || 'https://portal.imperfectly.co').replace(/\/$/, '');
const DRY_RUN = args.includes('--dry-run');
const SYNC_SECRET = process.env.PORTAL_SYNC_SECRET || process.env.PORTAL_BRIDGE_SECRET || '';

if (!APP_URL) {
  console.error('[backfill] ERROR: --app-url is required (e.g. https://my-app.replit.app)');
  process.exit(1);
}
if (!APP_TOKEN) {
  console.error('[backfill] ERROR: --app-token is required (obtain from POST /api/admin/login)');
  process.exit(1);
}
if (!SYNC_SECRET) {
  console.error('[backfill] ERROR: PORTAL_SYNC_SECRET (or PORTAL_BRIDGE_SECRET) env var is required for signing');
  process.exit(1);
}

const INTAKE_URL = `${PORTAL_URL}/api/sync/intake`;
console.log(`[backfill] app     : ${APP_URL}`);
console.log(`[backfill] intake  : ${INTAKE_URL}`);
console.log(`[backfill] dry-run : ${DRY_RUN}`);
console.log();

// ── Helpers ───────────────────────────────────────────────────────────────────

function sign(body) {
  return 'sha256=' + crypto.createHmac('sha256', SYNC_SECRET).update(body).digest('hex');
}

function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : require('crypto').randomUUID();
}

async function appGet(path) {
  const resp = await fetch(`${APP_URL}${path}`, {
    headers: { Authorization: `Bearer ${APP_TOKEN}` },
  });
  if (!resp.ok) throw new Error(`app GET ${path} → HTTP ${resp.status}`);
  return resp.json();
}

async function sendEvent(envelope) {
  if (DRY_RUN) {
    console.log(`  [dry-run] would send ${envelope.eventType} ${envelope.eventId}`);
    return { ok: true, dry: true };
  }
  const body = JSON.stringify(envelope);
  const resp = await fetch(INTAKE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Sync-Signature': sign(body),
    },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`intake HTTP ${resp.status}: ${JSON.stringify(data)}`);
  return data;
}

// ── Backfill sections ──────────────────────────────────────────────────────────

const results = { users: 0, doctors: 0, appointments: 0, walletTx: 0, errors: [] };

async function backfillUsers() {
  console.log('[backfill] === Users ===');
  const users = await appGet('/api/admin/users');
  for (const u of users) {
    try {
      await sendEvent({
        eventId: `backfill-user-${u.id}`,
        eventType: 'user.created',
        entityType: 'user',
        entityId: String(u.id),
        occurredAt: u.createdAt || new Date().toISOString(),
        payload: {
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          phone: u.phone ?? null,
          age: u.age ?? null,
          city: u.city ?? null,
          zipCode: u.zipCode ?? null,
          bio: u.bio ?? null,
          profileImage: u.profileImage ?? null,
          createdAt: u.createdAt ?? null,
        },
      });
      results.users++;
      process.stdout.write('.');
    } catch (e) {
      results.errors.push({ entity: 'user', id: u.id, error: e.message });
      process.stdout.write('E');
    }
  }
  console.log(`\n[backfill] users: ${results.users} ok, ${results.errors.filter(e => e.entity === 'user').length} errors`);
}

async function backfillDoctors() {
  console.log('[backfill] === Doctors ===');
  const doctors = await appGet('/api/admin/doctors');
  for (const d of doctors) {
    try {
      await sendEvent({
        eventId: `backfill-doctor-${d.id}`,
        eventType: 'doctor.created',
        entityType: 'doctor',
        entityId: String(d.id),
        occurredAt: d.createdAt || new Date().toISOString(),
        payload: {
          id: d.id,
          doctorId: d.doctorId,
          name: d.name,
          email: d.email,
          expertType: d.expertType,
          status: d.status ?? 'active',
          consultationFee: d.consultationFee ?? 0,
          city: d.city ?? null,
          createdAt: d.createdAt ?? null,
        },
      });
      results.doctors++;
      process.stdout.write('.');
    } catch (e) {
      results.errors.push({ entity: 'doctor', id: d.id, error: e.message });
      process.stdout.write('E');
    }
  }
  console.log(`\n[backfill] doctors: ${results.doctors} ok`);
}

async function backfillAppointments() {
  console.log('[backfill] === Appointments ===');
  const appts = await appGet('/api/admin/appointments');
  for (const a of appts) {
    try {
      await sendEvent({
        eventId: `backfill-appointment-${a.id}`,
        eventType: 'appointment.created',
        entityType: 'appointment',
        entityId: String(a.id),
        occurredAt: a.createdAt || new Date().toISOString(),
        payload: {
          id: a.id,
          userId: a.userId,
          doctorId: a.doctorId ?? null,
          appointmentDate: a.appointmentDate,
          appointmentTime: a.appointmentTime,
          mode: a.mode,
          status: a.status,
          paymentStatus: a.paymentStatus,
          notes: a.notes ?? null,
          createdAt: a.createdAt ?? null,
        },
      });
      results.appointments++;
      process.stdout.write('.');
    } catch (e) {
      results.errors.push({ entity: 'appointment', id: a.id, error: e.message });
      process.stdout.write('E');
    }
  }
  console.log(`\n[backfill] appointments: ${results.appointments} ok`);
}

async function backfillWalletTransactions() {
  console.log('[backfill] === Wallet Transactions ===');
  const txs = await appGet('/api/admin/transactions');
  for (const tx of txs) {
    try {
      await sendEvent({
        eventId: `backfill-wallet-tx-${tx.id}`,
        eventType: 'wallet.transaction',
        entityType: 'wallet_transaction',
        entityId: String(tx.id),
        occurredAt: tx.createdAt || new Date().toISOString(),
        payload: {
          id: tx.id,
          userId: tx.userId,
          type: tx.type,
          amount: tx.amount,
          description: tx.description,
          appointmentId: tx.appointmentId ?? null,
          status: tx.status ?? 'completed',
          createdAt: tx.createdAt ?? null,
        },
      });
      results.walletTx++;
      process.stdout.write('.');
    } catch (e) {
      results.errors.push({ entity: 'wallet_tx', id: tx.id, error: e.message });
      process.stdout.write('E');
    }
  }
  console.log(`\n[backfill] wallet transactions: ${results.walletTx} ok`);
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  const start = Date.now();
  try {
    await backfillUsers();
    await backfillDoctors();
    await backfillAppointments();
    // Wallet transactions endpoint may not exist — skip gracefully
    try {
      await backfillWalletTransactions();
    } catch (e) {
      console.warn('[backfill] wallet transactions skipped:', e.message);
    }
  } catch (e) {
    console.error('[backfill] FATAL:', e.message);
  }

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log();
  console.log(`[backfill] ═══════════════════════════════`);
  console.log(`[backfill] Users:         ${results.users}`);
  console.log(`[backfill] Doctors:       ${results.doctors}`);
  console.log(`[backfill] Appointments:  ${results.appointments}`);
  console.log(`[backfill] Wallet txs:    ${results.walletTx}`);
  console.log(`[backfill] Errors:        ${results.errors.length}`);
  console.log(`[backfill] Time:          ${elapsed}s`);
  console.log(`[backfill] ═══════════════════════════════`);

  const outFile = `backfill-results-${Date.now()}.json`;
  fs.writeFileSync(outFile, JSON.stringify({ ...results, elapsed }, null, 2));
  console.log(`[backfill] results written to ${outFile}`);

  if (results.errors.length > 0) {
    console.warn('[backfill] ERRORS:', JSON.stringify(results.errors, null, 2));
    process.exit(1);
  }
})();
