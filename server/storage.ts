import { db, type DbOrTx } from "./db";
import { urlToStorageKey, deleteObjectChecked } from "./lib/objectStorage";
import { 
  users, moodEntries, journalEntries, musicTracks, favorites, 
  assessments, assessmentSubmissions, adminUsers, doctors, appointments,
  wallets, walletTransactions, invoices, coupons, couponRedemptions,
  medicalRecords, emergencyContacts, patientNotes, expertPrivatePatients,
  doctorServices, doctorPackages,
  serviceCategories, serviceSubcategories,
  userPushTokens, corporateCompanies, corporateWellnessResults,
  portalSsoTokens, portalTools, portalToolPurchases, caseReports, prescriptions, prescriptionNotifications,
  patientDocuments, worksheets, worksheetShares, appointmentNotes, homeworkAssignments, homeworkSubmissions,
  patientReferrals, dmConversations, dmMessages, manualSessionNotes,
  formatExpertDisplayCode,
  type User, type InsertUser, type MoodEntry, type JournalEntry,
  type MusicTrack, type Assessment, type AssessmentSubmission, type Doctor, type Appointment,
  type PatientDocument, type Worksheet, type WorksheetShare, type AppointmentNote, type HomeworkAssignment, type HomeworkSubmission,
  type DmConversation, type DmMessage, type ManualSessionNote,
} from "@shared/schema";
import { eq, desc, and, gte, lte, lt, sql, count, ilike, or, isNotNull, isNull, inArray, not } from "drizzle-orm";
import { createHash } from "crypto";

export function hashPassword(password: string): string {
  return createHash("sha256").update(password + process.env.SESSION_SECRET).digest("hex");
}

// Domain used for synthetic placeholder emails when an existing expert row
// has no email on file. The domain is reserved (.local TLD never resolves on
// the public internet) so a forgotten placeholder will bounce loudly rather
// than accidentally route mail somewhere unexpected. Admins can spot these
// rows in the experts table and update them with a real address.
export const SYNTHETIC_DOCTOR_EMAIL_DOMAIN = "no-email.imperfectly.local";

export function isSyntheticDoctorEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.toLowerCase().endsWith("@" + SYNTHETIC_DOCTOR_EMAIL_DOMAIN);
}

// Default qualification list per expert type, used when an expert
// hasn't filled in their own qualifications array.
const DEFAULT_QUALIFICATIONS: Record<string, string[]> = {
  Psychiatrist: ["MBBS", "MD (Psychiatry)"],
  Psychologist: ["MA Psychology", "MSc Psychology"],
  Therapist: ["MA Counseling", "Diploma in Therapy"],
  Counselor: ["MA Counseling", "Diploma in Counseling"],
  "Life Coach": ["Certified Life Coach"],
  Neurologist: ["MBBS", "MD (Neurology)"],
  Nutritionist: ["MSc Nutrition"],
  "Child Specialist": ["MBBS", "MD (Pediatrics)"],
};
export function defaultQualificationsForExpertType(t: string | null | undefined): string[] {
  if (!t) return [];
  return DEFAULT_QUALIFICATIONS[t] ?? [];
}

function syntheticDoctorEmail(doctorId: string): string {
  // Use the internal doctorId (already unique) so the synthetic address is
  // also unique and stable across boots.
  const slug = String(doctorId).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "expert";
  return `${slug}@${SYNTHETIC_DOCTOR_EMAIL_DOMAIN}`;
}

export const storage = {
  async createUser(data: any): Promise<User> {
    const hashed = hashPassword(data.password);
    const [user] = await db.insert(users).values({ ...data, password: hashed }).returning();
    return user;
  },

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  },

  async getUserById(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  },

  async validateUser(email: string, password: string): Promise<User | null> {
    const user = await this.getUserByEmail(email);
    if (!user) return null;
    const hashed = hashPassword(password);
    if (user.password !== hashed) return null;
    return user;
  },

  async updateUser(id: string, data: Partial<User>, tx?: DbOrTx): Promise<User> {
    const qb = tx ?? db;
    const updateData: any = { ...data };
    delete updateData.id;
    delete updateData.createdAt;
    if (updateData.password) {
      updateData.password = hashPassword(updateData.password);
    }
    const [user] = await qb.update(users).set(updateData).where(eq(users.id, id)).returning();
    // If this user is paired with an expert profile, mirror the new
    // password hash to the doctor row so "one login" stays true even
    // after a password change. Hash format is identical on both tables.
    if (updateData.password) {
      await this.syncPairedPasswordFromUser(id, updateData.password, tx);
    }
    return user;
  },

  // Mirror a hashed password from one side of a paired account to the
  // other. Both `users.password` and `doctors.password` use the same
  // SHA-256 hashing helper, so we copy the hash directly — no re-hashing
  // is needed (and re-hashing would actually break the mirror because
  // it would double-hash). Both helpers no-op when no pair exists, so
  // they are safe to call on solo accounts.
  async syncPairedPasswordFromUser(userId: string, hashedPassword: string, tx?: DbOrTx): Promise<void> {
    const qb = tx ?? db;
    await qb
      .update(doctors)
      .set({ password: hashedPassword })
      .where(eq(doctors.userId, userId));
  },

  async syncPairedPasswordFromDoctor(doctorId: number, hashedPassword: string, tx?: DbOrTx): Promise<void> {
    const qb = tx ?? db;
    const [doc] = await qb
      .select({ userId: doctors.userId })
      .from(doctors)
      .where(eq(doctors.id, doctorId));
    if (!doc?.userId) return;
    await qb
      .update(users)
      .set({ password: hashedPassword })
      .where(eq(users.id, doc.userId));
  },

  async getAllUsers(opts?: { limit?: number; offset?: number }): Promise<User[]> {
    const q = db.select().from(users).orderBy(desc(users.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },

  async deleteUser(id: string, tx?: DbOrTx): Promise<void> {
    const qb = tx ?? db;
    await qb.delete(moodEntries).where(eq(moodEntries.userId, id));
    await qb.delete(journalEntries).where(eq(journalEntries.userId, id));
    await qb.delete(favorites).where(eq(favorites.userId, id));
    await qb.delete(assessmentSubmissions).where(eq(assessmentSubmissions.userId, id));
    await qb.delete(users).where(eq(users.id, id));
  },

  async createMoodEntry(data: { userId: string; mood: string; note?: string }): Promise<MoodEntry> {
    const [entry] = await db.insert(moodEntries).values(data).returning();
    return entry;
  },

  async getMoodEntries(userId: string, startDate?: Date, endDate?: Date): Promise<MoodEntry[]> {
    let conditions = [eq(moodEntries.userId, userId)];
    if (startDate) conditions.push(gte(moodEntries.createdAt, startDate));
    if (endDate) conditions.push(lte(moodEntries.createdAt, endDate));
    return db.select().from(moodEntries).where(and(...conditions)).orderBy(desc(moodEntries.createdAt));
  },

  async getAllMoodEntries(): Promise<(MoodEntry & { userName?: string })[]> {
    const entries = await db.select({
      id: moodEntries.id,
      userId: moodEntries.userId,
      mood: moodEntries.mood,
      note: moodEntries.note,
      createdAt: moodEntries.createdAt,
      userName: users.fullName,
    }).from(moodEntries).leftJoin(users, eq(moodEntries.userId, users.id)).orderBy(desc(moodEntries.createdAt));
    return entries as any;
  },

  async updateMoodEntry(id: number, data: { mood: string; note?: string }): Promise<any> {
    const [entry] = await db.update(moodEntries).set(data).where(eq(moodEntries.id, id)).returning();
    return entry;
  },

  async deleteMoodEntry(id: number): Promise<void> {
    await db.delete(moodEntries).where(eq(moodEntries.id, id));
  },

  // Lightweight owner lookup used by route-level ownership checks. Returns
  // the row's userId, or null when the row doesn't exist. We deliberately
  // avoid loading the whole row to keep cross-row authorization cheap.
  async getMoodEntryOwner(id: number): Promise<string | null> {
    const [row] = await db.select({ userId: moodEntries.userId }).from(moodEntries).where(eq(moodEntries.id, id));
    return row?.userId ?? null;
  },

  async createJournalEntry(data: { userId: string; content: string; tags?: string }): Promise<JournalEntry> {
    const [entry] = await db.insert(journalEntries).values(data).returning();
    return entry;
  },

  async getJournalEntries(userId: string): Promise<JournalEntry[]> {
    return db.select().from(journalEntries).where(eq(journalEntries.userId, userId)).orderBy(desc(journalEntries.createdAt));
  },

  async getAllJournalEntries(): Promise<(JournalEntry & { userName?: string })[]> {
    const entries = await db.select({
      id: journalEntries.id,
      userId: journalEntries.userId,
      content: journalEntries.content,
      tags: journalEntries.tags,
      createdAt: journalEntries.createdAt,
      updatedAt: journalEntries.updatedAt,
      userName: users.fullName,
    }).from(journalEntries).leftJoin(users, eq(journalEntries.userId, users.id)).orderBy(desc(journalEntries.createdAt));
    return entries as any;
  },

  async updateJournalEntry(id: number, data: { content: string; tags?: string }): Promise<JournalEntry> {
    const [entry] = await db.update(journalEntries).set({ ...data, updatedAt: new Date() }).where(eq(journalEntries.id, id)).returning();
    return entry;
  },

  async deleteJournalEntry(id: number): Promise<void> {
    await db.delete(journalEntries).where(eq(journalEntries.id, id));
  },

  async getJournalEntryOwner(id: number): Promise<string | null> {
    const [row] = await db.select({ userId: journalEntries.userId }).from(journalEntries).where(eq(journalEntries.id, id));
    return row?.userId ?? null;
  },

  async getMusicTracks(category?: string): Promise<MusicTrack[]> {
    if (category && category !== "All") {
      return db.select().from(musicTracks).where(eq(musicTracks.category, category));
    }
    return db.select().from(musicTracks);
  },

  async incrementPlayCount(id: number): Promise<void> {
    await db.update(musicTracks).set({ playCount: sql`${musicTracks.playCount} + 1` }).where(eq(musicTracks.id, id));
  },

  async createMusicTrack(data: any): Promise<MusicTrack> {
    const [track] = await db.insert(musicTracks).values(data).returning();
    return track;
  },

  async updateMusicTrack(id: number, data: any): Promise<MusicTrack> {
    const [track] = await db.update(musicTracks).set(data).where(eq(musicTracks.id, id)).returning();
    return track;
  },

  async deleteMusicTrack(id: number): Promise<void> {
    await db.delete(favorites).where(eq(favorites.trackId, id));
    await db.delete(musicTracks).where(eq(musicTracks.id, id));
  },

  async toggleFavorite(userId: string, trackId: number): Promise<boolean> {
    const [existing] = await db.select().from(favorites).where(and(eq(favorites.userId, userId), eq(favorites.trackId, trackId)));
    if (existing) {
      await db.delete(favorites).where(eq(favorites.id, existing.id));
      return false;
    }
    await db.insert(favorites).values({ userId, trackId });
    return true;
  },

  async getFavorites(userId: string): Promise<number[]> {
    const favs = await db.select({ trackId: favorites.trackId }).from(favorites).where(eq(favorites.userId, userId));
    return favs.map(f => f.trackId);
  },

  async createAssessment(data: { userId: string; assessmentType: string; answers: string; score: number; result?: string; assessmentId?: number | null }): Promise<AssessmentSubmission> {
    const [sub] = await db.insert(assessmentSubmissions).values(data).returning();
    return sub;
  },

  async getAssessments(userId: string): Promise<AssessmentSubmission[]> {
    return db.select().from(assessmentSubmissions).where(eq(assessmentSubmissions.userId, userId)).orderBy(desc(assessmentSubmissions.createdAt));
  },

  async getAllAssessments(): Promise<(AssessmentSubmission & { userName?: string })[]> {
    const subs = await db.select({
      id: assessmentSubmissions.id,
      userId: assessmentSubmissions.userId,
      assessmentType: assessmentSubmissions.assessmentType,
      answers: assessmentSubmissions.answers,
      score: assessmentSubmissions.score,
      result: assessmentSubmissions.result,
      createdAt: assessmentSubmissions.createdAt,
      userName: users.fullName,
    }).from(assessmentSubmissions).leftJoin(users, eq(assessmentSubmissions.userId, users.id)).orderBy(desc(assessmentSubmissions.createdAt));
    return subs as any;
  },

  async getActiveAssessmentTemplates(): Promise<Assessment[]> {
    return db.select().from(assessments).where(eq(assessments.isActive, true)).orderBy(desc(assessments.createdAt));
  },

  async getAllAssessmentTemplates(): Promise<Assessment[]> {
    return db.select().from(assessments).orderBy(desc(assessments.createdAt));
  },

  async getAssessmentTemplate(id: number): Promise<Assessment | undefined> {
    const [a] = await db.select().from(assessments).where(eq(assessments.id, id));
    return a;
  },

  async createAssessmentTemplate(data: { name: string; description: string; questions: string; scoringRules: string }): Promise<Assessment> {
    const [a] = await db.insert(assessments).values(data).returning();
    return a;
  },

  async updateAssessmentTemplate(id: number, data: Partial<{ name: string; description: string; questions: string; scoringRules: string; isActive: boolean }>): Promise<Assessment> {
    const [a] = await db.update(assessments).set(data).where(eq(assessments.id, id)).returning();
    return a;
  },

  async deleteAssessmentTemplate(id: number): Promise<void> {
    await db.delete(assessments).where(eq(assessments.id, id));
  },

  async getAdminUser(username: string): Promise<any | undefined> {
    const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.username, username));
    return admin;
  },

  async getAdminUserByEmail(email: string): Promise<any | undefined> {
    const normalized = email.trim().toLowerCase();
    const [admin] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, normalized));
    return admin;
  },

  async validateAdmin(username: string, password: string): Promise<boolean> {
    const admin = await this.getAdminUser(username);
    if (!admin) return false;
    const hashed = hashPassword(password);
    return admin.password === hashed;
  },

  async ensureDefaultAdmin(): Promise<void> {
    const existing = await this.getAdminUser("admin");
    const hashed = hashPassword("admin123");
    // Optional: backfill the default admin's contact email from env so the
    // password-reset flow has a destination out of the box. We never blank a
    // pre-existing email — once an admin sets one we leave it alone.
    const seedEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase() || null;
    if (!existing) {
      await db
        .insert(adminUsers)
        .values({ username: "admin", password: hashed, email: seedEmail });
    } else {
      const updates: Record<string, any> = {};
      if (existing.password !== hashed) updates.password = hashed;
      if (seedEmail && !existing.email) updates.email = seedEmail;
      if (Object.keys(updates).length > 0) {
        await db
          .update(adminUsers)
          .set(updates)
          .where(eq(adminUsers.username, "admin"));
      }
    }
  },

  async storeAdminPasswordResetToken(
    email: string,
    hashedToken: string,
    expiry: Date,
  ): Promise<void> {
    const normalized = email.trim().toLowerCase();
    await db
      .update(adminUsers)
      .set({ passwordResetToken: hashedToken, passwordResetExpiry: expiry })
      .where(eq(adminUsers.email, normalized));
  },

  async getAdminByPasswordResetToken(hashedToken: string): Promise<any | null> {
    const [admin] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.passwordResetToken, hashedToken));
    return admin || null;
  },

  // Atomic single-use reset for admins: matches on hashed token AND non-expired
  // in the WHERE clause and clears both fields in the same UPDATE. Two concurrent
  // requests with the same token can't both succeed, and a token whose expiry
  // just passed can't sneak through between a pre-check and the update.
  async resetAdminPasswordByToken(
    hashedToken: string,
    newPassword: string,
  ): Promise<any | null> {
    const hashed = hashPassword(newPassword);
    const [updated] = await db
      .update(adminUsers)
      .set({
        password: hashed,
        passwordResetToken: null,
        passwordResetExpiry: null,
      })
      .where(
        and(
          eq(adminUsers.passwordResetToken, hashedToken),
          gte(adminUsers.passwordResetExpiry, new Date()),
        ),
      )
      .returning();
    return updated || null;
  },

  async getDashboardStats(): Promise<any> {
    const [userCount] = await db.select({ count: count() }).from(users);
    const [moodCount] = await db.select({ count: count() }).from(moodEntries);
    const [journalCount] = await db.select({ count: count() }).from(journalEntries);
    const [assessmentCount] = await db.select({ count: count() }).from(assessmentSubmissions);
    const [trackCount] = await db.select({ count: count() }).from(musicTracks);

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const [todayMoods] = await db.select({ count: count() }).from(moodEntries).where(gte(moodEntries.createdAt, today));

    const moodDistribution = await db.select({
      mood: moodEntries.mood,
      count: count(),
    }).from(moodEntries).groupBy(moodEntries.mood);

    return {
      totalUsers: userCount.count,
      totalMoodEntries: moodCount.count,
      totalJournalEntries: journalCount.count,
      totalAssessments: assessmentCount.count,
      totalTracks: trackCount.count,
      todayMoodEntries: todayMoods.count,
      moodDistribution,
    };
  },

  async storePasswordResetToken(email: string, hashedToken: string, expiry: Date): Promise<void> {
    await db.update(users).set({
      passwordResetToken: hashedToken,
      passwordResetExpiry: expiry,
    }).where(eq(users.email, email));
  },

  async validatePasswordResetToken(email: string, hashedToken: string): Promise<boolean> {
    const user = await this.getUserByEmail(email);
    if (!user) return false;
    if (!user.passwordResetToken || !user.passwordResetExpiry) return false;
    if (user.passwordResetToken !== hashedToken) return false;
    if (new Date() > user.passwordResetExpiry) return false;
    return true;
  },

  async resetPassword(email: string, newPassword: string, tx?: DbOrTx): Promise<{ id: string; hash: string } | null> {
    const qb = tx ?? db;
    const hashed = hashPassword(newPassword);
    // Use .returning() so we get the updated user's id and can mirror the
    // new hash to the paired doctor row. Without this, a legacy reset would
    // leave the dual-role account out of sync — the user could log in with
    // the new password but the expert side would still have the old one.
    const [updated] = await qb.update(users).set({
      password: hashed,
      passwordResetToken: null,
      passwordResetExpiry: null,
    }).where(eq(users.email, email.trim().toLowerCase())).returning();
    if (updated) {
      await this.syncPairedPasswordFromUser(updated.id, hashed, tx);
    }
    return updated ? { id: updated.id, hash: hashed } : null;
  },

  async getUserByPasswordResetToken(hashedToken: string): Promise<User | null> {
    const [user] = await db.select().from(users).where(eq(users.passwordResetToken, hashedToken));
    return user || null;
  },

  // Atomic single-use reset: we match on hashed token AND non-expired in the
  // WHERE clause and clear both fields in the same UPDATE. Two concurrent
  // requests with the same token can't both succeed, and a token whose expiry
  // just passed can't sneak through between a pre-check and the update.
  async resetPasswordByToken(
    hashedToken: string,
    newPassword: string,
    tx?: DbOrTx,
  ): Promise<User | null> {
    const qb = tx ?? db;
    const hashed = hashPassword(newPassword);
    const [updated] = await qb
      .update(users)
      .set({
        password: hashed,
        passwordResetToken: null,
        passwordResetExpiry: null,
      })
      .where(
        and(
          eq(users.passwordResetToken, hashedToken),
          gte(users.passwordResetExpiry, new Date()),
        ),
      )
      .returning();
    if (updated) {
      await this.syncPairedPasswordFromUser(updated.id, hashed, tx);
    }
    return updated || null;
  },

  async seedMusicTracks(): Promise<void> {
    const [existing] = await db.select({ count: count() }).from(musicTracks);
    if (Number(existing.count) > 0) return;

    const SH = (n: number) => `https://www.soundhelix.com/examples/mp3/SoundHelix-Song-${n}.mp3`;
    const tracks = [
      { title: "Morning Meditation", artist: "Zen Masters", duration: "10:00", category: "Meditation", playCount: 0, audioUrl: SH(1) },
      { title: "Deep Breath Flow", artist: "Mindful Audio", duration: "8:30", category: "Meditation", playCount: 0, audioUrl: SH(2) },
      { title: "Inner Peace Guide", artist: "Calm Collective", duration: "12:00", category: "Meditation", playCount: 0, audioUrl: SH(3) },
      { title: "Dreamscape Lullaby", artist: "Sleep Sounds", duration: "15:00", category: "Sleep", playCount: 0, audioUrl: SH(4) },
      { title: "Moonlight Drift", artist: "Night Waves", duration: "20:00", category: "Sleep", playCount: 0, audioUrl: SH(5) },
      { title: "Starlight Serenade", artist: "Dream Weaver", duration: "18:00", category: "Sleep", playCount: 0, audioUrl: SH(6) },
      { title: "Calm Waters", artist: "Relief Audio", duration: "7:00", category: "Stress Relief", playCount: 0, audioUrl: SH(7) },
      { title: "Tension Release", artist: "Relax Zone", duration: "9:30", category: "Stress Relief", playCount: 0, audioUrl: SH(8) },
      { title: "Peaceful Mind", artist: "Serenity Sounds", duration: "11:00", category: "Stress Relief", playCount: 0, audioUrl: SH(9) },
      { title: "Deep Focus Alpha", artist: "Brain Waves", duration: "25:00", category: "Focus", playCount: 0, audioUrl: SH(10) },
      { title: "Study Session", artist: "Concentration FM", duration: "30:00", category: "Focus", playCount: 0, audioUrl: SH(11) },
      { title: "Productivity Flow", artist: "Work Music", duration: "22:00", category: "Focus", playCount: 0, audioUrl: SH(12) },
      { title: "Forest Morning", artist: "Nature Audio", duration: "14:00", category: "Nature Sounds", playCount: 0, audioUrl: SH(13) },
      { title: "Ocean Breeze", artist: "Sea Sounds", duration: "16:00", category: "Nature Sounds", playCount: 0, audioUrl: SH(14) },
      { title: "Mountain Stream", artist: "Wilderness", duration: "13:00", category: "Nature Sounds", playCount: 0, audioUrl: SH(15) },
      { title: "Gentle Strings", artist: "Classical Calm", duration: "6:00", category: "Instrumental", playCount: 0, audioUrl: SH(16) },
      { title: "Acoustic Journey", artist: "Guitar Dreams", duration: "8:00", category: "Instrumental", playCount: 0, audioUrl: SH(17) },
      { title: "Flute Whispers", artist: "Wind Ensemble", duration: "7:30", category: "Instrumental", playCount: 0, audioUrl: SH(1) },
      { title: "432Hz Harmony", artist: "Frequency Lab", duration: "20:00", category: "Healing Frequencies", playCount: 0, audioUrl: SH(2) },
      { title: "528Hz Love Signal", artist: "Tone Therapy", duration: "15:00", category: "Healing Frequencies", playCount: 0, audioUrl: SH(3) },
      { title: "Chakra Balance", artist: "Energy Healers", duration: "18:00", category: "Healing Frequencies", playCount: 0, audioUrl: SH(4) },
      { title: "Moonlit Keys", artist: "Piano Dreams", duration: "5:00", category: "Soft Piano", playCount: 0, audioUrl: SH(5) },
      { title: "Gentle Nocturne", artist: "Keys of Calm", duration: "6:30", category: "Soft Piano", playCount: 0, audioUrl: SH(6) },
      { title: "Silent Reflection", artist: "Piano Whispers", duration: "4:45", category: "Soft Piano", playCount: 0, audioUrl: SH(7) },
      { title: "Gentle Rain Fall", artist: "Rain Studio", duration: "30:00", category: "Rain Sounds", playCount: 0, audioUrl: SH(8) },
      { title: "Thunderstorm Calm", artist: "Storm Audio", duration: "25:00", category: "Rain Sounds", playCount: 0, audioUrl: SH(9) },
      { title: "Window Rain", artist: "Cozy Sounds", duration: "20:00", category: "Rain Sounds", playCount: 0, audioUrl: SH(10) },
      { title: "Sunrise Energy", artist: "Positive Vibes", duration: "8:00", category: "Positive Energy", playCount: 0, audioUrl: SH(11) },
      { title: "Joy Frequency", artist: "Happy Tones", duration: "10:00", category: "Positive Energy", playCount: 0, audioUrl: SH(12) },
      { title: "Uplift Anthem", artist: "Good Energy Co", duration: "7:00", category: "Positive Energy", playCount: 0, audioUrl: SH(13) },
    ];

    await db.insert(musicTracks).values(tracks);
  },

  async seedDoctors(): Promise<void> {
    const defaultExpertPassword = hashPassword("expert123");
    const [existing] = await db.select({ count: count() }).from(doctors);

    // Demo profile photos. Pravatar exposes ~70 real-looking faces keyed
    // 1..70 — we pick distinct ones per seeded doctor so the experts list
    // never looks empty out of the box. These can always be overridden in
    // the admin panel by uploading a real photo per expert.
    const PHOTO = (n: number) => `https://i.pravatar.cc/300?img=${n}`;

    const demoDoctors = [
      {
        name: "Dr. Sarah Patel",
        doctorId: "DOC-SARAH-001",
        email: "sarah@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Psychiatrist",
        area: "Bandra West",
        city: "Mumbai",
        pincode: "400050",
        experienceYears: 12,
        photoUrl: PHOTO(47),
        availability: { Monday: ["9:00 AM", "10:00 AM", "11:00 AM", "2:00 PM", "3:00 PM"], Wednesday: ["9:00 AM", "10:00 AM", "11:00 AM", "2:00 PM"], Friday: ["10:00 AM", "11:00 AM", "3:00 PM", "4:00 PM"] },
        skills: ["Anxiety Disorders", "Depression", "OCD", "PTSD", "Mood Disorders"],
        consultationModes: ["Video Call", "Audio Call", "In Clinic"],
        specialties: ["Adult Psychiatry", "Anxiety", "Depression", "Mood Disorders"],
        languages: ["English", "Hindi", "Gujarati"],
        rating: "4.8",
        consultationFee: 2000,
        status: "active",
      },
      {
        name: "Dr. Arjun Mehta",
        doctorId: "DOC-ARJUN-002",
        email: "arjun@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Psychologist",
        area: "Koramangala",
        city: "Bengaluru",
        pincode: "560034",
        experienceYears: 8,
        photoUrl: PHOTO(13),
        availability: { Tuesday: ["10:00 AM", "11:00 AM", "12:00 PM", "4:00 PM"], Thursday: ["10:00 AM", "11:00 AM", "4:00 PM", "5:00 PM"], Saturday: ["9:00 AM", "10:00 AM", "11:00 AM"] },
        skills: ["Cognitive Behavioral Therapy", "Mindfulness", "Relationship Issues", "Work Stress"],
        consultationModes: ["Video Call", "Chat", "In Clinic"],
        specialties: ["CBT", "Anxiety", "Relationship Issues", "Career Stress"],
        languages: ["English", "Hindi", "Kannada"],
        rating: "4.7",
        consultationFee: 1800,
        status: "active",
      },
      {
        name: "Dr. Priya Sharma",
        doctorId: "DOC-PRIYA-003",
        email: "priya@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Therapist",
        area: "Defence Colony",
        city: "New Delhi",
        pincode: "110024",
        experienceYears: 15,
        photoUrl: PHOTO(45),
        availability: { Monday: ["11:00 AM", "12:00 PM", "3:00 PM"], Tuesday: ["11:00 AM", "12:00 PM"], Wednesday: ["3:00 PM", "4:00 PM", "5:00 PM"], Friday: ["11:00 AM", "12:00 PM"] },
        skills: ["Trauma Therapy", "EMDR", "Grief Counseling", "Family Therapy", "Child Psychology"],
        consultationModes: ["Video Call", "In Clinic", "At Home"],
        specialties: ["Trauma", "PTSD", "Grief", "Family Therapy"],
        languages: ["English", "Hindi"],
        rating: "4.9",
        consultationFee: 2500,
        status: "active",
      },
      {
        name: "Dr. Kavita Reddy",
        doctorId: "DOC-KAVITA-004",
        email: "kavita@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Counselor",
        area: "Jubilee Hills",
        city: "Hyderabad",
        pincode: "500033",
        experienceYears: 6,
        photoUrl: PHOTO(32),
        availability: { Monday: ["9:00 AM", "10:00 AM", "2:00 PM", "3:00 PM"], Wednesday: ["9:00 AM", "10:00 AM", "2:00 PM"], Friday: ["9:00 AM", "11:00 AM", "3:00 PM"] },
        skills: ["Career Counseling", "Stress Management", "Self-Esteem", "Personal Development"],
        consultationModes: ["Video Call", "Audio Call", "Chat"],
        specialties: ["Career Counseling", "Work Stress", "Personal Growth", "Self-Esteem"],
        languages: ["English", "Hindi", "Telugu"],
        rating: "4.6",
        consultationFee: 1200,
        status: "active",
      },
      {
        name: "Dr. Rohit Nair",
        doctorId: "DOC-ROHIT-005",
        email: "rohit@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Life Coach",
        area: "Anna Nagar",
        city: "Chennai",
        pincode: "600040",
        experienceYears: 10,
        photoUrl: PHOTO(60),
        availability: { Tuesday: ["8:00 AM", "9:00 AM", "5:00 PM", "6:00 PM"], Thursday: ["8:00 AM", "9:00 AM", "5:00 PM"], Saturday: ["10:00 AM", "11:00 AM", "12:00 PM"] },
        skills: ["Goal Setting", "Habit Building", "Mindset Coaching", "Executive Coaching", "Productivity"],
        consultationModes: ["Video Call", "Audio Call", "Chat", "In Clinic"],
        specialties: ["Goal Setting", "Productivity", "Mindset", "Leadership"],
        languages: ["English", "Malayalam", "Tamil"],
        rating: "4.7",
        consultationFee: 1500,
        status: "active",
      },
      {
        name: "Dr. Meera Iyer",
        doctorId: "DOC-MEERA-006",
        email: "meera@imperfectly.co",
        password: defaultExpertPassword,
        expertType: "Neurologist",
        area: "Aundh",
        city: "Pune",
        pincode: "411007",
        experienceYears: 18,
        photoUrl: PHOTO(49),
        availability: { Monday: ["10:00 AM", "11:00 AM", "3:00 PM"], Thursday: ["10:00 AM", "11:00 AM", "3:00 PM", "4:00 PM"], Saturday: ["9:00 AM", "10:00 AM", "11:00 AM"] },
        skills: ["Cognitive Assessment", "Headache Management", "Sleep Disorders", "Memory Disorders", "Neurological Rehab"],
        consultationModes: ["Video Call", "In Clinic"],
        specialties: ["Cognitive Health", "Sleep Disorders", "Memory", "Headache"],
        languages: ["English", "Hindi", "Marathi", "Tamil"],
        rating: "4.9",
        consultationFee: 3000,
        status: "active",
      },
    ];

    const existingRows = await db.select({
      doctorId: doctors.doctorId,
      email: doctors.email,
      password: doctors.password,
      photoUrl: doctors.photoUrl,
    }).from(doctors);
    const existingDoctorIds = new Set(existingRows.map(d => d.doctorId));
    const existingEmails = new Set(existingRows.map(d => (d.email ?? "").toLowerCase()).filter(e => e.length > 0));
    const toInsert = demoDoctors.filter(d => !existingDoctorIds.has(d.doctorId) && !existingEmails.has(d.email.toLowerCase()));
    if (toInsert.length > 0) {
      await db.insert(doctors).values(toInsert).onConflictDoNothing();
    }

    // Backfill default email/password/photoUrl for any seeded demo doctor
    // missing them. Also replace any synthetic placeholder email
    // (`<doctorId>@no-email.imperfectly.local`) that backfillDoctorEmails
    // may have set on a legacy demo row, so the demo expert can actually
    // receive password-reset links at the documented address. We only fill
    // in photoUrl when the row currently has none — admins who upload a
    // real photo are never overwritten.
    for (const demo of demoDoctors) {
      const existing = existingRows.find(r => r.doctorId === demo.doctorId);
      if (!existing) continue;
      const updates: Record<string, any> = {};
      if (!existing.email || isSyntheticDoctorEmail(existing.email)) updates.email = demo.email;
      if (!existing.password) updates.password = demo.password;
      if (!existing.photoUrl && demo.photoUrl) updates.photoUrl = demo.photoUrl;
      if (Object.keys(updates).length > 0) {
        await db.update(doctors).set(updates).where(eq(doctors.doctorId, demo.doctorId));
      }
    }
  },

  async seedDoctorServicesAndPackages(): Promise<void> {
    const [existingSvc] = await db.select({ count: count() }).from(doctorServices);
    if (Number(existingSvc.count) > 0) return;

    const allDoctors = await db.select().from(doctors).where(eq(doctors.status, "active"));

    const servicesByType: Record<string, { name: string; description: string; category: string; durationMins: number; fee: number; consultationMode: string }[]> = {
      Psychiatrist: [
        { name: "Initial Psychiatric Evaluation", description: "Comprehensive first assessment covering mental health history, current symptoms, and personalised treatment planning.", category: "Consultation", durationMins: 60, fee: 2000, consultationMode: "Video Call" },
        { name: "Medication Management", description: "Review and adjustment of psychiatric medications with progress tracking and side-effect monitoring.", category: "Follow-up", durationMins: 30, fee: 1200, consultationMode: "Video Call" },
        { name: "Psychiatric Follow-up Session", description: "Regular follow-up to monitor treatment progress, adjust plans, and provide ongoing support.", category: "Follow-up", durationMins: 45, fee: 1500, consultationMode: "Audio Call" },
      ],
      Psychologist: [
        { name: "Psychological Assessment", description: "Standardised tests and in-depth clinical interview to identify mental health patterns and strengths.", category: "Assessment", durationMins: 90, fee: 3000, consultationMode: "Video Call" },
        { name: "Cognitive Behavioural Therapy (CBT)", description: "Evidence-based therapy targeting thought patterns and behaviours that contribute to emotional distress.", category: "Therapy", durationMins: 60, fee: 1800, consultationMode: "Video Call" },
        { name: "Individual Psychotherapy", description: "One-on-one therapy to explore emotions, relationships, and personal challenges in a safe space.", category: "Therapy", durationMins: 60, fee: 2000, consultationMode: "In Clinic" },
      ],
      Therapist: [
        { name: "Individual Therapy Session", description: "Personalised therapeutic support for managing emotions, relationships, and life transitions.", category: "Therapy", durationMins: 60, fee: 2500, consultationMode: "Video Call" },
        { name: "Trauma-Focused Therapy (EMDR)", description: "Specialised EMDR sessions to process traumatic memories and reduce their emotional impact.", category: "Therapy", durationMins: 75, fee: 3000, consultationMode: "In Clinic" },
        { name: "Grief & Loss Counselling", description: "Compassionate support for navigating grief, bereavement, and significant life losses.", category: "Counselling", durationMins: 60, fee: 2200, consultationMode: "Video Call" },
      ],
      Counselor: [
        { name: "Career Counselling Session", description: "Explore career options, overcome work-related stress, and create actionable plans for professional growth.", category: "Counselling", durationMins: 60, fee: 1200, consultationMode: "Video Call" },
        { name: "Stress & Anxiety Management", description: "Practical techniques and coping strategies to reduce stress, anxiety, and overwhelm in daily life.", category: "Counselling", durationMins: 45, fee: 1000, consultationMode: "Audio Call" },
        { name: "Relationship & Communication Skills", description: "Build healthier communication patterns and strengthen personal and professional relationships.", category: "Counselling", durationMins: 60, fee: 1200, consultationMode: "Chat" },
      ],
      "Life Coach": [
        { name: "Life Coaching Discovery Session", description: "Identify your goals, values, and limiting beliefs to build a clear and motivated life direction.", category: "Coaching", durationMins: 60, fee: 1500, consultationMode: "Video Call" },
        { name: "Goal Setting & Accountability", description: "Set SMART goals, build action plans, and receive weekly accountability support for real results.", category: "Coaching", durationMins: 45, fee: 1200, consultationMode: "Video Call" },
        { name: "Mindset & Habit Coaching", description: "Rewire thought patterns, build empowering habits, and unlock your highest potential.", category: "Coaching", durationMins: 60, fee: 1500, consultationMode: "Audio Call" },
      ],
      Neurologist: [
        { name: "Neurological Consultation", description: "Expert consultation for headaches, memory issues, sleep disorders, and other neurological concerns.", category: "Consultation", durationMins: 45, fee: 3000, consultationMode: "In Clinic" },
        { name: "Cognitive Health Assessment", description: "Detailed cognitive evaluation for memory, attention, and executive function using validated tools.", category: "Assessment", durationMins: 90, fee: 4000, consultationMode: "In Clinic" },
        { name: "Sleep Disorder Evaluation", description: "Comprehensive assessment and management plan for insomnia, sleep apnea, and circadian disorders.", category: "Consultation", durationMins: 60, fee: 2500, consultationMode: "Video Call" },
      ],
    };

    const packagesByType: Record<string, { name: string; description: string; sessions: number; validityDays: number; fee: number; originalFee: number }[]> = {
      Psychiatrist: [
        { name: "Monthly Wellness Plan", description: "4 sessions over 30 days for consistent psychiatric care, medication review, and mental health monitoring.", sessions: 4, validityDays: 30, fee: 6500, originalFee: 8000 },
        { name: "Quarterly Mental Health Programme", description: "12 sessions over 90 days for deep, sustained psychiatric support and long-term wellness.", sessions: 12, validityDays: 90, fee: 18000, originalFee: 24000 },
      ],
      Psychologist: [
        { name: "Therapy Starter Pack", description: "4 CBT or psychotherapy sessions to get started on your mental health journey with professional guidance.", sessions: 4, validityDays: 30, fee: 6500, originalFee: 8000 },
        { name: "Transformation Programme", description: "8 sessions over 60 days for a comprehensive psychological transformation with measurable outcomes.", sessions: 8, validityDays: 60, fee: 12000, originalFee: 16000 },
      ],
      Therapist: [
        { name: "Healing Foundations Pack", description: "4 therapy sessions designed to build foundational coping skills and a personalised healing roadmap.", sessions: 4, validityDays: 30, fee: 8500, originalFee: 10000 },
        { name: "Deep Healing Journey", description: "10 intensive sessions over 90 days for profound emotional healing and lasting therapeutic change.", sessions: 10, validityDays: 90, fee: 20000, originalFee: 25000 },
      ],
      Counselor: [
        { name: "Clarity Pack", description: "4 counselling sessions to gain clarity, set priorities, and overcome immediate life challenges.", sessions: 4, validityDays: 30, fee: 4000, originalFee: 4800 },
        { name: "Growth & Resilience Programme", description: "8 sessions over 60 days to build resilience, improve wellbeing, and achieve personal growth goals.", sessions: 8, validityDays: 60, fee: 7500, originalFee: 9600 },
      ],
      "Life Coach": [
        { name: "Momentum Starter", description: "4 coaching sessions to spark momentum, set clear goals, and build the habits that drive real results.", sessions: 4, validityDays: 30, fee: 5000, originalFee: 6000 },
        { name: "90-Day Life Transformation", description: "12 coaching sessions over 90 days for a full mindset and lifestyle overhaul with ongoing accountability.", sessions: 12, validityDays: 90, fee: 14000, originalFee: 18000 },
      ],
      Neurologist: [
        { name: "Neuro Care Follow-up Pack", description: "3 follow-up consultations to monitor neurological health, review investigations, and adjust management.", sessions: 3, validityDays: 60, fee: 7500, originalFee: 9000 },
        { name: "Comprehensive Brain Health Programme", description: "6 sessions over 90 days including assessments, consultations, and a personalised brain health plan.", sessions: 6, validityDays: 90, fee: 16000, originalFee: 22000 },
      ],
    };

    const fallbackServices = [
      { name: "Initial Consultation", description: "A thorough first session to understand your concerns, history, and goals.", category: "Consultation", durationMins: 60, fee: 1500, consultationMode: "Video Call" },
      { name: "Follow-up Session", description: "Regular check-in to track progress and refine your personalised plan.", category: "Follow-up", durationMins: 45, fee: 1200, consultationMode: "Video Call" },
      { name: "Intensive Support Session", description: "Extended session for deeper exploration and targeted therapeutic work.", category: "Therapy", durationMins: 75, fee: 2000, consultationMode: "In Clinic" },
    ];
    const fallbackPackages = [
      { name: "Starter Pack", description: "4 sessions over 30 days to begin your wellness journey.", sessions: 4, validityDays: 30, fee: 5000, originalFee: 6000 },
      { name: "Growth Programme", description: "8 sessions over 60 days for sustained progress and lasting change.", sessions: 8, validityDays: 60, fee: 9000, originalFee: 12000 },
    ];

    for (const doctor of allDoctors) {
      const svcs = servicesByType[doctor.expertType] ?? fallbackServices;
      await db.insert(doctorServices).values(svcs.map(s => ({ ...s, doctorId: doctor.id, isActive: true })));

      const pkgs = packagesByType[doctor.expertType] ?? fallbackPackages;
      await db.insert(doctorPackages).values(pkgs.map(p => ({ ...p, doctorId: doctor.id, isActive: true })));
    }
  },

  async getActiveDoctors(): Promise<Doctor[]> {
    return db.select({
      id: doctors.id, name: doctors.name, photoUrl: doctors.photoUrl,
      doctorId: doctors.doctorId, expertType: doctors.expertType,
      area: doctors.area, city: doctors.city, pincode: doctors.pincode,
      experienceYears: doctors.experienceYears, availability: doctors.availability,
      skills: doctors.skills, consultationModes: doctors.consultationModes,
      specialties: doctors.specialties, languages: doctors.languages,
      rating: doctors.rating, consultationFee: doctors.consultationFee,
      status: doctors.status, createdAt: doctors.createdAt,
      displayCode: doctors.displayCode, qualifications: doctors.qualifications,
      userId: doctors.userId,
    } as any).from(doctors).where(eq(doctors.status, "active")).orderBy(desc(doctors.createdAt)) as any;
  },

  async getAllDoctors(opts?: { limit?: number; offset?: number }): Promise<Doctor[]> {
    const q = db.select().from(doctors).orderBy(desc(doctors.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },

  async getDoctorById(id: number): Promise<Doctor | undefined> {
    const [doc] = await db.select().from(doctors).where(eq(doctors.id, id));
    return doc;
  },

  async createDoctor(data: any, tx?: DbOrTx): Promise<Doctor> {
    // Insert first so we get the auto-incrementing id, then back-fill the
    // public displayCode using id as the global serial. We deliberately
    // don't trust a client-supplied displayCode because the format is
    // derived from immutable facts (year + type + id) and must stay
    // collision-free.
    const { displayCode: _ignoredCode, ...clean } = data || {};
    // Lowercase so storage matches the (already lowercased) lookup keys
    // used by login + forgot-password.
    const email = typeof clean.email === "string" ? clean.email.trim().toLowerCase() : "";
    if (!email) {
      // Email is required so the expert can receive password-reset links.
      // Callers (admin route + seed) all pass one; this guards against any
      // future caller forgetting and getting a confusing NOT NULL DB error.
      throw new Error("Doctor email is required");
    }
    clean.email = email;
    // tx is passed by callers that need the primary insert + outbox event
    // in one transaction. Secondary pairing operations continue on main db.
    const qb = tx ?? db;
    const [doc] = await qb.insert(doctors).values(clean).returning();

    // Auto-pair with a patient profile so the new expert can use both modes
    // from day one without waiting for the next boot's pairing routine.
    // Mirrors pairExpertsWithPatientProfiles: link to an existing user with
    // the same email, otherwise create one with the same already-hashed
    // password. Skip silently for synthetic placeholder emails.
    let pairedUserId: string | null = null;
    if (doc.password && !isSyntheticDoctorEmail(doc.email)) {
      const [existingUser] = await qb.select().from(users).where(eq(users.email, doc.email));
      if (existingUser) {
        pairedUserId = existingUser.id;
        // SECURITY: pre-existing user might have a DIFFERENT password than
        // the new expert row. Without this sync, the patient side would keep
        // its old credential while the expert side accepts the new one — and
        // because login-unified issues BOTH tokens once the rows are linked,
        // the old patient password would silently grant the expert token.
        // Force the patient row to adopt the expert's (already-hashed)
        // canonical password so "one login, one credential" actually holds.
        if (existingUser.password !== doc.password) {
          await qb.update(users)
            .set({ password: doc.password })
            .where(eq(users.id, existingUser.id));
        }
      } else {
        const [newUser] = await qb.insert(users).values({
          fullName: doc.name,
          email: doc.email,
          phone: "0000000000",
          password: doc.password,
        }).returning();
        pairedUserId = newUser.id;
      }
    }

    const updates: Record<string, unknown> = {};
    if (pairedUserId) updates.userId = pairedUserId;
    if (!doc.displayCode) {
      updates.displayCode = formatExpertDisplayCode({
        expertType: doc.expertType,
        year: new Date(doc.createdAt).getFullYear(),
        serial: doc.id,
      });
    }
    if (Object.keys(updates).length > 0) {
      const [updated] = await qb.update(doctors)
        .set(updates)
        .where(eq(doctors.id, doc.id))
        .returning();
      return updated;
    }
    return doc;
  },

  // Run on server boot BEFORE any code path that depends on every expert
  // having an email (and before drizzle pushes the NOT NULL constraint).
  // Any expert row with a NULL or empty email gets a clearly-synthetic
  // placeholder so:
  //   * the column can safely flip to NOT NULL,
  //   * the password-reset endpoint won't silently send into the void
  //     (the synthetic .local domain bounces, which is the loud signal we
  //     want admins to notice and replace with a real address),
  //   * existing seeded demo experts already have real emails so this is
  //     effectively a no-op for the standard dataset.
  async backfillDoctorEmails(): Promise<void> {
    const rows = await db.select({ id: doctors.id, doctorId: doctors.doctorId, email: doctors.email })
      .from(doctors)
      .where(or(isNull(doctors.email), eq(doctors.email, "")));
    if (rows.length === 0) return;
    // Pre-load existing emails so we can avoid colliding the synthetic
    // address with any real one (extremely unlikely given the .local
    // domain, but the unique index would reject it otherwise).
    const taken = new Set(
      (await db.select({ email: doctors.email }).from(doctors).where(isNotNull(doctors.email)))
        .map(r => (r.email ?? "").toLowerCase())
        .filter(e => e.length > 0),
    );
    for (const r of rows) {
      let candidate = syntheticDoctorEmail(r.doctorId);
      let suffix = 1;
      while (taken.has(candidate.toLowerCase())) {
        candidate = syntheticDoctorEmail(`${r.doctorId}-${suffix}`);
        suffix += 1;
      }
      taken.add(candidate.toLowerCase());
      await db.update(doctors).set({ email: candidate }).where(eq(doctors.id, r.id));
    }
  },

  // Pair every expert with a patient profile under one login. Idempotent:
  //   * Doctors already carrying a userId are skipped.
  //   * Doctors whose email is the synthetic placeholder
  //     (`<doctorId>@no-email.imperfectly.local`) are skipped — pairing them
  //     would seed bogus patient rows. An admin needs to set a real email
  //     first; the next boot then pairs them automatically.
  //   * Doctors whose email matches an existing user link to that user
  //     (no duplicate row created).
  //   * Otherwise a new patient row is created with the doctor's name,
  //     email, and the SAME already-hashed password (both tables hash with
  //     the same SESSION_SECRET, so logins on either side validate
  //     identically). Phone is required by `users` but we don't have one
  //     for the expert — we use an obvious placeholder the user can update
  //     from the patient profile screen.
  async pairExpertsWithPatientProfiles(): Promise<void> {
    const unpaired = await db.select().from(doctors).where(isNull(doctors.userId));
    for (const doc of unpaired) {
      if (!doc.email || !doc.password) continue;
      if (isSyntheticDoctorEmail(doc.email)) continue;

      const [existingUser] = await db.select().from(users).where(eq(users.email, doc.email));
      let userId: string;
      if (existingUser) {
        userId = existingUser.id;
        // See SECURITY note in createDoctor: when boot-time backfill links
        // an existing user row, force the user's password to adopt the
        // expert-side canonical hash. Otherwise the patient row keeps a
        // potentially older/weaker password that would still grant the
        // expert token via the paired-login flow.
        if (existingUser.password !== doc.password) {
          await db.update(users)
            .set({ password: doc.password })
            .where(eq(users.id, existingUser.id));
        }
      } else {
        // Insert directly (not via createUser) because the doctor's password
        // is already hashed — re-hashing would lock the user out.
        const [newUser] = await db.insert(users).values({
          fullName: doc.name,
          email: doc.email,
          phone: "0000000000",
          password: doc.password,
        }).returning();
        userId = newUser.id;
      }
      await db.update(doctors).set({ userId }).where(eq(doctors.id, doc.id));
    }
  },

  // Run on server boot. Generates displayCode for any doctor that doesn't
  // have one yet (e.g. seeded rows or rows created before this column
  // existed). Idempotent: rows already carrying a code are left untouched
  // so the public ID stays stable across restarts.
  async backfillDoctorDisplayCodes(): Promise<void> {
    const rows = await db.select().from(doctors).orderBy(doctors.id);
    for (const d of rows) {
      if (d.displayCode) continue;
      const code = formatExpertDisplayCode({
        expertType: d.expertType,
        year: new Date(d.createdAt).getFullYear(),
        serial: d.id,
      });
      await db.update(doctors).set({ displayCode: code }).where(eq(doctors.id, d.id));
    }
  },

  async updateDoctor(id: number, data: any, tx?: DbOrTx): Promise<Doctor> {
    const qb = tx ?? db;
    const clean: any = { ...data };
    if (clean.email !== undefined) {
      const email = typeof clean.email === "string" ? clean.email.trim().toLowerCase() : "";
      if (!email) throw new Error("Doctor email is required");
      clean.email = email;
    }
    // If the admin-edit form (or any other caller) is changing the password
    // here, hash it BEFORE persisting and mirror it to the paired user row.
    let hashedForSync: string | null = null;
    if (typeof clean.password === "string" && clean.password.length > 0) {
      const hashed = hashPassword(clean.password);
      clean.password = hashed;
      hashedForSync = hashed;
    } else if (clean.password !== undefined) {
      delete clean.password;
    }
    const [doc] = await qb.update(doctors).set(clean).where(eq(doctors.id, id)).returning();
    if (hashedForSync) {
      await this.syncPairedPasswordFromDoctor(id, hashedForSync);
    }
    return doc;
  },

  async deleteDoctor(id: number, tx?: DbOrTx): Promise<void> {
    const qb = tx ?? db;
    await qb.delete(doctors).where(eq(doctors.id, id));
  },

  async setDoctorStatus(id: number, status: "active" | "inactive", tx?: DbOrTx): Promise<Doctor> {
    const qb = tx ?? db;
    const [doc] = await qb.update(doctors).set({ status }).where(eq(doctors.id, id)).returning();
    return doc;
  },

  // Clone an existing expert into a new row with a unique doctorId, email,
  // and displayCode. The copy starts as "active" so the admin can review it
  // immediately. We deliberately strip the auto-managed columns (id,
  // createdAt, displayCode) so the new row gets fresh values.
  async duplicateDoctor(id: number): Promise<Doctor> {
    const src = await this.getDoctorById(id);
    if (!src) throw new Error("Source doctor not found");

    // Build a unique doctorId by suffixing -COPY (then -COPY-2, -COPY-3, …)
    const existing = await db.select({ doctorId: doctors.doctorId, email: doctors.email }).from(doctors);
    const takenIds = new Set(existing.map(r => r.doctorId));
    const takenEmails = new Set(existing.map(r => (r.email || "").toLowerCase()).filter(Boolean));

    let newDoctorId = `${src.doctorId}-COPY`;
    let suffix = 2;
    while (takenIds.has(newDoctorId)) {
      newDoctorId = `${src.doctorId}-COPY-${suffix}`;
      suffix += 1;
    }

    // Build a unique email by injecting +copyN before the @
    const srcEmail = (src.email || "").trim().toLowerCase();
    const at = srcEmail.indexOf("@");
    const local = at > 0 ? srcEmail.slice(0, at) : srcEmail;
    const domain = at > 0 ? srcEmail.slice(at) : "@no-email.imperfectly.local";
    let newEmail = `${local}+copy${domain}`;
    let emailSuffix = 2;
    while (takenEmails.has(newEmail)) {
      newEmail = `${local}+copy${emailSuffix}${domain}`;
      emailSuffix += 1;
    }

    const { id: _id, createdAt: _ca, displayCode: _dc, doctorId: _did, email: _em, ...rest } = src as any;
    const payload = {
      ...rest,
      doctorId: newDoctorId,
      email: newEmail,
      name: `${src.name} (Copy)`,
      status: "active",
    };
    return this.createDoctor(payload, tx);
  },

  async getDoctorByEmail(email: string): Promise<Doctor | undefined> {
    const [doc] = await db.select().from(doctors).where(eq(doctors.email, email));
    return doc;
  },

  // Reverse lookup used during login to discover whether the user account
  // is paired to an expert profile (so we can issue both tokens up-front).
  async getDoctorByUserId(userId: string): Promise<Doctor | undefined> {
    const [doc] = await db.select().from(doctors).where(eq(doctors.userId, userId));
    return doc;
  },

  async validateDoctor(email: string, password: string): Promise<Doctor | null> {
    const doc = await this.getDoctorByEmail(email);
    if (!doc || !doc.password) return null;
    const hashed = hashPassword(password);
    if (doc.password !== hashed) return null;
    return doc;
  },

  async updateDoctorPassword(id: number, newPassword: string, tx?: DbOrTx): Promise<string> {
    const qb = tx ?? db;
    const hashed = hashPassword(newPassword);
    await qb.update(doctors).set({ password: hashed }).where(eq(doctors.id, id));
    await this.syncPairedPasswordFromDoctor(id, hashed, tx);
    return hashed; // return hash so callers can include it in sync event payload
  },

  async storeDoctorPasswordResetToken(email: string, hashedToken: string, expiry: Date): Promise<void> {
    await db.update(doctors).set({
      passwordResetToken: hashedToken,
      passwordResetExpiry: expiry,
    }).where(eq(doctors.email, email));
  },

  async getDoctorByPasswordResetToken(hashedToken: string): Promise<Doctor | null> {
    const [doc] = await db.select().from(doctors).where(eq(doctors.passwordResetToken, hashedToken));
    return doc || null;
  },

  // Atomic single-use reset for doctors: matches on hashed token AND non-expired
  // in the WHERE clause and clears both fields in the same UPDATE. Two concurrent
  // requests with the same token can't both succeed, and a token whose expiry
  // just passed can't sneak through between a pre-check and the update.
  async resetDoctorPasswordByToken(
    hashedToken: string,
    newPassword: string,
    tx?: DbOrTx,
  ): Promise<(Doctor & { _newHash: string }) | null> {
    const qb = tx ?? db;
    const hashed = hashPassword(newPassword);
    const [updated] = await qb
      .update(doctors)
      .set({
        password: hashed,
        passwordResetToken: null,
        passwordResetExpiry: null,
      })
      .where(
        and(
          eq(doctors.passwordResetToken, hashedToken),
          gte(doctors.passwordResetExpiry, new Date()),
        ),
      )
      .returning();
    if (updated) {
      await this.syncPairedPasswordFromDoctor(updated.id, hashed, tx);
    }
    // Return hash alongside doctor so callers can include it in sync event payload
    return updated ? { ...updated, _newHash: hashed } : null;
  },

  async getAppointmentsByDoctor(doctorId: number): Promise<any[]> {
    const rows = await db
      .select({
        id: appointments.id,
        userId: appointments.userId,
        doctorId: appointments.doctorId,
        appointmentDate: appointments.appointmentDate,
        appointmentTime: appointments.appointmentTime,
        mode: appointments.mode,
        status: appointments.status,
        paymentStatus: appointments.paymentStatus,
        notes: appointments.notes,
        meetingLink: appointments.meetingLink,
        createdAt: appointments.createdAt,
        userName: users.fullName,
        userEmail: users.email,
        userPhone: users.phone,
        userPhoto: users.profileImage,
        serviceId: appointments.serviceId,
        serviceName: doctorServices.name,
        packageId: appointments.packageId,
        packageName: doctorPackages.name,
        subcategoryId: appointments.subcategoryId,
        subcategoryName: serviceSubcategories.name,
        subcategoryFee: serviceSubcategories.fee,
        subcategoryCategoryName: serviceCategories.name,
        subcategoryCategoryIcon: serviceCategories.icon,
        isPackagePhase: appointments.isPackagePhase,
        durationMins: appointments.durationMins,
      })
      .from(appointments)
      .leftJoin(users, eq(appointments.userId, users.id))
      .leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id))
      .leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id))
      .leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id))
      .leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id))
      .where(or(
        eq(appointments.doctorId, doctorId),
        inArray(
          appointments.serviceId,
          db.select({ id: doctorServices.id }).from(doctorServices).where(eq(doctorServices.doctorId, doctorId))
        ),
        inArray(
          appointments.packageId,
          db.select({ id: doctorPackages.id }).from(doctorPackages).where(eq(doctorPackages.doctorId, doctorId))
        ),
      ))
      .orderBy(desc(appointments.appointmentDate), desc(appointments.appointmentTime));
    return rows;
  },

  async createAppointment(data: any, tx?: DbOrTx): Promise<Appointment> {
    const qb = tx ?? db;
    const [appt] = await qb.insert(appointments).values(data).returning();
    return appt;
  },

  async getAppointmentsByUser(userId: string): Promise<any[]> {
    const rows = await db
      .select({
        id: appointments.id,
        userId: appointments.userId,
        doctorId: appointments.doctorId,
        appointmentDate: appointments.appointmentDate,
        appointmentTime: appointments.appointmentTime,
        mode: appointments.mode,
        status: appointments.status,
        paymentStatus: appointments.paymentStatus,
        notes: appointments.notes,
        meetingLink: appointments.meetingLink,
        createdAt: appointments.createdAt,
        doctorName: doctors.name,
        doctorDisplayCode: doctors.displayCode,
        doctorType: doctors.expertType,
        doctorFee: doctors.consultationFee,
        doctorPhoto: doctors.photoUrl,
        serviceId: appointments.serviceId,
        serviceName: doctorServices.name,
        serviceFee: doctorServices.fee,
        packageId: appointments.packageId,
        packageName: doctorPackages.name,
        packageFee: doctorPackages.fee,
        subcategoryId: appointments.subcategoryId,
        subcategoryName: serviceSubcategories.name,
        subcategoryFee: serviceSubcategories.fee,
        subcategoryCategoryName: serviceCategories.name,
        subcategoryCategoryIcon: serviceCategories.icon,
        isPackagePhase: appointments.isPackagePhase,
        durationMins: appointments.durationMins,
      })
      .from(appointments)
      .leftJoin(doctors, eq(appointments.doctorId, doctors.id))
      .leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id))
      .leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id))
      .leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id))
      .leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id))
      .where(eq(appointments.userId, userId))
      .orderBy(desc(appointments.createdAt));
    return rows;
  },

  async getAllAppointments(opts?: { limit?: number; offset?: number }): Promise<any[]> {
    const q = db
      .select({
        id: appointments.id,
        userId: appointments.userId,
        doctorId: appointments.doctorId,
        appointmentDate: appointments.appointmentDate,
        appointmentTime: appointments.appointmentTime,
        mode: appointments.mode,
        status: appointments.status,
        paymentStatus: appointments.paymentStatus,
        notes: appointments.notes,
        meetingLink: appointments.meetingLink,
        createdAt: appointments.createdAt,
        userName: users.fullName,
        userEmail: users.email,
        userPhone: users.phone,
        doctorName: doctors.name,
        doctorDisplayCode: doctors.displayCode,
        doctorType: doctors.expertType,
        serviceId: appointments.serviceId,
        serviceName: doctorServices.name,
        packageId: appointments.packageId,
        packageName: doctorPackages.name,
        subcategoryId: appointments.subcategoryId,
        subcategoryName: serviceSubcategories.name,
        subcategoryFee: serviceSubcategories.fee,
        subcategoryCategoryName: serviceCategories.name,
        subcategoryCategoryIcon: serviceCategories.icon,
      })
      .from(appointments)
      .leftJoin(users, eq(appointments.userId, users.id))
      .leftJoin(doctors, eq(appointments.doctorId, doctors.id))
      .leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id))
      .leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id))
      .leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id))
      .leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id))
      .orderBy(desc(appointments.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },

  async getAppointmentById(id: number): Promise<Appointment | undefined> {
    const [appt] = await db.select().from(appointments).where(eq(appointments.id, id));
    return appt;
  },

  async getAppointmentByPortalId(portalAppointmentId: string): Promise<Appointment | undefined> {
    const [appt] = await db.select().from(appointments).where(eq(appointments.portalAppointmentId, portalAppointmentId));
    return appt;
  },

  async updateAppointment(id: number, data: any, tx?: DbOrTx): Promise<Appointment> {
    const qb = tx ?? db;
    const clean: any = { ...data };
    delete clean.id;
    delete clean.createdAt;
    const [appt] = await qb.update(appointments).set(clean).where(eq(appointments.id, id)).returning();
    return appt;
  },

  async deleteAppointment(id: number): Promise<void> {
    await db.delete(appointments).where(eq(appointments.id, id));
  },

  async getAppointmentNote(appointmentId: number): Promise<AppointmentNote | undefined> {
    const [note] = await db.select().from(appointmentNotes).where(eq(appointmentNotes.appointmentId, appointmentId));
    return note;
  },

  async upsertAppointmentNote(appointmentId: number, doctorId: number, data: Partial<AppointmentNote>): Promise<AppointmentNote> {
    const [existing] = await db.select({ id: appointmentNotes.id }).from(appointmentNotes).where(eq(appointmentNotes.appointmentId, appointmentId));
    if (existing) {
      const clean: any = { ...data, updatedAt: new Date() };
      delete clean.id; delete clean.appointmentId; delete clean.doctorId; delete clean.createdAt;
      const [updated] = await db.update(appointmentNotes).set(clean).where(eq(appointmentNotes.appointmentId, appointmentId)).returning();
      return updated;
    }
    const [created] = await db.insert(appointmentNotes).values({ appointmentId, doctorId, ...data }).returning();
    return created;
  },

  async getManualSessionNotes(expertPrivatePatientId: number, doctorId: number): Promise<ManualSessionNote[]> {
    return db.select().from(manualSessionNotes)
      .where(and(eq(manualSessionNotes.expertPrivatePatientId, expertPrivatePatientId), eq(manualSessionNotes.doctorId, doctorId)))
      .orderBy(desc(manualSessionNotes.createdAt));
  },

  async createManualSessionNote(expertPrivatePatientId: number, doctorId: number, data: Partial<ManualSessionNote>, tx?: DbOrTx): Promise<ManualSessionNote> {
    const ctx = tx ?? db;
    const [created] = await (ctx as typeof db).insert(manualSessionNotes).values({ expertPrivatePatientId, doctorId, ...data }).returning();
    return created;
  },

  async updateManualSessionNote(noteId: number, doctorId: number, data: Partial<ManualSessionNote>): Promise<ManualSessionNote> {
    const clean: any = { ...data, updatedAt: new Date() };
    delete clean.id; delete clean.doctorId; delete clean.expertPrivatePatientId; delete clean.createdAt;
    const [updated] = await db.update(manualSessionNotes).set(clean)
      .where(and(eq(manualSessionNotes.id, noteId), eq(manualSessionNotes.doctorId, doctorId)))
      .returning();
    if (!updated) throw new Error("Note not found or forbidden");
    return updated;
  },

  async deleteManualSessionNote(noteId: number, doctorId: number): Promise<void> {
    await db.delete(manualSessionNotes)
      .where(and(eq(manualSessionNotes.id, noteId), eq(manualSessionNotes.doctorId, doctorId)));
  },

  // Appointments needing a 24-hour reminder. We pull anything Pending/Confirmed,
  // not yet reminded, and dated today/tomorrow; the cron does precise window filtering
  // (since appointmentDate/Time are stored as separate text columns).
  async getAppointmentsNeedingReminder(): Promise<any[]> {
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000);
    const dayAfter = new Date(today.getTime() + 48 * 3600 * 1000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const candidateDates = [fmt(today), fmt(tomorrow), fmt(dayAfter)];

    const rows = await db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.reminderSent, false),
          or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed")),
        ),
      );
    return rows.filter((r) => candidateDates.includes(r.appointmentDate));
  },

  async markAppointmentReminded(id: number): Promise<void> {
    await db.update(appointments).set({ reminderSent: true }).where(eq(appointments.id, id));
  },

  // Atomic claim: flip reminderSent to true ONLY if it's still false AND the
  // appointment is still in a remindable state (Pending/Confirmed). Returns
  // true if this tick "won" the claim (caller should send), false if another
  // worker/tick already claimed it OR the row was cancelled/completed/etc.
  // between candidate fetch and claim. Prevents duplicate sends under
  // concurrent crons or restart-induced ticks, and prevents emailing about
  // appointments that no longer exist as scheduled. We claim BEFORE sending
  // and revert on failure to avoid permanently suppressing a row whose send
  // actually failed.
  async claimAppointmentForReminder(id: number): Promise<boolean> {
    const updated = await db
      .update(appointments)
      .set({ reminderSent: true })
      .where(
        and(
          eq(appointments.id, id),
          eq(appointments.reminderSent, false),
          or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed")),
        ),
      )
      .returning({ id: appointments.id });
    return updated.length > 0;
  },

  async releaseAppointmentReminderClaim(id: number): Promise<void> {
    await db.update(appointments).set({ reminderSent: false }).where(eq(appointments.id, id));
  },

  // Appointments needing a "starting soon" (~1 hour) reminder. Pulls anything
  // Pending/Confirmed today (the 1h window can only land on a same-day appointment
  // — even an appointment at 00:30 needs a tick from 23:30 the day before, but
  // those tick-times share the same calendar day in practice; we still include
  // tomorrow as a safety net for boundary cases). The cron does precise window
  // filtering since appointmentDate/Time are stored as separate text columns.
  async getAppointmentsNeedingStartingSoonReminder(): Promise<any[]> {
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const candidateDates = [fmt(today), fmt(tomorrow)];

    const rows = await db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.startingSoonReminderSent, false),
          or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed")),
        ),
      );
    return rows.filter((r) => candidateDates.includes(r.appointmentDate));
  },

  // Atomic claim mirroring claimAppointmentForReminder, but for the second
  // (1-hour) reminder. Flip startingSoonReminderSent to true ONLY if it's
  // still false AND the appointment is still in a remindable state
  // (Pending/Confirmed). This prevents duplicate sends across concurrent
  // ticks or restart-induced re-runs, and prevents emailing about
  // appointments that were cancelled/completed between candidate fetch and
  // claim. We claim BEFORE sending and revert on failure.
  async claimAppointmentForStartingSoonReminder(id: number): Promise<boolean> {
    const updated = await db
      .update(appointments)
      .set({ startingSoonReminderSent: true })
      .where(
        and(
          eq(appointments.id, id),
          eq(appointments.startingSoonReminderSent, false),
          or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed")),
        ),
      )
      .returning({ id: appointments.id });
    return updated.length > 0;
  },

  async releaseAppointmentStartingSoonReminderClaim(id: number): Promise<void> {
    await db.update(appointments).set({ startingSoonReminderSent: false }).where(eq(appointments.id, id));
  },

  // Same shape as getAppointmentsNeedingStartingSoonReminder, but keyed off
  // the independent startingSoonPushSent flag. Kept as a parallel method so
  // an SMTP failure (which leaves startingSoonReminderSent flipped) doesn't
  // prevent a follow-up push, and vice versa.
  async getAppointmentsNeedingStartingSoonPush(): Promise<any[]> {
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const candidateDates = [fmt(today), fmt(tomorrow)];

    const rows = await db
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.startingSoonPushSent, false),
          or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed")),
        ),
      );
    return rows.filter((r) => candidateDates.includes(r.appointmentDate));
  },

  // Atomic claim mirroring claimAppointmentForStartingSoonReminder, but for
  // the push channel. Flip startingSoonPushSent to true ONLY if it's still
  // false AND the appointment is still Pending/Confirmed. Independent of
  // the email claim so the two channels never block each other.
  async claimAppointmentForStartingSoonPush(id: number): Promise<boolean> {
    const updated = await db
      .update(appointments)
      .set({ startingSoonPushSent: true })
      .where(
        and(
          eq(appointments.id, id),
          eq(appointments.startingSoonPushSent, false),
          or(eq(appointments.status, "Pending"), eq(appointments.status, "Confirmed")),
        ),
      )
      .returning({ id: appointments.id });
    return updated.length > 0;
  },

  async releaseAppointmentStartingSoonPushClaim(id: number): Promise<void> {
    await db.update(appointments).set({ startingSoonPushSent: false }).where(eq(appointments.id, id));
  },

  // Upsert a push token for a user. Tokens are device-scoped and unique, so
  // if the same physical device re-registers (token rotation, re-login on
  // the same device, or the same device handed to a different user) we
  // re-bind it to the most recent userId rather than creating duplicates —
  // otherwise stale ownership would cause notifications to be delivered to
  // the wrong account on shared devices.
  async upsertUserPushToken(userId: string, token: string, platform?: string | null) {
    const now = new Date();
    const [row] = await db
      .insert(userPushTokens)
      .values({ userId, token, platform: platform ?? null })
      .onConflictDoUpdate({
        target: userPushTokens.token,
        set: { userId, platform: platform ?? null, updatedAt: now },
      })
      .returning();
    return row;
  },

  // Unscoped token delete. Used by the push send path when Expo reports
  // DeviceNotRegistered — at that point we KNOW the token is dead and the
  // owner is irrelevant. Never use this in a request-handler path that's
  // driven by user input; use deleteUserPushTokenForUser instead so that
  // one user can't revoke another user's notifications.
  async deleteUserPushToken(token: string): Promise<void> {
    if (!token) return;
    await db.delete(userPushTokens).where(eq(userPushTokens.token, token));
  },

  // Owner-scoped token delete used by the logout / opt-out endpoint. The
  // WHERE clause requires both userId AND token to match, so an attacker
  // who somehow learned another user's Expo token can't revoke it via the
  // public route. Returns true if a row was deleted (lets the route log
  // attempts that targeted a token the caller doesn't own).
  async deleteUserPushTokenForUser(userId: string, token: string): Promise<boolean> {
    if (!userId || !token) return false;
    const deleted = await db
      .delete(userPushTokens)
      .where(and(eq(userPushTokens.userId, userId), eq(userPushTokens.token, token)))
      .returning({ id: userPushTokens.id });
    return deleted.length > 0;
  },

  async getUserPushTokens(userId: string): Promise<string[]> {
    if (!userId) return [];
    const rows = await db
      .select({ token: userPushTokens.token })
      .from(userPushTokens)
      .where(eq(userPushTokens.userId, userId));
    return rows.map((r) => r.token).filter((t): t is string => !!t);
  },

  async getUserIdsWithPushTokens(): Promise<Set<string>> {
    const rows = await db
      .select({ userId: userPushTokens.userId })
      .from(userPushTokens)
      .where(isNotNull(userPushTokens.userId));
    return new Set(rows.map((r) => r.userId).filter((id): id is string => !!id));
  },

  async getOrCreateWallet(userId: string, tx?: DbOrTx) {
    const qb = tx ?? db;
    let [wallet] = await qb.select().from(wallets).where(eq(wallets.userId, userId));
    if (!wallet) {
      [wallet] = await qb.insert(wallets).values({ userId, balance: 0 }).returning();
    }
    return wallet;
  },

  async getWalletTransactionByPaymentId(razorpayPaymentId: string) {
    if (!razorpayPaymentId) return undefined;
    const [tx] = await db.select().from(walletTransactions).where(eq(walletTransactions.razorpayPaymentId, razorpayPaymentId)).limit(1);
    return tx;
  },

  async addToWallet(userId: string, amount: number, description: string, opts: { razorpayOrderId?: string; razorpayPaymentId?: string } = {}, tx?: DbOrTx) {
    const qb = tx ?? db;
    await this.getOrCreateWallet(userId, tx);
    await qb.update(wallets).set({
      balance: sql`${wallets.balance} + ${amount}`,
      updatedAt: new Date(),
    }).where(eq(wallets.userId, userId));
    // Read new balance within the same transaction so callers can snapshot it
    // for the outbox event payload without an extra round-trip.
    const [{ newBal }] = await qb.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
    const [walletTx] = await qb.insert(walletTransactions).values({
      userId, type: "topup", amount, description,
      razorpayOrderId: opts.razorpayOrderId ?? null,
      razorpayPaymentId: opts.razorpayPaymentId ?? null,
      status: "completed",
    }).returning();
    return { ...walletTx, newBalance: newBal ?? 0 };
  },

  async deductFromWallet(userId: string, amount: number, description: string, appointmentId?: number, tx?: DbOrTx) {
    const qb = tx ?? db;
    const wallet = await this.getOrCreateWallet(userId, tx);
    if (wallet.balance < amount) throw new Error("Insufficient wallet balance");
    await qb.update(wallets).set({
      balance: sql`${wallets.balance} - ${amount}`,
      updatedAt: new Date(),
    }).where(eq(wallets.userId, userId));
    const [{ newBal }] = await qb.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
    const [walletTx] = await qb.insert(walletTransactions).values({
      userId, type: "payment", amount, description,
      appointmentId: appointmentId ?? null,
      status: "completed",
    }).returning();
    return { ...walletTx, newBalance: newBal ?? 0 };
  },

  async refundToWallet(userId: string, amount: number, description: string, appointmentId?: number, tx?: DbOrTx) {
    const qb = tx ?? db;
    await this.getOrCreateWallet(userId, tx);
    await qb.update(wallets).set({
      balance: sql`${wallets.balance} + ${amount}`,
      updatedAt: new Date(),
    }).where(eq(wallets.userId, userId));
    const [{ newBal }] = await qb.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, userId));
    const [walletTx] = await qb.insert(walletTransactions).values({
      userId, type: "refund", amount, description,
      appointmentId: appointmentId ?? null,
      status: "completed",
    }).returning();
    return { ...walletTx, newBalance: newBal ?? 0 };
  },

  async getTransactions(userId: string) {
    return db.select().from(walletTransactions).where(eq(walletTransactions.userId, userId)).orderBy(desc(walletTransactions.createdAt));
  },

  async getAllTransactions(opts?: { limit?: number; offset?: number }) {
    const q = db
      .select({
        id: walletTransactions.id,
        userId: walletTransactions.userId,
        type: walletTransactions.type,
        amount: walletTransactions.amount,
        description: walletTransactions.description,
        appointmentId: walletTransactions.appointmentId,
        razorpayOrderId: walletTransactions.razorpayOrderId,
        razorpayPaymentId: walletTransactions.razorpayPaymentId,
        status: walletTransactions.status,
        createdAt: walletTransactions.createdAt,
        userName: users.fullName,
        userEmail: users.email,
      })
      .from(walletTransactions)
      .leftJoin(users, eq(walletTransactions.userId, users.id))
      .orderBy(desc(walletTransactions.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },

  async createInvoice(data: { userId: string; appointmentId?: number; amount: number; discount?: number; finalAmount: number; couponCode?: string; paymentMethod: string }, tx?: DbOrTx) {
    const qb = tx ?? db;
    const invoiceNumber = "INV-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 5).toUpperCase();
    const [inv] = await qb.insert(invoices).values({
      userId: data.userId,
      appointmentId: data.appointmentId ?? null,
      invoiceNumber,
      amount: data.amount,
      discount: data.discount ?? 0,
      finalAmount: data.finalAmount,
      couponCode: data.couponCode ?? null,
      paymentMethod: data.paymentMethod,
      status: "paid",
    }).returning();
    return inv;
  },

  async getInvoicesByUser(userId: string) {
    return db.select().from(invoices).where(eq(invoices.userId, userId)).orderBy(desc(invoices.createdAt));
  },

  async getInvoiceById(id: number) {
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
    return inv;
  },

  // Returns the invoice plus everything needed to render a full PDF: the
  // payer (user), the booked appointment, and whichever of doctor /
  // doctor-service / doctor-package / service-subcategory it points at.
  // Returns undefined if the invoice does not exist.
  async getInvoiceWithDetails(id: number) {
    const [row] = await db
      .select({
        // invoice
        id: invoices.id,
        userId: invoices.userId,
        appointmentId: invoices.appointmentId,
        invoiceNumber: invoices.invoiceNumber,
        amount: invoices.amount,
        discount: invoices.discount,
        finalAmount: invoices.finalAmount,
        couponCode: invoices.couponCode,
        paymentMethod: invoices.paymentMethod,
        status: invoices.status,
        createdAt: invoices.createdAt,
        // user
        userFullName: users.fullName,
        userEmail: users.email,
        userPhone: users.phone,
        // appointment
        appointmentDate: appointments.appointmentDate,
        appointmentTime: appointments.appointmentTime,
        appointmentMode: appointments.mode,
        // expert
        doctorId: appointments.doctorId,
        doctorName: doctors.name,
        doctorDisplayCode: doctors.displayCode,
        doctorType: doctors.expertType,
        // service / package / subcategory
        serviceName: doctorServices.name,
        serviceFee: doctorServices.fee,
        packageName: doctorPackages.name,
        packageFee: doctorPackages.fee,
        subcategoryName: serviceSubcategories.name,
        subcategoryFee: serviceSubcategories.fee,
        subcategoryCategoryName: serviceCategories.name,
      })
      .from(invoices)
      .leftJoin(users, eq(invoices.userId, users.id))
      .leftJoin(appointments, eq(invoices.appointmentId, appointments.id))
      .leftJoin(doctors, eq(appointments.doctorId, doctors.id))
      .leftJoin(doctorServices, eq(appointments.serviceId, doctorServices.id))
      .leftJoin(doctorPackages, eq(appointments.packageId, doctorPackages.id))
      .leftJoin(serviceSubcategories, eq(appointments.subcategoryId, serviceSubcategories.id))
      .leftJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id))
      .where(eq(invoices.id, id))
      .limit(1);
    return row;
  },

  async getAllInvoices(opts?: { limit?: number; offset?: number }) {
    const q = db
      .select({
        id: invoices.id,
        userId: invoices.userId,
        appointmentId: invoices.appointmentId,
        invoiceNumber: invoices.invoiceNumber,
        amount: invoices.amount,
        discount: invoices.discount,
        finalAmount: invoices.finalAmount,
        couponCode: invoices.couponCode,
        paymentMethod: invoices.paymentMethod,
        status: invoices.status,
        createdAt: invoices.createdAt,
        userName: users.fullName,
        userEmail: users.email,
      })
      .from(invoices)
      .leftJoin(users, eq(invoices.userId, users.id))
      .orderBy(desc(invoices.createdAt));
    return opts?.limit != null ? q.limit(opts.limit).offset(opts.offset ?? 0) : q;
  },

  async createCoupon(data: {
    code: string;
    discountPercent: number;
    maxUses?: number | null;
    maxDiscountAmount?: number | null;
    expiryDate?: string | null;
  }) {
    const [c] = await db.insert(coupons).values({
      code: data.code.toUpperCase(),
      discountPercent: data.discountPercent,
      maxUses: data.maxUses ?? 100,
      // Stored in PAISE; admin UI captures rupees and multiplies by 100.
      maxDiscountAmount: data.maxDiscountAmount ?? null,
      expiryDate: data.expiryDate ? new Date(data.expiryDate) : null,
      isActive: true,
    }).returning();
    return c;
  },

  async getAllCoupons() {
    return db.select().from(coupons).orderBy(desc(coupons.createdAt));
  },

  async getCouponByCode(code: string) {
    const [c] = await db.select().from(coupons).where(eq(coupons.code, code.toUpperCase()));
    return c;
  },

  async updateCoupon(id: number, data: any) {
    const clean: any = { ...data };
    delete clean.id;
    delete clean.createdAt;
    if (clean.expiryDate) clean.expiryDate = new Date(clean.expiryDate);
    const [c] = await db.update(coupons).set(clean).where(eq(coupons.id, id)).returning();
    return c;
  },

  async deleteCoupon(id: number) {
    await db.delete(coupons).where(eq(coupons.id, id));
  },

  async incrementCouponUse(id: number, tx?: DbOrTx) {
    const qb = tx ?? db;
    await qb.update(coupons).set({ usedCount: sql`${coupons.usedCount} + 1` }).where(eq(coupons.id, id));
  },

  // True iff the user has already redeemed this coupon at least once. Used to
  // enforce the "each user can use each coupon only once" rule on both the
  // validate endpoint (cheap pre-check) and the booking/wallet apply paths
  // (authoritative, race-safe via the unique index on the redemptions table).
  async hasUserRedeemedCoupon(userId: string, couponId: number): Promise<boolean> {
    const [row] = await db
      .select({ id: couponRedemptions.id })
      .from(couponRedemptions)
      .where(and(eq(couponRedemptions.userId, userId), eq(couponRedemptions.couponId, couponId)))
      .limit(1);
    return !!row;
  },

  // Atomically reserves a coupon for a user via INSERT ... ON CONFLICT DO
  // NOTHING. Returns true iff a new row was actually inserted (i.e. the user
  // had not redeemed this coupon before). Returns false if a redemption row
  // already exists. This is the race-safe alternative to a pre-check + later
  // insert: even with two concurrent requests, exactly one wins.
  // The invoiceId stays null until the booking is finalized via
  // attachInvoiceToCouponRedemption — that lets failure paths cleanly release
  // an unused reservation through releaseCouponReservation.
  async reserveCouponRedemption(userId: string, couponId: number): Promise<boolean> {
    const inserted = await db
      .insert(couponRedemptions)
      .values({ userId, couponId, invoiceId: null })
      .onConflictDoNothing({
        target: [couponRedemptions.userId, couponRedemptions.couponId],
      })
      .returning({ id: couponRedemptions.id });
    return inserted.length > 0;
  },

  // Releases a reservation that was made via reserveCouponRedemption but
  // never finalized (payment failed, validation failed downstream, etc.).
  // Deletes only rows with invoiceId IS NULL so we never remove a redemption
  // that is already attached to a paid invoice.
  async releaseCouponReservation(userId: string, couponId: number) {
    await db
      .delete(couponRedemptions)
      .where(
        and(
          eq(couponRedemptions.userId, userId),
          eq(couponRedemptions.couponId, couponId),
          isNull(couponRedemptions.invoiceId),
        ),
      );
  },

  // Attaches the resulting invoice to a previously reserved redemption,
  // marking the redemption as finalized (no longer eligible for release).
  async attachInvoiceToCouponRedemption(userId: string, couponId: number, invoiceId: number, tx?: DbOrTx) {
    const qb = tx ?? db;
    await qb
      .update(couponRedemptions)
      .set({ invoiceId })
      .where(
        and(
          eq(couponRedemptions.userId, userId),
          eq(couponRedemptions.couponId, couponId),
        ),
      );
  },

  async getMedicalRecords(userId: string) {
    return db.select({ id: medicalRecords.id, userId: medicalRecords.userId, title: medicalRecords.title, fileType: medicalRecords.fileType, createdAt: medicalRecords.createdAt }).from(medicalRecords).where(eq(medicalRecords.userId, userId)).orderBy(desc(medicalRecords.createdAt));
  },

  async getMedicalRecordById(id: number) {
    const [rec] = await db.select().from(medicalRecords).where(eq(medicalRecords.id, id));
    return rec;
  },

  async createMedicalRecord(data: { userId: string; title: string; fileType: string; fileUrl: string }) {
    const [rec] = await db.insert(medicalRecords).values(data).returning();
    return rec;
  },

  async updateMedicalRecord(id: number, userId: string, title: string) {
    const [rec] = await db.update(medicalRecords).set({ title }).where(eq(medicalRecords.id, id)).returning();
    return rec;
  },

  async deleteMedicalRecord(id: number) {
    await db.delete(medicalRecords).where(eq(medicalRecords.id, id));
  },

  async getEmergencyContact(userId: string) {
    const [ec] = await db.select().from(emergencyContacts).where(eq(emergencyContacts.userId, userId));
    return ec;
  },

  async upsertEmergencyContact(userId: string, data: { name: string; phone: string; relation: string }) {
    const existing = await this.getEmergencyContact(userId);
    if (existing) {
      const [ec] = await db.update(emergencyContacts).set({ ...data, updatedAt: new Date() }).where(eq(emergencyContacts.userId, userId)).returning();
      return ec;
    }
    const [ec] = await db.insert(emergencyContacts).values({ userId, ...data }).returning();
    return ec;
  },

  async getPatientNotes(userId: string) {
    return db.select().from(patientNotes).where(eq(patientNotes.userId, userId)).orderBy(desc(patientNotes.createdAt));
  },

  async createPatientNote(userId: string, content: string, type: string = "patient") {
    const [note] = await db.insert(patientNotes).values({ userId, content, type }).returning();
    return note;
  },

  async updatePatientNote(id: number, content: string) {
    const [note] = await db.update(patientNotes).set({ content, updatedAt: new Date() }).where(eq(patientNotes.id, id)).returning();
    return note;
  },

  async deletePatientNote(id: number) {
    await db.delete(patientNotes).where(eq(patientNotes.id, id));
  },

  async searchExperts(opts: {
    q?: string; expertType?: string; city?: string; language?: string;
    feeMin?: number; feeMax?: number; rating?: number; mode?: string;
    experience?: number; speciality?: string; pinCode?: string; date?: string;
    qualification?: string;
  }) {
    // Push as many filters as possible to the DB to avoid fetching unneeded rows.
    const dbConditions: any[] = [eq(doctors.status, "active")];
    if (opts.expertType) dbConditions.push(eq(doctors.expertType, opts.expertType));
    if (opts.feeMin !== undefined) dbConditions.push(gte(doctors.consultationFee, opts.feeMin));
    if (opts.feeMax !== undefined) dbConditions.push(lte(doctors.consultationFee, opts.feeMax));
    if (opts.experience !== undefined) dbConditions.push(gte(doctors.experienceYears, opts.experience));
    if (opts.city) dbConditions.push(ilike(doctors.city, `%${opts.city}%`));
    if (opts.pinCode) dbConditions.push(ilike(doctors.pincode, `%${opts.pinCode}%`));
    let all = await db.select().from(doctors).where(and(...dbConditions));
    const { q, language, feeMin, feeMax, rating, mode, experience, speciality, date, qualification } = opts;
    if (q) {
      const lq = q.toLowerCase();
      all = all.filter(d =>
        d.name.toLowerCase().includes(lq) ||
        d.expertType.toLowerCase().includes(lq) ||
        (d.city && d.city.toLowerCase().includes(lq)) ||
        (Array.isArray(d.specialties) && (d.specialties as string[]).some(s => s.toLowerCase().includes(lq))) ||
        (Array.isArray(d.skills) && (d.skills as string[]).some(s => s.toLowerCase().includes(lq)))
      );
    }
    if (language) all = all.filter(d => Array.isArray(d.languages) && (d.languages as string[]).some(l => l.toLowerCase().includes(language.toLowerCase())));
    if (speciality) all = all.filter(d => Array.isArray(d.specialties) && (d.specialties as string[]).some(s => s.toLowerCase().includes(speciality.toLowerCase())));
    if (qualification) {
      const lq = qualification.toLowerCase();
      all = all.filter(d => {
        const stored = (Array.isArray((d as any).qualifications) ? (d as any).qualifications : []) as string[];
        const effective = stored.length > 0 ? stored : defaultQualificationsForExpertType(d.expertType);
        return effective.some(qq => qq.toLowerCase().includes(lq));
      });
    }
    if (feeMin !== undefined) all = all.filter(d => (d.consultationFee ?? 0) >= feeMin);
    if (feeMax !== undefined) all = all.filter(d => (d.consultationFee ?? 0) <= feeMax);
    if (rating !== undefined) all = all.filter(d => parseFloat(String(d.rating ?? 0)) >= rating);
    if (mode) {
      const onlineModes = ["Video Call", "Audio Call", "Chat"];
      const offlineModes = ["In Clinic", "At Home"];
      all = all.filter(d => {
        const modes = (d.consultationModes as string[] | null) ?? [];
        if (!Array.isArray(modes) || modes.length === 0) return true;
        if (mode === "online" || mode === "Online") return modes.some(m => onlineModes.includes(m));
        if (mode === "offline" || mode === "Offline") return modes.some(m => offlineModes.includes(m));
        if (mode === "both" || mode === "Both") return modes.some(m => onlineModes.includes(m)) && modes.some(m => offlineModes.includes(m));
        return modes.includes(mode);
      });
    }
    if (experience !== undefined) all = all.filter(d => (d.experienceYears ?? 0) >= experience);
    if (date) {
      const dayName = new Date(date).toLocaleDateString("en-US", { weekday: "long" });
      all = all.filter(d => {
        const av = d.availability as any;
        if (!av || typeof av !== "object") return true;
        if (Object.keys(av).length === 0) return true;
        return !!av[dayName] || !!av[dayName.toLowerCase()];
      });
    }
    return all;
  },

  async searchServices(opts: { q?: string; category?: string; mode?: string; feeMin?: number; feeMax?: number }) {
    const rows = await db.select({
      service: doctorServices,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, rating: doctors.rating, photoUrl: doctors.photoUrl },
    }).from(doctorServices).innerJoin(doctors, eq(doctorServices.doctorId, doctors.id))
      .where(and(eq(doctorServices.isActive, true), eq(doctors.status, "active")));

    let results = rows;
    const { q, category, mode, feeMin, feeMax } = opts;
    if (q) {
      const lq = q.toLowerCase();
      results = results.filter(r =>
        r.service.name.toLowerCase().includes(lq) ||
        (r.service.description && r.service.description.toLowerCase().includes(lq)) ||
        r.doctor.name.toLowerCase().includes(lq) ||
        (r.service.category && r.service.category.toLowerCase().includes(lq))
      );
    }
    if (category) results = results.filter(r => r.service.category && r.service.category.toLowerCase() === category.toLowerCase());
    if (mode) {
      const onlineModes = ["Video Call", "Audio Call", "Chat"];
      const offlineModes = ["In Clinic", "At Home"];
      const lm = mode.toLowerCase();
      results = results.filter(r => {
        const cm = r.service.consultationMode ?? "";
        if (lm === "online") return onlineModes.some(m => cm.includes(m));
        if (lm === "offline") return offlineModes.some(m => cm.includes(m));
        if (lm === "both") return onlineModes.some(m => cm.includes(m)) && offlineModes.some(m => cm.includes(m));
        return true;
      });
    }
    if (feeMin !== undefined) results = results.filter(r => r.service.fee >= feeMin);
    if (feeMax !== undefined) results = results.filter(r => r.service.fee <= feeMax);
    return results;
  },

  async searchPackages(opts: { q?: string; feeMin?: number; feeMax?: number }) {
    const rows = await db.select({
      pkg: doctorPackages,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, rating: doctors.rating, photoUrl: doctors.photoUrl },
    }).from(doctorPackages).innerJoin(doctors, eq(doctorPackages.doctorId, doctors.id))
      .where(and(eq(doctorPackages.isActive, true), eq(doctors.status, "active")));

    let results = rows;
    const { q, feeMin, feeMax } = opts;
    if (q) {
      const lq = q.toLowerCase();
      results = results.filter(r =>
        r.pkg.name.toLowerCase().includes(lq) ||
        (r.pkg.description && r.pkg.description.toLowerCase().includes(lq)) ||
        r.doctor.name.toLowerCase().includes(lq)
      );
    }
    if (feeMin !== undefined) results = results.filter(r => r.pkg.fee >= feeMin);
    if (feeMax !== undefined) results = results.filter(r => r.pkg.fee <= feeMax);
    return results;
  },

  async getService(id: number) {
    const rows = await db.select({
      service: doctorServices,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, area: doctors.area, rating: doctors.rating, photoUrl: doctors.photoUrl, consultationFee: doctors.consultationFee },
    }).from(doctorServices).innerJoin(doctors, eq(doctorServices.doctorId, doctors.id)).where(eq(doctorServices.id, id));
    return rows[0] || null;
  },

  async getPackage(id: number) {
    const rows = await db.select({
      pkg: doctorPackages,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType, city: doctors.city, area: doctors.area, rating: doctors.rating, photoUrl: doctors.photoUrl, consultationFee: doctors.consultationFee },
    }).from(doctorPackages).innerJoin(doctors, eq(doctorPackages.doctorId, doctors.id)).where(eq(doctorPackages.id, id));
    return rows[0] || null;
  },

  async getDoctorServices(doctorId: number) {
    return db.select().from(doctorServices).where(and(eq(doctorServices.doctorId, doctorId), eq(doctorServices.isActive, true)));
  },

  async getDoctorPackages(doctorId: number) {
    return db.select().from(doctorPackages).where(and(eq(doctorPackages.doctorId, doctorId), eq(doctorPackages.isActive, true)));
  },

  async getServiceById(id: number) {
    const [row] = await db.select().from(doctorServices).where(eq(doctorServices.id, id));
    return row;
  },

  async getPackageById(id: number) {
    const [row] = await db.select().from(doctorPackages).where(eq(doctorPackages.id, id));
    return row;
  },

  async getAllServices() {
    const rows = await db.select({
      service: doctorServices,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType },
    }).from(doctorServices).leftJoin(doctors, eq(doctorServices.doctorId, doctors.id)).orderBy(desc(doctorServices.createdAt));
    return rows.map(r => ({ ...r.service, doctor: r.doctor }));
  },

  async createService(data: any) {
    const [row] = await db.insert(doctorServices).values(data).returning();
    return row;
  },

  async updateService(id: number, data: any) {
    const [row] = await db.update(doctorServices).set(data).where(eq(doctorServices.id, id)).returning();
    return row;
  },

  async deleteService(id: number): Promise<void> {
    await db.delete(doctorServices).where(eq(doctorServices.id, id));
  },

  async getAllPackages() {
    const rows = await db.select({
      pkg: doctorPackages,
      doctor: { id: doctors.id, name: doctors.name, displayCode: doctors.displayCode, expertType: doctors.expertType },
    }).from(doctorPackages).leftJoin(doctors, eq(doctorPackages.doctorId, doctors.id)).orderBy(desc(doctorPackages.createdAt));
    return rows.map(r => ({ ...r.pkg, doctor: r.doctor }));
  },

  async createPackage(data: any) {
    const [row] = await db.insert(doctorPackages).values(data).returning();
    return row;
  },

  async updatePackage(id: number, data: any) {
    const [row] = await db.update(doctorPackages).set(data).where(eq(doctorPackages.id, id)).returning();
    return row;
  },

  async deletePackage(id: number): Promise<void> {
    await db.delete(doctorPackages).where(eq(doctorPackages.id, id));
  },

  // Clears expired password reset tokens from both `users` and `doctors`.
  // Tokens past their expiry can no longer be redeemed (the redeem path
  // double-checks expiry in the WHERE clause), but the rows linger forever
  // otherwise. This is run periodically from the email cron to keep the
  // table tidy and to remove stale hashed tokens at rest.
  //
  // Each table is swept independently inside its own try/catch so a failure
  // sweeping doctors (e.g. the `password_reset_*` columns are missing on a
  // particular environment) doesn't prevent the users sweep, and vice versa.
  //
  // Returns the total number of rows whose token+expiry were cleared so the
  // caller can log it for observability.
  async cleanupExpiredPasswordResetTokens(): Promise<number> {
    const now = new Date();
    let total = 0;

    try {
      const clearedUsers = await db
        .update(users)
        .set({ passwordResetToken: null, passwordResetExpiry: null })
        .where(
          and(
            isNotNull(users.passwordResetExpiry),
            lt(users.passwordResetExpiry, now),
          ),
        )
        .returning({ id: users.id });
      total += clearedUsers.length;
    } catch (err: any) {
      console.error(
        "[storage] cleanupExpiredPasswordResetTokens(users) failed:",
        err?.message || err,
      );
    }

    try {
      const clearedDoctors = await db
        .update(doctors)
        .set({ passwordResetToken: null, passwordResetExpiry: null })
        .where(
          and(
            isNotNull(doctors.passwordResetExpiry),
            lt(doctors.passwordResetExpiry, now),
          ),
        )
        .returning({ id: doctors.id });
      total += clearedDoctors.length;
    } catch (err: any) {
      console.error(
        "[storage] cleanupExpiredPasswordResetTokens(doctors) failed:",
        err?.message || err,
      );
    }

    try {
      const clearedAdmins = await db
        .update(adminUsers)
        .set({ passwordResetToken: null, passwordResetExpiry: null })
        .where(
          and(
            isNotNull(adminUsers.passwordResetExpiry),
            lt(adminUsers.passwordResetExpiry, now),
          ),
        )
        .returning({ id: adminUsers.id });
      total += clearedAdmins.length;
    } catch (err: any) {
      console.error(
        "[storage] cleanupExpiredPasswordResetTokens(admins) failed:",
        err?.message || err,
      );
    }

    return total;
  },

  // ===== Service Categories & Subcategories =====

  async seedServiceCatalogueIfEmpty(): Promise<void> {
    const [{ count: catCount }] = await db.select({ count: count() }).from(serviceCategories);
    if (Number(catCount) > 0) return;

    const seedData = [
      {
        name: "Counselling",
        description: "One-to-one talk-therapy sessions for everyday emotional challenges.",
        icon: "chatbubbles-outline",
        sortOrder: 1,
        subs: [
          { name: "Individual Counselling", fee: 1200, durationMins: 60, description: "Personal sessions to manage stress, low mood and life transitions." },
          { name: "Relationship Counselling", fee: 1800, durationMins: 75, description: "Improve communication and resolve conflicts with your partner." },
          { name: "Family Counselling", fee: 2000, durationMins: 75, description: "Support for parents, siblings and family systems." },
          { name: "Adolescent Counselling", fee: 1500, durationMins: 60, description: "Safe space for teenagers to work through identity, school and peer issues." },
          { name: "Grief & Loss Counselling", fee: 1500, durationMins: 60, description: "Compassionate support for bereavement and significant loss." },
          { name: "Trauma Support", fee: 1800, durationMins: 60, description: "Gentle, paced support for distressing past experiences." },
        ],
      },
      {
        name: "Therapy",
        description: "Structured, evidence-based therapy with trained mental health professionals.",
        icon: "medkit-outline",
        sortOrder: 2,
        subs: [
          { name: "Cognitive Behavioural Therapy (CBT)", fee: 1800, durationMins: 60, description: "Evidence-based therapy targeting thought patterns and behaviour." },
          { name: "Trauma-Focused Therapy (EMDR)", fee: 3000, durationMins: 75, description: "Specialised EMDR sessions for processing traumatic memories." },
          { name: "Couples Therapy", fee: 2500, durationMins: 75, description: "Therapy for partners working through relationship difficulties." },
          { name: "Anxiety & Depression Therapy", fee: 1800, durationMins: 60, description: "Targeted support for anxiety, depression and mood disorders." },
        ],
      },
      {
        name: "Coaching",
        description: "Goal-oriented sessions to build habits, mindset and personal growth.",
        icon: "trending-up-outline",
        sortOrder: 3,
        subs: [
          { name: "Life Coaching", fee: 1500, durationMins: 60, description: "Clarify your values and direction with a certified life coach." },
          { name: "Career Coaching", fee: 1800, durationMins: 60, description: "Career planning, interview prep and workplace growth." },
          { name: "Mindset & Habit Coaching", fee: 1500, durationMins: 60, description: "Build empowering daily habits and overcome limiting beliefs." },
        ],
      },
      {
        name: "Consultation",
        description: "Expert-led consultations for diagnosis, second opinions and treatment planning.",
        icon: "clipboard-outline",
        sortOrder: 4,
        subs: [
          { name: "Initial Psychiatric Consultation", fee: 2000, durationMins: 60, description: "First mental health evaluation with a psychiatrist." },
          { name: "Medication Review", fee: 1200, durationMins: 30, description: "Review and adjustment of psychiatric medications." },
          { name: "Neurological Consultation", fee: 3000, durationMins: 45, description: "Expert consultation for headaches, sleep, memory and more." },
          { name: "Second Opinion Consultation", fee: 2500, durationMins: 45, description: "Independent expert opinion on an existing treatment plan." },
        ],
      },
      {
        name: "Assessment",
        description: "Standardised tests and clinical assessments to understand mental health.",
        icon: "analytics-outline",
        sortOrder: 5,
        subs: [
          { name: "Psychological Assessment", fee: 3000, durationMins: 90, description: "Comprehensive psychological evaluation with standardised tests." },
          { name: "Cognitive Health Assessment", fee: 4000, durationMins: 90, description: "Detailed assessment of memory, attention and executive function." },
          { name: "ADHD Evaluation", fee: 3500, durationMins: 90, description: "Specialised assessment for attention and hyperactivity concerns." },
        ],
      },
      {
        name: "Wellness",
        description: "Holistic wellness sessions that complement clinical care.",
        icon: "leaf-outline",
        sortOrder: 6,
        subs: [
          { name: "Mindfulness & Meditation", fee: 800, durationMins: 45, description: "Guided practices for calming the mind and reducing stress." },
          { name: "Sleep Wellness Session", fee: 1200, durationMins: 60, description: "Build healthier sleep routines and address insomnia." },
          { name: "Stress Management Workshop", fee: 1000, durationMins: 60, description: "Practical strategies to manage workplace and life stress." },
        ],
      },
    ];

    for (const cat of seedData) {
      const [created] = await db.insert(serviceCategories).values({
        name: cat.name,
        description: cat.description,
        icon: cat.icon,
        sortOrder: cat.sortOrder,
        isActive: true,
      }).returning();

      let order = 1;
      for (const sub of cat.subs) {
        await db.insert(serviceSubcategories).values({
          categoryId: created.id,
          name: sub.name,
          description: sub.description,
          fee: sub.fee,
          durationMins: sub.durationMins,
          sortOrder: order++,
          isActive: true,
        });
      }
    }
  },

  async getServiceCategories(includeInactive = false): Promise<any[]> {
    const rows = includeInactive
      ? await db.select().from(serviceCategories).orderBy(serviceCategories.sortOrder, serviceCategories.id)
      : await db.select().from(serviceCategories).where(eq(serviceCategories.isActive, true)).orderBy(serviceCategories.sortOrder, serviceCategories.id);
    return rows;
  },

  async getServiceCategoryById(id: number): Promise<any | undefined> {
    const [row] = await db.select().from(serviceCategories).where(eq(serviceCategories.id, id));
    return row;
  },

  async createServiceCategory(data: any): Promise<any> {
    const [row] = await db.insert(serviceCategories).values(data).returning();
    return row;
  },

  async updateServiceCategory(id: number, data: any): Promise<any | null> {
    const [row] = await db.update(serviceCategories).set(data).where(eq(serviceCategories.id, id)).returning();
    return row || null;
  },

  async deleteServiceCategory(id: number): Promise<{ ok: boolean; reason?: string }> {
    const [{ count: subCount }] = await db.select({ count: count() }).from(serviceSubcategories).where(eq(serviceSubcategories.categoryId, id));
    if (Number(subCount) > 0) {
      return { ok: false, reason: "Category still has subcategories. Delete or move them first." };
    }
    await db.delete(serviceCategories).where(eq(serviceCategories.id, id));
    return { ok: true };
  },

  async getSubcategoriesForCategory(categoryId: number, includeInactive = false): Promise<any[]> {
    const where = includeInactive
      ? eq(serviceSubcategories.categoryId, categoryId)
      : and(eq(serviceSubcategories.categoryId, categoryId), eq(serviceSubcategories.isActive, true));
    return db.select().from(serviceSubcategories).where(where).orderBy(serviceSubcategories.sortOrder, serviceSubcategories.id);
  },

  async getServiceSubcategoryById(id: number): Promise<any | undefined> {
    const [row] = await db.select().from(serviceSubcategories).where(eq(serviceSubcategories.id, id));
    return row;
  },

  async getServiceSubcategoryWithCategory(id: number): Promise<any | undefined> {
    const [row] = await db
      .select({
        subcategory: serviceSubcategories,
        category: serviceCategories,
      })
      .from(serviceSubcategories)
      .innerJoin(serviceCategories, eq(serviceSubcategories.categoryId, serviceCategories.id))
      .where(eq(serviceSubcategories.id, id));
    return row;
  },

  async createServiceSubcategory(data: any): Promise<any> {
    const [row] = await db.insert(serviceSubcategories).values(data).returning();
    return row;
  },

  async updateServiceSubcategory(id: number, data: any): Promise<any | null> {
    const [row] = await db.update(serviceSubcategories).set(data).where(eq(serviceSubcategories.id, id)).returning();
    return row || null;
  },

  async deleteServiceSubcategory(id: number): Promise<{ ok: boolean; soft: boolean; reason?: string }> {
    const [{ count: usageCount }] = await db
      .select({ count: count() })
      .from(appointments)
      .where(eq(appointments.subcategoryId, id));
    if (Number(usageCount) > 0) {
      await db.update(serviceSubcategories).set({ isActive: false }).where(eq(serviceSubcategories.id, id));
      return { ok: true, soft: true, reason: "Subcategory has bookings — marked inactive instead of deleted." };
    }
    await db.delete(serviceSubcategories).where(eq(serviceSubcategories.id, id));
    return { ok: true, soft: false };
  },

  async getServiceCatalogueWithSubcategories(): Promise<any[]> {
    const cats = await db.select().from(serviceCategories).where(eq(serviceCategories.isActive, true)).orderBy(serviceCategories.sortOrder, serviceCategories.id);
    const subs = await db.select().from(serviceSubcategories).where(eq(serviceSubcategories.isActive, true)).orderBy(serviceSubcategories.sortOrder, serviceSubcategories.id);
    return cats.map(c => ({
      ...c,
      subcategories: subs.filter(s => s.categoryId === c.id),
    }));
  },

  async getExpertPrivatePatients(doctorId: number) {
    return db.select().from(expertPrivatePatients)
      .where(eq(expertPrivatePatients.doctorId, doctorId))
      .orderBy(desc(expertPrivatePatients.createdAt));
  },

  async getAllExpertPrivatePatients() {
    return db
      .select({
        id: expertPrivatePatients.id,
        doctorId: expertPrivatePatients.doctorId,
        linkedUserId: expertPrivatePatients.linkedUserId,
        name: expertPrivatePatients.name,
        phone: expertPrivatePatients.phone,
        email: expertPrivatePatients.email,
        age: expertPrivatePatients.age,
        gender: expertPrivatePatients.gender,
        notes: expertPrivatePatients.notes,
        createdAt: expertPrivatePatients.createdAt,
        registeredBy: expertPrivatePatients.registeredBy,
        doctorName: doctors.name,
      })
      .from(expertPrivatePatients)
      .leftJoin(doctors, eq(expertPrivatePatients.doctorId, doctors.id))
      .orderBy(desc(expertPrivatePatients.createdAt));
  },

  async getExpertPrivatePatientById(id: number, doctorId: number) {
    const [row] = await db.select().from(expertPrivatePatients)
      .where(and(eq(expertPrivatePatients.id, id), eq(expertPrivatePatients.doctorId, doctorId)));
    return row;
  },

  async createPatientReferral(patientUserId: string, doctorId: number, adminId?: number | null) {
    const [existing] = await db.select().from(patientReferrals)
      .where(and(
        eq(patientReferrals.patientUserId, patientUserId),
        eq(patientReferrals.doctorId, doctorId),
        eq(patientReferrals.status, "active")
      ));
    if (existing) throw new Error("This patient is already referred to that expert");
    const [row] = await db.insert(patientReferrals)
      .values({ patientUserId, doctorId, referredByAdminId: adminId ?? null, status: "active" })
      .returning();
    return row;
  },

  async revokePatientReferral(referralId: number) {
    const [row] = await db.update(patientReferrals)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(eq(patientReferrals.id, referralId))
      .returning();
    return row;
  },

  async getPatientReferrals(patientUserId: string) {
    return db.select({
      id: patientReferrals.id,
      doctorId: patientReferrals.doctorId,
      doctorName: doctors.name,
      status: patientReferrals.status,
      createdAt: patientReferrals.createdAt,
      revokedAt: patientReferrals.revokedAt,
    })
      .from(patientReferrals)
      .leftJoin(doctors, eq(patientReferrals.doctorId, doctors.id))
      .where(eq(patientReferrals.patientUserId, patientUserId))
      .orderBy(desc(patientReferrals.createdAt));
  },

  async getDoctorReferredPatients(doctorId: number) {
    return db.select({
      referralId: patientReferrals.id,
      patientUserId: patientReferrals.patientUserId,
      referredAt: patientReferrals.createdAt,
      patientName: users.fullName,
      patientEmail: users.email,
      patientPhone: users.phone,
      patientAge: users.age,
      patientCity: users.city,
    })
      .from(patientReferrals)
      .innerJoin(users, eq(patientReferrals.patientUserId, users.id))
      .where(and(
        eq(patientReferrals.doctorId, doctorId),
        eq(patientReferrals.status, "active")
      ))
      .orderBy(desc(patientReferrals.createdAt));
  },

  async getCorporateCompanies() {
    return db.select().from(corporateCompanies).orderBy(desc(corporateCompanies.createdAt));
  },

  async createCorporateCompany(data: { name: string; details?: string | null }) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let code = "";
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    const [row] = await db.insert(corporateCompanies).values({ name: data.name, details: data.details ?? null, uniqueCode: code }).returning();
    return row;
  },

  async deleteCorporateCompany(id: number) {
    await db.delete(corporateCompanies).where(eq(corporateCompanies.id, id));
  },

  async getCorporateCompanyById(id: number) {
    const [row] = await db.select().from(corporateCompanies).where(eq(corporateCompanies.id, id));
    return row ?? null;
  },

  async getCorporateCompanyByCode(code: string) {
    const [row] = await db.select().from(corporateCompanies).where(eq(corporateCompanies.uniqueCode, code.toUpperCase()));
    return row ?? null;
  },

  async createCorporateWellnessResult(data: {
    companyId: number;
    userId?: string | null;
    userName: string;
    userEmail?: string | null;
    overallPct: number;
    overallLabel: string;
    categoryResults: string;
  }) {
    const [row] = await db.insert(corporateWellnessResults).values({
      companyId: data.companyId,
      userId: data.userId ?? null,
      userName: data.userName,
      userEmail: data.userEmail ?? null,
      overallPct: data.overallPct,
      overallLabel: data.overallLabel,
      categoryResults: data.categoryResults,
    }).returning();
    return row;
  },

  async getCorporateWellnessResults(companyId: number) {
    return db.select().from(corporateWellnessResults)
      .where(eq(corporateWellnessResults.companyId, companyId))
      .orderBy(desc(corporateWellnessResults.createdAt));
  },

  async createExpertPrivatePatient(doctorId: number, data: {
    name: string; phone?: string; email?: string;
    age?: number; gender?: string; notes?: string;
    registeredBy?: string;
  }) {
    // linkedUserId is intentionally NOT set here — it is only established by the
    // fire-and-forget in routes.ts when the system creates a fresh user account for
    // this patient (expert-vouched path). Pre-existing user accounts are not
    // auto-linked because their email ownership has not been independently verified.
    const [row] = await db
      .insert(expertPrivatePatients)
      .values({ doctorId, ...data })
      .returning();
    return row;
  },

  async updateExpertPrivatePatient(id: number, doctorId: number, data: {
    name?: string; phone?: string | null; email?: string | null;
    age?: number | null; gender?: string | null; notes?: string | null;
    address?: string | null; chiefComplaint?: string | null;
    historyOfIllness?: string | null; treatmentPlan?: string | null;
    currentDiagnosis?: string | null; caseReportsUnlocked?: number | null;
    pastPsychiatricHistory?: string | null; medicalConditions?: string | null;
    allergies?: string | null; currentMedications?: string | null;
    familyHistory?: string | null; substanceUseHistory?: string | null;
    previousHospitalizations?: string | null; traumaHistory?: string | null;
    sleepPatterns?: string | null; appetiteChanges?: string | null;
    substanceAbuseHistory?: string | null; copingMechanisms?: string | null;
    supportSystem?: string | null; currentStressors?: string | null;
    treatmentGoals?: string | null; suicidalIdeation?: string | null;
    selfHarmHistory?: string | null;
    emergencyContactName?: string | null; emergencyContactPhone?: string | null;
    emergencyContactRelation?: string | null;
    city?: string | null; country?: string | null; pinCode?: string | null;
    maritalStatus?: string | null; occupation?: string | null;
    profilePhoto?: string | null; preferredLanguage?: string | null;
  }) {
    const [row] = await db.update(expertPrivatePatients)
      .set(data)
      .where(and(eq(expertPrivatePatients.id, id), eq(expertPrivatePatients.doctorId, doctorId)))
      .returning();
    return row;
  },

  async deleteExpertPrivatePatient(id: number, doctorId: number) {
    await db.delete(expertPrivatePatients)
      .where(and(eq(expertPrivatePatients.id, id), eq(expertPrivatePatients.doctorId, doctorId)));
  },

  async createPortalSsoToken(jti: string, userId: string | null, expiresAt: Date) {
    const [row] = await db.insert(portalSsoTokens).values({ jti, userId: userId ?? undefined, expiresAt }).returning();
    return row;
  },

  async consumePortalSsoToken(jti: string): Promise<"ok" | "not_found" | "already_used" | "expired"> {
    // Atomic single-use consume: the WHERE clause checks both used=false and
    // expiry in the same statement, so two concurrent requests can't both win.
    const [updated] = await db
      .update(portalSsoTokens)
      .set({ used: true })
      .where(
        and(
          eq(portalSsoTokens.jti, jti),
          eq(portalSsoTokens.used, false),
          gte(portalSsoTokens.expiresAt, new Date()),
        ),
      )
      .returning();
    if (updated) return "ok";
    // Row exists but was already used or expired — distinguish for diagnostics
    const [row] = await db.select().from(portalSsoTokens).where(eq(portalSsoTokens.jti, jti));
    if (!row) return "not_found";
    if (row.used) return "already_used";
    return "expired";
  },

  async cleanupExpiredPortalSsoTokens() {
    await db.delete(portalSsoTokens).where(lt(portalSsoTokens.expiresAt, new Date()));
  },

  // ── Portal Tools ────────────────────────────────────────────────────────

  async getAllPortalTools() {
    return db.select().from(portalTools).orderBy(desc(portalTools.createdAt));
  },

  async getActivePortalTools(role: "patient" | "expert") {
    const audienceFilter = role === "expert"
      ? or(eq(portalTools.audience, "experts"), eq(portalTools.audience, "both"))
      : or(eq(portalTools.audience, "patients"), eq(portalTools.audience, "both"));
    return db.select().from(portalTools)
      .where(and(eq(portalTools.isActive, true), audienceFilter!))
      .orderBy(portalTools.name);
  },

  async getPortalTool(id: number) {
    const [row] = await db.select().from(portalTools).where(eq(portalTools.id, id));
    return row ?? null;
  },

  async createPortalTool(data: {
    name: string;
    description: string;
    price: number;
    currency: string;
    audience: string;
    category: string | null;
    contentUrl?: string | null;
  }) {
    const [row] = await db.insert(portalTools).values(data).returning();
    return row;
  },

  async updatePortalTool(id: number, data: Partial<{
    name: string;
    description: string;
    price: number;
    currency: string;
    audience: string;
    category: string | null;
    isActive: boolean;
    contentUrl: string | null;
  }>) {
    const [row] = await db.update(portalTools).set(data).where(eq(portalTools.id, id)).returning();
    return row ?? null;
  },

  async deletePortalTool(id: number) {
    await db.delete(portalTools).where(eq(portalTools.id, id));
  },

  // ── Portal Tool Purchases ───────────────────────────────────────────────

  async getPortalToolPurchaseByIdempotencyKey(idempotencyKey: string) {
    const [row] = await db.select().from(portalToolPurchases)
      .where(eq(portalToolPurchases.idempotencyKey, idempotencyKey));
    return row ?? null;
  },

  async getPortalToolPurchases(userId: string) {
    return db.select({
      id: portalToolPurchases.id,
      toolId: portalToolPurchases.toolId,
      toolName: portalTools.name,
      toolDescription: portalTools.description,
      amountCharged: portalToolPurchases.amountCharged,
      currency: portalTools.currency,
      forPatientId: portalToolPurchases.forPatientId,
      contentUrl: portalTools.contentUrl,
      status: portalToolPurchases.status,
      createdAt: portalToolPurchases.createdAt,
    })
    .from(portalToolPurchases)
    .innerJoin(portalTools, eq(portalToolPurchases.toolId, portalTools.id))
    .where(eq(portalToolPurchases.buyerUserId, userId))
    .orderBy(desc(portalToolPurchases.createdAt));
  },

  async getAllPortalToolPurchases(opts?: { limit?: number; offset?: number }) {
    const rows = await db.select({
      id: portalToolPurchases.id,
      toolId: portalToolPurchases.toolId,
      toolName: portalTools.name,
      buyerUserId: portalToolPurchases.buyerUserId,
      forPatientId: portalToolPurchases.forPatientId,
      amountCharged: portalToolPurchases.amountCharged,
      currency: portalTools.currency,
      status: portalToolPurchases.status,
      createdAt: portalToolPurchases.createdAt,
    })
    .from(portalToolPurchases)
    .innerJoin(portalTools, eq(portalToolPurchases.toolId, portalTools.id))
    .orderBy(desc(portalToolPurchases.createdAt))
    .limit(opts?.limit ?? 200)
    .offset(opts?.offset ?? 0);
    return rows;
  },

  // Credit the buyer's wallet and mark the purchase as refunded — all in one transaction.
  // The status transition is guarded atomically: the UPDATE only matches rows where
  // status='completed', so a concurrent request that also reaches this point will
  // get 0 rows back and be rejected before any wallet credit occurs.
  // Throws if the purchase doesn't exist or has already been refunded.
  async refundPortalToolPurchase(purchaseId: number): Promise<{ newBalance: number; buyerUserId: string; toolName: string; amountRefunded: number }> {
    return db.transaction(async (tx) => {
      // Atomically claim the refund by transitioning status from 'completed' → 'refunded'.
      // RETURNING gives us the purchase data we need for the subsequent wallet writes.
      // If 0 rows come back the row is either missing or already refunded — we
      // distinguish those two cases with a secondary read only when we need to.
      const [claimed] = await tx.update(portalToolPurchases)
        .set({ status: "refunded" })
        .where(and(eq(portalToolPurchases.id, purchaseId), eq(portalToolPurchases.status, "completed")))
        .returning({
          id: portalToolPurchases.id,
          buyerUserId: portalToolPurchases.buyerUserId,
          amountCharged: portalToolPurchases.amountCharged,
          toolId: portalToolPurchases.toolId,
        });

      if (!claimed) {
        // Either not found or already refunded — check which.
        const [existing] = await tx.select({ status: portalToolPurchases.status })
          .from(portalToolPurchases).where(eq(portalToolPurchases.id, purchaseId));
        if (!existing) throw new Error("Purchase not found");
        throw new Error("Purchase has already been refunded");
      }

      // Resolve tool name for the transaction description
      const [tool] = await tx.select({ name: portalTools.name }).from(portalTools).where(eq(portalTools.id, claimed.toolId));
      const toolName = tool?.name ?? "Unknown Tool";

      // Ensure the wallet row exists before crediting
      await this.getOrCreateWallet(claimed.buyerUserId, tx);

      // Credit wallet
      await tx.update(wallets)
        .set({ balance: sql`${wallets.balance} + ${claimed.amountCharged}`, updatedAt: new Date() })
        .where(eq(wallets.userId, claimed.buyerUserId));

      const [{ newBal }] = await tx.select({ newBal: wallets.balance }).from(wallets).where(eq(wallets.userId, claimed.buyerUserId));

      // Wallet transaction record
      await tx.insert(walletTransactions).values({
        userId: claimed.buyerUserId,
        type: "refund",
        amount: claimed.amountCharged,
        description: `Refund: Portal: ${toolName}`,
        status: "completed",
      });

      return {
        newBalance: newBal ?? 0,
        buyerUserId: claimed.buyerUserId,
        toolName,
        amountRefunded: claimed.amountCharged,
      };
    });
  },

  // Atomic wallet deduction + purchase record + wallet transaction.
  // Throws "Insufficient wallet balance" if balance < price.
  // The three writes are wrapped in a single DB transaction so they
  // either all succeed or all roll back — no partial state is possible.
  async purchasePortalTool(opts: {
    buyerUserId: string;
    toolId: number;
    toolName: string;
    price: number;
    forPatientId: string | null;
    idempotencyKey: string;
  }): Promise<{ purchaseId: number; newBalance: number }> {
    const wallet = await this.getOrCreateWallet(opts.buyerUserId);
    if (wallet.balance < opts.price) throw new Error("Insufficient wallet balance");

    return db.transaction(async (tx) => {
      // 1. Deduct from wallet — the WHERE includes balance >= price so a concurrent
      // deduction that drains funds first will cause 0 rows to match. RETURNING
      // lets us detect that case: if no row comes back, balance was insufficient
      // (or a race beat us) and we abort the whole transaction.
      const [deductedWallet] = await tx.update(wallets)
        .set({ balance: sql`${wallets.balance} - ${opts.price}`, updatedAt: new Date() })
        .where(and(eq(wallets.userId, opts.buyerUserId), gte(wallets.balance, opts.price)))
        .returning({ balance: wallets.balance });

      if (!deductedWallet) {
        // Either balance fell below price between our pre-check and the UPDATE,
        // or the wallet doesn't exist. Both are treated as insufficient funds.
        throw new Error("Insufficient wallet balance");
      }

      // 2. Wallet transaction record
      await tx.insert(walletTransactions).values({
        userId: opts.buyerUserId,
        type: "payment",
        amount: opts.price,
        description: `Portal: ${opts.toolName}`,
        status: "completed",
      });

      // 3. Purchase record (idempotency_key unique constraint is the final guard)
      const [purchase] = await tx.insert(portalToolPurchases).values({
        toolId: opts.toolId,
        buyerUserId: opts.buyerUserId,
        forPatientId: opts.forPatientId,
        amountCharged: opts.price,
        idempotencyKey: opts.idempotencyKey,
      }).returning();

      return { purchaseId: purchase.id, newBalance: deductedWallet.balance };
    });
  },

  async getCaseReports(privatePatientId: number, doctorId: number) {
    return db.select().from(caseReports)
      .where(and(eq(caseReports.privatePatientId, privatePatientId), eq(caseReports.doctorId, doctorId)))
      .orderBy(desc(caseReports.createdAt));
  },

  async getPrescriptions(privatePatientId: number, doctorId: number) {
    return db.select().from(prescriptions)
      .where(and(eq(prescriptions.privatePatientId, privatePatientId), eq(prescriptions.doctorId, doctorId)))
      .orderBy(desc(prescriptions.createdAt));
  },

  async getPatientProfileByUserId(userId: string) {
    const [row] = await db
      .select()
      .from(expertPrivatePatients)
      .where(eq(expertPrivatePatients.linkedUserId, userId))
      .limit(1);
    return row ?? null;
  },

  async getPatientCaseReportsByUserId(userId: string) {
    const privatePatients = await db
      .select({ id: expertPrivatePatients.id })
      .from(expertPrivatePatients)
      .where(eq(expertPrivatePatients.linkedUserId, userId));
    if (privatePatients.length === 0) return [];
    const patientIds = privatePatients.map((p) => p.id);
    return db
      .select({
        id: caseReports.id,
        privatePatientId: caseReports.privatePatientId,
        doctorId: caseReports.doctorId,
        status: caseReports.status,
        title: caseReports.title,
        reportDate: caseReports.reportDate,
        chiefComplaint: caseReports.chiefComplaint,
        diagnosis: caseReports.diagnosis,
        treatmentPlan: caseReports.treatmentPlan,
        observations: caseReports.observations,
        followUpDate: caseReports.followUpDate,
        assessmentScores: caseReports.assessmentScores,
        behavioralObservations: caseReports.behavioralObservations,
        riskScreening: caseReports.riskScreening,
        clinicalImpression: caseReports.clinicalImpression,
        psychotherapyPlan: caseReports.psychotherapyPlan,
        createdAt: caseReports.createdAt,
        doctorName: doctors.name,
        doctorExpertType: doctors.expertType,
        doctorQualifications: doctors.qualifications,
        doctorRegistrationNumber: doctors.registrationNumber,
        doctorStampUrl: doctors.stampUrl,
        patientName: expertPrivatePatients.name,
        patientAge: expertPrivatePatients.age,
        patientGender: expertPrivatePatients.gender,
      })
      .from(caseReports)
      .leftJoin(doctors, eq(caseReports.doctorId, doctors.id))
      .leftJoin(expertPrivatePatients, eq(caseReports.privatePatientId, expertPrivatePatients.id))
      .where(
        and(
          inArray(caseReports.privatePatientId, patientIds),
          eq(caseReports.status, "approved"),
        ),
      )
      .orderBy(desc(caseReports.createdAt));
  },

  async linkPrivatePatientsByEmail(userId: string, email: string) {
    await db
      .update(expertPrivatePatients)
      .set({ linkedUserId: userId })
      .where(
        and(
          eq(expertPrivatePatients.email, email),
          isNull(expertPrivatePatients.linkedUserId),
        ),
      );
  },

  async getPatientPrescriptionByIdForUser(prescriptionId: number, userId: string) {
    const privatePatients = await db
      .select({ id: expertPrivatePatients.id })
      .from(expertPrivatePatients)
      .where(eq(expertPrivatePatients.linkedUserId, userId));
    if (privatePatients.length === 0) return null;
    const patientIds = privatePatients.map((p) => p.id);
    const rows = await db
      .select({
        id: prescriptions.id,
        privatePatientId: prescriptions.privatePatientId,
        doctorId: prescriptions.doctorId,
        status: prescriptions.status,
        consultationType: prescriptions.consultationType,
        vitals: prescriptions.vitals,
        chiefComplaint: prescriptions.chiefComplaint,
        comorbidities: prescriptions.comorbidities,
        pastTreatmentHistory: prescriptions.pastTreatmentHistory,
        provisionalDiagnosis: prescriptions.provisionalDiagnosis,
        medications: prescriptions.medications,
        investigationsAdvised: prescriptions.investigationsAdvised,
        therapyAdvised: prescriptions.therapyAdvised,
        nextFollowUp: prescriptions.nextFollowUp,
        createdAt: prescriptions.createdAt,
        updatedAt: prescriptions.updatedAt,
        doctorName: doctors.name,
        doctorExpertType: doctors.expertType,
        doctorQualifications: doctors.qualifications,
        doctorRegistrationNumber: doctors.registrationNumber,
        doctorStampUrl: doctors.stampUrl,
        patientName: expertPrivatePatients.name,
        patientAge: expertPrivatePatients.age,
        patientGender: expertPrivatePatients.gender,
      })
      .from(prescriptions)
      .leftJoin(doctors, eq(prescriptions.doctorId, doctors.id))
      .leftJoin(expertPrivatePatients, eq(prescriptions.privatePatientId, expertPrivatePatients.id))
      .where(
        and(
          eq(prescriptions.id, prescriptionId),
          inArray(prescriptions.privatePatientId, patientIds),
          not(eq(prescriptions.status, "draft")),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  },

  async getPatientPrescriptionsByUserId(userId: string) {
    const privatePatients = await db
      .select({ id: expertPrivatePatients.id })
      .from(expertPrivatePatients)
      .where(eq(expertPrivatePatients.linkedUserId, userId));

    if (privatePatients.length === 0) return [];

    const patientIds = privatePatients.map((p) => p.id);

    return db
      .select({
        id: prescriptions.id,
        privatePatientId: prescriptions.privatePatientId,
        doctorId: prescriptions.doctorId,
        status: prescriptions.status,
        consultationType: prescriptions.consultationType,
        vitals: prescriptions.vitals,
        chiefComplaint: prescriptions.chiefComplaint,
        comorbidities: prescriptions.comorbidities,
        pastTreatmentHistory: prescriptions.pastTreatmentHistory,
        provisionalDiagnosis: prescriptions.provisionalDiagnosis,
        medications: prescriptions.medications,
        investigationsAdvised: prescriptions.investigationsAdvised,
        therapyAdvised: prescriptions.therapyAdvised,
        nextFollowUp: prescriptions.nextFollowUp,
        createdAt: prescriptions.createdAt,
        updatedAt: prescriptions.updatedAt,
        doctorName: doctors.name,
        doctorExpertType: doctors.expertType,
        doctorQualifications: doctors.qualifications,
        doctorRegistrationNumber: doctors.registrationNumber,
        doctorStampUrl: doctors.stampUrl,
        patientName: expertPrivatePatients.name,
        patientAge: expertPrivatePatients.age,
        patientGender: expertPrivatePatients.gender,
        expiryDate: prescriptions.expiryDate,
      })
      .from(prescriptions)
      .leftJoin(doctors, eq(prescriptions.doctorId, doctors.id))
      .leftJoin(expertPrivatePatients, eq(prescriptions.privatePatientId, expertPrivatePatients.id))
      .where(
        and(
          inArray(prescriptions.privatePatientId, patientIds),
          not(eq(prescriptions.status, "draft")),
        ),
      )
      .orderBy(desc(prescriptions.createdAt));
  },

  async getPrescription(id: number, doctorId: number) {
    const [row] = await db.select().from(prescriptions)
      .where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId)));
    return row ?? null;
  },

  async createPrescription(data: {
    privatePatientId: number; doctorId: number; status?: string;
    consultationType?: string | null; vitals?: string | null; chiefComplaint?: string | null;
    comorbidities?: string | null; pastTreatmentHistory?: string | null; provisionalDiagnosis?: string | null;
    medications?: string | null; investigationsAdvised?: string | null; therapyAdvised?: string | null;
    nextFollowUp?: string | null; expiryDate?: string | null;
  }) {
    const [row] = await db.insert(prescriptions).values(data).returning();
    return row;
  },

  async deletePrescription(id: number, doctorId: number) {
    const [row] = await db.delete(prescriptions)
      .where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId), eq(prescriptions.status, "draft")))
      .returning();
    return row ?? null;
  },

  async updatePrescription(id: number, doctorId: number, data: Partial<{
    status: string; consultationType: string | null; vitals: string | null;
    chiefComplaint: string | null; comorbidities: string | null; pastTreatmentHistory: string | null;
    provisionalDiagnosis: string | null; medications: string | null;
    investigationsAdvised: string | null; therapyAdvised: string | null; nextFollowUp: string | null;
    expiryDate: string | null; expiryReminderSentAt: Date | null;
  }>) {
    const setData: typeof data & { updatedAt: Date } = { ...data, updatedAt: new Date() };
    // When the expiry date itself is being changed, reset the sent-at flag so
    // the patient receives a fresh reminder for the new window.
    if ("expiryDate" in data) {
      const [current] = await db.select({ expiryDate: prescriptions.expiryDate })
        .from(prescriptions)
        .where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId)));
      if (current && current.expiryDate !== (data.expiryDate ?? null)) {
        setData.expiryReminderSentAt = null;
      }
    }
    const [row] = await db.update(prescriptions).set(setData)
      .where(and(eq(prescriptions.id, id), eq(prescriptions.doctorId, doctorId)))
      .returning();
    return row ?? null;
  },

  async logPrescriptionNotification(prescriptionId: number, sentToEmail: string) {
    await db.insert(prescriptionNotifications).values({ prescriptionId, sentToEmail });
  },

  async getPrescriptionNotificationsByIds(prescriptionIds: number[]) {
    if (prescriptionIds.length === 0) return [];
    return db.select()
      .from(prescriptionNotifications)
      .where(inArray(prescriptionNotifications.prescriptionId, prescriptionIds))
      .orderBy(desc(prescriptionNotifications.sentAt));
  },

  async getPrescriptionsExpiringSoon(withinDays: number) {
    const nowUtc = new Date();
    const todayUtc = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate()));
    const cutoffUtc = new Date(todayUtc);
    cutoffUtc.setUTCDate(cutoffUtc.getUTCDate() + withinDays);

    const todayStr = todayUtc.toISOString().slice(0, 10);
    const cutoffStr = cutoffUtc.toISOString().slice(0, 10);

    return db
      .select({
        id: prescriptions.id,
        privatePatientId: prescriptions.privatePatientId,
        doctorId: prescriptions.doctorId,
        status: prescriptions.status,
        medications: prescriptions.medications,
        expiryDate: prescriptions.expiryDate,
        expiryReminderSentAt: prescriptions.expiryReminderSentAt,
        linkedUserId: expertPrivatePatients.linkedUserId,
        patientName: expertPrivatePatients.name,
        patientEmail: expertPrivatePatients.email,
        doctorName: doctors.name,
      })
      .from(prescriptions)
      .leftJoin(expertPrivatePatients, eq(prescriptions.privatePatientId, expertPrivatePatients.id))
      .leftJoin(doctors, eq(prescriptions.doctorId, doctors.id))
      .where(
        and(
          not(eq(prescriptions.status, "draft")),
          isNotNull(prescriptions.expiryDate),
          isNull(prescriptions.expiryReminderSentAt),
          sql`${prescriptions.expiryDate} >= ${todayStr}`,
          sql`${prescriptions.expiryDate} <= ${cutoffStr}`,
        ),
      );
  },

  async markPrescriptionExpiryReminderSent(prescriptionId: number): Promise<boolean> {
    const rows = await db
      .update(prescriptions)
      .set({ expiryReminderSentAt: new Date() })
      .where(and(eq(prescriptions.id, prescriptionId), isNull(prescriptions.expiryReminderSentAt)))
      .returning({ id: prescriptions.id });
    return rows.length > 0;
  },

  async createCaseReport(data: {
    privatePatientId: number; doctorId: number; status?: string; title: string; reportDate: string;
    chiefComplaint?: string; diagnosis?: string; treatmentPlan?: string;
    observations?: string; followUpDate?: string; assessmentScores?: string | null; behavioralObservations?: string | null; riskScreening?: string | null; clinicalImpression?: string | null; psychotherapyPlan?: string | null;
  }, tx?: DbOrTx) {
    const runner = tx ?? db;
    const [row] = await runner.insert(caseReports).values(data).returning();
    return row;
  },

  async updateCaseReport(id: number, doctorId: number, data: Partial<{
    status: string; title: string; reportDate: string;
    assessmentScores: string | null; behavioralObservations: string | null;
    riskScreening: string | null; clinicalImpression: string | null; psychotherapyPlan: string | null;
  }>) {
    const [row] = await db.update(caseReports).set(data)
      .where(and(eq(caseReports.id, id), eq(caseReports.doctorId, doctorId)))
      .returning();
    return row ?? null;
  },

  async createWorksheet(data: {
    title: string; description: string; fileName: string; fileType: string; fileUrl: string;
  }): Promise<Worksheet> {
    const [ws] = await db.insert(worksheets).values(data).returning();
    return ws;
  },

  async getWorksheets(): Promise<Omit<Worksheet, never>[]> {
    return db
      .select({ id: worksheets.id, title: worksheets.title, description: worksheets.description, fileName: worksheets.fileName, fileType: worksheets.fileType, fileUrl: worksheets.fileUrl, createdAt: worksheets.createdAt })
      .from(worksheets)
      .orderBy(desc(worksheets.createdAt));
  },

  async getWorksheetById(id: number): Promise<Worksheet | null> {
    const [ws] = await db.select().from(worksheets).where(eq(worksheets.id, id));
    return ws ?? null;
  },

  async deleteWorksheet(id: number): Promise<void> {
    await db.delete(worksheets).where(eq(worksheets.id, id));
  },

  async shareWorksheet(
    worksheetId: number,
    doctorId: number,
    privatePatientIds: number[],
  ): Promise<{ sharedCount: number }> {
    if (privatePatientIds.length === 0) return { sharedCount: 0 };
    // Fetch linkedUserId for each patient owned by this doctor
    const patientRows = await db
      .select({ id: expertPrivatePatients.id, linkedUserId: expertPrivatePatients.linkedUserId })
      .from(expertPrivatePatients)
      .where(
        and(
          eq(expertPrivatePatients.doctorId, doctorId),
          inArray(expertPrivatePatients.id, privatePatientIds),
        ),
      );

    let sharedCount = 0;
    for (const p of patientRows) {
      try {
        await db
          .insert(worksheetShares)
          .values({
            worksheetId,
            doctorId,
            privatePatientId: p.id,
            linkedUserId: p.linkedUserId ?? null,
          })
          .onConflictDoNothing();
        sharedCount++;
      } catch {
        // ignore per-row errors
      }
    }
    return { sharedCount };
  },

  async getWorksheetSharesByPrivatePatient(privatePatientId: number, doctorId: number): Promise<Array<{
    shareId: number; worksheetId: number; title: string; description: string;
    fileName: string; fileType: string; sharedAt: Date;
  }>> {
    return db
      .select({
        shareId: worksheetShares.id,
        worksheetId: worksheets.id,
        title: worksheets.title,
        description: worksheets.description,
        fileName: worksheets.fileName,
        fileType: worksheets.fileType,
        sharedAt: worksheetShares.sharedAt,
      })
      .from(worksheetShares)
      .innerJoin(worksheets, eq(worksheetShares.worksheetId, worksheets.id))
      .where(
        and(
          eq(worksheetShares.privatePatientId, privatePatientId),
          eq(worksheetShares.doctorId, doctorId),
        ),
      )
      .orderBy(desc(worksheetShares.sharedAt));
  },

  async getSharedWorksheetsByUserId(userId: string): Promise<Array<{
    id: number; title: string; description: string; fileName: string;
    fileType: string; sharedAt: Date; expertName: string;
  }>> {
    const rows = await db
      .select({
        id: worksheets.id,
        title: worksheets.title,
        description: worksheets.description,
        fileName: worksheets.fileName,
        fileType: worksheets.fileType,
        sharedAt: worksheetShares.sharedAt,
        expertName: doctors.name,
      })
      .from(worksheetShares)
      .innerJoin(worksheets, eq(worksheetShares.worksheetId, worksheets.id))
      .innerJoin(doctors, eq(worksheetShares.doctorId, doctors.id))
      .where(eq(worksheetShares.linkedUserId, userId))
      .orderBy(desc(worksheetShares.sharedAt));
    return rows;
  },

  async createHomeworkAssignment(data: {
    expertPrivatePatientId: number;
    doctorId: number;
    linkedUserId?: string | null;
    type: string;
    title?: string | null;
    description?: string | null;
    worksheetId?: number | null;
    repetition?: number | null;
    quantity?: number | null;
    frequency?: string | null;
    allowMultipleSubmissions?: boolean;
  }): Promise<HomeworkAssignment> {
    const [hw] = await db.insert(homeworkAssignments).values(data).returning();
    return hw;
  },

  async getHomeworkByPrivatePatient(expertPrivatePatientId: number, doctorId: number): Promise<HomeworkAssignment[]> {
    return db.select().from(homeworkAssignments)
      .where(and(
        eq(homeworkAssignments.expertPrivatePatientId, expertPrivatePatientId),
        eq(homeworkAssignments.doctorId, doctorId),
      ))
      .orderBy(desc(homeworkAssignments.createdAt));
  },

  async getHomeworkByUser(userId: string): Promise<HomeworkAssignment[]> {
    return db.select().from(homeworkAssignments)
      .where(eq(homeworkAssignments.linkedUserId, userId))
      .orderBy(desc(homeworkAssignments.createdAt));
  },

  async markHomeworkReviewed(id: number, doctorId: number): Promise<HomeworkAssignment | null> {
    const [hw] = await db.update(homeworkAssignments)
      .set({ status: "reviewed", updatedAt: new Date() })
      .where(and(
        eq(homeworkAssignments.id, id),
        eq(homeworkAssignments.doctorId, doctorId),
        eq(homeworkAssignments.status, "submitted"),
      ))
      .returning();
    return hw ?? null;
  },

  async submitHomework(id: number, userId: string, response: string, fileUrl?: string | null): Promise<HomeworkAssignment | null> {
    const [existing] = await db.select({ patientFileUrl: homeworkAssignments.patientFileUrl })
      .from(homeworkAssignments)
      .where(and(
        eq(homeworkAssignments.id, id),
        eq(homeworkAssignments.linkedUserId, userId),
        eq(homeworkAssignments.status, "pending"),
      ))
      .limit(1);

    const [hw] = await db.update(homeworkAssignments)
      .set({
        status: "submitted",
        patientResponse: response,
        patientFileUrl: fileUrl ?? null,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(
        eq(homeworkAssignments.id, id),
        eq(homeworkAssignments.linkedUserId, userId),
        eq(homeworkAssignments.status, "pending"),
      ))
      .returning();

    if (hw && existing?.patientFileUrl && existing.patientFileUrl !== (fileUrl ?? null)) {
      const oldKey = urlToStorageKey(existing.patientFileUrl);
      if (oldKey) {
        deleteObjectChecked(oldKey).then(result => {
          if (!result.ok) console.warn("[homework] Failed to delete old submission file:", existing.patientFileUrl, result.error);
        }).catch(err => console.warn("[homework] Error deleting old submission file:", existing.patientFileUrl, err));
      }
    }

    return hw ?? null;
  },

  async addHomeworkSubmission(homeworkId: number, userId: string, response: string, fileUrl?: string | null): Promise<{ assignment: HomeworkAssignment; submission: HomeworkSubmission } | null> {
    const [existing] = await db.select().from(homeworkAssignments)
      .where(and(eq(homeworkAssignments.id, homeworkId), eq(homeworkAssignments.linkedUserId, userId)))
      .limit(1);
    if (!existing || !existing.allowMultipleSubmissions) return null;

    const [prevSubmission] = await db.select({ fileUrl: homeworkSubmissions.fileUrl })
      .from(homeworkSubmissions)
      .where(and(eq(homeworkSubmissions.homeworkId, homeworkId), eq(homeworkSubmissions.userId, userId)))
      .orderBy(desc(homeworkSubmissions.submittedAt))
      .limit(1);

    const [submission] = await db.insert(homeworkSubmissions).values({
      homeworkId,
      userId,
      response,
      fileUrl: fileUrl ?? null,
    }).returning();
    const [assignment] = await db.update(homeworkAssignments)
      .set({ status: "submitted", updatedAt: new Date() })
      .where(eq(homeworkAssignments.id, homeworkId))
      .returning();

    if (prevSubmission?.fileUrl && prevSubmission.fileUrl !== (fileUrl ?? null)) {
      const oldKey = urlToStorageKey(prevSubmission.fileUrl);
      if (oldKey) {
        deleteObjectChecked(oldKey).then(result => {
          if (!result.ok) console.warn("[homework] Failed to delete old submission file:", prevSubmission.fileUrl, result.error);
        }).catch(err => console.warn("[homework] Error deleting old submission file:", prevSubmission.fileUrl, err));
      }
    }

    return { assignment, submission };
  },

  async getHomeworkSubmissions(homeworkId: number, userId: string): Promise<HomeworkSubmission[]> {
    return db.select().from(homeworkSubmissions)
      .where(and(eq(homeworkSubmissions.homeworkId, homeworkId), eq(homeworkSubmissions.userId, userId)))
      .orderBy(desc(homeworkSubmissions.submittedAt));
  },

  async getHomeworkSubmissionsForExpert(homeworkId: number, doctorId: number): Promise<HomeworkSubmission[]> {
    const [hw] = await db.select({ id: homeworkAssignments.id })
      .from(homeworkAssignments)
      .where(and(eq(homeworkAssignments.id, homeworkId), eq(homeworkAssignments.doctorId, doctorId)))
      .limit(1);
    if (!hw) return [];
    return db.select().from(homeworkSubmissions)
      .where(eq(homeworkSubmissions.homeworkId, homeworkId))
      .orderBy(desc(homeworkSubmissions.submittedAt));
  },

  async getHomeworkAssignmentByIdForDoctor(id: number, doctorId: number): Promise<HomeworkAssignment | null> {
    const [row] = await db.select().from(homeworkAssignments)
      .where(and(eq(homeworkAssignments.id, id), eq(homeworkAssignments.doctorId, doctorId)))
      .limit(1);
    return row ?? null;
  },

  async deleteHomeworkAssignment(id: number, doctorId: number): Promise<void> {
    await db.delete(homeworkAssignments)
      .where(and(eq(homeworkAssignments.id, id), eq(homeworkAssignments.doctorId, doctorId)));
  },

  async isPrivatePatientOwnedByDoctor(privatePatientId: number, doctorId: number): Promise<boolean> {
    const [row] = await db
      .select({ id: expertPrivatePatients.id })
      .from(expertPrivatePatients)
      .where(and(eq(expertPrivatePatients.id, privatePatientId), eq(expertPrivatePatients.doctorId, doctorId)));
    return !!row;
  },

  async getPrivatePatientById(privatePatientId: number, doctorId: number): Promise<{ id: number; linkedUserId: string | null } | null> {
    const [row] = await db
      .select({ id: expertPrivatePatients.id, linkedUserId: expertPrivatePatients.linkedUserId })
      .from(expertPrivatePatients)
      .where(and(eq(expertPrivatePatients.id, privatePatientId), eq(expertPrivatePatients.doctorId, doctorId)));
    return row ?? null;
  },

  async createPatientDocument(data: {
    privatePatientId: number;
    doctorId: number;
    title: string;
    fileName: string;
    fileType: string;
    fileUrl: string;
  }): Promise<PatientDocument> {
    const [doc] = await db.insert(patientDocuments).values(data).returning();
    return doc;
  },

  async getPatientDocumentsByPrivatePatient(
    privatePatientId: number,
    doctorId: number
  ): Promise<Omit<PatientDocument, "fileUrl">[]> {
    return db
      .select({
        id: patientDocuments.id,
        privatePatientId: patientDocuments.privatePatientId,
        doctorId: patientDocuments.doctorId,
        title: patientDocuments.title,
        fileName: patientDocuments.fileName,
        fileType: patientDocuments.fileType,
        createdAt: patientDocuments.createdAt,
      })
      .from(patientDocuments)
      .where(
        and(
          eq(patientDocuments.privatePatientId, privatePatientId),
          eq(patientDocuments.doctorId, doctorId)
        )
      )
      .orderBy(desc(patientDocuments.createdAt));
  },

  async deletePatientDocument(id: number, doctorId: number): Promise<void> {
    await db
      .delete(patientDocuments)
      .where(and(eq(patientDocuments.id, id), eq(patientDocuments.doctorId, doctorId)));
  },

  async getPatientDocumentByIdForDoctor(docId: number, privatePatientId: number, doctorId: number): Promise<PatientDocument | null> {
    const [doc] = await db
      .select()
      .from(patientDocuments)
      .where(
        and(
          eq(patientDocuments.id, docId),
          eq(patientDocuments.privatePatientId, privatePatientId),
          eq(patientDocuments.doctorId, doctorId)
        )
      );
    return doc ?? null;
  },

  async getPatientDocumentsByUserId(userId: string): Promise<Omit<PatientDocument, "fileUrl">[]> {
    const linked = await db
      .select({ id: expertPrivatePatients.id })
      .from(expertPrivatePatients)
      .where(eq(expertPrivatePatients.linkedUserId, userId));
    if (linked.length === 0) return [];
    const privatePatientIds = linked.map(p => p.id);
    return db
      .select({
        id: patientDocuments.id,
        privatePatientId: patientDocuments.privatePatientId,
        doctorId: patientDocuments.doctorId,
        title: patientDocuments.title,
        fileName: patientDocuments.fileName,
        fileType: patientDocuments.fileType,
        createdAt: patientDocuments.createdAt,
      })
      .from(patientDocuments)
      .where(inArray(patientDocuments.privatePatientId, privatePatientIds))
      .orderBy(desc(patientDocuments.createdAt));
  },

  async getPatientDocumentByIdForUser(docId: number, userId: string): Promise<PatientDocument | null> {
    const linked = await db
      .select({ id: expertPrivatePatients.id })
      .from(expertPrivatePatients)
      .where(eq(expertPrivatePatients.linkedUserId, userId));
    if (linked.length === 0) return null;
    const privatePatientIds = linked.map(p => p.id);
    const [doc] = await db
      .select()
      .from(patientDocuments)
      .where(
        and(
          eq(patientDocuments.id, docId),
          inArray(patientDocuments.privatePatientId, privatePatientIds)
        )
      );
    return doc ?? null;
  },

  // ── Direct Messaging ───────────────────────────────────────────────────────

  async getOrCreateDmConversation(patientUserId: string, doctorId: number): Promise<DmConversation> {
    const [existing] = await db
      .select()
      .from(dmConversations)
      .where(and(eq(dmConversations.patientUserId, patientUserId), eq(dmConversations.doctorId, doctorId)));
    if (existing) return existing;
    const [created] = await db
      .insert(dmConversations)
      .values({ patientUserId, doctorId })
      .returning();
    return created;
  },

  async getDmConversationById(id: number): Promise<DmConversation | undefined> {
    const [conv] = await db.select().from(dmConversations).where(eq(dmConversations.id, id));
    return conv;
  },

  async getDmMessages(conversationId: number, limit = 50, before?: number): Promise<DmMessage[]> {
    const conditions = [eq(dmMessages.conversationId, conversationId)];
    if (before != null) conditions.push(lt(dmMessages.id, before));
    const rows = await db
      .select()
      .from(dmMessages)
      .where(and(...conditions))
      .orderBy(desc(dmMessages.createdAt))
      .limit(limit);
    return rows.reverse();
  },

  async createDmMessage(data: {
    conversationId: number;
    senderRole: "patient" | "expert";
    senderId: string;
    content?: string | null;
    fileUrl?: string | null;
    fileName?: string | null;
    fileMimeType?: string | null;
  }): Promise<DmMessage> {
    const [msg] = await db.insert(dmMessages).values(data).returning();
    await db
      .update(dmConversations)
      .set({ lastMessageAt: new Date() })
      .where(eq(dmConversations.id, data.conversationId));
    return msg;
  },

  async markDmMessagesRead(conversationId: number, readerRole: "patient" | "expert"): Promise<void> {
    const senderRole = readerRole === "patient" ? "expert" : "patient";
    await db
      .update(dmMessages)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(dmMessages.conversationId, conversationId),
          eq(dmMessages.senderRole, senderRole),
          isNull(dmMessages.readAt)
        )
      );
  },

  async getExpertDmConversations(doctorId: number): Promise<any[]> {
    const convs = await db
      .select()
      .from(dmConversations)
      .where(eq(dmConversations.doctorId, doctorId))
      .orderBy(desc(dmConversations.lastMessageAt));
    if (convs.length === 0) return [];

    const results = await Promise.all(
      convs.map(async (conv) => {
        const [lastMsg] = await db
          .select()
          .from(dmMessages)
          .where(eq(dmMessages.conversationId, conv.id))
          .orderBy(desc(dmMessages.createdAt))
          .limit(1);
        const [unreadRow] = await db
          .select({ cnt: count() })
          .from(dmMessages)
          .where(
            and(
              eq(dmMessages.conversationId, conv.id),
              eq(dmMessages.senderRole, "patient"),
              isNull(dmMessages.readAt)
            )
          );
        const [patient] = await db
          .select({ id: users.id, fullName: users.fullName, profileImage: users.profileImage })
          .from(users)
          .where(eq(users.id, conv.patientUserId));
        return {
          ...conv,
          patient: patient ?? { id: conv.patientUserId, fullName: "Unknown", profileImage: null },
          lastMessage: lastMsg ?? null,
          unreadCount: Number(unreadRow?.cnt ?? 0),
        };
      })
    );
    return results;
  },

  async getPatientDmConversations(patientUserId: string): Promise<any[]> {
    const convs = await db
      .select()
      .from(dmConversations)
      .where(eq(dmConversations.patientUserId, patientUserId))
      .orderBy(desc(dmConversations.lastMessageAt));
    if (convs.length === 0) return [];

    const results = await Promise.all(
      convs.map(async (conv) => {
        const [lastMsg] = await db
          .select()
          .from(dmMessages)
          .where(eq(dmMessages.conversationId, conv.id))
          .orderBy(desc(dmMessages.createdAt))
          .limit(1);
        const [unreadRow] = await db
          .select({ cnt: count() })
          .from(dmMessages)
          .where(
            and(
              eq(dmMessages.conversationId, conv.id),
              eq(dmMessages.senderRole, "expert"),
              isNull(dmMessages.readAt)
            )
          );
        const [doctor] = await db
          .select({ id: doctors.id, name: doctors.name, photoUrl: doctors.photoUrl, expertType: doctors.expertType })
          .from(doctors)
          .where(eq(doctors.id, conv.doctorId));
        return {
          ...conv,
          doctor: doctor ?? { id: conv.doctorId, name: "Expert", photoUrl: null, expertType: null },
          lastMessage: lastMsg ?? null,
          unreadCount: Number(unreadRow?.cnt ?? 0),
        };
      })
    );
    return results;
  },

  async markAllPatientMessagesRead(patientUserId: string): Promise<void> {
    const convs = await db
      .select({ id: dmConversations.id })
      .from(dmConversations)
      .where(eq(dmConversations.patientUserId, patientUserId));
    if (convs.length === 0) return;
    const ids = convs.map(c => c.id);
    await db
      .update(dmMessages)
      .set({ readAt: new Date() })
      .where(
        and(
          inArray(dmMessages.conversationId, ids),
          eq(dmMessages.senderRole, "expert"),
          isNull(dmMessages.readAt)
        )
      );
  },

  async getPatientTotalUnreadCount(patientUserId: string): Promise<number> {
    const convs = await db
      .select({ id: dmConversations.id })
      .from(dmConversations)
      .where(eq(dmConversations.patientUserId, patientUserId));
    if (convs.length === 0) return 0;
    const ids = convs.map(c => c.id);
    const [row] = await db
      .select({ cnt: count() })
      .from(dmMessages)
      .where(
        and(
          inArray(dmMessages.conversationId, ids),
          eq(dmMessages.senderRole, "expert"),
          isNull(dmMessages.readAt)
        )
      );
    return Number(row?.cnt ?? 0);
  },

  async getTotalExpertUnreadCount(doctorId: number): Promise<number> {
    const convs = await db
      .select({ id: dmConversations.id })
      .from(dmConversations)
      .where(eq(dmConversations.doctorId, doctorId));
    if (convs.length === 0) return 0;
    const ids = convs.map(c => c.id);
    const [row] = await db
      .select({ cnt: count() })
      .from(dmMessages)
      .where(
        and(
          inArray(dmMessages.conversationId, ids),
          eq(dmMessages.senderRole, "patient"),
          isNull(dmMessages.readAt)
        )
      );
    return Number(row?.cnt ?? 0);
  },
};
