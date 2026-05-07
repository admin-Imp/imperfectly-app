import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Platform, Image, Alert, ActivityIndicator,
  LayoutAnimation, UIManager, Animated,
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

// Enable LayoutAnimation on Android
if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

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

// ── Collapsible Card ────────────────────────────────────────────────────────
function CollapsibleCard({
  title,
  icon,
  defaultOpen = false,
  badge,
  onEdit,
  children,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  defaultOpen?: boolean;
  badge?: string | number;
  onEdit?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const rot = useRef(new Animated.Value(defaultOpen ? 1 : 0)).current;

  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    const next = !open;
    setOpen(next);
    Animated.timing(rot, {
      toValue: next ? 1 : 0,
      duration: 200,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  };

  const chevronRot = rot.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] });

  return (
    <View style={card.wrap}>
      <TouchableOpacity style={card.header} onPress={toggle} activeOpacity={0.85}>
        <View style={card.headerLeft}>
          <View style={card.iconWrap}>
            <Ionicons name={icon} size={16} color={Colors.primary} />
          </View>
          <Text style={card.title}>{title}</Text>
          {badge !== undefined && badge !== "" ? (
            <View style={card.badge}>
              <Text style={card.badgeText}>{badge}</Text>
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {onEdit ? (
            <TouchableOpacity
              onPress={e => { e.stopPropagation?.(); onEdit(); }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={card.editBtn}
              activeOpacity={0.75}
            >
              <Ionicons name="create-outline" size={13} color={Colors.primary} />
              <Text style={card.editBtnText}>Edit</Text>
            </TouchableOpacity>
          ) : null}
          <Animated.View style={{ transform: [{ rotate: chevronRot }] }}>
            <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
          </Animated.View>
        </View>
      </TouchableOpacity>
      {open ? (
        <View style={card.body}>
          <View style={card.divider} />
          {children}
        </View>
      ) : null}
    </View>
  );
}
// ───────────────────────────────────────────────────────────────────────────

const InfoRow = ({
  icon, label, value,
}: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string | number | null | undefined }) => {
  if (value === null || value === undefined || value === "") return null;
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIcon}>
        <Ionicons name={icon} size={15} color={Colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue}>{String(value)}</Text>
      </View>
    </View>
  );
};

export default function ExpertProfile() {
  const { expert, logout, updateExpert } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const qc = useQueryClient();

  // ── Schedule state ───────────────────────────────────────────────────────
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
  const totalScheduledSlots = DAYS.reduce((acc, d) => acc + dayCount(d), 0);
  // ────────────────────────────────────────────────────────────────────────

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
    .split(" ").filter(Boolean).slice(0, 2)
    .map((p: string) => p[0]).join("").toUpperCase();

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* ── Header card ─────────────────────────────────────────────── */}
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
                Your account uses a placeholder. Add your email so you can receive password-reset links.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#8A4B00" />
          </TouchableOpacity>
        ) : null}

        {/* ── Wallet ──────────────────────────────────────────────────── */}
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

        {/* ── Role switcher ────────────────────────────────────────────── */}
        <RoleSwitcher from="expert" />
        <SwitchHintBanner forRole="expert" />

        {/* ── Quick stats ──────────────────────────────────────────────── */}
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

        {/* ── Collapsible sections ─────────────────────────────────────── */}

        {/* Profile details */}
        <CollapsibleCard
          title="Profile"
          icon="person-circle-outline"
          defaultOpen
          onEdit={() => router.push("/(expert)/edit-profile" as any)}
        >
          <InfoRow icon="card-outline" label="Expert ID" value={expert?.displayCode || expert?.doctorId} />
          <InfoRow icon="person-outline" label="Registered Name" value={expert?.name} />
          <InfoRow icon="location-outline" label="Location" value={[expert?.area, expert?.city].filter(Boolean).join(", ")} />
          <InfoRow icon="pin-outline" label="Pincode" value={expert?.pincode} />
        </CollapsibleCard>

        {/* Specialties */}
        {expert?.specialties && expert.specialties.length > 0 ? (
          <CollapsibleCard
            title="Specialties"
            icon="star-outline"
            badge={expert.specialties.length}
            onEdit={() => router.push("/(expert)/edit-profile" as any)}
          >
            <View style={styles.tagsBox}>
              {expert.specialties.map((s: string, i: number) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </CollapsibleCard>
        ) : null}

        {/* Skills */}
        {expert?.skills && expert.skills.length > 0 ? (
          <CollapsibleCard
            title="Skills"
            icon="flash-outline"
            badge={expert.skills.length}
            onEdit={() => router.push("/(expert)/edit-profile" as any)}
          >
            <View style={styles.tagsBox}>
              {expert.skills.map((s: string, i: number) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </CollapsibleCard>
        ) : null}

        {/* Consultation Modes */}
        {expert?.consultationModes && expert.consultationModes.length > 0 ? (
          <CollapsibleCard
            title="Consultation Modes"
            icon="videocam-outline"
            onEdit={() => router.push("/(expert)/edit-profile" as any)}
          >
            <View style={styles.tagsBox}>
              {expert.consultationModes.map((s: string, i: number) => (
                <View key={i} style={[styles.tag, { backgroundColor: "#FFF0E6", borderColor: "#FFD0B0" }]}>
                  <Text style={[styles.tagText, { color: Colors.primary }]}>{s}</Text>
                </View>
              ))}
            </View>
          </CollapsibleCard>
        ) : null}

        {/* Languages */}
        {expert?.languages && expert.languages.length > 0 ? (
          <CollapsibleCard
            title="Languages"
            icon="language-outline"
            badge={expert.languages.length}
            onEdit={() => router.push("/(expert)/edit-profile" as any)}
          >
            <View style={styles.tagsBox}>
              {expert.languages.map((s: string, i: number) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </CollapsibleCard>
        ) : null}

        {/* Schedule */}
        <CollapsibleCard
          title="Schedule"
          icon="calendar-outline"
          badge={totalScheduledSlots > 0 ? `${totalScheduledSlots} slots` : undefined}
        >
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

          <Text style={styles.dayLabel}>{activeDay} — tap to toggle slots</Text>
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
                  <Ionicons name="save-outline" size={15} color="#fff" />
                  <Text style={styles.saveText}>Save Changes</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </CollapsibleCard>

        {/* ── Sign Out ─────────────────────────────────────────────────── */}
        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.85}>
          <Ionicons name="log-out-outline" size={18} color={Colors.error} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}

// ── Collapsible card styles ─────────────────────────────────────────────────
const card = StyleSheet.create({
  wrap: {
    backgroundColor: "#fff",
    borderRadius: 16,
    marginBottom: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 15,
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "#FFF0E6",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  badge: {
    backgroundColor: "#FFF0E6",
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  editBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FFF0E6",
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  editBtnText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  divider: { height: 1, backgroundColor: "#F0EBE6", marginHorizontal: 16 },
  body: { paddingHorizontal: 16, paddingBottom: 16 },
});

// ── Screen styles ──────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scroll: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 20 },

  // Header
  headerCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, alignItems: "center", marginBottom: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  avatar: { width: 84, height: 84, borderRadius: 42, marginBottom: 12, backgroundColor: Colors.surface },
  avatarFallback: { alignItems: "center", justifyContent: "center", backgroundColor: Colors.primary },
  avatarInitials: { color: "#fff", fontFamily: "Inter_700Bold", fontSize: 30 },
  name: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center" },
  role: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  email: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 6 },
  editProfileBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 14, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: "#FFF0E6", borderRadius: 18 },
  editProfileText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  // Email warning
  emailWarning: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FFF4E5", borderWidth: 1, borderColor: "#FFB74D", borderRadius: 12, padding: 14, marginBottom: 12 },
  emailWarningTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: "#8A4B00" },
  emailWarningBody: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#8A4B00", marginTop: 2, lineHeight: 16 },

  // Wallet
  walletBtn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 10, shadowColor: Colors.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  walletBtnLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
  walletBtnIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  walletBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Stats
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 14 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 14, paddingVertical: 14, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 },
  statValue: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 2 },

  // Info rows (inside Profile card)
  infoRow: { flexDirection: "row", alignItems: "center", paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: "#F0EBE6" },
  infoIcon: { width: 30, height: 30, borderRadius: 10, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginRight: 12 },
  infoLabel: { fontSize: 10, fontFamily: "Inter_500Medium", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.6 },
  infoValue: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, marginTop: 1 },

  // Tags
  tagsBox: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 12 },
  tag: { backgroundColor: "#F7F3F0", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: Colors.border },
  tagText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textPrimary },

  // Schedule
  scheduleSubtitle: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 10, marginBottom: 14 },
  dayRowWrap: { marginBottom: 14 },
  dayRow: { gap: 8, alignItems: "center" },
  dayChip: { flexDirection: "row", alignItems: "center", gap: 6, height: 38, paddingHorizontal: 13, borderRadius: 19, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#F7F3F0" },
  dayChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dayChipText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  dayChipTextActive: { color: "#fff" },
  countBadge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  countBadgeActive: { backgroundColor: "#fff" },
  countBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  countBadgeTextActive: { color: Colors.primary },
  dayLabel: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 12 },
  slotGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  slot: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 11, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#F7F3F0" },
  slotSelected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  slotText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  slotTextSelected: { color: "#fff" },
  actionsRow: { flexDirection: "row", gap: 12, marginTop: 18, alignItems: "center", justifyContent: "flex-end" },
  resetBtn: { paddingVertical: 12, paddingHorizontal: 16 },
  resetText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12 },
  saveBtnDisabled: { opacity: 0.5 },
  saveText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Logout
  logoutBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#fff", borderWidth: 1, borderColor: "#FFEBEE", borderRadius: 14, paddingVertical: 14, marginTop: 4 },
  logoutText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.error },
});
