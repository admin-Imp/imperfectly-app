/**
 * Imperfectly Portal Bridge — server-side wiring
 *
 * HOW TO INSTALL IN THE PORTAL PROJECT
 * ─────────────────────────────────────
 * 1. Copy both bridge-router.js AND this file into your portal project,
 *    e.g. at  server/bridgeRouter.js  and  server/bridgeIntegration.js
 *
 * 2. In your portal's main Express file (the one that calls app.listen),
 *    add these two lines BEFORE your SPA catch-all / 404 handler:
 *
 *      const { bridgeRouter, notifyAppointmentWebhook } =
 *        require('./server/bridgeIntegration');  // adjust path
 *      app.use(bridgeRouter);
 *
 * 3. Set two secrets in the portal project's Replit Secrets panel:
 *      PORTAL_BRIDGE_SECRET   — same value as in the Imperfectly app project
 *      PORTAL_BRIDGE_APP_URL  — base URL of the app backend (https://…replit.app)
 *
 * 4. In your portal's appointment create/update/cancel controllers, call:
 *      await notifyAppointmentWebhook({ event, portalAppointmentId, … })
 *    This notifies the app so patients see live status changes. It is
 *    fire-and-forget — it never throws, so it is safe to await inline.
 *
 * 5. Add the appAppointmentId column to your appointments table (one-time):
 *
 *      ALTER TABLE appointments
 *        ADD COLUMN IF NOT EXISTS app_appointment_id TEXT UNIQUE;
 *
 *    With Drizzle Kit you can add this to your schema and run:
 *      npx drizzle-kit push   (dev)  or  npx drizzle-kit migrate  (prod)
 *
 * ADJUSTING TO YOUR SCHEMA
 * ─────────────────────────
 * This file uses the same Drizzle ORM + PostgreSQL pattern as the
 * Imperfectly app. Column names below are the most common portal conventions;
 * search for "ADJUST:" comments to find every place you may need to tweak.
 *
 *   ADJUST: db import path
 *   ADJUST: schema imports (table names, column names)
 *   ADJUST: password hashing strategy
 *   ADJUST: email sending helper
 *   ADJUST: portal URL for activation link
 */

'use strict';

const crypto = require('crypto');
const { eq, and } = require('drizzle-orm');

// ADJUST: import your portal's db client and schema.
// The portal likely uses the same drizzle-orm + @neondatabase/serverless (or pg) pattern.
// Common paths:  './db'  or  '../db'  or  './database'
const { db } = require('./db'); // ADJUST path

// ADJUST: import your portal's table definitions.
// Rename these variables to match your actual exports.
// Common table names in portal projects:
const {
  users,        // patient + expert user accounts
  patients,     // patient profiles (linked to users via userId FK)
  experts,      // expert profiles — might be named 'doctors', 'therapists', etc.
  appointments, // appointment records
  assignments,  // patient ↔ expert link table — might be named 'patientExperts', etc.
} = require('./schema'); // ADJUST path

// ─── Password hashing ────────────────────────────────────────────────────────
// The Imperfectly app uses SHA-256 + SESSION_SECRET. If your portal uses the
// same scheme, the factory below works as-is. If your portal uses bcrypt,
// swap the implementation (example provided).

function hashPassword(plainText) {
  // SHA-256 approach (same as the Imperfectly app):
  const secret = process.env.SESSION_SECRET || '';
  return crypto.createHash('sha256').update(plainText + secret).digest('hex');

  // ── bcrypt alternative (uncomment if your portal uses bcrypt) ──
  // const bcrypt = require('bcryptjs');
  // return bcrypt.hashSync(plainText, 10);
}

// ─── Email helper ────────────────────────────────────────────────────────────
// ADJUST: Replace with your portal's actual email-sending helper.
// Common patterns: nodemailer transporter, sendgrid, @sendgrid/mail, etc.
// This stub logs a warning and no-ops so the rest of the flow completes even
// if email isn't wired — the patient can use "Forgot Password" later.
async function sendMail({ to, subject, html }) {
  // ADJUST: wire to your portal's email utility, e.g.:
  //
  //   const { transporter } = require('./email');   // nodemailer
  //   await transporter.sendMail({ from: process.env.SMTP_FROM, to, subject, html });
  //
  //   const sgMail = require('@sendgrid/mail');
  //   await sgMail.send({ to, from: process.env.SENDGRID_FROM, subject, html });
  //
  console.warn('[portal-bridge] sendMail stub called — wire to your email helper');
  console.warn(`  to: ${to}  subject: ${subject}`);
}

// ─── DB helper functions ──────────────────────────────────────────────────────
// These are the 11 functions required by createBridgeRouter. Implemented with
// Drizzle ORM using the column names most commonly found in portal projects.
// Search for "ADJUST:" to find every place that may need a column-name tweak.

/**
 * Find a user (patient or expert) by email.
 * @param {string} email — already normalised to lowercase
 * @returns {object|null}
 */
async function getUserByEmail(email) {
  // ADJUST: column name (email, emailAddress, userEmail, …)
  const [user] = await db.select().from(users).where(eq(users.email, email));
  return user ?? null;
}

/**
 * Create a new portal user (patient role, random temp password).
 * @param {{ email, password, firstName, lastName, phone, age, gender, role }} data
 * @returns {object} created user row — must have an `id` field
 */
async function createUser(data) {
  const hashed = hashPassword(data.password);

  // ADJUST: map the incoming fields to your actual column names.
  // Common variations:
  //   name vs firstName+lastName — use `fullName: \`${data.firstName} ${data.lastName}\``
  //   phone vs phoneNumber vs mobile
  //   age vs dateOfBirth (omit age if portal uses DOB)
  //   gender vs sex
  const [user] = await db.insert(users).values({
    email:     data.email,
    password:  hashed,
    firstName: data.firstName,   // ADJUST if portal stores a single `name` or `fullName`
    lastName:  data.lastName,
    phone:     data.phone ?? null,
    age:       data.age   ?? null,
    gender:    data.gender ?? null,
    role:      data.role   || 'patient',
    // createdAt is typically auto-set by a DB default — don't include it here
  }).returning();
  return user;
}

/**
 * Update only the provided (currently-empty) fields on an existing user.
 * Never overwrites existing data — the bridge already filters before calling.
 * @param {string|number} userId
 * @param {object} patches — subset of { firstName, lastName, phone, age, gender }
 */
async function updateUser(userId, patches) {
  if (!patches || Object.keys(patches).length === 0) return;
  // ADJUST: id column name (id, userId, uuid, …)
  await db.update(users).set(patches).where(eq(users.id, userId));
}

/**
 * Find the patient profile linked to a given user id.
 * @param {string|number} userId
 * @returns {object|null}
 */
async function getPatientByUserId(userId) {
  // ADJUST: FK column name (userId, user_id, patientUserId, …)
  const [patient] = await db.select().from(patients).where(eq(patients.userId, userId));
  return patient ?? null;
}

/**
 * Create a new patient profile linked to a user.
 * @param {{ userId, firstName, lastName, email, phone, age, gender }} data
 * @returns {object} created patient row — must have an `id` field
 */
async function createPatient(data) {
  // ADJUST: map to your patients table's actual columns.
  // If your portal has no separate patients table and stores everything in
  // users (role-based), delete this function body and return the user object
  // by calling getUserByEmail(data.email) — then update getPatientByUserId to
  // match the same user row.
  const [patient] = await db.insert(patients).values({
    userId:    data.userId,
    firstName: data.firstName,
    lastName:  data.lastName,
    email:     data.email,
    phone:     data.phone  ?? null,
    age:       data.age    ?? null,
    gender:    data.gender ?? null,
  }).returning();
  return patient;
}

/**
 * Find an expert by their email address.
 * @param {string} email — already normalised to lowercase
 * @returns {object|null}
 */
async function getExpertByEmail(email) {
  // ADJUST: table name (experts, doctors, therapists, …) and column name
  const [expert] = await db.select().from(experts).where(eq(experts.email, email));
  return expert ?? null;
}

/**
 * Create or ensure a patient → expert assignment.
 * Idempotent — catch unique-constraint errors and treat them as success.
 * @param {string|number} patientId — portal patient row id
 * @param {string|number} expertId  — portal expert row id
 */
async function assignPatientToExpert(patientId, expertId) {
  try {
    // ADJUST: table and column names for your assignments/junction table.
    // If your portal calls it 'patientExperts', 'patient_experts', etc., rename here.
    await db.insert(assignments).values({
      patientId,   // ADJUST: column name
      expertId,    // ADJUST: column name
      isPrimary: false,
      // status: 'active',  // add if your table has a status column
    }).onConflictDoNothing();
  } catch (err) {
    // Unique-constraint violation — assignment already exists. That is fine.
    if (err?.code === '23505') return;
    throw err;
  }
}

/**
 * Send an "Activate your account" / set-password email to a newly-created patient.
 * Non-fatal — the bridge catches errors here and logs them without failing the request.
 * The patient can always use "Forgot Password" later if this email is missed.
 * @param {string|number} userId — portal user row id
 */
async function sendActivationEmail(userId) {
  // 1. Look up the user
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) {
    console.warn('[portal-bridge] sendActivationEmail: user not found for id', userId);
    return;
  }

  // 2. Generate a secure one-time token
  const rawToken  = crypto.randomBytes(32).toString('hex');
  const expiry    = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

  // 3. Store the token on the user row so the portal's activate endpoint can verify it.
  // ADJUST: column names — your portal might use activationToken, resetToken, etc.
  await db.update(users).set({
    passwordResetToken:  rawToken,    // ADJUST: column name
    passwordResetExpiry: expiry,      // ADJUST: column name
  }).where(eq(users.id, userId));

  // ADJUST: set your portal's public base URL
  const portalUrl = process.env.PORTAL_URL
    || process.env.NEXT_PUBLIC_URL
    || 'https://portal.imperfectly.co';

  // ADJUST: change the path to match your portal's set-password / activate route
  const activationLink = `${portalUrl}/activate?token=${rawToken}`;

  await sendMail({
    to:      user.email,
    subject: 'Activate your Imperfectly Portal account',
    html: `
      <div style="font-family:Inter,sans-serif;max-width:560px;margin:0 auto">
        <h2 style="color:#FF6B22">Welcome to Imperfectly Portal</h2>
        <p>Hi ${user.firstName || 'there'},</p>
        <p>Your therapist has created a portal account for you.
           Click the button below to set your password and get started.</p>
        <p style="margin:28px 0">
          <a href="${activationLink}"
             style="background:#FF6B22;color:#fff;padding:12px 24px;border-radius:8px;
                    text-decoration:none;font-weight:600;display:inline-block">
            Activate my account
          </a>
        </p>
        <p style="color:#888;font-size:13px">
          This link expires in 24 hours. If you didn't request this,
          you can safely ignore this email.
        </p>
      </div>`,
  });
}

// ─── Appointment helpers ──────────────────────────────────────────────────────

/**
 * Find a portal appointment by the app's appointment id.
 * @param {string} appAppointmentId — the app's integer appointment id as a string
 * @returns {object|null}
 */
async function getAppointmentByAppId(appAppointmentId) {
  // ADJUST: column name. You must add this column to your appointments table first:
  //   ALTER TABLE appointments ADD COLUMN IF NOT EXISTS app_appointment_id TEXT UNIQUE;
  // Or via Drizzle schema: appAppointmentId: text("app_appointment_id").unique()
  const [appt] = await db.select()
    .from(appointments)
    .where(eq(appointments.appAppointmentId, appAppointmentId));
  return appt ?? null;
}

/**
 * Create a new portal appointment from an app booking.
 * @param {{ patientId, expertId, date, time, mode, notes, appAppointmentId }} data
 * @returns {object} created appointment row — must have an `id` field
 */
async function createAppointment(data) {
  // ADJUST: column names to match your appointments table.
  // Common variations:
  //   date:    appointmentDate, date, scheduledDate, bookedDate
  //   time:    appointmentTime, time, scheduledTime, startTime
  //   patient: patientId, userId, clientId
  //   expert:  expertId, doctorId, therapistId, providerId
  const [appt] = await db.insert(appointments).values({
    patientId:        data.patientId,     // ADJUST
    expertId:         data.expertId,      // ADJUST
    appointmentDate:  data.date,          // ADJUST
    appointmentTime:  data.time,          // ADJUST
    mode:             data.mode,
    notes:            data.notes ?? null,
    appAppointmentId: data.appAppointmentId,
    status:           'confirmed',
    // paymentStatus: 'paid',             // add if your table has this column
  }).returning();
  return appt;
}

/**
 * Update the status of an existing portal appointment.
 * @param {string|number} portalAppointmentId — portal's own PK
 * @param {string} status — e.g. 'confirmed', 'completed', 'cancelled'
 */
async function updateAppointmentStatus(portalAppointmentId, status) {
  // ADJUST: PK column name (id, uuid, appointmentId, …)
  await db.update(appointments)
    .set({ status })
    .where(eq(appointments.id, portalAppointmentId));
}

// ─── Register the bridge router ───────────────────────────────────────────────

const createBridgeRouter = require('./bridgeRouter'); // ADJUST path if needed

const bridgeRouter = createBridgeRouter({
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
});

// Re-export the standalone webhook helper so your portal's appointment
// controllers can call it directly (fire-and-forget — never throws).
const { notifyAppointmentWebhook } = require('./bridgeRouter');

module.exports = { bridgeRouter, notifyAppointmentWebhook };
