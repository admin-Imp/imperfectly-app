import { db } from "./db";
import { 
  users, moodEntries, journalEntries, musicTracks, favorites, 
  assessments, assessmentSubmissions, adminUsers, doctors, appointments,
  wallets, walletTransactions, invoices, coupons,
  medicalRecords, emergencyContacts, patientNotes,
  doctorServices, doctorPackages,
  type User, type InsertUser, type MoodEntry, type JournalEntry,
  type MusicTrack, type Assessment, type AssessmentSubmission, type Doctor, type Appointment
} from "@shared/schema";
import { eq, desc, and, gte, lte, sql, count, ilike, or } from "drizzle-orm";
import { createHash } from "crypto";

function hashPassword(password: string): string {
  return createHash("sha256").update(password + process.env.SESSION_SECRET).digest("hex");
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

  async updateUser(id: string, data: Partial<User>): Promise<User> {
    const updateData: any = { ...data };
    delete updateData.id;
    delete updateData.createdAt;
    if (updateData.password) {
      updateData.password = hashPassword(updateData.password);
    }
    const [user] = await db.update(users).set(updateData).where(eq(users.id, id)).returning();
    return user;
  },

  async getAllUsers(): Promise<User[]> {
    return db.select().from(users).orderBy(desc(users.createdAt));
  },

  async deleteUser(id: string): Promise<void> {
    await db.delete(moodEntries).where(eq(moodEntries.userId, id));
    await db.delete(journalEntries).where(eq(journalEntries.userId, id));
    await db.delete(favorites).where(eq(favorites.userId, id));
    await db.delete(assessmentSubmissions).where(eq(assessmentSubmissions.userId, id));
    await db.delete(users).where(eq(users.id, id));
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

  async deleteMoodEntry(id: number): Promise<void> {
    await db.delete(moodEntries).where(eq(moodEntries.id, id));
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

  async validateAdmin(username: string, password: string): Promise<boolean> {
    const admin = await this.getAdminUser(username);
    if (!admin) return false;
    const hashed = hashPassword(password);
    return admin.password === hashed;
  },

  async ensureDefaultAdmin(): Promise<void> {
    const existing = await this.getAdminUser("admin");
    const hashed = hashPassword("admin123");
    if (!existing) {
      await db.insert(adminUsers).values({ username: "admin", password: hashed });
    } else if (existing.password !== hashed) {
      await db.update(adminUsers).set({ password: hashed }).where(eq(adminUsers.username, "admin"));
    }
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

  async resetPassword(email: string, newPassword: string): Promise<void> {
    const hashed = hashPassword(newPassword);
    await db.update(users).set({
      password: hashed,
      passwordResetToken: null,
      passwordResetExpiry: null,
    }).where(eq(users.email, email));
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

  async getActiveDoctors(): Promise<Doctor[]> {
    return db.select().from(doctors).where(eq(doctors.status, "active")).orderBy(desc(doctors.createdAt));
  },

  async getAllDoctors(): Promise<Doctor[]> {
    return db.select().from(doctors).orderBy(desc(doctors.createdAt));
  },

  async getDoctorById(id: number): Promise<Doctor | undefined> {
    const [doc] = await db.select().from(doctors).where(eq(doctors.id, id));
    return doc;
  },

  async createDoctor(data: any): Promise<Doctor> {
    const [doc] = await db.insert(doctors).values(data).returning();
    return doc;
  },

  async updateDoctor(id: number, data: any): Promise<Doctor> {
    const [doc] = await db.update(doctors).set(data).where(eq(doctors.id, id)).returning();
    return doc;
  },

  async deleteDoctor(id: number): Promise<void> {
    await db.delete(doctors).where(eq(doctors.id, id));
  },

  async createAppointment(data: any): Promise<Appointment> {
    const [appt] = await db.insert(appointments).values(data).returning();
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
        doctorType: doctors.expertType,
        doctorFee: doctors.consultationFee,
        doctorPhoto: doctors.photoUrl,
      })
      .from(appointments)
      .leftJoin(doctors, eq(appointments.doctorId, doctors.id))
      .where(eq(appointments.userId, userId))
      .orderBy(desc(appointments.createdAt));
    return rows;
  },

  async getAllAppointments(): Promise<any[]> {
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
        doctorName: doctors.name,
        doctorType: doctors.expertType,
      })
      .from(appointments)
      .leftJoin(users, eq(appointments.userId, users.id))
      .leftJoin(doctors, eq(appointments.doctorId, doctors.id))
      .orderBy(desc(appointments.createdAt));
    return rows;
  },

  async getAppointmentById(id: number): Promise<Appointment | undefined> {
    const [appt] = await db.select().from(appointments).where(eq(appointments.id, id));
    return appt;
  },

  async updateAppointment(id: number, data: any): Promise<Appointment> {
    const clean: any = { ...data };
    delete clean.id;
    delete clean.createdAt;
    const [appt] = await db.update(appointments).set(clean).where(eq(appointments.id, id)).returning();
    return appt;
  },

  async deleteAppointment(id: number): Promise<void> {
    await db.delete(appointments).where(eq(appointments.id, id));
  },

  async getOrCreateWallet(userId: string) {
    let [wallet] = await db.select().from(wallets).where(eq(wallets.userId, userId));
    if (!wallet) {
      [wallet] = await db.insert(wallets).values({ userId, balance: 0 }).returning();
    }
    return wallet;
  },

  async addToWallet(userId: string, amount: number, description: string, opts: { razorpayOrderId?: string; razorpayPaymentId?: string } = {}) {
    await this.getOrCreateWallet(userId);
    await db.update(wallets).set({
      balance: sql`${wallets.balance} + ${amount}`,
      updatedAt: new Date(),
    }).where(eq(wallets.userId, userId));
    const [tx] = await db.insert(walletTransactions).values({
      userId, type: "topup", amount, description,
      razorpayOrderId: opts.razorpayOrderId ?? null,
      razorpayPaymentId: opts.razorpayPaymentId ?? null,
      status: "completed",
    }).returning();
    return tx;
  },

  async deductFromWallet(userId: string, amount: number, description: string, appointmentId?: number) {
    const wallet = await this.getOrCreateWallet(userId);
    if (wallet.balance < amount) throw new Error("Insufficient wallet balance");
    await db.update(wallets).set({
      balance: sql`${wallets.balance} - ${amount}`,
      updatedAt: new Date(),
    }).where(eq(wallets.userId, userId));
    const [tx] = await db.insert(walletTransactions).values({
      userId, type: "payment", amount, description,
      appointmentId: appointmentId ?? null,
      status: "completed",
    }).returning();
    return tx;
  },

  async refundToWallet(userId: string, amount: number, description: string, appointmentId?: number) {
    await this.getOrCreateWallet(userId);
    await db.update(wallets).set({
      balance: sql`${wallets.balance} + ${amount}`,
      updatedAt: new Date(),
    }).where(eq(wallets.userId, userId));
    const [tx] = await db.insert(walletTransactions).values({
      userId, type: "refund", amount, description,
      appointmentId: appointmentId ?? null,
      status: "completed",
    }).returning();
    return tx;
  },

  async getTransactions(userId: string) {
    return db.select().from(walletTransactions).where(eq(walletTransactions.userId, userId)).orderBy(desc(walletTransactions.createdAt));
  },

  async getAllTransactions() {
    const rows = await db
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
    return rows;
  },

  async createInvoice(data: { userId: string; appointmentId?: number; amount: number; discount?: number; finalAmount: number; couponCode?: string; paymentMethod: string }) {
    const invoiceNumber = "INV-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 5).toUpperCase();
    const [inv] = await db.insert(invoices).values({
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

  async getAllInvoices() {
    const rows = await db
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
    return rows;
  },

  async createCoupon(data: { code: string; discountPercent: number; maxUses?: number; expiryDate?: string | null }) {
    const [c] = await db.insert(coupons).values({
      code: data.code.toUpperCase(),
      discountPercent: data.discountPercent,
      maxUses: data.maxUses ?? 100,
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

  async incrementCouponUse(id: number) {
    await db.update(coupons).set({ usedCount: sql`${coupons.usedCount} + 1` }).where(eq(coupons.id, id));
  },

  async getMedicalRecords(userId: string) {
    return db.select({ id: medicalRecords.id, userId: medicalRecords.userId, title: medicalRecords.title, fileType: medicalRecords.fileType, createdAt: medicalRecords.createdAt }).from(medicalRecords).where(eq(medicalRecords.userId, userId)).orderBy(desc(medicalRecords.createdAt));
  },

  async getMedicalRecordById(id: number) {
    const [rec] = await db.select().from(medicalRecords).where(eq(medicalRecords.id, id));
    return rec;
  },

  async createMedicalRecord(data: { userId: string; title: string; fileType: string; fileData: string }) {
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
  }) {
    let all = await db.select().from(doctors).where(eq(doctors.status, "active"));
    const { q, expertType, city, language, feeMin, feeMax, rating, mode, experience, speciality, pinCode, date } = opts;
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
    if (expertType) all = all.filter(d => d.expertType === expertType);
    if (city) all = all.filter(d => d.city && d.city.toLowerCase().includes(city.toLowerCase()));
    if (pinCode) all = all.filter(d => d.pincode && d.pincode.includes(pinCode));
    if (language) all = all.filter(d => Array.isArray(d.languages) && (d.languages as string[]).some(l => l.toLowerCase().includes(language.toLowerCase())));
    if (speciality) all = all.filter(d => Array.isArray(d.specialties) && (d.specialties as string[]).some(s => s.toLowerCase().includes(speciality.toLowerCase())));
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
      doctor: { id: doctors.id, name: doctors.name, expertType: doctors.expertType, city: doctors.city, rating: doctors.rating, photoUrl: doctors.photoUrl },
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
      doctor: { id: doctors.id, name: doctors.name, expertType: doctors.expertType, city: doctors.city, rating: doctors.rating, photoUrl: doctors.photoUrl },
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
      doctor: { id: doctors.id, name: doctors.name, expertType: doctors.expertType, city: doctors.city, area: doctors.area, rating: doctors.rating, photoUrl: doctors.photoUrl, consultationFee: doctors.consultationFee },
    }).from(doctorServices).innerJoin(doctors, eq(doctorServices.doctorId, doctors.id)).where(eq(doctorServices.id, id));
    return rows[0] || null;
  },

  async getPackage(id: number) {
    const rows = await db.select({
      pkg: doctorPackages,
      doctor: { id: doctors.id, name: doctors.name, expertType: doctors.expertType, city: doctors.city, area: doctors.area, rating: doctors.rating, photoUrl: doctors.photoUrl, consultationFee: doctors.consultationFee },
    }).from(doctorPackages).innerJoin(doctors, eq(doctorPackages.doctorId, doctors.id)).where(eq(doctorPackages.id, id));
    return rows[0] || null;
  },

  async getDoctorServices(doctorId: number) {
    return db.select().from(doctorServices).where(and(eq(doctorServices.doctorId, doctorId), eq(doctorServices.isActive, true)));
  },

  async getDoctorPackages(doctorId: number) {
    return db.select().from(doctorPackages).where(and(eq(doctorPackages.doctorId, doctorId), eq(doctorPackages.isActive, true)));
  },
};
