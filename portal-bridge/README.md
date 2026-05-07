# Imperfectly Portal Bridge — Installation Guide

This directory contains the portal-side SSO bridge implementation. Add it to the
portal project (portal.imperfectly.co) to enable auto-login, patient sync, and
two-way appointment sync from the Imperfectly mobile app.

## What this adds

| Route | Description |
|---|---|
| `GET /bridge/sso?token=<jwt>` | Verifies the app's signed JWT and auto-logs the user into the portal |
| `POST /api/bridge/create-patient` | Creates or updates a patient account and assigns them to the registering expert. Requires `name`, `email`, `expertEmail`. Returns 422 if the expert is not found. |
| `POST /api/bridge/appointment` | Receives an app-booked appointment and creates it in the portal. Idempotent on `appAppointmentId`. Returns `{ portalAppointmentId }`. |
| `PATCH /api/bridge/appointment/:id` | Updates the status of a portal appointment. Called when the expert changes status in the app. |

### App-side bridge endpoints (called by the portal)

The portal calls these endpoints on the **app backend**. All require `X-Bridge-Secret` header.

| App Endpoint | Description |
|---|---|
| `GET /api/bridge/wallet-balance` | Returns `{ balance, currency }` for the user identified by `X-User-Email`. Balance is in paise (integer). |
| `GET /api/bridge/portal-tools` | Returns active purchasable tools filtered by user role (inferred from `X-User-Email`). Each tool: `{ id, name, description, price, currency, audience, category, contentUrl }`. |
| `POST /api/bridge/portal-tools/purchase` | Atomically deducts the buyer's wallet and records the purchase. Idempotent via `idempotencyKey`. |
| `GET /api/bridge/my-purchases` | Returns all purchases made by the user (`X-User-Email`). Each record includes `contentUrl` so the portal can render a Download / Open button. |

#### Purchase request body
```json
{
  "userEmail": "patient@example.com",
  "toolId": 3,
  "forPatientEmail": null,
  "idempotencyKey": "uuid-v4-generated-by-portal"
}
```

#### Purchase response (200)
```json
{ "success": true, "newBalance": 45000, "purchaseId": 17 }
```

#### Insufficient balance (402)
```json
{ "error": "Insufficient wallet balance — please top up in the Imperfectly app" }
```

#### My purchases response (200) — `GET /api/bridge/my-purchases`
```json
[
  {
    "id": 42,
    "toolId": 3,
    "toolName": "ERP Workbook",
    "toolDescription": "A guided workbook for stress management.",
    "amountCharged": 19900,
    "currency": "INR",
    "contentUrl": "https://example.com/files/erp-workbook.pdf",
    "forPatientId": null,
    "createdAt": "2025-01-15T10:22:00.000Z"
  }
]
```

`contentUrl` is set by the admin when creating or editing the tool. It may be `null` when no digital delivery is configured yet — the portal should show a "Content coming soon" message in that case.

---

## Content Delivery Flow

```
Admin sets contentUrl on a portal tool
  └─ Stored in portal_tools.content_url (nullable text)
  └─ Returned in GET /api/bridge/portal-tools (as contentUrl field)
  └─ Returned in GET /api/bridge/my-purchases (after purchase)

User purchases a tool in the portal store
  └─ POST /api/bridge/portal-tools/purchase  →  wallet deducted, purchase recorded
  └─ PortalStore.jsx immediately shows "Download / Open" button (using tool.contentUrl)
  └─ On next page load, GET /api/bridge/my-purchases re-fetches all purchases + contentUrls

User clicks "Download / Open"
  └─ Browser opens contentUrl in a new tab (target="_blank")
  └─ Link may be a PDF, video, ZIP archive, course page, or any HTTPS resource
```

The `PortalStore.jsx` component handles all of this automatically:
- On mount it loads store tools, wallet balance, and the user's existing purchases in parallel.
- Already-purchased tools show a green **Download / Open** button instead of the purchase button.
- A **My Purchases** tab/toggle shows all purchased tools in one place.
- If `contentUrl` is null the component shows "Content coming soon" as a placeholder.

Admin workflow for adding a tool with delivery:
1. Go to **Admin → Portal Tools → Add Tool**
2. Fill in name, description, price, audience, category.
3. Paste the delivery URL in the **Delivery URL** field (e.g. a Dropbox/Google Drive/S3 link).
4. Save. The URL is immediately available to buyers.

To update the delivery URL after publication (e.g. to fix a link), click **Edit** on the tool — the updated URL is shown to all future buyers and to anyone re-visiting My Purchases.

---

## Step 6 — Portal Store UI (portal-side implementation)

Add a Store page in the portal that uses the three app-side bridge endpoints above.
No additional code is shipped in `bridge-router.js` for the UI — it's portal-specific.

### Minimal store page (React example)

```tsx
import { useState, useEffect } from 'react';
import { v4 as uuid } from 'uuid';

const APP_URL = process.env.PORTAL_BRIDGE_APP_URL;   // e.g. https://<repl>.replit.app
const SECRET  = process.env.PORTAL_BRIDGE_SECRET;

async function bridgeFetch(path, opts = {}) {
  const r = await fetch(`${APP_URL}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'X-Bridge-Secret': SECRET,
      ...(opts.headers || {}),
    },
  });
  if (!r.ok) throw await r.json();
  return r.json();
}

export default function StorePage({ currentUserEmail }) {
  const [tools, setTools]       = useState([]);
  const [balance, setBalance]   = useState(null);
  const [buying, setBuying]     = useState(null);

  async function load() {
    const [t, b] = await Promise.all([
      bridgeFetch('/api/bridge/portal-tools', { headers: { 'X-User-Email': currentUserEmail } }),
      bridgeFetch('/api/bridge/wallet-balance', { headers: { 'X-User-Email': currentUserEmail } }),
    ]);
    setTools(t);
    setBalance(b.balance);   // paise
  }

  useEffect(() => { load(); }, []);

  async function handlePurchase(tool) {
    if (!confirm(`Purchase "${tool.name}" for ₹${(tool.price / 100).toFixed(2)}?\nYour balance: ₹${(balance / 100).toFixed(2)}`)) return;
    setBuying(tool.id);
    try {
      const result = await bridgeFetch('/api/bridge/portal-tools/purchase', {
        method: 'POST',
        body: JSON.stringify({
          userEmail: currentUserEmail,
          toolId: tool.id,
          idempotencyKey: uuid(),
        }),
      });
      setBalance(result.newBalance);
      alert(`Purchased! New balance: ₹${(result.newBalance / 100).toFixed(2)}`);
    } catch (err) {
      if (err.error?.includes('Insufficient')) {
        alert('Insufficient wallet balance — please top up in the Imperfectly app.');
      } else {
        alert('Purchase failed: ' + (err.error || 'Unknown error'));
      }
    } finally {
      setBuying(null);
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>Store</h1>
        {balance !== null && (
          <div style={{ background: '#FFF3E0', padding: '6px 16px', borderRadius: 20 }}>
            Wallet: ₹{(balance / 100).toLocaleString('en-IN')}
          </div>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))', gap: 16 }}>
        {tools.map(tool => (
          <div key={tool.id} style={{ border: '1px solid #eee', borderRadius: 12, padding: 20 }}>
            {tool.category && <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>{tool.category}</div>}
            <h3 style={{ margin: '0 0 6px' }}>{tool.name}</h3>
            <p style={{ fontSize: 13, color: '#555', margin: '0 0 12px' }}>{tool.description}</p>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>₹{(tool.price / 100).toLocaleString('en-IN')}</strong>
              <button
                disabled={buying === tool.id || balance < tool.price}
                onClick={() => handlePurchase(tool)}
              >
                {balance < tool.price ? 'Top up required' : buying === tool.id ? 'Purchasing…' : 'Purchase'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
```

### Wallet balance chip in nav (React example)

```tsx
// In your portal nav component — fetch once on mount, refresh after purchases
const [balance, setBalance] = useState(null);

useEffect(() => {
  bridgeFetch('/api/bridge/wallet-balance', {
    headers: { 'X-User-Email': session.user.email },
  }).then(b => setBalance(b.balance)).catch(() => {});
}, []);

// In JSX:
{balance !== null && (
  <span style={{ background: '#FFF3E0', padding: '4px 12px', borderRadius: 20, fontSize: 13 }}>
    ₹{(balance / 100).toLocaleString('en-IN')}
  </span>
)}
```

---

## Step 1 — Copy the bridge router

Copy `bridge-router.js` into your portal project, e.g. `server/bridgeRouter.js`.

---

## Step 2 — Set environment variables

Add these two secrets to the **portal** project's Replit secrets:

| Name | Value |
|---|---|
| `PORTAL_BRIDGE_SECRET` | A strong random string shared with the app (generate once with `openssl rand -hex 32`) — **must match the value set in the app project** |
| `PORTAL_BRIDGE_APP_URL` | Base URL of the Imperfectly app backend, e.g. `https://<repl-name>.replit.app` |

---

## Step 3 — Wire the bridge into your Express server

Open your portal's main Express server file (the one that calls `app.listen(...)`)
and add the bridge router. You need to supply five async helper functions that
translate between the bridge's generic interface and your portal's ORM.

### Example wiring (adapt to your actual DB layer)

```javascript
const createBridgeRouter = require('./server/bridgeRouter');

// -- 1. Helper functions using your portal's DB --

// Find a user (patient, expert, or admin) by email.
// Return the user row or null if not found.
async function getUserByEmail(email) {
  // Example with Drizzle:
  // const [user] = await db.select().from(users).where(eq(users.email, email));
  // return user ?? null;
  //
  // Example with Sequelize:
  // return User.findOne({ where: { email } });
  //
  // Example with Knex:
  // return db('users').where({ email }).first() ?? null;
}

// Create a new user. `data` has:
//   { email, password (plain text — hash it!), firstName, lastName,
//     phone, age, gender, role }
// Return the created user row.
async function createUser(data) {
  // Example:
  // const hashedPassword = await bcrypt.hash(data.password, 10);
  // const [user] = await db.insert(users).values({ ...data, password: hashedPassword }).returning();
  // return user;
}

// Update non-null fields on an existing user. `patches` only contains
// fields that are currently empty and need filling in. Never overwrite
// existing non-empty values.
async function updateUser(userId, patches) {
  // Example:
  // await db.update(users).set(patches).where(eq(users.id, userId));
}

// Find the patient profile linked to a given userId. Return null if not found.
async function getPatientByUserId(userId) {
  // Example:
  // const [p] = await db.select().from(patients).where(eq(patients.userId, userId));
  // return p ?? null;
}

// Create a new patient profile. `data` has:
//   { userId, firstName, lastName, email, phone, age, gender }
// Return the created patient row (must have an `id` field).
async function createPatient(data) {
  // Example:
  // const [p] = await db.insert(patients).values(data).returning();
  // return p;
}

// Find an expert by their email address. Return null if not found.
async function getExpertByEmail(email) {
  // Example:
  // const [e] = await db.select().from(experts).where(eq(experts.email, email));
  // return e ?? null;
}

// Create a patient → expert assignment. Both IDs are the portal's UUID PKs.
// If an assignment already exists, skip silently (catch the unique constraint).
async function assignPatientToExpert(patientId, expertId) {
  // Example using the portal's own POST /api/assignments endpoint:
  // (This is the safest option — it uses the portal's existing business logic)
  //
  // await fetch(`http://localhost:${process.env.PORT || 5000}/api/assignments`, {
  //   method: 'POST',
  //   headers: { 'Content-Type': 'application/json', Cookie: getServiceCookie() },
  //   body: JSON.stringify({ patientId, expertId, isPrimary: false }),
  // });
  //
  // Or direct DB insert with conflict ignore:
  // await db.insert(assignments).values({ patientId, expertId, isPrimary: false })
  //   .onConflictDoNothing();
}

// Trigger the "Activate Patient Account" email for a newly created patient.
// `userId` is the portal user's UUID. Use whatever email utility the portal
// already uses for its patient onboarding flow.
async function sendActivationEmail(userId) {
  // Typical pattern — generate a password-reset / set-password token,
  // store it, then send the email:
  //
  // const token = crypto.randomBytes(32).toString('hex');
  // await db.update(users).set({ activationToken: token, activationExpiry: new Date(Date.now() + 24*60*60*1000) })
  //   .where(eq(users.id, userId));
  // await sendMail({
  //   to: userEmail,
  //   subject: 'Activate your Imperfectly Portal account',
  //   html: `<a href="${PORTAL_URL}/activate?token=${token}">Set your password</a>`,
  // });
}

// -- 2. Appointment helper functions --

// Find a portal appointment that was created from an app booking.
// `appAppointmentId` is the app's integer appointment id as a string.
// Return the appointment row or null if not found.
async function getAppointmentByAppId(appAppointmentId) {
  // Example with Drizzle:
  // const [a] = await db.select().from(appointments)
  //   .where(eq(appointments.appAppointmentId, appAppointmentId));
  // return a ?? null;
}

// Create a new portal appointment.
// `data` has: { patientId, expertId, date, time, mode, notes, appAppointmentId }
// You must persist appAppointmentId on the row for dedup.
// Return the created appointment row (must have an `id` field).
async function createAppointment(data) {
  // Example:
  // const [a] = await db.insert(appointments).values({
  //   patientId: data.patientId,
  //   expertId: data.expertId,
  //   appointmentDate: data.date,
  //   appointmentTime: data.time,
  //   mode: data.mode,
  //   notes: data.notes,
  //   appAppointmentId: data.appAppointmentId,  // ← add this column to your schema
  //   status: 'confirmed',
  // }).returning();
  // return a;
}

// Update the status of an existing portal appointment.
// `portalAppointmentId` is the portal's own PK (UUID or integer).
async function updateAppointmentStatus(portalAppointmentId, status) {
  // Example:
  // await db.update(appointments)
  //   .set({ status })
  //   .where(eq(appointments.id, portalAppointmentId));
}

// -- 3. Register the bridge router --

const bridgeRouter = createBridgeRouter({
  getUserByEmail,
  createUser,
  updateUser,
  getPatientByUserId,
  createPatient,
  getExpertByEmail,
  assignPatientToExpert,
  sendActivationEmail,
  // Appointment sync (new in Task #97):
  getAppointmentByAppId,
  createAppointment,
  updateAppointmentStatus,
});

// Mount BEFORE your catch-all / SPA fallback route
app.use(bridgeRouter);
```

---

## Step 3b — Wire portal → app appointment webhooks

When an appointment is **created**, **rescheduled**, or **cancelled** in the portal,
call `notifyAppointmentWebhook` (exported separately from the bridge) so the event
appears immediately in the patient's app appointment list.

```javascript
const { notifyAppointmentWebhook } = require('./server/bridgeRouter');

// In your portal's appointment CREATE handler, after the DB insert:
await notifyAppointmentWebhook({
  event: 'created',
  portalAppointmentId: String(newAppointment.id),
  patientEmail: patient.email,
  expertEmail: expert.email,
  date: newAppointment.appointmentDate,   // YYYY-MM-DD
  time: newAppointment.appointmentTime,   // e.g. "10:30 AM"
  mode: newAppointment.mode,
  notes: newAppointment.notes ?? undefined,
});

// In your portal's appointment UPDATE handler (reschedule):
await notifyAppointmentWebhook({
  event: 'updated',
  portalAppointmentId: String(appointment.id),
  patientEmail: patient.email,
  expertEmail: expert.email,
  date: updatedAppointment.appointmentDate,
  time: updatedAppointment.appointmentTime,
  mode: updatedAppointment.mode,
  status: updatedAppointment.status,
});

// In your portal's appointment CANCEL handler:
await notifyAppointmentWebhook({
  event: 'cancelled',
  portalAppointmentId: String(appointment.id),
  patientEmail: patient.email,
  expertEmail: expert.email,
  date: appointment.appointmentDate,
  time: appointment.appointmentTime,
  mode: appointment.mode,
});
```

`notifyAppointmentWebhook` is fire-and-forget — it logs errors but never throws,
so it won't break your portal's response if the app backend is unreachable.

---

## Step 4 — Handle `?reason=invalid_token` in the frontend

When the SSO token is rejected (expired, already used, invalid signature), the
bridge redirects to `/?reason=invalid_token`. Add handling in your React app:

```tsx
// In your login page component
const params = new URLSearchParams(window.location.search);
const reason = params.get('reason');
if (reason === 'invalid_token') {
  // Show a friendly message
  showToast('Your session link has expired. Please log in manually.');
}
```

---

## Step 5 — Session key alignment

The bridge sets **both** common session patterns to maximise compatibility:

```javascript
req.session.user   = { id, email, firstName, lastName, role, profileImageUrl }
req.session.userId = user.id
```

Check your portal's auth middleware to see which one it reads. If it uses a
different key (e.g. `req.session.currentUser`), add a line in `bridge-router.js`
inside the `req.session.regenerate(...)` callback:

```javascript
req.session.currentUser = req.session.user; // add your key here
```

---

## How SSO works end-to-end

```
App user taps "Login" on portal screen
  └─ App fetches GET /api/portal/sso-token (5-min HS256 JWT, stored in portal_sso_tokens)
  └─ App opens https://portal.imperfectly.co/bridge/sso?token=<jwt>
       └─ Bridge verifies JWT signature (PORTAL_BRIDGE_SECRET)
       └─ Bridge checks exp claim
       └─ Bridge calls POST /api/portal/sso-token/consume { jti }  →  app returns 200 (single-use)
       └─ Bridge looks up portal user by email
       └─ Bridge sets req.session.user + req.session.userId
       └─ Bridge redirects → /dashboard   (user is now logged in!)
```

---

## Portal Sync (transactional outbox — App → Portal one-way)

The app now emits signed events to the portal for every sync-relevant business write. No event is lost on server restart or portal downtime — they queue in `outbound_events` and retry with exponential backoff.

### Portal-side intake endpoint

Add this route to your portal by passing the new config callbacks when calling `bridgeRouter(config)`:

```javascript
const router = bridgeRouter({
  // existing SSO / appointment callbacks ...

  // Called once per inbound sync event after signature is verified and dedup passes.
  // Apply the event to your portal DB here.
  // envelope = { eventId, eventType, entityType, entityId, occurredAt, payload }
  handleSyncEvent: async (envelope) => {
    const { eventType, entityId, payload } = envelope;
    if (eventType === 'user.created' || eventType === 'user.updated') {
      await upsertPortalPatient({ id: entityId, ...payload });
    } else if (eventType === 'user.deleted') {
      await softDeletePortalPatient(entityId);
    } else if (eventType === 'doctor.created' || eventType === 'doctor.updated') {
      await upsertPortalExpert({ id: entityId, ...payload });
    } else if (eventType === 'doctor.status_changed') {
      await setPortalExpertStatus(entityId, payload.status);
    } else if (eventType === 'appointment.created' || eventType === 'appointment.updated') {
      await upsertPortalAppointment({ id: entityId, ...payload });
    } else if (eventType === 'wallet.transaction') {
      await recordPortalWalletTransaction({ id: entityId, ...payload });
    }
  },

  // Optional — idempotency dedup. Return true if you've already processed this eventId.
  // Without this, duplicate delivery (network retry) may apply the event twice.
  hasSyncEventId: async (eventId) => {
    return db.exists('SELECT 1 FROM sync_events_seen WHERE event_id = $1', [eventId]);
  },

  // Optional — mark an eventId as processed after handleSyncEvent succeeds.
  markSyncEventId: async (eventId) => {
    await db.query('INSERT INTO sync_events_seen (event_id, seen_at) VALUES ($1, NOW()) ON CONFLICT DO NOTHING', [eventId]);
  },
});
```

### Endpoint added

| Route | Auth | Description |
|---|---|---|
| `POST /api/sync/intake` | `X-Sync-Signature: sha256=<hex>` | Receives signed event envelopes from the app outbox dispatcher |

### Signing / auth

- Header: `X-Sync-Signature: sha256=<hex>`
- Key used: `process.env.PORTAL_SYNC_SECRET` (falls back to `PORTAL_BRIDGE_SECRET`)
- Algorithm: HMAC-SHA256 of the raw request body

### App env vars

| Variable | Default | Purpose |
|---|---|---|
| `PORTAL_SYNC_URL` | `PORTAL_BASE_URL/api/sync/intake` | Portal intake endpoint |
| `PORTAL_SYNC_SECRET` | falls back to `PORTAL_BRIDGE_SECRET` | Signing key |
| `PORTAL_SYNC_ENABLED` | `true` when secret configured | Set to `false` to pause without redeploying |

### Admin visibility

The app's admin panel has a **Portal Sync** tab showing:
- Pending / delivered / failed event counts
- Oldest pending event age and last successful delivery time
- Per-event retry button
- "Retry All Failed" bulk button

### Backfill tool

Run `portal-bridge/backfill.js` once at cutover to replay all existing app data through the same intake handler:

```
node portal-bridge/backfill.js \
  --app-url https://<repl>.replit.app \
  --app-token <admin-token> \
  --portal-url https://portal.imperfectly.co
```

---

## How patient sync works end-to-end

```
Expert registers a new patient in the app
  └─ App creates patient in its own DB
  └─ App fires POST https://portal.imperfectly.co/api/bridge/create-patient
       (X-Bridge-Secret header, JSON body: { name, email, expertEmail, phone?, age?, gender? })
       └─ Bridge validates required fields (name, email, expertEmail) → 400 if missing
       └─ Bridge finds or creates portal user by email
       └─ Bridge finds or creates patient profile
       └─ Bridge looks up expert by expertEmail → 422 if not found
       └─ Bridge creates patient → expert assignment → 500 on failure
       └─ If newly created: sends "Activate Account" email to patient
       └─ Returns 200 { portalPatientId, created: true|false }
```
