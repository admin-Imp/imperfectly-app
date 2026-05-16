# Imperfectly – Mood & Journal Tracking App

## Overview

Imperfectly is a mobile-first mental wellness application designed to help users track their moods, journal thoughts, access calming music, and complete mental health self-assessments. It aims to improve mental well-being through daily engagement and self-reflection. The project includes a React Native (Expo) mobile app, a Node.js/Express backend, and a web-based admin panel. Key capabilities include multi-step onboarding, mood tracking with analytics, journal entry management, a music library, self-assessment tools, and a patient portal redirect. The business vision is to provide an accessible and engaging platform for mental health support, with market potential in digital wellness and remote care.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Core Architecture

The system comprises a React Native (Expo) mobile frontend and a Node.js/Express backend. Data persistence is handled by PostgreSQL, with Drizzle ORM managing schema and queries. Communication between the frontend and backend is via a RESTful JSON API.

### Frontend (Mobile App)

- **Framework:** React Native with Expo, utilizing the new architecture.
- **Routing:** Expo Router for file-based navigation, separating authentication, main tabs, and assessment flows.
- **State Management:** TanStack React Query for server state and React Context for authentication state.
- **Local Storage:** AsyncStorage for persisting user sessions.
- **UI/UX:** Features a white background with an orange primary color (`#FF6B22`), rounded card designs, and the Inter font family for consistent typography. Design decisions are aimed at a clean, intuitive, and calming user experience.
- **Technical Implementations:** Leverages Expo modules for gradients, haptics, image handling, and audio playback. Utilizes React Native Gesture Handler and Reanimated for smooth animations.
- **Media URL utilities:** `lib/media.ts` exports `resolveMediaUrl` (converts stored paths / cloud URLs to absolute URIs) and `localFallbackUrl` (extracts a `/uploads/<filename>` fallback URL from a cloud URL). All media images use the `MediaImage` component (`components/MediaImage.tsx`) which automatically retries with the local `/uploads/*` path served by Express when the primary cloud/CDN URL returns an error, keeping the UI functional during bucket outages.

### Backend (Express API Server)

- **Framework:** Express 5 (Node.js) written in TypeScript.
- **Data Layer:** `server/storage.ts` provides an abstraction over Drizzle ORM for all database operations.
- **Authentication:** Simple email/password authentication using SHA-256 hashing with salting. Admin panel uses token-based authentication. All three account kinds (patient, expert, admin) support a self-service "Forgot Password?" flow with hashed reset tokens, 30-minute TTL, single-use enforcement, and anti-enumeration responses. Expert (`doctors`) records require a non-null email so the reset flow can always reach the account; legacy rows missing one are back-filled at boot with a clearly-synthetic `<doctorId>@no-email.imperfectly.local` placeholder that the admin UI flags with a "no email" badge. Experts can fix that placeholder themselves from the in-app Profile → Edit Profile screen (`PATCH /api/expert/me` validates format, lowercases, blocks the synthetic domain, and enforces uniqueness) and can rotate their password via `PUT /api/expert/password` which now requires the current password. Patient/expert reset emails now contain a single `https://imperfectly.co/reset-password?...` CTA that Apple Universal Links / Android App Links route into the installed native app (configured via `app.json` and verified via `/.well-known/apple-app-site-association` + `/.well-known/assetlinks.json` served from `server/wellKnown.ts`); the same URL falls back to the web reset page when the app isn't installed. The `APPLE_TEAM_ID` and `ANDROID_SHA256_CERT_FINGERPRINTS` env vars supply the production verification values.
- **Admin Panel:** A server-rendered HTML page providing user management, content review, and analytics. Includes real-time DNS health checks for email sending. Login screen includes a "Forgot Password?" flow that emails a reset link (`/admin?reset_token=...`) which the same page picks up to render the new-password form.
- **CORS:** Dynamically configured based on environment variables for development and production.
- **Static Serving:** Serves the Expo web build as static files in production.

### Database

- **Database:** PostgreSQL.
- **ORM:** Drizzle ORM with `drizzle-zod` for schema validation.
- **Schema:** Defined in `shared/schema.ts`, shared between client and server.
- **Tables:** `users`, `mood_entries`, `journal_entries`, `music_tracks`, `favorites`, `assessments`, `assessment_submissions`, `doctors`, `admin_users`, `conversations`, `messages`, `corporate_companies`, `corporate_wellness_results`, `portal_tools`, `portal_tool_purchases`, `outbound_events` (transactional outbox for portal sync).
- **Migrations:** Managed with Drizzle Kit.

### API Design

A RESTful JSON API handles various functionalities:
- **Authentication:** `/api/auth/register`, `/api/auth/login`.
- **User Management:** `/api/users/:id`.
- **Content Management:** CRUD operations for mood entries (`/api/mood`), journal entries (`/api/journal`), music tracks (`/api/music`), and assessment submissions (`/api/assessment`).
- **Admin Endpoints:** `/api/admin/*` for managing users, content, assessment templates, doctors, corporate programs (including per-company wellness results), and portal tools (`GET/POST/PATCH/DELETE /api/admin/portal-tools`).
- **Corporate Wellness Gate:** `POST /api/corporate/validate-code` validates a company's unique 6-char access code and returns company info; `POST /api/corporate/wellness-result` saves a completed wellness assessment result under the company. The Corporate Employee Wellness Assessment is not visible in the general assessment list — it is only accessible after successfully entering a valid corporate code from the Home → Corporate Programs section. Results are viewable per-company in the admin dashboard Corporate Programs tab.
- **Public Endpoints:** `/api/assessments` for active custom assessments and `/api/doctors` for doctor listings.
- **File Uploads:** `/api/admin/upload` for thumbnails, with `/uploads/*` serving static files.
- **Portal SSO Bridge (app side):** `GET /api/portal/sso-token` (patient or expert Bearer auth) issues a short-lived (5 min) single-use HMAC-SHA256 signed token stored in `portal_sso_tokens`. `POST /api/portal/sso-token/consume` (X-Bridge-Secret auth) validates, verifies, and single-use-marks the token — called by the portal backend. When `PORTAL_BRIDGE_SECRET` is unset the token endpoint returns `{ token: null }` and the app falls back to the direct portal URL gracefully. When a patient self-registers via `POST /api/auth/register`, a fire-and-forget call is made to `${PORTAL_BASE_URL}/api/bridge/create-patient` (no `expertEmail`) so the patient appears in the portal immediately as an unassigned patient. When an expert registers a new private patient via `POST /api/expert/private-patients`, the same call is made with `expertEmail` set so the patient is also assigned to that expert in the portal. The `POST /api/bridge/create-patient` endpoint in `portal-bridge/bridge-router.js` now treats `expertEmail` as optional — it creates/updates the patient record regardless, and only performs the expert assignment step when `expertEmail` is present.
- **Portal SSO Bridge (portal side — package):** `portal-bridge/bridge-router.js` is a ready-to-deploy Express router that lives in the portal project. It adds `GET /bridge/sso` (verifies HS256 JWT, calls consume endpoint, sets portal session, redirects to `/dashboard`), `POST /api/bridge/create-patient` (creates/links patient+user records, assigns to expert, triggers activation email), `POST /api/bridge/appointment` (idempotent app→portal appointment sync keyed on `appAppointmentId`), and `PATCH /api/bridge/appointment/:id` (propagates app-side status changes to portal). Installation instructions in `portal-bridge/README.md`. Env vars required on portal: `PORTAL_BRIDGE_SECRET`, `PORTAL_BRIDGE_APP_URL`.
- **Portal Appointment Webhook (portal → app):** `POST /api/portal/appointment-webhook` (X-Bridge-Secret auth) receives `created`/`updated`/`cancelled` events from the portal. On `created`: looks up patient and expert by email, creates an `appointments` row with `portalAppointmentId` set (idempotent dedup key). On `updated`/`cancelled`: finds existing row by `portalAppointmentId` and updates status/date/time. Returns 422 if users not found; 5xx triggers portal retry. The `appointments.portalAppointmentId` column (nullable text, unique) links the two systems. Status changes made in the app also fire-and-forget `PATCH /api/bridge/appointment/:portalAppointmentId` on the portal side. The standalone `notifyAppointmentWebhook(payload)` export from `portal-bridge/bridge-router.js` is how the portal calls back into the app from its own appointment controllers.
- **Portal Wallet Bridge:** Three bridge endpoints let the portal access the app wallet: `GET /api/bridge/wallet-balance` (X-Bridge-Secret + X-User-Email, returns `{ balance, currency }`), `GET /api/bridge/portal-tools` (filters by audience based on user role), `POST /api/bridge/portal-tools/purchase` (atomic wallet deduction + idempotent via `idempotencyKey`). Purchase description shows "Portal: <tool name>" in wallet history. Insufficient balance returns HTTP 402. All purchase writes happen inside a single DB transaction (deduct wallet → insert wallet_transaction → insert portal_tool_purchase) so no partial state is possible.
- **Portal Sync (transactional outbox):** Every sync-relevant write (user register/update/delete, doctor create/update/status, appointment create/update/cancel, wallet transaction) inserts a row into `outbound_events` in the same DB transaction as the business write (transactional outbox pattern). A background dispatcher (`server/sync/dispatcher.ts`) polls pending rows and POSTs them to `PORTAL_SYNC_URL` (defaults to `${PORTAL_BASE_URL}/api/sync/intake`) with HMAC-SHA256 signature (`X-Sync-Signature: sha256=…`). Exponential backoff (1m → 5m → 30m → 2h → 8h, max 5 attempts) prevents thundering herd. Admin sync endpoints at `GET/POST /api/admin/sync/*` expose stats and manual retry. Portal-side intake receiver is in `portal-bridge/bridge-router.js`. One-shot backfill at `portal-bridge/backfill.js`. Dispatcher is silently disabled when `PORTAL_SYNC_SECRET`/`PORTAL_BRIDGE_SECRET` is unset (safe for dev). Env vars: `PORTAL_SYNC_URL`, `PORTAL_SYNC_SECRET` (falls back to `PORTAL_BRIDGE_SECRET`), `PORTAL_SYNC_ENABLED`.

### Email Notifications

Transactional emails are sent for user registration, bookings, wallet recharges, password resets, and appointment reminders. Email templates are branded and include plain-text fallbacks. A cron job manages hourly appointment reminders. Email delivery is configured via SMTP with environment variables. DMARC, SPF, and DKIM records are crucial for deliverability.

### AI/Voice Integrations

Partial integrations for Replit AI services exist, including chat completions, speech-to-text, TTS, voice chat, and image generation via OpenAI. These are scaffolded for future full integration.

## External Dependencies

- **PostgreSQL:** Primary database.
- **Drizzle ORM:** Database query builder and schema management.
- **TanStack React Query:** Server state management and caching.
- **AsyncStorage:** Local persistence for authentication sessions.
- **Expo AV:** Audio playback.
- **Multer:** File upload handling.
- **Expo Image Picker:** Profile image selection.
- **Expo Linear Gradient:** Gradient UI elements.
- **React Native Gesture Handler / Reanimated:** Animations and interactions.
- **OpenAI API:** AI chat, voice, and image generation (scaffolded).
- **portal.imperfectly.co:** External patient portal.
- **`@expo-google-fonts/inter`:** Inter typeface.
- **`date-fns`:** Date formatting and arithmetic.
- **`nodemailer` + `node-cron`:** Transactional email delivery and scheduling.
- **Google Calendar API — Meet link generation:** Three env vars control automatic Meet link creation for online appointments. When `GOOGLE_SERVICE_ACCOUNT_KEY` is unset the booking flow continues without a Meet link (safe default).
  - `GOOGLE_SERVICE_ACCOUNT_KEY` — full JSON of a Google service account with the Calendar API enabled.
  - `GOOGLE_CALENDAR_ID` — ID of a Google Calendar that has been shared with the service account (grant "Make changes to events"). Defaults to `primary`, which only works when domain-wide delegation is also configured via `GOOGLE_CALENDAR_SUBJECT`.
  - `GOOGLE_CALENDAR_SUBJECT` — (optional) a Google Workspace user email to impersonate via domain-wide delegation. When set, the service account creates events in that user's calendar (or the `GOOGLE_CALENDAR_ID` calendar within it). Requires the service account to be granted DWD in Google Workspace Admin with the `calendar.events` scope. Leave unset when using a shared calendar approach instead.
- **Cloud Object Storage (S3-compatible) — production file durability:** Uploaded files (worksheets, medical records, thumbnails, homework, patient documents) are stored on the container's local disk by default. Local disk is ephemeral on cloud hosts (Replit Deployments, Heroku, Fly.io, etc.) — files are silently wiped on every restart. Set all four required env vars to enable durable cloud storage. Compatible with AWS S3, Cloudflare R2, MinIO, and any S3-compatible service. **All four must be set together to enable cloud mode.**
  - `STORAGE_ENDPOINT` *(required)* — S3-compatible endpoint URL, e.g. `https://<accountid>.r2.cloudflarestorage.com` for Cloudflare R2 or `https://s3.amazonaws.com` for AWS.
  - `STORAGE_BUCKET` *(required)* — bucket name.
  - `STORAGE_KEY` *(required)* — access key ID.
  - `STORAGE_SECRET` *(required)* — secret access key.
  - `STORAGE_REGION` *(optional)* — defaults to `auto` (works for R2 and most S3 regions).
  - `STORAGE_PUBLIC_URL` *(optional)* — public base URL for public objects, e.g. a CDN URL or `https://<bucket>.s3.amazonaws.com`. If omitted, a path-style S3 URL is constructed from `STORAGE_ENDPOINT` and `STORAGE_BUCKET`.
  - **One-time migration:** After enabling cloud storage on an existing deployment, run `npx tsx scripts/migrate-to-cloud.ts` once to push all existing local files to the bucket and rewrite DB references. The script is idempotent (rows already pointing to cloud URLs are skipped). Pass `--allow-remaining` to suppress the non-zero exit code if some source files are missing from disk.
  - **Production warning:** If `NODE_ENV=production` and cloud storage is not configured, the server logs a `[WARN]` at startup and the admin panel Storage section shows an orange warning banner. This is intentional — local-disk uploads in production will be lost on restart.