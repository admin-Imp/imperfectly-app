# Imperfectly – Mood & Journal Tracking App

## Overview

Imperfectly is a mobile-first mental wellness application built with React Native (Expo) and a Node.js/Express backend. It helps users track their moods, write journal entries, listen to calming music, and complete mental health self-assessments. The app also includes a web-based admin panel for managing users, content, and analytics.

Key features:
- Multi-step onboarding/registration flow
- Mood tracking with 5 emotional states and optional notes
- Journal entries with tags and edit/delete capabilities
- Calm music library with categories, favorites, and a mini-player
- Mental health self-assessments (PHQ-9, GAD-7, and others)
- Patient portal redirect to an external web URL
- Admin panel (served as HTML from Express) with user management, content review, and analytics
- Mood analytics with date filters and trend views
- Mood streaks and weekly/monthly summaries

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend (Mobile App)

- **Framework:** React Native with Expo (~54) using the new architecture (`newArchEnabled: true`)
- **Routing:** Expo Router (file-based routing), organized into:
  - `app/(auth)/` – Login and multi-step registration screens
  - `app/(tabs)/` – Main app tabs: Home, Music, Portal, Mood, Profile
  - `app/assessment/` – Self-assessment modal screen
- **State Management:** TanStack React Query (v5) for server state; React Context (`AuthContext`) for auth state
- **Local Storage:** AsyncStorage for persisting the logged-in user session between app launches
- **Fonts:** Inter font family via `@expo-google-fonts/inter`
- **UI Libraries:** Expo Linear Gradient, Expo Haptics, Expo Image, Expo AV (audio), React Native Gesture Handler, React Native Reanimated, React Native SVG
- **Design System:** White background, orange primary (`#FF6B2C`), rounded cards (16–24px), soft shadows; defined in `constants/colors.ts`

### Backend (Express API Server)

- **Framework:** Express 5 (Node.js), written in TypeScript, run with `tsx` in development
- **Entry Point:** `server/index.ts` → registers routes from `server/routes.ts`
- **Data Layer:** `server/storage.ts` – abstraction layer over Drizzle ORM for all DB operations (users, moods, journals, music, favorites, assessments, admin)
- **Auth:** Simple email/password auth with SHA-256 password hashing (salted with `SESSION_SECRET`). No JWT or session cookies — the user object is stored client-side in AsyncStorage.
- **Admin Auth:** Admin tokens stored in an in-memory `Set` (not persisted). Admin panel is a server-rendered HTML page at `/admin`. Includes an "Email Health" section that live-resolves MX, SPF, DKIM, and DMARC for the sending domain via Node's `dns/promises` (cached 5 min) so DNS drift is visible at a glance — see `GET /api/admin/email/dns-health` in `server/routes.ts`.
- **CORS:** Dynamic CORS based on `REPLIT_DEV_DOMAIN` and `REPLIT_DOMAINS` environment variables, plus localhost origins for local Expo development.
- **Static Serving:** In production, serves the Expo web build as static files.

### Database

- **Database:** PostgreSQL (via `DATABASE_URL` environment variable)
- **ORM:** Drizzle ORM with `drizzle-zod` for schema validation
- **Schema Location:** `shared/schema.ts` – shared between server and client (path alias `@shared/*`)
- **Tables:**
  - `users` – UUID primary key, profile fields, hashed password
  - `mood_entries` – linked to users, stores mood type and optional note
  - `journal_entries` – linked to users, stores content and comma-separated tags
  - `music_tracks` – title, artist, duration, category, cover/audio URLs, play count
  - `favorites` – user-track many-to-many
  - `assessments` – admin-created assessment templates (name, description, questions JSON, scoring rules JSON, active flag)
  - `assessment_submissions` – stores self-assessment type, score, result, and optional `assessmentId` linking to custom assessments
  - `doctors` – doctor profiles with name, photo, doctorId, expertType, location (area/city/pincode), experience, JSON fields for availability/skills/consultationModes/specialties/languages, consultationFee, status
  - `admin_users` – separate admin credentials table
  - `conversations` / `messages` – chat tables from Replit AI integrations (partially integrated)
- **Migrations:** Drizzle Kit, config in `drizzle.config.ts`, output in `./migrations/`

### API Design

RESTful JSON API served from the Express backend:
- `/api/auth/register` and `/api/auth/login` – user authentication
- `/api/users/:id` – get/update user profile
- `/api/mood` – CRUD for mood entries
- `/api/journal` – CRUD for journal entries
- `/api/music` – list music tracks
- `/api/favorites/toggle` – toggle favorite status
- `/api/assessments` – list active custom assessments (public, no auth)
- `/api/assessment` – submit and retrieve assessment submissions
- `/api/admin/*` – admin-only endpoints (token-gated)
- `/api/admin/assessment-templates` – CRUD for custom assessment templates (admin-only)
- `/api/doctors` – public listing of active doctors with filters (expertType, city, consultationMode, skill, specialty)
- `/api/doctors/:id` – get single doctor profile
- `/api/admin/doctors` – admin CRUD for doctor profiles
- `/api/admin/upload` – file upload for thumbnails (multer, returns `/uploads/filename`)
- `/uploads/*` – static file serving for uploaded thumbnails
- `/admin` – serves the admin HTML panel

### Client–Server Communication

- The mobile app communicates with the Express server via `fetch` (using Expo's fetch polyfill)
- The base URL is set via `EXPO_PUBLIC_DOMAIN` environment variable, resolved in `lib/query-client.ts`
- TanStack Query handles caching, refetching, and mutations; query keys follow the pattern `["/api/route", userId]`

### Email Notifications

Branded transactional emails are sent on the following events. All messages are sent from `Imperfectly <notifications@imperfectlytech.com>` and BCC'd to `tisqhealth24@gmail.com` and `admin@imperfectly.co`.

- **User registration** → Patient welcome email + admin signup notice
- **Appointment / Service / Package booking** (free or paid) → Patient receipt + Expert notice + Admin/Ops summary (the same template branches on `kind: "expert" | "service" | "package"`)
- **Wallet recharge** (`/api/wallet/topup`) → Patient receipt with transaction ID + admin notice
- **24-hour appointment reminder** → Patient + Expert reminder. A `reminderSent` boolean on `appointments` ensures we never double-send. A cron runs every 30 minutes (`server/email/cron.ts`) and only fires for appointments dated 23–25 hours in the future with status `Pending`/`Confirmed`.
- **Password reset** (`POST /api/auth/forgot-password`) → Branded email with a one-time, 30-minute, single-use tokenized link (`/reset-password?token=<base64url>`). Token is stored as a SHA-256 hash on `users.password_reset_token`, cleared atomically on a successful reset (`storage.resetPasswordByToken`). The forgot-password endpoint always returns the same generic message regardless of whether the email exists, to prevent account enumeration. The reset link opens `app/reset-password.tsx` (Expo web fallback).

Files: `server/email/mailer.ts`, `server/email/templates/`, `server/email/notifications.ts`, `server/email/cron.ts`. Templates use a shared `layout()` helper (orange `#FF6B2C` header with logo, max-width 600px body, footer with admin contact + unsubscribe note) and ship plain-text fallbacks for deliverability.

**Required env vars** — these MUST be set in **Replit Secrets** (encrypted secret store), never in `.replit` or any tracked file. If missing, the app keeps running but `sendMail()` logs `[email:noop] would send …` instead of delivering:

| Variable | Purpose |
|---|---|
| `SMTP_HOST` | SMTP server hostname. ⚠️ Use the **outgoing** server, not IMAP/POP. |
| `SMTP_PORT` | SMTP port. `465` = implicit SSL (mailer auto-sets `secure: true`); `587` = STARTTLS. |
| `SMTP_USER` | SMTP username — for Hostinger this is the full mailbox address (e.g. `notifications@imperfectlytech.com`); for SendGrid it's `apikey`; for Resend it's `resend`. |
| `SMTP_PASS` | SMTP password (mailbox password for Hostinger, API key for SendGrid/Resend). |
| `APP_BASE_URL` | (Optional) Public base URL used in email CTA buttons and the logo. Defaults to the first `REPLIT_DOMAINS` entry, then `REPLIT_DEV_DOMAIN`, then `https://imperfectly.co`. |

**Live configuration (as of 2026-04-24)** — outbound mail is delivered via Hostinger SMTP:

| Setting | Value |
|---|---|
| Provider | Hostinger Email |
| `SMTP_HOST` | `smtp.hostinger.com` |
| `SMTP_PORT` | `465` (SSL) |
| `SMTP_USER` | `notifications@imperfectlytech.com` |
| Sender (`From`) | `Imperfectly <notifications@imperfectlytech.com>` (set in `server/email/mailer.ts`) |
| Auto-BCC | `tisqhealth24@gmail.com`, `admin@imperfectly.co` |

**Verification on 2026-04-24** — `POST /api/admin/email/test` with `{ to: "notifications@imperfectlytech.com", template: "welcome" }` returned `{"ok":true,"messageId":"<e03c811e-90e9-58fa-790e-c65676483321@imperfectlytech.com>"}` in `1717ms`. Server log line: `[email] sent "[TEST] Welcome to Imperfectly, Aanya!" id=<e03c811e-…>`. Hostinger accepted the message at the SMTP layer; the auto-BCC to the two admin addresses was applied by `sendMail()`.

**Inbox-deliverability checklist (manual, must be completed in Hostinger + DNS panel)** — Hostinger will accept and queue mail without these, but Gmail/Outlook may junk it. None of this is in repo; it lives in your Hostinger dashboard and your registrar's DNS panel:

1. **Verify the sender mailbox** — `Hostinger → Emails → notifications@imperfectlytech.com` should show as Active.
2. **SPF** (TXT record on `imperfectlytech.com`) — typically:
   `v=spf1 include:_spf.mail.hostinger.com ~all`
3. **DKIM** (TXT record on `hostingermail._domainkey.imperfectlytech.com`) — copy the exact value Hostinger generates under `Emails → DNS Settings`.
4. **DMARC** (TXT record on `_dmarc.imperfectlytech.com`) — roll out in three stages, **never jump straight to `p=reject`**. Each stage is a manual edit in Hostinger → DNS → TXT records.

   **Stage 1 — Monitor only (current state, set 2026-04-24):**
   ```
   v=DMARC1; p=none; rua=mailto:notifications@imperfectlytech.com; fo=1
   ```
   `p=none` tells receivers to deliver mail normally but send aggregate reports. `fo=1` requests a report on any alignment failure (SPF *or* DKIM), not just both. Reports arrive as XML attachments at `notifications@imperfectlytech.com` from Gmail/Microsoft/Yahoo within ~24h and continue daily.

   **Stage 2 — Quarantine (target: ~2 weeks of clean reports, no earlier than ~2026-05-08):**
   ```
   v=DMARC1; p=quarantine; rua=mailto:notifications@imperfectlytech.com; fo=1; adkim=s; aspf=s
   ```
   Before flipping to this:
   - Open every XML report that arrived at `notifications@imperfectlytech.com` for the prior 2 weeks (Gmail's "show original" or a free parser like dmarcian/Postmark's DMARC digest).
   - Confirm 100 % of mail from `imperfectlytech.com` is passing both SPF and DKIM alignment. Anything failing is either (a) a legitimate sender that needs SPF/DKIM fixed or explicitly added, or (b) a spoof — which is exactly what we want to block.
   - If a legitimate stream is failing, fix it *first* (add the sender's IP to SPF, enable DKIM signing, etc.) and wait another week of clean reports before continuing.
   - `adkim=s; aspf=s` switches alignment from relaxed to strict — only set this once you're sure no subdomain mail is being sent.

   **Stage 3 — Reject (target: ~2 weeks of clean `p=quarantine` reports):**
   ```
   v=DMARC1; p=reject; rua=mailto:notifications@imperfectlytech.com; fo=1; adkim=s; aspf=s
   ```
   At this point unauthorized mail claiming to be from `imperfectlytech.com` is dropped at the receiving server. Verify by sending a test through https://www.mail-tester.com/ (should score 10/10) and by spoofing the From header from an unrelated SMTP — Gmail should bounce it or drop it silently.

5. After publishing the records, Hostinger's `Emails → DNS Settings` page should show all three with green ✓ marks (propagation 5–30 min). Re-run `POST /api/admin/email/test` to a Gmail address and confirm it lands in the primary inbox with "signed by imperfectlytech.com" in the message details.

**Operations — sending a test email**

```bash
# 1. Get an admin token (default credentials: admin / admin123 — change in production)
TOKEN=$(curl -s -X POST $APP_BASE_URL/api/admin/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin123"}' | jq -r .token)

# 2. Send any of the templates
curl -X POST $APP_BASE_URL/api/admin/email/test \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"to":"you@example.com","template":"welcome"}'
```

`POST /api/admin/email/test` accepts `template` ∈ `welcome`, `welcome-admin`, `booking-patient`, `booking-expert`, `booking-admin`, `wallet-patient`, `wallet-admin`, `reminder-patient`, `reminder-expert`. The endpoint validates `to` as a single RFC-ish address so a leaked admin token can't be abused as an open relay. Successful sends return `{ok:true, messageId}`; failures return `{ok:false, error}` with the SMTP error.

**Booking flow (no separate test required)** — every appointment/service/package booking calls the same `sendMail()` we just verified, fanning out three emails: patient receipt, expert notice, admin/ops summary (see `server/email/notifications.ts`). Once SMTP is live, the next real booking will deliver all three within a minute.

### AI/Voice Integrations (Partially Present)

Replit AI integration stubs exist under `server/replit_integrations/`:
- `chat/` – OpenAI chat completions with conversation/message storage
- `audio/` – Speech-to-text, TTS, and voice chat via OpenAI
- `image/` – Image generation via `gpt-image-1`
- `batch/` – Rate-limited batch processing utility

These are scaffolded but not fully wired into the main app routes.

## External Dependencies

| Dependency | Purpose |
|---|---|
| **PostgreSQL** | Primary database via `DATABASE_URL` env var |
| **Drizzle ORM** | Database query builder and schema management |
| **TanStack React Query** | Server state management and caching |
| **AsyncStorage** | Local persistence for auth session on device |
| **Expo AV** | Audio playback for the calm music player |
| **Multer** | File upload handling for admin thumbnail uploads |
| **Expo Image Picker** | Profile image selection |
| **Expo Location** | Location access (referenced in dependencies) |
| **Expo Linear Gradient** | Gradient UI elements |
| **React Native Gesture Handler / Reanimated** | Smooth animations and swipe interactions |
| **React Native Keyboard Controller** | Keyboard-aware scroll views |
| **OpenAI API** (via `AI_INTEGRATIONS_OPENAI_API_KEY`) | AI chat, voice, and image generation (scaffolded) |
| **portal.imperfectly.co** | External patient portal, opened via deep link/browser |
| **`@expo-google-fonts/inter`** | Inter typeface for consistent typography |
| **`date-fns`** | Date formatting and arithmetic in mood/journal views |
| **`http-proxy-middleware`** | Dev proxy for routing requests |
| **`patch-package`** | Applies local patches to node_modules after install |
| **`nodemailer`** + **`node-cron`** | Transactional email delivery and the hourly reminder scheduler |