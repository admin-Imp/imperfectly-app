import { sql } from "drizzle-orm";
import { pgTable, text, varchar, serial, integer, bigint, timestamp, boolean, numeric, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  fullName: text("full_name").notNull(),
  email: text("email").notNull().unique(),
  phone: text("phone").notNull(),
  age: text("age"),
  city: text("city"),
  zipCode: text("zip_code"),
  bio: text("bio"),
  password: text("password").notNull(),
  profileImage: text("profile_image"),
  notificationsEnabled: boolean("notifications_enabled").default(true),
  portalActivated: boolean("portal_activated").default(false),
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const moodEntries = pgTable("mood_entries", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  mood: text("mood").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const journalEntries = pgTable("journal_entries", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  content: text("content").notNull(),
  tags: text("tags"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const musicTracks = pgTable("music_tracks", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  artist: text("artist"),
  duration: text("duration").notNull(),
  category: text("category").notNull(),
  coverUrl: text("cover_url"),
  audioUrl: text("audio_url"),
  playCount: integer("play_count").default(0),
});

export const favorites = pgTable("favorites", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  trackId: integer("track_id").notNull().references(() => musicTracks.id),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const assessments = pgTable("assessments", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  questions: text("questions").notNull(),
  scoringRules: text("scoring_rules").notNull(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const assessmentSubmissions = pgTable("assessment_submissions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  assessmentType: text("assessment_type").notNull(),
  assessmentId: integer("assessment_id").references(() => assessments.id, { onDelete: "set null" }),
  answers: text("answers").notNull(),
  score: integer("score").notNull(),
  result: text("result"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const adminUsers = pgTable("admin_users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  // Optional contact email — used as the destination for password-reset links.
  // Nullable so existing admin rows seeded without one keep working; an admin
  // without an email simply can't self-serve a reset (request returns the
  // generic anti-enumeration response and no mail is sent).
  email: text("email").unique(),
  // Hashed (sha256) reset token. The plain token only ever lives in the email
  // link; we store the hash so a DB read alone can't be used to reset.
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const doctors = pgTable("doctors", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  photoUrl: text("photo_url"),
  doctorId: text("doctor_id").notNull().unique(),
  // Public-facing anonymised identifier shown to users in place of the
  // expert's real name (e.g. "IMPPY260099"). Format is documented in
  // formatExpertDisplayCode below. Nullable so existing rows can be
  // back-filled at boot, then is functionally always populated.
  displayCode: text("display_code").unique(),
  // Required so the expert can receive password-reset links. Existing rows
  // without an email are back-filled at boot with a clearly-synthetic
  // placeholder (see backfillDoctorEmails) before this NOT NULL is enforced
  // — synthetic addresses look like `expert-<doctorId>@no-email.imperfectly.local`
  // so an admin can spot them and update with a real address.
  email: text("email").notNull().unique(),
  password: text("password"),
  expertType: text("expert_type").notNull(),
  area: text("area"),
  city: text("city"),
  pincode: text("pincode"),
  experienceYears: integer("experience_years").default(0),
  availability: jsonb("availability").default({}),
  skills: jsonb("skills").default([]),
  consultationModes: jsonb("consultation_modes").default([]),
  specialties: jsonb("specialties").default([]),
  qualifications: jsonb("qualifications").default([]),
  languages: jsonb("languages").default([]),
  rating: numeric("rating", { precision: 2, scale: 1 }).default("0"),
  consultationFee: integer("consultation_fee").default(0),
  status: text("status").default("active").notNull(),
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  // Optional pairing to a patient row in `users`. When populated the same
  // person can switch between Expert Mode and Patient Mode under one login;
  // each side keeps its own data via the existing per-table FKs (data
  // isolation is preserved automatically). Nullable so old expert rows that
  // haven't been paired yet still load — the boot-time pairing routine
  // (pairExpertsWithPatientProfiles) creates or links the matching user
  // row, then sets this column.
  userId: varchar("user_id").references(() => users.id),
  registrationNumber: text("registration_number"),
  stampUrl: text("stamp_url"),
  plan: text("plan"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// 2-letter codes per expert type used inside the public displayCode.
// Add a new row here when introducing a new expertType in the admin form
// (server/templates/admin.html EXPERT_TYPES) so the generator stays in sync.
export const EXPERT_TYPE_CODES: Record<string, string> = {
  Psychiatrist: "PY",
  Psychologist: "PG",
  Therapist:    "TH",
  Counselor:    "CN",
  "Life Coach": "LC",
  Neurologist:  "NL",
};

// Returns the 2-letter expert-type prefix used inside displayCode.
// Falls back to the first two alphabetic characters of the expertType,
// uppercased, so a future "Coach" type would map to "CO" without code
// changes — and "XX" for the empty/unknown case.
export function expertTypeCode(expertType: string | null | undefined): string {
  if (!expertType) return "XX";
  if (EXPERT_TYPE_CODES[expertType]) return EXPERT_TYPE_CODES[expertType];
  const letters = expertType.replace(/[^A-Za-z]/g, "");
  if (letters.length === 0) return "XX";
  if (letters.length === 1) return (letters + "X").toUpperCase();
  return (letters[0] + letters[1]).toUpperCase();
}

// Builds the full public expert ID, e.g. IMPPY260099 =
//   IMP  – brand prefix ("Imperfectly")
//   PY   – expert-type code from EXPERT_TYPE_CODES
//   26   – last two digits of the joining year
//   0099 – global serial (the doctors.id, zero-padded to at least 4)
// Once generated for a row we never recompute it (changing expertType later
// must NOT silently change the public ID), so callers should only generate
// at row-creation time.
export function formatExpertDisplayCode(opts: {
  expertType: string | null | undefined;
  year: number;
  serial: number;
}): string {
  const tc = expertTypeCode(opts.expertType);
  const yy = String(((opts.year % 100) + 100) % 100).padStart(2, "0");
  const sn = String(Math.max(0, Math.floor(opts.serial))).padStart(4, "0");
  return `IMP${tc}${yy}${sn}`;
}

export const appointments = pgTable("appointments", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  doctorId: integer("doctor_id").references(() => doctors.id),
  serviceId: integer("service_id").references(() => doctorServices.id),
  packageId: integer("package_id").references(() => doctorPackages.id),
  subcategoryId: integer("subcategory_id").references(() => serviceSubcategories.id),
  appointmentDate: text("appointment_date").notNull(),
  appointmentTime: text("appointment_time").notNull(),
  mode: text("mode").notNull(),
  meetingLink: text("meeting_link"),
  status: text("status").default("Pending").notNull(),
  paymentStatus: text("payment_status").default("Pending").notNull(),
  notes: text("notes"),
  reminderSent: boolean("reminder_sent").default(false).notNull(),
  startingSoonReminderSent: boolean("starting_soon_reminder_sent").default(false).notNull(),
  // Independent flag for the ~1h push notification. Tracked separately from
  // startingSoonReminderSent so an SMTP outage doesn't suppress the push, and
  // a device with no registered token doesn't suppress the email. Each
  // channel claims/releases its own flag with the same atomic pattern.
  startingSoonPushSent: boolean("starting_soon_push_sent").default(false).notNull(),
  // When this appointment was created by or synced from the Imperfectly portal,
  // this column holds the portal's UUID for the same appointment. Used as the
  // dedup key so webhook retries never create a duplicate row. Nullable because
  // appointments created natively in the app (not via portal) have no portal ID.
  portalAppointmentId: text("portal_appointment_id").unique(),
  durationMins: integer("duration_mins"),
  isPackagePhase: boolean("is_package_phase").default(false).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Expo push tokens registered by patient devices. One row per token (tokens
// are device-scoped, not user-scoped — a single user logged into two devices
// gets two rows, both targeted when we send). When a user logs out we drop
// only that token; the unique index on `token` lets us upsert when the same
// device re-registers (e.g. token rotation, re-login after logout).
export const userPushTokens = pgTable("user_push_tokens", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Expo push token, e.g. "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]". Unique
  // so the same physical device only ever has one row regardless of how many
  // times it re-registers — upsert by token, not (userId, token).
  token: text("token").notNull().unique(),
  platform: text("platform"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const serviceCategories = pgTable("service_categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description"),
  icon: text("icon"),
  sortOrder: integer("sort_order").default(0).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const serviceSubcategories = pgTable("service_subcategories", {
  id: serial("id").primaryKey(),
  categoryId: integer("category_id").notNull().references(() => serviceCategories.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  fee: integer("fee").notNull().default(0),
  durationMins: integer("duration_mins").notNull().default(60),
  consultationMode: text("consultation_mode").default("Online").notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => ({
  categoryNameUnique: uniqueIndex("service_subcategories_category_name_unique").on(table.categoryId, table.name),
}));

export const conversations = pgTable("conversations", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const messages = pgTable("messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const wallets = pgTable("wallets", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique().references(() => users.id),
  balance: integer("balance").default(0).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const walletTransactions = pgTable("wallet_transactions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  type: text("type").notNull(),
  amount: integer("amount").notNull(),
  description: text("description"),
  appointmentId: integer("appointment_id"),
  razorpayOrderId: text("razorpay_order_id"),
  razorpayPaymentId: text("razorpay_payment_id").unique(),
  status: text("status").default("completed").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const invoices = pgTable("invoices", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  appointmentId: integer("appointment_id"),
  invoiceNumber: text("invoice_number").notNull().unique(),
  amount: integer("amount").notNull(),
  discount: integer("discount").default(0),
  finalAmount: integer("final_amount").notNull(),
  couponCode: text("coupon_code"),
  paymentMethod: text("payment_method"),
  status: text("status").default("paid").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const coupons = pgTable("coupons", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  discountPercent: integer("discount_percent").notNull(),
  // Optional cap on the rupee value of a single redemption. Stored in PAISE
  // to match `amount`/`discount`/`finalAmount` in the invoices table. NULL =
  // no cap. Example: 50% off, max ₹700 → discountPercent=50, maxDiscountAmount=70000.
  maxDiscountAmount: integer("max_discount_amount"),
  maxUses: integer("max_uses").default(100),
  usedCount: integer("used_count").default(0),
  expiryDate: timestamp("expiry_date"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Tracks which user redeemed which coupon. Enforces the "each user can use
// each coupon only once" rule via the unique (userId, couponId) constraint.
// Inserted by the server right after a successful booking/wallet payment that
// applied the coupon.
export const couponRedemptions = pgTable("coupon_redemptions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  couponId: integer("coupon_id").notNull().references(() => coupons.id, { onDelete: "cascade" }),
  invoiceId: integer("invoice_id"),
  redeemedAt: timestamp("redeemed_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (t) => ({
  uniquePerUser: uniqueIndex("coupon_redemptions_user_coupon_uniq").on(t.userId, t.couponId),
}));

export const doctorServices = pgTable("doctor_services", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id),
  name: text("name").notNull(),
  description: text("description"),
  category: text("category"),
  durationMins: integer("duration_mins").notNull().default(60),
  fee: integer("fee").notNull().default(0),
  consultationMode: text("consultation_mode"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const doctorPackages = pgTable("doctor_packages", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id),
  name: text("name").notNull(),
  description: text("description"),
  sessions: integer("sessions").notNull().default(4),
  validityDays: integer("validity_days").notNull().default(30),
  fee: integer("fee").notNull().default(0),
  originalFee: integer("original_fee"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const medicalRecords = pgTable("medical_records", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const emergencyContacts = pgTable("emergency_contacts", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique().references(() => users.id),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  relation: text("relation").notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const patientNotes = pgTable("patient_notes", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  content: text("content").notNull(),
  type: text("type").notNull().default("patient"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const expertPrivatePatients = pgTable("expert_private_patients", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  linkedUserId: varchar("linked_user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  age: integer("age"),
  gender: text("gender"),
  notes: text("notes"),
  address: text("address"),
  chiefComplaint: text("chief_complaint"),
  historyOfIllness: text("history_of_illness"),
  treatmentPlan: text("treatment_plan"),
  currentDiagnosis: text("current_diagnosis"),
  caseReportsUnlocked: integer("case_reports_unlocked").default(0).notNull(),
  pastPsychiatricHistory: text("past_psychiatric_history"),
  medicalConditions: text("medical_conditions"),
  allergies: text("allergies"),
  currentMedications: text("current_medications"),
  familyHistory: text("family_history"),
  substanceUseHistory: text("substance_use_history"),
  previousHospitalizations: text("previous_hospitalizations"),
  traumaHistory: text("trauma_history"),
  sleepPatterns: text("sleep_patterns"),
  appetiteChanges: text("appetite_changes"),
  substanceAbuseHistory: text("substance_abuse_history"),
  copingMechanisms: text("coping_mechanisms"),
  supportSystem: text("support_system"),
  currentStressors: text("current_stressors"),
  treatmentGoals: text("treatment_goals"),
  suicidalIdeation: text("suicidal_ideation"),
  selfHarmHistory: text("self_harm_history"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  emergencyContactRelation: text("emergency_contact_relation"),
  city: text("city"),
  country: text("country"),
  pinCode: text("pin_code"),
  maritalStatus: text("marital_status"),
  occupation: text("occupation"),
  profilePhoto: text("profile_photo"),
  preferredLanguage: text("preferred_language"),
  registeredBy: text("registered_by"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const caseReports = pgTable("case_reports", {
  id: serial("id").primaryKey(),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  status: text("status").default("draft").notNull(),
  title: text("title").notNull(),
  reportDate: text("report_date").notNull(),
  chiefComplaint: text("chief_complaint"),
  diagnosis: text("diagnosis"),
  treatmentPlan: text("treatment_plan"),
  observations: text("observations"),
  followUpDate: text("follow_up_date"),
  assessmentScores: text("assessment_scores"),
  behavioralObservations: text("behavioral_observations"),
  riskScreening: text("risk_screening"),
  clinicalImpression: text("clinical_impression"),
  psychotherapyPlan: text("psychotherapy_plan"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const prescriptions = pgTable("prescriptions", {
  id: serial("id").primaryKey(),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  status: text("status").default("draft").notNull(),
  consultationType: text("consultation_type"),
  vitals: text("vitals"),
  chiefComplaint: text("chief_complaint"),
  comorbidities: text("comorbidities"),
  pastTreatmentHistory: text("past_treatment_history"),
  provisionalDiagnosis: text("provisional_diagnosis"),
  medications: text("medications"),
  investigationsAdvised: text("investigations_advised"),
  therapyAdvised: text("therapy_advised"),
  nextFollowUp: text("next_follow_up"),
  expiryDate: text("expiry_date"),
  expiryReminderSentAt: timestamp("expiry_reminder_sent_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const prescriptionNotifications = pgTable("prescription_notifications", {
  id: serial("id").primaryKey(),
  prescriptionId: integer("prescription_id").notNull().references(() => prescriptions.id, { onDelete: "cascade" }),
  sentAt: timestamp("sent_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  sentToEmail: text("sent_to_email").notNull(),
});

export const worksheets = pgTable("worksheets", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  fileName: text("file_name").notNull(),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const patientDocuments = pgTable("patient_documents", {
  id: serial("id").primaryKey(),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  fileName: text("file_name").notNull(),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const corporateCompanies = pgTable("corporate_companies", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  details: text("details"),
  uniqueCode: text("unique_code").notNull().unique(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const corporateWellnessResults = pgTable("corporate_wellness_results", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id").notNull().references(() => corporateCompanies.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  userName: text("user_name").notNull(),
  userEmail: text("user_email"),
  overallPct: integer("overall_pct").notNull(),
  overallLabel: text("overall_label").notNull(),
  categoryResults: text("category_results").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const portalSsoTokens = pgTable("portal_sso_tokens", {
  id: serial("id").primaryKey(),
  jti: text("jti").notNull().unique(),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  used: boolean("used").default(false).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Purchasable tools/services sold inside the portal. Managed by admins via
// the "Portal Tools" tab. Price is stored in the smallest currency unit
// (paise for INR) to avoid floating-point errors — identical to how the
// wallet and invoices tables store amounts.
export const portalTools = pgTable("portal_tools", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  price: integer("price").notNull(),
  currency: text("currency").notNull().default("INR"),
  // Who can buy this tool: "patients" | "experts" | "both"
  audience: text("audience").notNull().default("both"),
  category: text("category"),
  isActive: boolean("is_active").default(true).notNull(),
  // Delivery URL shown to buyers after purchase. May be a download link,
  // a video URL, a PDF, or any publicly-accessible resource. Null means
  // no digital delivery configured (admin must set this for bought tools
  // to be actionable).
  contentUrl: text("content_url"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Records every tool purchase made via the portal bridge. The idempotency_key
// (a client-generated UUID sent with each purchase request) is the single-use
// dedup gate that prevents double-charges from browser double-submits or
// network retries. The purchase atomically deducts the buyer's app wallet.
export const portalToolPurchases = pgTable("portal_tool_purchases", {
  id: serial("id").primaryKey(),
  toolId: integer("tool_id").notNull().references(() => portalTools.id),
  buyerUserId: varchar("buyer_user_id").notNull().references(() => users.id),
  // Populated when an expert buys on behalf of a patient
  forPatientId: varchar("for_patient_id").references(() => users.id),
  amountCharged: integer("amount_charged").notNull(),
  // Unique across the table — any duplicate key returns the existing row (idempotent)
  idempotencyKey: text("idempotency_key").notNull().unique(),
  // 'completed' on initial purchase; 'refunded' after admin issues a refund (single-use)
  status: text("status").notNull().default("completed"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Transactional outbox for portal sync. Every sync-relevant business write
// appends a row here so events survive server restarts and portal downtime.
// A background dispatcher reads pending rows, POSTs them to the portal's
// /api/sync/intake endpoint (HMAC-signed), and marks them delivered on 2xx.
// Failed deliveries retry with exponential backoff up to MAX_SYNC_ATTEMPTS.
export const outboundEvents = pgTable("outbound_events", {
  id: serial("id").primaryKey(),
  // Stable UUID — the portal uses this as the idempotency key so replays are no-ops.
  eventId: text("event_id").notNull().unique(),
  // e.g. "user.created", "doctor.updated", "appointment.created", "wallet.transaction"
  eventType: text("event_type").notNull(),
  // e.g. "user", "doctor", "appointment", "wallet_transaction"
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  payload: jsonb("payload").notNull(),
  // "pending" → being retried | "delivered" → 2xx from portal | "failed" → gave up
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at"),
  lastError: text("last_error"),
  // When the dispatcher should next try this event (null = try immediately)
  nextRetryAt: timestamp("next_retry_at"),
  occurredAt: timestamp("occurred_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  createdAt: timestamp("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true });
export const insertMoodSchema = createInsertSchema(moodEntries).omit({ id: true, createdAt: true });
export const insertJournalSchema = createInsertSchema(journalEntries).omit({ id: true, createdAt: true, updatedAt: true });
export const insertMusicTrackSchema = createInsertSchema(musicTracks).omit({ id: true });
export const insertFavoriteSchema = createInsertSchema(favorites).omit({ id: true, createdAt: true });
export const insertAssessmentTemplateSchema = createInsertSchema(assessments).omit({ id: true, createdAt: true });
export const insertAssessmentSchema = createInsertSchema(assessmentSubmissions).omit({ id: true, createdAt: true });
export const insertDoctorSchema = createInsertSchema(doctors).omit({ id: true, createdAt: true });
export const insertAppointmentSchema = createInsertSchema(appointments).omit({ id: true, createdAt: true });
export const insertServiceCategorySchema = createInsertSchema(serviceCategories).omit({ id: true, createdAt: true });
export const insertServiceSubcategorySchema = createInsertSchema(serviceSubcategories).omit({ id: true, createdAt: true });

export type User = typeof users.$inferSelect;
export type Appointment = typeof appointments.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type MoodEntry = typeof moodEntries.$inferSelect;
export type JournalEntry = typeof journalEntries.$inferSelect;
export type MusicTrack = typeof musicTracks.$inferSelect;
export type Favorite = typeof favorites.$inferSelect;
export type Assessment = typeof assessments.$inferSelect;
export type AssessmentSubmission = typeof assessmentSubmissions.$inferSelect;
export type AdminUser = typeof adminUsers.$inferSelect;
export type Doctor = typeof doctors.$inferSelect;
export type PatientDocument = typeof patientDocuments.$inferSelect;
export const worksheetShares = pgTable("worksheet_shares", {
  id: serial("id").primaryKey(),
  worksheetId: integer("worksheet_id").notNull().references(() => worksheets.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  privatePatientId: integer("private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  linkedUserId: varchar("linked_user_id").references(() => users.id, { onDelete: "cascade" }),
  sharedAt: timestamp("shared_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// One structured note per appointment — expert-only, never exposed to patients
// or the portal. Keyed by appointmentId (unique) so the same record is updated
// rather than a new row created on each save.
export const appointmentNotes = pgTable("appointment_notes", {
  id: serial("id").primaryKey(),
  appointmentId: integer("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }).unique(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  sessionDate: text("session_date"),
  sessionTime: text("session_time"),
  concernTargeted: text("concern_targeted"),
  subjectiveAccount: text("subjective_account"),
  objectiveAccount: text("objective_account"),
  interventionUtilised: text("intervention_utilised"),
  homework: text("homework"),
  nextAppointmentDate: text("next_appointment_date"),
  nextAppointmentTime: text("next_appointment_time"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export type Worksheet = typeof worksheets.$inferSelect;
export type WorksheetShare = typeof worksheetShares.$inferSelect;
export type AppointmentNote = typeof appointmentNotes.$inferSelect;

export const homeworkAssignments = pgTable("homework_assignments", {
  id: serial("id").primaryKey(),
  expertPrivatePatientId: integer("expert_private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  linkedUserId: varchar("linked_user_id").references(() => users.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  title: text("title"),
  description: text("description"),
  worksheetId: integer("worksheet_id").references(() => worksheets.id, { onDelete: "set null" }),
  repetition: integer("repetition"),
  quantity: integer("quantity"),
  frequency: text("frequency"),
  status: text("status").notNull().default("pending"),
  allowMultipleSubmissions: boolean("allow_multiple_submissions").default(false).notNull(),
  patientResponse: text("patient_response"),
  patientFileUrl: text("patient_file_url"),
  submittedAt: timestamp("submitted_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export type HomeworkAssignment = typeof homeworkAssignments.$inferSelect;

export const homeworkSubmissions = pgTable("homework_submissions", {
  id: serial("id").primaryKey(),
  homeworkId: integer("homework_id").notNull().references(() => homeworkAssignments.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  response: text("response").notNull(),
  fileUrl: text("file_url"),
  submittedAt: timestamp("submitted_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export type HomeworkSubmission = typeof homeworkSubmissions.$inferSelect;

// ── Admin Package Management ──────────────────────────────────────────────────
export const adminPackages = pgTable("admin_packages", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  visibility: text("visibility").notNull().default("all"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const adminPackagePhases = pgTable("admin_package_phases", {
  id: serial("id").primaryKey(),
  packageId: integer("package_id").notNull().references(() => adminPackages.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  price: integer("price").notNull().default(0),
  isActive: boolean("is_active").default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const adminPhaseSessionTypes = pgTable("admin_phase_session_types", {
  id: serial("id").primaryKey(),
  phaseId: integer("phase_id").notNull().references(() => adminPackagePhases.id, { onDelete: "cascade" }),
  sessionType: text("session_type").notNull(),
  sessionCount: integer("session_count").notNull().default(1),
});

export const patientReferrals = pgTable("patient_referrals", {
  id: serial("id").primaryKey(),
  patientUserId: varchar("patient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  referredByAdminId: integer("referred_by_admin_id").references(() => adminUsers.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  revokedAt: timestamp("revoked_at"),
});

// ── Direct Messaging (Patient ↔ Expert) ──────────────────────────────────────
// One conversation row per unique (patientUserId, doctorId) pair.
// Messages hang off dm_messages.
export const dmConversations = pgTable("dm_conversations", {
  id: serial("id").primaryKey(),
  patientUserId: varchar("patient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  lastMessageAt: timestamp("last_message_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (t) => ({
  uniqPair: uniqueIndex("dm_conversations_patient_doctor_uniq").on(t.patientUserId, t.doctorId),
}));

export const dmMessages = pgTable("dm_messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull().references(() => dmConversations.id, { onDelete: "cascade" }),
  // "patient" | "expert"
  senderRole: text("sender_role").notNull(),
  // FK to users.id for patient messages, and doctors.id (cast to varchar) for expert
  senderId: text("sender_id").notNull(),
  content: text("content"),
  fileUrl: text("file_url"),
  fileName: text("file_name"),
  fileMimeType: text("file_mime_type"),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export type DmConversation = typeof dmConversations.$inferSelect;
export type DmMessage = typeof dmMessages.$inferSelect;

// ── Storage Snapshots ─────────────────────────────────────────────────────────
// One row per day — captures a point-in-time snapshot of storage usage so the
// admin panel can show growth trends over the last 90 days.
export const storageSnapshots = pgTable("storage_snapshots", {
  id: serial("id").primaryKey(),
  snapshotDate: text("snapshot_date").notNull().unique(), // YYYY-MM-DD
  totalBytes: bigint("total_bytes", { mode: "number" }).notNull(), // BIGINT: handles up to ~9.2EB safely
  objectCount: integer("object_count").notNull(),
  byPrefix: jsonb("by_prefix").notNull(), // { [prefix: string]: { count: number; bytes: number } }
  capturedAt: timestamp("captured_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export type StorageSnapshot = typeof storageSnapshots.$inferSelect;

export const manualSessionNotes = pgTable("manual_session_notes", {
  id: serial("id").primaryKey(),
  doctorId: integer("doctor_id").notNull().references(() => doctors.id, { onDelete: "cascade" }),
  expertPrivatePatientId: integer("expert_private_patient_id").notNull().references(() => expertPrivatePatients.id, { onDelete: "cascade" }),
  sessionDate: text("session_date"),
  sessionTime: text("session_time"),
  concernTargeted: text("concern_targeted"),
  subjectiveAccount: text("subjective_account"),
  objectiveAccount: text("objective_account"),
  interventionUtilised: text("intervention_utilised"),
  homework: text("homework"),
  nextAppointmentDate: text("next_appointment_date"),
  nextAppointmentTime: text("next_appointment_time"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export type ManualSessionNote = typeof manualSessionNotes.$inferSelect;
