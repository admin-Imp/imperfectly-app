/**
 * Imperfectly Portal SSO Bridge — portal-side router
 *
 * Drop this file into the portal project and register it in your Express
 * server (see README.md for wiring instructions).
 *
 * Endpoints added:
 *   GET  /bridge/sso?token=<jwt>      — SSO intake (page route)
 *   POST /api/bridge/create-patient   — Patient creation receiver (API route)
 *
 * Required env vars (add to the portal's secrets):
 *   PORTAL_BRIDGE_SECRET     — shared HMAC secret (same value as in the app)
 *   PORTAL_BRIDGE_APP_URL    — base URL of the Imperfectly app backend
 *                              e.g. https://<repl>.replit.app
 *
 * @param {object} config
 * @param {function} config.getUserByEmail   async (email: string) => user|null
 * @param {function} config.createUser       async ({ email, firstName, lastName, phone?, age?, gender?, role }) => user
 * @param {function} config.updateUser       async (userId, { firstName, lastName, phone?, age?, gender? }) => void
 * @param {function} config.getPatientByUserId  async (userId: string) => patient|null
 * @param {function} config.createPatient    async ({ userId, firstName, lastName, email, phone?, age?, gender? }) => patient
 * @param {function} config.getExpertByEmail async (email: string) => expert|null
 * @param {function} config.assignPatientToExpert  async (patientId: string, expertId: string) => void
 * @param {function} config.sendActivationEmail    async (userId: string) => void
 *   (must trigger the portal's existing "Activate Patient Account" / set-password email)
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
    return res.status(503).json({ error: 'Bridge not configured on portal side' });
  }
  const incoming = req.headers['x-bridge-secret'];
  if (!safeEqual(incoming || '', BRIDGE_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// ── Router factory ────────────────────────────────────────────────────────────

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
  // Called by the Imperfectly app backend (fire-and-forget) when an expert
  // registers a new private patient via the app. This endpoint:
  //   1. Authenticates the caller via X-Bridge-Secret
  //   2. Validates required fields: name, email, expertEmail
  //   3. Finds or creates a portal user record matching the patient's email
  //   4. Finds or creates a patient record linked to that user
  //   5. Looks up the expert by expertEmail — returns 422 if not found
  //   6. Creates a patient→expert assignment — returns 500 on failure
  //   7. If the user was newly created, triggers the "Activate Patient Account" email
  //
  // Request body: { name, email, expertEmail, phone?, age?, gender? }
  // Response 200: { portalPatientId, created: true|false }
  // Response 400: { error: 'name is required' | 'email is required' | 'expertEmail is required' }
  // Response 422: { error: 'Expert not found for email <expertEmail>' }
  // Response 500: { error: '...' }
  router.post('/api/bridge/create-patient', requireBridgeSecret, async (req, res) => {
    const { name, email, phone, age, gender, expertEmail } = req.body || {};

    // Required field validation
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required' });
    }
    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'email is required' });
    }
    if (!expertEmail || typeof expertEmail !== 'string' || !expertEmail.trim()) {
      return res.status(400).json({ error: 'expertEmail is required' });
    }

    const normalizedEmail      = email.trim().toLowerCase();
    const normalizedExpertEmail = expertEmail.trim().toLowerCase();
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

    // 5: Look up expert — required; return 422 if not found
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

    // 6: Create patient→expert assignment — return 500 on failure
    try {
      await assignPatientToExpert(patient.id, expert.id);
      console.log(`[portal-bridge] create-patient: assigned ${normalizedEmail} → expert ${normalizedExpertEmail}`);
    } catch (e) {
      console.error('[portal-bridge] create-patient: assignment failed:', e?.message ?? e);
      return res.status(500).json({ error: 'Failed to assign patient to expert' });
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

  return router;
};
