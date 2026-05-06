#!/usr/bin/env node
/**
 * portal-bridge/backfill.js
 *
 * One-shot backfill tool. Run this ONCE at cutover to replay every existing
 * user, doctor, appointment, wallet transaction, and invoice from the app into
 * the portal's /api/sync/intake endpoint (same handler as the live outbox).
 *
 * Usage:
 *   node portal-bridge/backfill.js \
 *     --app-url   https://<your-repl>.replit.app \
 *     --app-token <admin-jwt-from-app-login> \
 *     [--portal-url https://portal.imperfectly.co] \
 *     [--page-size 200] \
 *     [--dry-run]
 *
 * The script reads from paginated app admin endpoints (limit + offset), builds
 * a synthetic event envelope for each record, signs it with PORTAL_SYNC_SECRET
 * (env var), and POSTs to the portal's intake endpoint.  It outputs progress
 * to stdout and writes a JSON summary to backfill-results-<timestamp>.json.
 *
 * Required env var:
 *   PORTAL_SYNC_SECRET   — HMAC signing key (same as app's PORTAL_SYNC_SECRET)
 *
 * The portal intake handler is idempotent (dedups on eventId), so re-running
 * this script is safe even if it was interrupted.
 *
 * At the end a row-count parity check compares records processed against the
 * totals returned by the admin summary endpoint; a mismatch is flagged as a
 * warning so operators can investigate before cutover.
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

const APP_URL    = (getArg('--app-url')    || process.env.BACKFILL_APP_URL    || '').replace(/\/$/, '');
const APP_TOKEN  =  getArg('--app-token')  || process.env.BACKFILL_APP_TOKEN  || '';
const PORTAL_URL = (getArg('--portal-url') || process.env.PORTAL_BASE_URL     || 'https://portal.imperfectly.co').replace(/\/$/, '');
const DRY_RUN    = args.includes('--dry-run');
const SYNC_SECRET = process.env.PORTAL_SYNC_SECRET || process.env.PORTAL_BRIDGE_SECRET || '';
const PAGE_SIZE  = parseInt(getArg('--page-size') || '200', 10);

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
console.log(`[backfill] app      : ${APP_URL}`);
console.log(`[backfill] intake   : ${INTAKE_URL}`);
console.log(`[backfill] page-size: ${PAGE_SIZE}`);
console.log(`[backfill] dry-run  : ${DRY_RUN}`);
console.log();

// ── Helpers ───────────────────────────────────────────────────────────────────

function sign(body) {
  return 'sha256=' + crypto.createHmac('sha256', SYNC_SECRET).update(body).digest('hex');
}

async function appGet(path) {
  const resp = await fetch(`${APP_URL}${path}`, {
    headers: { Authorization: `Bearer ${APP_TOKEN}` },
  });
  if (!resp.ok) throw new Error(`app GET ${path} → HTTP ${resp.status}`);
  return resp.json();
}

/**
 * Fetch all pages from a paginated admin endpoint.
 * Endpoints accept ?limit=N&offset=N and return a JSON array.
 * Stops when a page returns fewer than PAGE_SIZE records.
 */
async function fetchAllPages(basePath) {
  const all = [];
  let offset = 0;
  while (true) {
    const sep = basePath.includes('?') ? '&' : '?';
    const page = await appGet(`${basePath}${sep}limit=${PAGE_SIZE}&offset=${offset}`);
    if (!Array.isArray(page)) throw new Error(`Expected array from ${basePath}, got ${typeof page}`);
    all.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return all;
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

// ── Canonical payload builders ────────────────────────────────────────────────

function doctorPayload(d) {
  return {
    id: d.id,
    doctorId: d.doctorId,
    name: d.name,
    email: d.email,
    expertType: d.expertType,
    status: d.status ?? 'active',
    photoUrl: d.photoUrl ?? null,
    area: d.area ?? null,
    city: d.city ?? null,
    pincode: d.pincode ?? null,
    experienceYears: d.experienceYears ?? 0,
    skills: d.skills ?? [],
    consultationModes: d.consultationModes ?? [],
    specialties: d.specialties ?? [],
    qualifications: d.qualifications ?? [],
    languages: d.languages ?? [],
    consultationFee: d.consultationFee ?? 0,
    availability: d.availability ?? {},
    createdAt: d.createdAt ?? null,
  };
}

// ── Backfill sections ──────────────────────────────────────────────────────────

const results = { users: 0, doctors: 0, appointments: 0, walletTx: 0, invoices: 0, errors: [] };

async function backfillUsers() {
  console.log('[backfill] === Users ===');
  const users = await fetchAllPages('/api/admin/users');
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
  const doctors = await fetchAllPages('/api/admin/doctors');
  for (const d of doctors) {
    try {
      await sendEvent({
        eventId: `backfill-doctor-${d.id}`,
        eventType: 'doctor.created',
        entityType: 'doctor',
        entityId: String(d.id),
        occurredAt: d.createdAt || new Date().toISOString(),
        payload: doctorPayload(d),
      });
      results.doctors++;
      process.stdout.write('.');
    } catch (e) {
      results.errors.push({ entity: 'doctor', id: d.id, error: e.message });
      process.stdout.write('E');
    }
  }
  console.log(`\n[backfill] doctors: ${results.doctors} ok, ${results.errors.filter(e => e.entity === 'doctor').length} errors`);
}

async function backfillAppointments() {
  console.log('[backfill] === Appointments ===');
  const appts = await fetchAllPages('/api/admin/appointments');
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
  console.log(`\n[backfill] appointments: ${results.appointments} ok, ${results.errors.filter(e => e.entity === 'appointment').length} errors`);
}

async function backfillWalletTransactions() {
  console.log('[backfill] === Wallet Transactions ===');
  const txs = await fetchAllPages('/api/admin/wallet/transactions');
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
  console.log(`\n[backfill] wallet transactions: ${results.walletTx} ok, ${results.errors.filter(e => e.entity === 'wallet_tx').length} errors`);
}

async function backfillInvoices() {
  console.log('[backfill] === Invoices ===');
  const invs = await fetchAllPages('/api/admin/wallet/invoices');
  for (const inv of invs) {
    try {
      await sendEvent({
        eventId: `backfill-invoice-${inv.id}`,
        eventType: 'invoice.created',
        entityType: 'invoice',
        entityId: String(inv.id),
        occurredAt: inv.createdAt || new Date().toISOString(),
        payload: {
          id: inv.id,
          userId: inv.userId,
          appointmentId: inv.appointmentId ?? null,
          invoiceNumber: inv.invoiceNumber ?? null,
          amount: inv.amount,
          discount: inv.discount ?? 0,
          finalAmount: inv.finalAmount,
          paymentMethod: inv.paymentMethod,
          couponCode: inv.couponCode ?? null,
          status: inv.status ?? 'paid',
          createdAt: inv.createdAt ?? null,
        },
      });
      results.invoices++;
      process.stdout.write('.');
    } catch (e) {
      results.errors.push({ entity: 'invoice', id: inv.id, error: e.message });
      process.stdout.write('E');
    }
  }
  console.log(`\n[backfill] invoices: ${results.invoices} ok, ${results.errors.filter(e => e.entity === 'invoice').length} errors`);
}

// ── Row-count parity check ────────────────────────────────────────────────────

async function checkParity() {
  console.log('\n[backfill] === Parity Check ===');
  try {
    // We use a lightweight admin stats endpoint if available; otherwise skip gracefully.
    const stats = await appGet('/api/admin/stats').catch(() => null);
    if (!stats) {
      console.log('[backfill] /api/admin/stats not available — skipping parity check');
      return;
    }
    const checks = [
      { label: 'users',        sent: results.users,       total: stats.totalUsers       },
      { label: 'doctors',      sent: results.doctors,     total: stats.totalDoctors     },
      { label: 'appointments', sent: results.appointments, total: stats.totalAppointments },
    ];
    let ok = true;
    for (const c of checks) {
      if (c.total != null && c.sent !== c.total) {
        console.warn(`[backfill] PARITY MISMATCH: ${c.label} sent=${c.sent}, app total=${c.total}`);
        ok = false;
      } else if (c.total != null) {
        console.log(`[backfill] parity ok: ${c.label} ${c.sent}/${c.total}`);
      }
    }
    if (!ok) {
      console.warn('[backfill] WARNING: parity mismatches detected — investigate before cutover');
    }
  } catch (e) {
    console.warn('[backfill] parity check failed:', e.message);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  const start = Date.now();
  try {
    await backfillUsers();
    await backfillDoctors();
    await backfillAppointments();
    try { await backfillWalletTransactions(); } catch (e) {
      console.warn('[backfill] wallet transactions skipped:', e.message);
    }
    try { await backfillInvoices(); } catch (e) {
      console.warn('[backfill] invoices skipped:', e.message);
    }
    await checkParity();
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
  console.log(`[backfill] Invoices:      ${results.invoices}`);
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
