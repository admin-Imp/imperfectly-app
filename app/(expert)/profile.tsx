import React, { useEffect, useMemo, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Platform, Image, Alert, ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { getApiUrl, apiRequest } from "@/lib/query-client";
import { RoleSwitcher } from "@/components/RoleSwitcher";
import { SwitchHintBanner } from "@/components/SwitchHintBanner";

const SYNTHETIC_EMAIL_DOMAIN = "no-email.imperfectly.local";

function isSyntheticEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.toLowerCase().endsWith("@" + SYNTHETIC_EMAIL_DOMAIN);
}

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TIME_SLOTS = [
  "8:00 AM", "9:00 AM", "10:00 AM", "11:00 AM", "12:00 PM",
  "1:00 PM", "2:00 PM", "3:00 PM", "4:00 PM", "5:00 PM", "6:00 PM", "7:00 PM",
];

export default function ExpertProfile() {
  const { expert, logout, updateExpert } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const qc = useQueryClient();

  // ── Schedule state ──────────────────────────────────────────────────
  const initial = useMemo(() => {
    const av = (expert?.availability as Record<string, string[]> | undefined) ?? {};
    const out: Record<string, Set<string>> = {};
    for (const d of DAYS) out[d] = new Set(av[d] ?? []);
    return out;
  }, [expert?.availability]);

  const [schedule, setSchedule] = useState<Record<string, Set<string>>>(initial);
  const [activeDay, setActiveDay] = useState<string>(DAYS[0]);

  useEffect(() => { setSchedule(initial); }, [initial]);

  const isDirty = useMemo(() => {
    for (const d of DAYS) {
      const a = Array.from(schedule[d] ?? []).sort();
      const b = Array.from(initial[d] ?? []).sort();
      if (a.length !== b.length) return true;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
    }
    return false;
  }, [schedule, initial]);

  const toggle = (day: string, slot: string) => {
    setSchedule(prev => {
      const next = { ...prev };
      const set = new Set(next[day]);
      if (set.has(slot)) set.delete(slot);
      else set.add(slot);
      next[day] = set;
      return next;
    });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const availability: Record<string, string[]> = {};
      for (const d of DAYS) {
        const list = Array.from(schedule[d] ?? []);
        if (list.length > 0) {
          list.sort((a, b) => TIME_SLOTS.indexOf(a) - TIME_SLOTS.indexOf(b));
          availability[d] = list;
        }
      }
      const res = await apiRequest("PUT", "/api/expert/availability", { availability });
      return res.json();
    },
    onSuccess: (data: any) => {
      updateExpert({ availability: data.availability });
      qc.invalidateQueries({ queryKey: ["/api/expert/me"] });
      if (Platform.OS === "web") window.alert("Schedule saved");
      else Alert.alert("Saved", "Your schedule has been updated.");
    },
    onError: (e: any) => {
      const msg = e?.message || "Failed to save schedule";
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const resetSchedule = () => setSchedule(initial);
  const dayCount = (d: string) => schedule[d]?.size ?? 0;
  // ────────────────────────────────────────────────────────────────────

  const handleLogout = async () => {
    const proceed = async () => {
      await logout();
      router.replace("/(auth)/login");
    };
    if (Platform.OS === "web") {
      if (window.confirm("Sign out of your expert account?")) await proceed();
    } else {
      Alert.alert("Sign Out", "Are you sure you want to sign out?", [
        { text: "Cancel", style: "cancel" },
        { text: "Sign Out", style: "destructive", onPress: proceed },
      ]);
    }
  };

  const photoUrl = resolveUrl(expert?.photoUrl as any);
  const initials = (expert?.name || "Dr")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0])
    .join("")
    .toUpperCase();

  const InfoRow = ({
    icon, label, value,
  }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string | number | null | undefined }) => {
    if (value === null || value === undefined || value === "") return null;
    return (
      <View style={styles.infoRow}>
        <View style={styles.infoIcon}>
          <Ionicons name={icon} size={16} color={Colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.infoLabel}>{label}</Text>
          <Text style={styles.infoValue}>{String(value)}</Text>
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Header card */}
        <View style={styles.headerCard}>
          {photoUrl ? (
            <Image source={{ uri: photoUrl }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Text style={styles.avatarInitials}>{initials}</Text>
            </View>
          )}
          <Text style={styles.name}>{expert?.name || "Expert"}</Text>
          <Text style={styles.role}>{expert?.expertType}</Text>
          {expert?.email && !isSyntheticEmail(expert.email) ? (
            <Text style={styles.email}>{expert.email}</Text>
          ) : null}
          <TouchableOpacity
            style={styles.editProfileBtn}
            onPress={() => router.push("/(expert)/edit-profile" as any)}
            activeOpacity={0.85}
            testID="expert-edit-profile-btn"
          >
            <Ionicons name="create-outline" size={14} color={Colors.primary} />
            <Text style={styles.editProfileText}>Edit Profile</Text>
          </TouchableOpacity>
        </View>

        {isSyntheticEmail(expert?.email) ? (
          <TouchableOpacity
            style={styles.emailWarning}
            onPress={() => router.push("/(expert)/edit-profile" as any)}
            activeOpacity={0.85}
            testID="expert-add-email-banner"
          >
            <Ionicons name="warning-outline" size={18} color="#8A4B00" />
            <View style={{ flex: 1 }}>
              <Text style={styles.emailWarningTitle}>Add a real email address</Text>
              <Text style={styles.emailWarningBody}>
                Your account uses a placeholder. Add your email so you can
                receive password-reset links.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#8A4B00" />
          </TouchableOpacity>
        ) : null}

        {/* Wallet */}
        <TouchableOpacity
          style={styles.walletBtn}
          onPress={() => router.push("/(expert)/wallet" as any)}
          activeOpacity={0.85}
        >
          <View style={styles.walletBtnLeft}>
            <View style={styles.walletBtnIcon}>
              <Ionicons name="wallet-outline" size={18} color="#fff" />
            </View>
            <Text style={styles.walletBtnText}>My Wallet</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.7)" />
        </TouchableOpacity>

        {/* Role switcher */}
        <RoleSwitcher from="expert" />

        {/* First-time-only coach-mark explaining that this is the expert
            side of the account. Auto-hidden after first dismissal. */}
        <SwitchHintBanner forRole="expert" />

        {/* Quick stats */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{expert?.experienceYears ?? 0}</Text>
            <Text style={styles.statLabel}>Years</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{expert?.rating ?? "—"}</Text>
            <Text style={styles.statLabel}>Rating</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>₹{expert?.consultationFee ?? 0}</Text>
            <Text style={styles.statLabel}>Fee</Text>
          </View>
        </View>

        {/* Profile details */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Profile</Text>
          <View style={styles.sectionCard}>
            <InfoRow icon="card-outline" label="Expert ID" value={expert?.displayCode || expert?.doctorId} />
            <InfoRow icon="person-outline" label="Registered Name" value={expert?.name} />
            <InfoRow icon="location-outline" label="Location" value={[expert?.area, expert?.city].filter(Boolean).join(", ")} />
            <InfoRow icon="pin-outline" label="Pincode" value={expert?.pincode} />
          </View>
        </View>

        {/* Specialties */}
        {expert?.specialties && expert.specialties.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Specialties</Text>
            <View style={styles.tagsBox}>
              {expert.specialties.map((s, i) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Skills */}
        {expert?.skills && expert.skills.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Skills</Text>
            <View style={styles.tagsBox}>
              {expert.skills.map((s, i) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Consultation modes */}
        {expert?.consultationModes && expert.consultationModes.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Consultation Modes</Text>
            <View style={styles.tagsBox}>
              {expert.consultationModes.map((s, i) => (
                <View key={i} style={[styles.tag, { backgroundColor: "#FFF0E6" }]}>
                  <Text style={[styles.tagText, { color: Colors.primary }]}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Languages */}
        {expert?.languages && expert.languages.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Languages</Text>
            <View style={styles.tagsBox}>
              {expert.languages.map((s, i) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* ── Schedule section ─────────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Schedule</Text>
          <Text style={styles.scheduleSubtitle}>Set the time slots you're available each day</Text>

          {/* Day chips */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.dayRow}
            style={styles.dayRowWrap}
          >
            {DAYS.map(d => {
              const active = activeDay === d;
              const count = dayCount(d);
              return (
                <TouchableOpacity
                  key={d}
                  onPress={() => setActiveDay(d)}
                  style={[styles.dayChip, active && styles.dayChipActive]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.dayChipText, active && styles.dayChipTextActive]}>
                    {d.slice(0, 3)}
                  </Text>
                  {count > 0 && (
                    <View style={[styles.countBadge, active && styles.countBadgeActive]}>
                      <Text style={[styles.countBadgeText, active && styles.countBadgeTextActive]}>{count}</Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Slot grid */}
          <Text style={styles.sectionLabel}>{activeDay} — tap to toggle slots</Text>
          <View style={styles.slotGrid}>
            {TIME_SLOTS.map(slot => {
              const selected = schedule[activeDay]?.has(slot);
              return (
                <TouchableOpacity
                  key={slot}
                  onPress={() => toggle(activeDay, slot)}
                  style={[styles.slot, selected && styles.slotSelected]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.slotText, selected && styles.slotTextSelected]}>{slot}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Save / Reset */}
          <View style={styles.actionsRow}>
            <TouchableOpacity
              onPress={resetSchedule}
              style={styles.resetBtn}
              disabled={!isDirty}
              activeOpacity={0.85}
            >
              <Text style={[styles.resetText, !isDirty && { opacity: 0.4 }]}>Reset</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => saveMutation.mutate()}
              style={[styles.saveBtn, (!isDirty || saveMutation.isPending) && styles.saveBtnDisabled]}
              disabled={!isDirty || saveMutation.isPending}
              activeOpacity={0.85}
            >
              {saveMutation.isPending ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <>
                  <Ionicons name="save-outline" size={16} color="#fff" />
                  <Text style={styles.saveText}>Save Changes</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
        {/* ─────────────────────────────────────────────────────────────── */}

        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.85}>
          <Ionicons name="log-out-outline" size={18} color={Colors.error} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scroll: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 20 },
  headerCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, alignItems: "center", marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  avatar: { width: 84, height: 84, borderRadius: 42, marginBottom: 12, backgroundColor: Colors.surface },
  avatarFallback: { alignItems: "center", justifyContent: "center", backgroundColor: Colors.primary },
  avatarInitials: { color: "#fff", fontFamily: "Inter_700Bold", fontSize: 30 },
  name: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center" },
  role: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  email: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 6 },
  editProfileBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 14, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: "#FFF0E6", borderRadius: 18 },
  editProfileText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  emailWarning: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FFF4E5", borderWidth: 1, borderColor: "#FFB74D", borderRadius: 12, padding: 14, marginBottom: 16 },
  emailWarningTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: "#8A4B00" },
  emailWarningBody: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#8A4B00", marginTop: 2, lineHeight: 16 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 16 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 14, paddingVertical: 14, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 },
  statValue: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 2 },
  section: { marginBottom: 18 },
  sectionTitle: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10, paddingHorizontal: 4 },
  sectionCard: { backgroundColor: "#fff", borderRadius: 14, paddingHorizontal: 16, paddingVertical: 6, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 },
  infoRow: { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  infoIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginRight: 12 },
  infoLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  infoValue: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, marginTop: 2 },
  tagsBox: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tag: { backgroundColor: "#fff", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: Colors.border },
  tagText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  walletBtn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 10, shadowColor: Colors.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  walletBtnLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
  walletBtnIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  walletBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  logoutBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#fff", borderWidth: 1, borderColor: "#FFEBEE", borderRadius: 14, paddingVertical: 14, marginTop: 8 },
  logoutText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.error },
  // Schedule styles
  scheduleSubtitle: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: -6, marginBottom: 12, paddingHorizontal: 4 },
  dayRowWrap: { marginBottom: 16 },
  dayRow: { gap: 8, alignItems: "center" },
  dayChip: { flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  dayChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dayChipText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  dayChipTextActive: { color: "#fff" },
  countBadge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  countBadgeActive: { backgroundColor: "#fff" },
  countBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  countBadgeTextActive: { color: Colors.primary },
  sectionLabel: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 12 },
  slotGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  slot: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  slotSelected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  slotText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  slotTextSelected: { color: "#fff" },
  actionsRow: { flexDirection: "row", gap: 12, marginTop: 20, alignItems: "center", justifyContent: "flex-end" },
  resetBtn: { paddingVertical: 12, paddingHorizontal: 18 },
  resetText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, paddingVertical: 14, paddingHorizontal: 22, borderRadius: 14 },
  saveBtnDisabled: { opacity: 0.5 },
  saveText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
