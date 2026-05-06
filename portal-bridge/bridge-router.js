/**
 * Imperfectly Portal SSO Bridge — portal-side router
 *
 * Drop this file into the portal project and register it in your Express
 * server (see README.md for wiring instructions).
 *
 * Endpoints added:
 *   GET   /bridge/sso?token=<jwt>            — SSO intake (page route)
 *   POST  /api/bridge/create-patient         — Patient creation receiver (API route)
 *   POST  /api/bridge/appointment            — App→portal appointment sync (API route)
 *   PATCH /api/bridge/appointment/:id        — App→portal appointment status update (API route)
 *
 * Required env vars (add to the portal's secrets):
 *   PORTAL_BRIDGE_SECRET     — shared HMAC secret (same value as in the app)
 *   PORTAL_BRIDGE_APP_URL    — base URL of the Imperfectly app backend
 *                              e.g. https://<repl>.replit.app
 *
 * @param {object} config
 * @param {function} config.getUserByEmail        async (email: string) => user|null
 * @param {function} config.createUser            async ({ email, firstName, lastName, phone?, age?, gender?, role }) => user
 * @param {function} config.updateUser            async (userId, { firstName, lastName, phone?, age?, gender? }) => void
 * @param {function} config.getPatientByUserId    async (userId: string) => patient|null
 * @param {function} config.createPatient         async ({ userId, firstName, lastName, email, phone?, age?, gender? }) => patient
 * @param {function} config.getExpertByEmail      async (email: string) => expert|null
 * @param {function} config.assignPatientToExpert async (patientId: string, expertId: string) => void
 * @param {function} config.sendActivationEmail   async (userId: string) => void
 *   (must trigger the portal's existing "Activate Patient Account" / set-password email)
 * @param {function} config.getAppointmentByAppId async (appAppointmentId: string) => appointment|null
 *   Returns a portal appointment row that was tagged with appAppointmentId, or null.
 * @param {function} config.createAppointment     async ({ patientId, expertId, date, time, mode, notes, appAppointmentId }) => appointment
 *   Creates a portal appointment row. Must store appAppointmentId for dedup. Returns row with .id.
 * @param {function} config.updateAppointmentStatus async (portalAppointmentId: string, status: string) => void
 *   Updates the status of a portal appointment by its portal ID.
 */

'use strict';

const crypto = require('crypto');
const { Router } = require('express');

const BRIDGE_SECRET = process.env.PORTAL_BRIDGE_SECRET;
const APP_URL = (process.env.PORTAL_BRIDGE_APP_URL || '').replace(/\/$/, '');

if (!BRIDGE_SECRET) {
  console.warn('[portal-bridge] PORTAL_BRIDGE_SECRET is not set — bridge routes are disabled.');
}
if (!APP_URL) {
  console.warn('[portal-bridge] PORTAL_BRIDGE_APP_URL is not set — SSO token consume calls will fail.');
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Constant-time string comparison to prevent timing attacks.
 */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}

/**
 * Verify an HS256 JWT signed with PORTAL_BRIDGE_SECRET.
 * Returns the decoded payload object on success, null on any failure.
 * Format: base64url(header).base64url(payload).base64url(signature)
 */
function verifyBridgeJwt(token) {
  if (!BRIDGE_SECRET || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', BRIDGE_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Call the app backend's consume endpoint to enforce single-use.
 * Returns true if the token was successfully consumed (HTTP 200),
 * false for 409 (already used), 404 (not found/expired), or any error.
 */
async function consumeSsoToken(jti) {
  if (!APP_URL || !BRIDGE_SECRET) return false;
  try {
    const res = await fetch(`${APP_URL}/api/portal/sso-token/consume`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': BRIDGE_SECRET,
      },
      body: JSON.stringify({ jti }),
    });
    return res.status === 200;
  } catch (e) {
    console.error('[portal-bridge] consume call failed:', e?.message ?? e);
    return false;
  }
}

// ── Middleware ────────────────────────────────────────────────────────────────

/**
 * requireBridgeSecret — authenticate API bridge calls.
 * Reads the X-Bridge-Secret header and compares it constant-time against
 * PORTAL_BRIDGE_SECRET. Returns 401 JSON on mismatch.
 */
function requireBridgeSecret(req, res, next) {
  if (!BRIDGE_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const incoming = req.headers['x-bridge-secret'];
  if (!safeEqual(incoming || '', BRIDGE_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// ── Router factory ────────────────────────────────────────────────────────────

// ── Portal → App webhook helper ───────────────────────────────────────────────

/**
 * Notify the app backend about an appointment event (fire-and-forget).
 * Call this from your portal's existing appointment create/update/cancel
 * handlers after the DB write succeeds.
 *
 * @param {object} payload
 *   event               : 'created' | 'updated' | 'cancelled'
 *   portalAppointmentId : string   (portal's PK for this appointment)
 *   patientEmail        : string
 *   expertEmail         : string
 *   date                : string   (YYYY-MM-DD)
 *   time                : string   (e.g. "10:30 AM")
 *   mode                : string
 *   notes?              : string
 *   status?             : string   (for 'updated' events)
 */
async function notifyAppointmentWebhook(payload) {
  if (!APP_URL || !BRIDGE_SECRET) return;
  try {
    const res = await fetch(`${APP_URL}/api/portal/appointment-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': BRIDGE_SECRET,
      },
      body: JSON.stringify(payload),
    });
    console.log(`[portal-bridge] appointment-webhook (${payload.event}) → HTTP ${res.status}`);
  } catch (e) {
    console.error('[portal-bridge] appointment-webhook failed:', e?.message ?? e);
  }
}

module.exports = function createBridgeRouter(config = {}) {
  const {
    getUserByEmail,
    createUser,
    updateUser,
    getPatientByUserId,
    createPatient,
    getExpertByEmail,
    assignPatientToExpert,
    sendActivationEmail,
    getAppointmentByAppId,
    createAppointment,
    updateAppointmentStatus,
  } = config;

  const router = Router();

  // ── GET /bridge/sso ─────────────────────────────────────────────────────────
  //
  // SSO intake page route. The Imperfectly mobile app opens this URL after
  // fetching a signed JWT from its own backend. This route:
  //   1. Verifies the HS256 JWT signature
  //   2. Checks the exp claim
  //   3. Calls the app's /api/portal/sso-token/consume (single-use enforcement)
  //   4. Looks up the portal user by email from the JWT payload
  //   5. Creates a portal session for that user
  //   6. Redirects to /dashboard
  //
  // On any failure: redirects to /?reason=invalid_token
  router.get('/bridge/sso', async (req, res) => {
    const FAIL_URL = '/?reason=invalid_token';

    if (!BRIDGE_SECRET) {
      console.warn('[portal-bridge] SSO request received but PORTAL_BRIDGE_SECRET is not set');
      return res.redirect(FAIL_URL);
    }

    const { token } = req.query;
    if (!token) return res.redirect(FAIL_URL);

    // 1 & 2: Verify signature and expiry
    const payload = verifyBridgeJwt(token);
    if (!payload) {
      console.warn('[portal-bridge] SSO: invalid JWT signature');
      return res.redirect(FAIL_URL);
    }
    if (!payload.exp || Math.floor(Date.now() / 1000) > payload.exp) {
      console.warn('[portal-bridge] SSO: JWT expired');
      return res.redirect(FAIL_URL);
    }
    if (!payload.jti || !payload.email) {
      console.warn('[portal-bridge] SSO: JWT missing jti or email');
      return res.redirect(FAIL_URL);
    }

    // 3: Consume the single-use token via the app backend
    const consumed = await consumeSsoToken(payload.jti);
    if (!consumed) {
      console.warn('[portal-bridge] SSO: token consume failed (already used or expired)');
      return res.redirect(FAIL_URL);
    }

    // 4: Look up the portal user by email
    let user = null;
    try {
      user = await getUserByEmail(payload.email);
    } catch (e) {
      console.error('[portal-bridge] SSO: getUserByEmail failed:', e?.message ?? e);
      return res.redirect(FAIL_URL);
    }
    if (!user) {
      console.warn(`[portal-bridge] SSO: no portal user found for email ${payload.email}`);
      return res.redirect(FAIL_URL);
    }

    // 5: Establish a portal session for the found user.
    //
    // The session object must match what your portal's auth middleware reads.
    // Two patterns are supported — set both so it works regardless of which
    // your portal uses:
    //   Pattern A: req.session.user = { id, email, firstName, lastName, role, profileImageUrl }
    //   Pattern B: req.session.userId = user.id
    //
    // If your portal uses a different session key, add it here.
    req.session.regenerate((err) => {
      if (err) {
        console.error('[portal-bridge] SSO: session.regenerate failed:', err);
        return res.redirect(FAIL_URL);
      }

      // Pattern A — full user object in session (most common)
      req.session.user = {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role || 'patient',
        profileImageUrl: user.profileImageUrl || null,
      };
      // Pattern B — userId only
      req.session.userId = user.id;

      req.session.save((err) => {
        if (err) {
          console.error('[portal-bridge] SSO: session.save failed:', err);
          return res.redirect(FAIL_URL);
        }
        console.log(`[portal-bridge] SSO: logged in user ${user.email} (role: ${user.role})`);
        res.redirect('/dashboard');
      });
    });
  });

  // ── POST /api/bridge/create-patient ─────────────────────────────────────────
  //
  // Called by the Imperfectly app backend (fire-and-forget) in two scenarios:
  //   a) An expert registers a new private patient via the app (expertEmail provided)
  //   b) A patient self-registers via the app (expertEmail omitted)
  //
  // Steps:
  //   1. Authenticates the caller via X-Bridge-Secret
  //   2. Validates required fields: name, email (expertEmail is now optional)
  //   3. Finds or creates a portal user record matching the patient's email
  //   4. Finds or creates a patient record linked to that user
  //   5. (Expert flow only) Looks up the expert by expertEmail — returns 422 if not found
  //   6. (Expert flow only) Creates a patient→expert assignment
  //   7. If the user was newly created, triggers the "Activate Patient Account" email
  //
  // Request body: { name, email, expertEmail?, phone?, age?, gender? }
  // Response 200: { portalPatientId, created: true|false }
  // Response 400: { error: 'name is required' | 'email is required' }
  // Response 422: { error: 'Expert not found for email <expertEmail>' }
  // Response 500: { error: '...' }
  router.post('/api/bridge/create-patient', requireBridgeSecret, async (req, res) => {
    const { name, email, phone, age, gender, expertEmail } = req.body || {};

    // Required field validation (expertEmail is optional for self-registered patients)
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required' });
    }
    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'email is required' });
    }

    const normalizedEmail       = email.trim().toLowerCase();
    const normalizedExpertEmail = expertEmail ? expertEmail.trim().toLowerCase() : null;
    const nameParts = name.trim().split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName  = nameParts.slice(1).join(' ') || '';

    let created = false;
    let user = null;

    try {
      // 3a: Find existing user
      user = await getUserByEmail(normalizedEmail);

      if (!user) {
        // 3b: Create new user (patient role, random temp password — they'll use the
        //     activation email to set their own password)
        const tempPassword = crypto.randomBytes(20).toString('hex');
        user = await createUser({
          email: normalizedEmail,
          password: tempPassword,   // portal will hash this — only used to satisfy NOT NULL
          firstName,
          lastName,
          phone: phone ?? null,
          age: age ?? null,
          gender: gender ?? null,
          role: 'patient',
        });
        created = true;
        console.log(`[portal-bridge] create-patient: created user ${normalizedEmail}`);
      } else {
        // 3c: Patch only missing fields — never overwrite existing data
        const patches = {};
        if (!user.firstName && firstName) patches.firstName = firstName;
        if (!user.lastName  && lastName)  patches.lastName  = lastName;
        if (!user.phone     && phone)     patches.phone     = phone;
        if (!user.age       && age)       patches.age       = age;
        if (!user.gender    && gender)    patches.gender    = gender;
        if (Object.keys(patches).length > 0) {
          await updateUser(user.id, patches);
        }
        console.log(`[portal-bridge] create-patient: found existing user ${normalizedEmail}`);
      }
    } catch (e) {
      console.error('[portal-bridge] create-patient: user find/create failed:', e?.message ?? e);
      return res.status(500).json({ error: 'Failed to find or create portal user' });
    }

    // 4: Find or create patient record
    let patient = null;
    try {
      patient = await getPatientByUserId(user.id);
      if (!patient) {
        patient = await createPatient({
          userId: user.id,
          firstName,
          lastName,
          email: normalizedEmail,
          phone: phone ?? null,
          age: age ?? null,
          gender: gender ?? null,
        });
        console.log(`[portal-bridge] create-patient: created patient record for ${normalizedEmail}`);
      }
    } catch (e) {
      console.error('[portal-bridge] create-patient: patient find/create failed:', e?.message ?? e);
      return res.status(500).json({ error: 'Failed to find or create patient record' });
    }

    // 5 & 6: Expert assignment — only when expertEmail was provided
    if (normalizedExpertEmail) {
      let expert = null;
      try {
        expert = await getExpertByEmail(normalizedExpertEmail);
      } catch (e) {
        console.error('[portal-bridge] create-patient: getExpertByEmail failed:', e?.message ?? e);
        return res.status(500).json({ error: 'Failed to look up expert' });
      }
      if (!expert) {
        console.warn(`[portal-bridge] create-patient: expert not found for email ${normalizedExpertEmail}`);
        return res.status(422).json({ error: `Expert not found for email ${normalizedExpertEmail}` });
      }
      try {
        await assignPatientToExpert(patient.id, expert.id);
        console.log(`[portal-bridge] create-patient: assigned ${normalizedEmail} → expert ${normalizedExpertEmail}`);
      } catch (e) {
        console.error('[portal-bridge] create-patient: assignment failed:', e?.message ?? e);
        return res.status(500).json({ error: 'Failed to assign patient to expert' });
      }
    } else {
      console.log(`[portal-bridge] create-patient: self-registered patient ${normalizedEmail} — no expert assigned`);
    }

    // 7: Trigger activation email for new users
    if (created && user) {
      try {
        await sendActivationEmail(user.id);
        console.log(`[portal-bridge] create-patient: activation email queued for ${normalizedEmail}`);
      } catch (e) {
        // Non-fatal — the user account exists, they can request a password reset later
        console.error('[portal-bridge] create-patient: activation email failed:', e?.message ?? e);
      }
    }

    return res.json({
      portalPatientId: patient?.id ?? null,
      created,
    });
  });

  // ── POST /api/bridge/appointment ─────────────────────────────────────────────
  //
  // Called by the Imperfectly app backend (fire-and-forget) when an expert
  // books an appointment for a patient through the app. This endpoint:
  //   1. Authenticates via X-Bridge-Secret
  //   2. Validates required fields: patientEmail, expertEmail, date, time, mode, appAppointmentId
  //   3. Idempotently deduplicates on appAppointmentId — if already exists, returns existing id
  //   4. Looks up the portal patient by email and expert by email
  //   5. Creates the appointment in the portal's DB tagged with appAppointmentId
  //   6. Returns { portalAppointmentId }
  //
  // Request body: { appAppointmentId, patientEmail, expertEmail, date, time, mode, notes? }
  // Response 200: { portalAppointmentId, created: true|false }
  // Response 400: missing required fields
  // Response 422: patient or expert not found in portal
  // Response 500: DB error
  router.post('/api/bridge/appointment', requireBridgeSecret, async (req, res) => {
    if (!getAppointmentByAppId || !createAppointment) {
      return res.status(501).json({ error: 'Appointment bridge not configured (getAppointmentByAppId / createAppointment missing from config)' });
    }

    const { appAppointmentId, patientEmail, expertEmail, date, time, mode, notes } = req.body || {};

    if (!appAppointmentId || typeof appAppointmentId !== 'string') {
      return res.status(400).json({ error: 'appAppointmentId is required' });
    }
    if (!patientEmail || typeof patientEmail !== 'string') {
      return res.status(400).json({ error: 'patientEmail is required' });
    }
    if (!expertEmail || typeof expertEmail !== 'string') {
      return res.status(400).json({ error: 'expertEmail is required' });
    }
    if (!date || !time || !mode) {
      return res.status(400).json({ error: 'date, time, and mode are required' });
    }

    // Idempotency: if we already have an appointment with this appAppointmentId, return it
    try {
      const existing = await getAppointmentByAppId(appAppointmentId);
      if (existing) {
        console.log(`[portal-bridge] appointment: idempotent hit for appAppointmentId=${appAppointmentId}`);
        return res.json({ portalAppointmentId: existing.id, created: false });
      }
    } catch (e) {
      console.error('[portal-bridge] appointment: getAppointmentByAppId failed:', e?.message ?? e);
      return res.status(500).json({ error: 'Failed to check for existing appointment' });
    }

    // Look up patient user and patient record
    let patient = null;
    try {
      const user = await getUserByEmail(patientEmail.trim().toLowerCase());
      if (user) patient = await getPatientByUserId(user.id);
    } catch (e) {
      console.error('[portal-bridge] appointment: patient lookup failed:', e?.message ?? e);
    }
    if (!patient) {
      console.warn(`[portal-bridge] appointment: no portal patient found for email ${patientEmail}`);
      return res.status(422).json({ error: `No portal patient found for email ${patientEmail}` });
    }

    // Look up expert
    let expert = null;
    try {
      expert = await getExpertByEmail(expertEmail.trim().toLowerCase());
    } catch (e) {
      console.error('[portal-bridge] appointment: getExpertByEmail failed:', e?.message ?? e);
    }
    if (!expert) {
      console.warn(`[portal-bridge] appointment: no portal expert found for email ${expertEmail}`);
      return res.status(422).json({ error: `No portal expert found for email ${expertEmail}` });
    }

    // Create the appointment in the portal
    let appt = null;
    try {
      appt = await createAppointment({
        patientId: patient.id,
        expertId: expert.id,
        date,
        time,
        mode,
        notes: notes || null,
        appAppointmentId,
      });
      console.log(`[portal-bridge] appointment: created portal appointment ${appt.id} for appAppointmentId=${appAppointmentId}`);
    } catch (e) {
      console.error('[portal-bridge] appointment: createAppointment failed:', e?.message ?? e);
      return res.status(500).json({ error: 'Failed to create appointment in portal' });
    }

    return res.json({ portalAppointmentId: appt.id, created: true });
  });

  // ── PATCH /api/bridge/appointment/:id ────────────────────────────────────────
  //
  // Called by the Imperfectly app backend when the expert changes an appointment
  // status (Confirmed → Completed, Cancelled, etc.) through the app. This
  // propagates the new status into the portal.
  //
  // URL param:    :id — the portal's appointment id (portalAppointmentId from the app)
  // Request body: { status }
  // Response 200: { ok: true }
  // Response 400: missing status
  // Response 501: updateAppointmentStatus not configured
  // Response 500: DB error
  router.patch('/api/bridge/appointment/:id', requireBridgeSecret, async (req, res) => {
    if (!updateAppointmentStatus) {
      return res.status(501).json({ error: 'Appointment status update not configured (updateAppointmentStatus missing from config)' });
    }

    const portalAppointmentId = req.params.id;
    const { status } = req.body || {};

    if (!status || typeof status !== 'string') {
      return res.status(400).json({ error: 'status is required' });
    }

    try {
      await updateAppointmentStatus(portalAppointmentId, status);
      console.log(`[portal-bridge] appointment: updated status of portal appointment ${portalAppointmentId} → ${status}`);
      return res.json({ ok: true });
    } catch (e) {
      console.error('[portal-bridge] appointment: updateAppointmentStatus failed:', e?.message ?? e);
      return res.status(500).json({ error: 'Failed to update appointment status' });
    }
  });

  // ── Built-in idempotency dedup (short-term cache) ────────────────────────
  //
  // In-process Map caches processed eventIds for 48 h. This is a performance
  // optimisation only — it reduces DB round-trips for rapid retries. It is
  // NOT a substitute for persistent dedup; it resets on portal restart.
  //
  // Persistent dedup is REQUIRED: supply config.hasSyncEventId and
  // config.markSyncEventId. If either is missing the intake endpoint returns
  // 503 until they are wired up, preventing silent duplicate-processing.
  //
  // Quick-start SQL for the portal database (adapt to your ORM):
  //   CREATE TABLE IF NOT EXISTS sync_processed_events (
  //     event_id   TEXT PRIMARY KEY,
  //     processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  //   );
  //   CREATE INDEX IF NOT EXISTS idx_spe_processed_at ON sync_processed_events (processed_at);
  //   -- Optional TTL cleanup cron: DELETE FROM sync_processed_events WHERE processed_at < NOW() - INTERVAL '7 days';

  const _syncDedup = new Map(); // eventId → expiresAt (ms timestamp)
  const _DEDUP_TTL_MS = 48 * 60 * 60 * 1000; // 48 h

  function _cacheIsDuplicate(eventId) {
    const exp = _syncDedup.get(eventId);
    if (!exp) return false;
    if (Date.now() > exp) { _syncDedup.delete(eventId); return false; }
    return true;
  }

  function _cacheRecordProcessed(eventId) {
    _syncDedup.set(eventId, Date.now() + _DEDUP_TTL_MS);
    // Prune expired entries once the map exceeds 10 000 entries to bound memory.
    if (_syncDedup.size > 10_000) {
      const now = Date.now();
      for (const [id, exp] of _syncDedup.entries()) {
        if (now > exp) _syncDedup.delete(id);
      }
    }
  }

  // Validate REQUIRED sync callbacks at bridge-router startup.
  //
  // Preferred (atomic) path:  config.tryMarkSyncEventId
  //   async (eventId) => boolean — atomically INSERT event_id ON CONFLICT DO NOTHING.
  //   Returns true if newly inserted (event is new), false if already present (duplicate).
  //   Runs BEFORE handleSyncEvent so a race between two concurrent deliveries of the
  //   same eventId is resolved at the DB level; only one INSERT wins.
  //
  //   Recommended SQL:
  //     INSERT INTO sync_processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING
  //     returning inserted_count > 0 as a boolean.
  //   In Knex: const r = await db('sync_processed_events').insert({ event_id: id }).onConflict('event_id').ignore(); return r.rowCount > 0;
  //   In Drizzle: const [r] = await db.insert(...).values(...).onConflictDoNothing().returning(); return !!r;
  //
  // Legacy (non-atomic) path:  config.hasSyncEventId + config.markSyncEventId
  //   These are kept for backward compatibility but are DEPRECATED — the window
  //   between check and mark allows concurrent duplicate deliveries to both
  //   call handleSyncEvent. Migrate to tryMarkSyncEventId when possible.
  const {
    handleSyncEvent,
    tryMarkSyncEventId,       // preferred: atomic check-and-mark
    hasSyncEventId,           // deprecated legacy
    markSyncEventId,          // deprecated legacy
  } = config || {};

  const _hasAtomicDedup = !!tryMarkSyncEventId;
  const _hasLegacyDedup = !!(hasSyncEventId && markSyncEventId);
  const _syncMisconfigured = !handleSyncEvent || (!_hasAtomicDedup && !_hasLegacyDedup);

  if (_syncMisconfigured) {
    const missing = [
      !handleSyncEvent          && 'handleSyncEvent',
      !_hasAtomicDedup && !_hasLegacyDedup && 'tryMarkSyncEventId (or hasSyncEventId+markSyncEventId)',
    ].filter(Boolean).join(', ');
    console.error(
      `[portal-sync] MISCONFIGURED: required callback(s) missing — ${missing}. ` +
      'The /api/sync/intake endpoint will return 503 until these are wired up. ' +
      'See portal-bridge/README.md for setup instructions.',
    );
  } else if (!_hasAtomicDedup) {
    console.warn(
      '[portal-sync] Using legacy non-atomic dedup (hasSyncEventId + markSyncEventId). ' +
      'Migrate to tryMarkSyncEventId for race-safe idempotency — see portal-bridge/README.md.',
    );
  }

  // ── POST /api/sync/intake ─────────────────────────────────────────────────
  //
  // Receives transactional outbox events from the Imperfectly app backend.
  // Authenticated with HMAC-SHA256 signature on the request body
  // (X-Sync-Signature: sha256=<hex>).  Idempotent: duplicate deliveries
  // (same eventId) are acknowledged with 200 without double-processing.
  //
  // The portal must implement the config.handleSyncEvent(envelope) callback
  // to apply each event to the portal database.  The envelope shape is:
  //   { eventId, eventType, entityType, entityId, occurredAt, payload }
  //
  // Supported eventTypes (expand as needed in handleSyncEvent):
  //   user.created / user.updated / user.deleted
  //   doctor.created / doctor.updated / doctor.status_changed
  //   doctor.password_changed / user.password_changed
  //   appointment.created / appointment.updated
  //   wallet.transaction / invoice.created
  //
  // Configuration (add to bridgeRouter config object) — ALL REQUIRED:
  //   config.handleSyncEvent     async (envelope) => void    — apply event to portal DB
  //   config.tryMarkSyncEventId  async (eventId)  => boolean — atomic INSERT ON CONFLICT DO NOTHING
  //                                                             returns true=new, false=duplicate
  router.post('/api/sync/intake', async (req, res) => {
    // ── Guard: misconfigured router ────────────────────────────────────────
    if (_syncMisconfigured) {
      return res.status(503).json({
        error: 'Portal sync not configured. Wire handleSyncEvent and tryMarkSyncEventId in bridgeRouter() — see portal-bridge/README.md.',
      });
    }

    // ── Verify HMAC-SHA256 signature ──────────────────────────────────────
    const SYNC_SECRET = process.env.PORTAL_SYNC_SECRET || BRIDGE_SECRET;
    if (!SYNC_SECRET) {
      return res.status(503).json({ error: 'Sync secret not configured on portal' });
    }

    const sig = req.headers['x-sync-signature'];
    if (!sig || typeof sig !== 'string') {
      return res.status(401).json({ error: 'Missing X-Sync-Signature header' });
    }

    // rawBody must be available on req (same express.json({ verify }) pattern
    // used in the app backend). Fall back to re-serialising the parsed body.
    const rawBody =
      typeof req.rawBody === 'string'
        ? req.rawBody
        : Buffer.isBuffer(req.rawBody)
          ? req.rawBody.toString('utf8')
          : JSON.stringify(req.body);

    const expected =
      'sha256=' + crypto.createHmac('sha256', SYNC_SECRET).update(rawBody).digest('hex');

    if (!safeEqual(sig, expected)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }

    // ── Parse envelope ────────────────────────────────────────────────────
    const { eventId, eventType, entityType, entityId, occurredAt, payload } = req.body || {};
    if (!eventId || !eventType || !entityType || !entityId) {
      return res.status(400).json({ error: 'Missing required envelope fields' });
    }

    const envelope = { eventId, eventType, entityType, entityId, occurredAt, payload };

    // ── Idempotency dedup ──────────────────────────────────────────────────
    // Layer 1 (always): in-process LRU cache (fast, no DB round-trip).
    if (_cacheIsDuplicate(eventId)) {
      console.log(`[portal-sync] duplicate eventId ${eventId} (cache) — skipping`);
      return res.json({ ok: true, duplicate: true });
    }

    if (_hasAtomicDedup) {
      // ── Preferred path: atomic tryMarkSyncEventId ──────────────────────
      // Atomically attempts to insert the eventId (INSERT … ON CONFLICT DO NOTHING).
      // Returns true if new (proceed to apply), false if duplicate (skip).
      // Because the mark happens BEFORE apply, concurrent duplicates are resolved
      // at the DB level — only the request whose INSERT wins proceeds.
      let isNew;
      try {
        isNew = await tryMarkSyncEventId(eventId);
      } catch (e) {
        console.error(`[portal-sync] tryMarkSyncEventId failed for ${eventId}:`, e?.message ?? e);
        // Fail closed: return 500 so the outbox dispatcher retries.
        return res.status(500).json({ error: 'Dedup mark failed; event will be retried' });
      }

      if (!isNew) {
        _cacheRecordProcessed(eventId);
        console.log(`[portal-sync] duplicate eventId ${eventId} (persistent) — skipping`);
        return res.json({ ok: true, duplicate: true });
      }

      // Event is now atomically marked. Apply it.
      try {
        await handleSyncEvent(envelope);
        _cacheRecordProcessed(eventId);
        console.log(`[portal-sync] processed ${eventType} ${eventId}`);
      } catch (e) {
        console.error(`[portal-sync] handleSyncEvent failed for ${eventType} ${eventId}:`, e?.message ?? e);
        // The event IS already marked in sync_processed_events. Return 500 so
        // the app retries — but the retry will see it as a duplicate and skip.
        // Portal operator must DELETE the row from sync_processed_events and
        // trigger a manual retry from the admin panel to re-apply.
        return res.status(500).json({ error: 'Failed to apply sync event; see portal logs' });
      }
    } else {
      // ── Legacy path: non-atomic hasSyncEventId + markSyncEventId ─────────
      // DEPRECATED: race window exists between check and mark.
      // Migrate to tryMarkSyncEventId.
      try {
        const already = await hasSyncEventId(eventId);
        if (already) {
          _cacheRecordProcessed(eventId);
          console.log(`[portal-sync] duplicate eventId ${eventId} (persistent) — skipping`);
          return res.json({ ok: true, duplicate: true });
        }
      } catch (e) {
        console.error(`[portal-sync] hasSyncEventId failed for ${eventId}:`, e?.message ?? e);
        return res.status(500).json({ error: 'Dedup check failed; event will be retried' });
      }

      try {
        await handleSyncEvent(envelope);
        console.log(`[portal-sync] processed ${eventType} ${eventId}`);
      } catch (e) {
        console.error(`[portal-sync] handleSyncEvent failed for ${eventType} ${eventId}:`, e?.message ?? e);
        return res.status(500).json({ error: 'Failed to apply sync event' });
      }

      _cacheRecordProcessed(eventId);
      try {
        await markSyncEventId(eventId);
      } catch (e) {
        console.error(`[portal-sync] markSyncEventId failed for ${eventId}:`, e?.message ?? e);
      }
    }

    return res.json({ ok: true });
  });

  return router;
};

// Export the standalone webhook helper so portal code can call it outside the
// router (e.g. from existing appointment create/update/cancel controllers).
module.exports.notifyAppointmentWebhook = notifyAppointmentWebhook;
