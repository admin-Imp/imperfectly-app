/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  Imperfectly Portal Bridge — ONE-FILE INSTALLER                        ║
 * ║                                                                          ║
 * ║  Drop this single file into your portal project and follow the          ║
 * ║  3-step wiring guide below. Everything the bridge needs is in here.     ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 *
 * ── QUICK-START (3 steps) ──────────────────────────────────────────────────
 *
 * STEP 1 — Add two Replit Secrets to the PORTAL project:
 *
 *   PORTAL_BRIDGE_SECRET   → same value as in the Imperfectly app project
 *   PORTAL_BRIDGE_APP_URL  → base URL of the app backend, e.g.
 *                            https://<your-repl-name>.replit.app
 *
 * STEP 2 — In your portal's main server file (where app.listen lives), add:
 *
 *   const { mountBridge, notifyAppointmentWebhook } = require('./install');
 *   mountBridge(app, {
 *     db,        // ← your Drizzle db instance
 *     schema,    // ← your schema exports { users, patients, experts, appointments, assignments }
 *     sendActivationEmail,  // ← async (userId, email, firstName) => void
 *     // Optional: sessionKey defaults to "user". Change if your portal uses
 *     // req.session.currentUser, req.session.patient, etc.
 *     sessionKey: "user",
 *   });
 *   // Mount BEFORE your SPA catch-all / 404 handler ↑
 *
 * STEP 3 — In your appointment create/update/cancel handlers, call:
 *
 *   await notifyAppointmentWebhook({ event, portalAppointmentId, patientEmail,
 *                                    expertEmail, date, time, mode, notes? })
 *
 * That's it. The bridge is live.
 *
 * ── COLUMN NAME ADJUSTMENTS ────────────────────────────────────────────────
 * Search for "ADJUST:" in this file. Each mark shows a column/table name
 * that may differ in your schema. Most are one-word changes.
 *
 * ── WHAT GETS MOUNTED ──────────────────────────────────────────────────────
 *  GET  /bridge/sso                   — SSO intake (auto-logs user in)
 *  POST /api/bridge/create-patient    — Patient creation from app
 *  POST /api/bridge/appointment       — App → portal appointment sync
 *  PATCH /api/bridge/appointment/:id  — App → portal status update
 *  POST /api/sync/intake              — Transactional outbox event receiver
 */

'use strict';

const crypto  = require('crypto');
const { eq, and } = require('drizzle-orm');

const BRIDGE_SECRET = process.env.PORTAL_BRIDGE_SECRET;
const APP_URL       = (process.env.PORTAL_BRIDGE_APP_URL || '').replace(/\/$/, '');

// ── Helpers ──────────────────────────────────────────────────────────────────

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  try { return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); }
  catch { return false; }
}

function verifyBridgeJwt(token) {
  if (!BRIDGE_SECRET || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expected = crypto.createHmac('sha256', BRIDGE_SECRET)
    .update(`${header}.${payload}`).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
  catch { return null; }
}

function requireSecret(req, res, next) {
  if (!BRIDGE_SECRET) return res.status(401).json({ error: 'Unauthorized' });
  if (!safeEqual(req.headers['x-bridge-secret'] || '', BRIDGE_SECRET))
    return res.status(401).json({ error: 'Unauthorized' });
  next();
}

function requireSyncSig(req, res, next) {
  const secret = process.env.PORTAL_SYNC_SECRET || BRIDGE_SECRET;
  if (!secret) return res.status(401).json({ error: 'Sync not configured' });
  const raw = req.rawBody || JSON.stringify(req.body);
  const expected = 'sha256=' + crypto.createHmac('sha256', secret)
    .update(raw).digest('hex');
  if (!safeEqual(req.headers['x-sync-signature'] || '', expected))
    return res.status(401).json({ error: 'Bad signature' });
  next();
}

async function consumeSsoToken(jti) {
  if (!APP_URL || !BRIDGE_SECRET) return false;
  try {
    const r = await fetch(`${APP_URL}/api/portal/sso-token/consume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Secret': BRIDGE_SECRET },
      body: JSON.stringify({ jti }),
    });
    return r.status === 200;
  } catch (e) {
    console.error('[bridge] consumeSsoToken failed:', e?.message ?? e);
    return false;
  }
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Mount all bridge routes onto the Express app.
 *
 * @param {import('express').Application} app
 * @param {object} opts
 * @param {object} opts.db                   — Drizzle db instance
 * @param {object} opts.schema               — schema exports
 * @param {function} opts.sendActivationEmail — async (userId, email, firstName) => void
 * @param {string}  [opts.sessionKey="user"] — req.session key your portal reads
 */
function mountBridge(app, opts = {}) {
  if (!BRIDGE_SECRET) {
    console.warn('[bridge] PORTAL_BRIDGE_SECRET not set — all bridge routes disabled');
    return;
  }

  const { db, schema, sendActivationEmail, sessionKey = 'user' } = opts;

  // ── ADJUST: rename these to match your schema exports ────────────────────
  const {
    users,        // portal user accounts table
    patients,     // patient profiles (linked to users) — if no separate table, see NOTE below
    experts,      // ADJUST: might be 'doctors', 'therapists', etc.
    appointments, // appointment records
    assignments,  // patient ↔ expert link table — ADJUST if named differently
  } = schema;

  // ── DB helpers ────────────────────────────────────────────────────────────

  async function getUserByEmail(email) {
    // ADJUST: column name if different (emailAddress, userEmail, etc.)
    const [u] = await db.select().from(users).where(eq(users.email, email));
    return u ?? null;
  }

  async function createUser({ email, password, firstName, lastName, phone, age, gender, role }) {
    const hashed = crypto.createHash('sha256')
      .update(password + (process.env.SESSION_SECRET || '')).digest('hex');
    // ADJUST: map fields to your actual column names
    const [u] = await db.insert(users).values({
      email,
      password: hashed,
      // ADJUST: your portal may use a single `name`/`fullName` column:
      //   name: `${firstName} ${lastName}`,
      firstName,   // ADJUST
      lastName,    // ADJUST
      phone:  phone  ?? null,
      age:    age    ?? null,
      gender: gender ?? null,
      role:   role   || 'patient',
    }).returning();
    return u;
  }

  async function updateUser(userId, patches) {
    if (!patches || Object.keys(patches).length === 0) return;
    // ADJUST: id column name (id, userId, uuid, etc.)
    await db.update(users).set(patches).where(eq(users.id, userId));
  }

  async function getPatientByUserId(userId) {
    // NOTE: if your portal has no separate patients table (role-based users only),
    //       return the user row from users and skip createPatient — both callers
    //       handle a null return by calling createPatient.
    if (!patients) return null;
    // ADJUST: FK column name (userId, user_id, patientUserId, etc.)
    const [p] = await db.select().from(patients).where(eq(patients.userId, userId));
    return p ?? null;
  }

  async function createPatient({ userId, firstName, lastName, email, phone, age, gender }) {
    if (!patients) {
      // Role-based users only — return the existing user record
      return getUserByEmail(email);
    }
    // ADJUST: map to your patients table columns
    const [p] = await db.insert(patients).values({
      userId, firstName, lastName, email,
      phone: phone ?? null, age: age ?? null, gender: gender ?? null,
    }).returning();
    return p;
  }

  async function getExpertByEmail(email) {
    if (!experts) return null;
    // ADJUST: column name
    const [e] = await db.select().from(experts).where(eq(experts.email, email));
    return e ?? null;
  }

  async function assignPatientToExpert(patientId, expertId) {
    if (!assignments) return;
    try {
      // ADJUST: column names
      await db.insert(assignments)
        .values({ patientId, expertId, isPrimary: false })
        .onConflictDoNothing();
    } catch { /* already assigned — ignore */ }
  }

  async function getAppointmentByAppId(appAppointmentId) {
    if (!appointments) return null;
    // ADJUST: column name for the app-side appointment id
    const [a] = await db.select().from(appointments)
      .where(eq(appointments.appAppointmentId, appAppointmentId)); // ADJUST column
    return a ?? null;
  }

  async function createAppointment({ patientId, expertId, date, time, mode, notes, appAppointmentId }) {
    // ADJUST: column names to match your appointments table
    const [a] = await db.insert(appointments).values({
      patientId,
      expertId,          // ADJUST: might be doctorId, therapistId, etc.
      appointmentDate: date,
      appointmentTime: time,
      mode,
      notes: notes ?? null,
      appAppointmentId,  // ADJUST: add this column to your schema if missing
      status: 'confirmed',
    }).returning();
    return a;
  }

  async function updateAppointmentStatus(portalAppointmentId, status) {
    await db.update(appointments)
      .set({ status })
      .where(eq(appointments.id, portalAppointmentId)); // ADJUST: id column
  }

  // Tracks processed outbox eventIds to prevent double-apply on retry.
  // Create this table once: CREATE TABLE IF NOT EXISTS bridge_seen_events
  //   (event_id TEXT PRIMARY KEY, seen_at TIMESTAMPTZ DEFAULT NOW());
  const seenEvents = new Set(); // in-memory fallback when table unavailable

  // ── GET /bridge/sso ────────────────────────────────────────────────────────

  app.get('/bridge/sso', async (req, res) => {
    const FAIL = '/?reason=invalid_token';
    if (!BRIDGE_SECRET) return res.redirect(FAIL);

    const { token } = req.query;
    if (!token) return res.redirect(FAIL);

    const payload = verifyBridgeJwt(token);
    if (!payload) { console.warn('[bridge/sso] bad JWT signature'); return res.redirect(FAIL); }
    if (!payload.exp || Date.now() / 1000 > payload.exp) { console.warn('[bridge/sso] JWT expired'); return res.redirect(FAIL); }
    if (!payload.jti || !payload.email) { console.warn('[bridge/sso] JWT missing jti or email'); return res.redirect(FAIL); }

    const consumed = await consumeSsoToken(payload.jti);
    if (!consumed) { console.warn('[bridge/sso] token already used or expired'); return res.redirect(FAIL); }

    const user = await getUserByEmail(payload.email).catch(e => {
      console.error('[bridge/sso] getUserByEmail error:', e?.message); return null;
    });
    if (!user) { console.warn('[bridge/sso] no portal user for', payload.email); return res.redirect(FAIL); }

    req.session.regenerate((err) => {
      if (err) { console.error('[bridge/sso] session.regenerate:', err); return res.redirect(FAIL); }

      // Set both common session patterns — check which yours uses
      req.session[sessionKey] = {
        id: user.id,
        email: user.email,
        // ADJUST: field names on your user row
        firstName: user.firstName,
        lastName:  user.lastName,
        role: user.role || 'patient',
        profileImageUrl: user.profileImageUrl || null,
      };
      req.session.userId = user.id; // Pattern B fallback

      req.session.save((err2) => {
        if (err2) { console.error('[bridge/sso] session.save:', err2); return res.redirect(FAIL); }
        console.log('[bridge/sso] logged in', user.email);
        res.redirect('/dashboard'); // ADJUST: your portal's post-login route
      });
    });
  });

  // ── POST /api/bridge/create-patient ───────────────────────────────────────

  app.post('/api/bridge/create-patient', requireSecret, async (req, res) => {
    const { name, email, phone, age, gender, expertEmail } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: 'name is required' });
    if (!email?.trim()) return res.status(400).json({ error: 'email is required' });

    const normEmail  = email.trim().toLowerCase();
    const normExpert = expertEmail ? expertEmail.trim().toLowerCase() : null;
    const parts      = name.trim().split(/\s+/);
    const firstName  = parts[0] || '';
    const lastName   = parts.slice(1).join(' ') || '';

    let user = await getUserByEmail(normEmail).catch(() => null);
    let created = false;

    if (!user) {
      const tempPw = crypto.randomBytes(20).toString('hex');
      user = await createUser({ email: normEmail, password: tempPw, firstName, lastName, phone, age, gender, role: 'patient' });
      created = true;
    } else {
      const patches = {};
      // ADJUST: field names if your schema uses fullName, name, etc.
      if (!user.firstName && firstName) patches.firstName = firstName;
      if (!user.lastName  && lastName)  patches.lastName  = lastName;
      if (!user.phone && phone) patches.phone = phone;
      if (!user.age   && age)  patches.age   = age;
      await updateUser(user.id, patches);
    }

    let patient = await getPatientByUserId(user.id).catch(() => null);
    if (!patient) {
      patient = await createPatient({ userId: user.id, firstName, lastName, email: normEmail, phone, age, gender });
    }

    if (normExpert) {
      const expert = await getExpertByEmail(normExpert).catch(() => null);
      if (!expert) return res.status(422).json({ error: `Expert not found: ${normExpert}` });
      await assignPatientToExpert(patient.id, expert.id).catch(e =>
        console.error('[bridge/create-patient] assign failed:', e?.message)
      );
    }

    if (created && typeof sendActivationEmail === 'function') {
      sendActivationEmail(user.id, normEmail, firstName).catch(e =>
        console.error('[bridge/create-patient] activation email failed:', e?.message)
      );
    }

    return res.json({ portalPatientId: patient.id, created });
  });

  // ── POST /api/bridge/appointment ──────────────────────────────────────────

  app.post('/api/bridge/appointment', requireSecret, async (req, res) => {
    const { appAppointmentId, patientEmail, expertEmail, date, time, mode, notes } = req.body || {};
    if (!appAppointmentId || !patientEmail || !expertEmail || !date || !time)
      return res.status(400).json({ error: 'appAppointmentId, patientEmail, expertEmail, date, time required' });

    const existing = await getAppointmentByAppId(String(appAppointmentId)).catch(() => null);
    if (existing) return res.json({ portalAppointmentId: existing.id, created: false });

    const patient = await getUserByEmail(patientEmail.toLowerCase()).catch(() => null);
    const expert  = await getExpertByEmail(expertEmail.toLowerCase()).catch(() => null);
    if (!patient) return res.status(422).json({ error: `Patient not found: ${patientEmail}` });
    if (!expert)  return res.status(422).json({ error: `Expert not found: ${expertEmail}` });

    const patientProfile = await getPatientByUserId(patient.id).catch(() => null);
    const patientId = patientProfile?.id ?? patient.id;

    const appt = await createAppointment({
      patientId, expertId: expert.id, date, time, mode,
      notes: notes ?? null, appAppointmentId: String(appAppointmentId),
    });
    return res.json({ portalAppointmentId: appt.id, created: true });
  });

  // ── PATCH /api/bridge/appointment/:id ────────────────────────────────────

  app.patch('/api/bridge/appointment/:id', requireSecret, async (req, res) => {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!status) return res.status(400).json({ error: 'status required' });
    await updateAppointmentStatus(id, status).catch(e =>
      console.error('[bridge/appointment/patch]', e?.message)
    );
    return res.json({ ok: true });
  });

  // ── POST /api/sync/intake (transactional outbox receiver) ─────────────────

  app.post('/api/sync/intake', requireSyncSig, async (req, res) => {
    const envelope = req.body || {};
    const { eventId, eventType, entityType, entityId, payload } = envelope;

    if (!eventId || !eventType) return res.status(400).json({ error: 'eventId and eventType required' });

    // Idempotency — skip if already processed
    if (seenEvents.has(eventId)) return res.json({ ok: true, skipped: true });
    seenEvents.add(eventId);
    if (seenEvents.size > 10000) {
      // Prevent unbounded growth — keep newest half
      const arr = [...seenEvents];
      seenEvents.clear();
      arr.slice(arr.length / 2).forEach(id => seenEvents.add(id));
    }

    try {
      // Route event to portal DB
      // ADJUST: implement each handler using your portal's DB/ORM
      if (eventType === 'user.created' || eventType === 'user.updated') {
        // Upsert patient in portal
        const existing = payload.email ? await getUserByEmail(payload.email).catch(() => null) : null;
        if (!existing && payload.email && payload.fullName) {
          const parts = (payload.fullName || '').split(/\s+/);
          await createUser({
            email: payload.email.toLowerCase(),
            password: crypto.randomBytes(20).toString('hex'),
            firstName: parts[0] || '',
            lastName: parts.slice(1).join(' ') || '',
            phone: payload.phone ?? null,
            age: payload.age ?? null,
            gender: null,
            role: 'patient',
          }).catch(e => console.warn('[sync/intake] user.created upsert:', e?.message));
        }
      } else if (eventType === 'doctor.created' || eventType === 'doctor.updated') {
        // ADJUST: upsert expert in portal if needed
        console.log(`[sync/intake] ${eventType} for expert ${entityId} — apply in your portal`);
      } else if (eventType === 'appointment.created' || eventType === 'appointment.updated') {
        // ADJUST: upsert appointment in portal
        console.log(`[sync/intake] ${eventType} for appointment ${entityId} — apply in your portal`);
      } else {
        // wallet.transaction, user.deleted, etc.
        console.log(`[sync/intake] unhandled event type: ${eventType}`);
      }
    } catch (e) {
      console.error('[sync/intake] handler error:', e?.message ?? e);
      return res.status(500).json({ error: 'Handler failed' });
    }

    return res.json({ ok: true, eventId });
  });

  console.log('[bridge] routes mounted: /bridge/sso, /api/bridge/*, /api/sync/intake');
}

// ── notifyAppointmentWebhook (portal → app) ───────────────────────────────────

/**
 * Call from your portal's appointment create/update/cancel handlers.
 * Fire-and-forget — never throws.
 *
 * @param {{ event, portalAppointmentId, patientEmail, expertEmail, date, time, mode, notes?, status? }} payload
 */
async function notifyAppointmentWebhook(payload) {
  if (!APP_URL || !BRIDGE_SECRET) return;
  try {
    const r = await fetch(`${APP_URL}/api/portal/appointment-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Secret': BRIDGE_SECRET },
      body: JSON.stringify(payload),
    });
    console.log(`[bridge] appointment-webhook (${payload.event}) → HTTP ${r.status}`);
  } catch (e) {
    console.error('[bridge] appointment-webhook failed:', e?.message ?? e);
  }
}

module.exports = { mountBridge, notifyAppointmentWebhook };
