import React, { useState, useEffect } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, Alert, Platform,
  TextInput, KeyboardAvoidingView, ScrollView, ActivityIndicator, Image, Linking,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, isPast, parseISO } from "date-fns";
import { router } from "expo-router";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";
import { apiRequestWithTimeout } from "@/lib/fetch-with-timeout";

const LOCK_KEY = "portal_lock_password_v1";

const STATUS_COLOR: Record<string, { bg: string; text: string }> = {
  Pending:   { bg: "#FFF8E1", text: "#F57F17" },
  Confirmed: { bg: "#E8F5E9", text: "#2E7D32" },
  Completed: { bg: "#E3F2FD", text: "#1565C0" },
  Cancelled: { bg: "#FFEBEE", text: "#C62828" },
};

async function getStoredPw(): Promise<string | null> {
  try { return await AsyncStorage.getItem(LOCK_KEY); } catch { return null; }
}
async function saveStoredPw(pw: string) {
  await AsyncStorage.setItem(LOCK_KEY, pw);
}
async function clearStoredPw() {
  await AsyncStorage.removeItem(LOCK_KEY);
}

type LockState = "loading" | "set-password" | "locked" | "unlocked";

const TABS = [
  "Appointments",
  "MH History",
  "Medical History",
  "Assessment",
  "Home Work",
  "eRx",
  "Documents",
  "Package",
] as const;
type Tab = (typeof TABS)[number];

function initials(name: string) {
  return name.split(" ").filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase();
}

// ── Appointments tab ─────────────────────────────────────────────────────────
function AppointmentsTab({ user }: { user: any }) {
  const [showHistory, setShowHistory] = useState(false);

  const { data: appointments = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/appointments/user", user?.id],
    queryFn: async ({ signal }) => {
      if (!user?.id) return [];
      const res = await apiRequest("GET", `/api/appointments/user/${user.id}`, undefined, { signal });
      return res.json();
    },
    enabled: !!user?.id,
  });

  const cancelAppointment = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/appointments/${id}?userId=${user?.id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/user", user?.id] });
    },
  });

  const upcoming = appointments.filter((a: any) => {
    const past = isPast(parseISO(a.appointmentDate));
    return !past && a.status !== "Cancelled" && a.status !== "Completed";
  });
  const history = appointments.filter((a: any) => {
    const past = isPast(parseISO(a.appointmentDate));
    return past || a.status === "Cancelled" || a.status === "Completed";
  });

  const label = (a: any) =>
    a.doctorDisplayCode || a.doctorId || a.subcategoryName || a.serviceName || a.packageName || "Booking";

  const handleCancel = (id: number) => {
    if (Platform.OS === "web") {
      if (window.confirm("Cancel this appointment?")) cancelAppointment.mutate(id);
    } else {
      Alert.alert("Cancel Appointment", "Are you sure?", [
        { text: "No", style: "cancel" },
        { text: "Cancel", style: "destructive", onPress: () => cancelAppointment.mutate(id) },
      ]);
    }
  };

  if (isLoading) {
    return (
      <View style={ap.center}>
        <ActivityIndicator color={Colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={ap.scroll} showsVerticalScrollIndicator={false}>

      {/* Upcoming */}
      <Text style={ap.sectionHeader}>UPCOMING</Text>
      {upcoming.length === 0 ? (
        <View style={ap.emptyCard}>
          <Ionicons name="calendar-outline" size={28} color={Colors.textLight} />
          <Text style={ap.emptyText}>No upcoming appointments</Text>
        </View>
      ) : (
        <View style={ap.card}>
          {upcoming.map((item: any, i: number) => {
            const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Pending"];
            return (
              <View key={item.id}>
                {i > 0 && <View style={ap.divider} />}
                <View style={ap.row}>
                  <View style={ap.iconWrap}>
                    <Ionicons name="calendar" size={17} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={ap.apptName} numberOfLines={1}>{label(item)}</Text>
                    <Text style={ap.apptSub}>{item.appointmentDate} · {item.appointmentTime} · {item.mode}</Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
                      <View style={[ap.badge, { backgroundColor: sc.bg }]}>
                        <Text style={[ap.badgeText, { color: sc.text }]}>{item.status}</Text>
                      </View>
                      {(item.status === "Pending" || item.status === "Confirmed") && (
                        <>
                          <TouchableOpacity
                            style={ap.actionChip}
                            onPress={() => {
                              const p: Record<string, string> =
                                item.doctorId      ? { doctorId:      String(item.doctorId)      }
                              : item.subcategoryId ? { subcategoryId: String(item.subcategoryId) }
                              : item.serviceId     ? { serviceId:     String(item.serviceId)     }
                              : item.packageId     ? { packageId:     String(item.packageId)     }
                              : {};
                              router.push({ pathname: "/appointments/book", params: p });
                            }}
                          >
                            <Ionicons name="pencil-outline" size={12} color={Colors.primary} />
                            <Text style={[ap.actionChipText, { color: Colors.primary }]}>Reschedule</Text>
                          </TouchableOpacity>
                          <TouchableOpacity style={[ap.actionChip, { borderColor: "#FFCDD2" }]} onPress={() => handleCancel(item.id)}>
                            <Ionicons name="close-outline" size={12} color={Colors.error} />
                            <Text style={[ap.actionChipText, { color: Colors.error }]}>Cancel</Text>
                          </TouchableOpacity>
                        </>
                      )}
                    </View>
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* History */}
      <TouchableOpacity style={ap.historyHeader} onPress={() => setShowHistory(v => !v)} activeOpacity={0.75}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Ionicons name="time-outline" size={16} color={Colors.textSecondary} />
          <Text style={ap.sectionHeader}>HISTORY</Text>
          {history.length > 0 && (
            <View style={ap.countBadge}>
              <Text style={ap.countText}>{history.length}</Text>
            </View>
          )}
        </View>
        <Ionicons name={showHistory ? "chevron-up" : "chevron-down"} size={16} color={Colors.textSecondary} />
      </TouchableOpacity>

      {showHistory && (
        history.length === 0 ? (
          <View style={ap.emptyCard}>
            <Text style={ap.emptyText}>No past appointments</Text>
          </View>
        ) : (
          <View style={ap.card}>
            {history.map((item: any, i: number) => {
              const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Completed"];
              return (
                <View key={item.id}>
                  {i > 0 && <View style={ap.divider} />}
                  <View style={[ap.row, { opacity: 0.75 }]}>
                    <View style={[ap.iconWrap, { backgroundColor: "#F5F0ED" }]}>
                      <Ionicons name="calendar-outline" size={17} color={Colors.textSecondary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={ap.apptName} numberOfLines={1}>{label(item)}</Text>
                      <Text style={ap.apptSub}>{item.appointmentDate} · {item.appointmentTime}</Text>
                    </View>
                    <View style={[ap.badge, { backgroundColor: sc.bg }]}>
                      <Text style={[ap.badgeText, { color: sc.text }]}>{item.status}</Text>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )
      )}

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}
const ap = StyleSheet.create({
  scroll:       { padding: 16, paddingBottom: 40 },
  center:       { flex: 1, alignItems: "center", justifyContent: "center" },
  bookBtn:      { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, marginBottom: 22,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.25, shadowRadius: 6, elevation: 3 },
  bookBtnText:  { fontSize: 15, fontFamily: "Inter_700Bold", color: "#fff" },
  sectionHeader:{ fontSize: 11, fontFamily: "Inter_700Bold", color: Colors.textSecondary, letterSpacing: 1, marginBottom: 8, paddingLeft: 2 },
  historyHeader:{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10, marginBottom: 8, paddingHorizontal: 2 },
  card:         { backgroundColor: "#fff", borderRadius: 16, paddingHorizontal: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1 },
  divider:      { height: 1, backgroundColor: "#F2F2F2" },
  row:          { flexDirection: "row", alignItems: "flex-start", paddingVertical: 14, gap: 14 },
  iconWrap:     { width: 38, height: 38, borderRadius: 19, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center", marginTop: 2 },
  apptName:     { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 3 },
  apptSub:      { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  badge:        { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20 },
  badgeText:    { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  actionChip:   { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  actionChipText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  emptyCard:    { backgroundColor: "#fff", borderRadius: 16, paddingVertical: 28, alignItems: "center", gap: 8, marginBottom: 16 },
  emptyText:    { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  countBadge:   { backgroundColor: Colors.primary + "18", borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  countText:    { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
});

// ── Placeholder tab content ──────────────────────────────────────────────────
function ComingSoonTab({ label }: { label: string }) {
  return (
    <View style={ph.wrap}>
      <View style={ph.iconCircle}>
        <Ionicons name="time-outline" size={32} color={Colors.primary} />
      </View>
      <Text style={ph.title}>{label}</Text>
      <Text style={ph.sub}>This section is coming soon.</Text>
    </View>
  );
}
const ph = StyleSheet.create({
  wrap:       { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60, paddingHorizontal: 32 },
  iconCircle: { width: 72, height: 72, borderRadius: 36, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginBottom: 18 },
  title:      { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8, textAlign: "center" },
  sub:        { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 20 },
});

// ── Main component ───────────────────────────────────────────────────────────
export default function PortalScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [lockState, setLockState]     = useState<LockState>("loading");
  const [pw, setPw]                   = useState("");
  const [confirmPw, setConfirmPw]     = useState("");
  const [pwError, setPwError]         = useState("");
  const [showPw, setShowPw]           = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [activeTab, setActiveTab]     = useState<Tab>("Appointments");
  const [portalLoading, setPortalLoading] = useState(false);

  const {
    data: activationData,
    isLoading: activationLoading,
    isError: activationError,
    refetch: refetchActivation,
  } = useQuery<{ activated: boolean }>({
    queryKey: ["/api/portal/activation", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequest("GET", "/api/portal/activation", undefined, { signal });
      return res.json();
    },
    enabled: !!user,
    staleTime: 1000 * 60, // 1 minute
  });

  useEffect(() => {
    if (activationData?.activated) {
      getStoredPw().then(stored => setLockState(stored ? "locked" : "set-password"));
    }
  }, [activationData?.activated]);

  const handleSetPassword = async () => {
    setPwError("");
    if (pw.trim().length < 4) { setPwError("Password must be at least 4 characters."); return; }
    if (pw !== confirmPw)      { setPwError("Passwords do not match."); return; }
    await saveStoredPw(pw.trim());
    setPw(""); setConfirmPw("");
    setLockState("unlocked");
  };

  const handleUnlock = async () => {
    setPwError("");
    const stored = await getStoredPw();
    if (pw.trim() === stored) {
      setPw("");
      setLockState("unlocked");
    } else {
      setPwError("Incorrect password. Please try again.");
    }
  };

  const handleReset = () => {
    Alert.alert(
      "Reset Portal Password",
      "Your portal password will be removed. You will need to set a new one.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset", style: "destructive",
          onPress: async () => {
            await clearStoredPw();
            setPw(""); setConfirmPw(""); setPwError("");
            setLockState("set-password");
          },
        },
      ]
    );
  };

  const handleLock = () => {
    setPw(""); setPwError("");
    setLockState("locked");
  };

  const PORTAL_URL = "https://portal.imperfectly.co";

  /**
   * Fetches a short-lived SSO token before opening the external patient portal,
   * so the user is logged in automatically.  Uses apiRequestWithTimeout so the
   * button cannot spin indefinitely — the fetch is aborted after 9 seconds and
   * falls back to the direct portal URL rather than leaving a stuck spinner.
   */
  const handleOpenPortal = async () => {
    if (portalLoading) return;
    setPortalLoading(true);
    try {
      const res  = await apiRequestWithTimeout("GET", "/api/portal/sso-token");
      const body = await res.json() as { token: string | null };
      const url  = body.token
        ? `${PORTAL_URL}/bridge/sso?token=${encodeURIComponent(body.token)}`
        : PORTAL_URL;
      if (Platform.OS === "web") {
        window.open(url, "_blank", "noopener,noreferrer");
      } else {
        await Linking.openURL(url);
      }
    } catch (err: any) {
      const isTimeout = err?.name === "AbortError";
      if (Platform.OS === "web") {
        window.open(PORTAL_URL, "_blank", "noopener,noreferrer");
      } else if (isTimeout) {
        Alert.alert(
          "Connection Timeout",
          "Could not reach the portal in time. Opening the portal directly.",
          [{ text: "Open", onPress: () => Linking.openURL(PORTAL_URL).catch(() => {}) },
           { text: "Cancel", style: "cancel" }],
        );
      } else {
        Linking.openURL(PORTAL_URL).catch(() => {});
      }
    } finally {
      setPortalLoading(false);
    }
  };

  // ── Activation loading ───────────────────────────────────────────────────────
  if (activationLoading) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={Colors.primary} size="large" />
      </View>
    );
  }

  // ── Activation error ─────────────────────────────────────────────────────────
  if (activationError) {
    return (
      <View style={[styles.center, { paddingTop: insets.top, paddingHorizontal: 36 }]}>
        <View style={styles.errorIconCircle}>
          <Ionicons name="cloud-offline-outline" size={38} color={Colors.primary} />
        </View>
        <Text style={styles.inactiveTitle}>Couldn't Load Portal</Text>
        <Text style={styles.inactiveSub}>
          There was a problem connecting to the portal. Please check your connection and try again.
        </Text>
        <TouchableOpacity
          style={styles.inactiveBtn}
          onPress={() => refetchActivation()}
          activeOpacity={0.85}
        >
          <Ionicons name="refresh-outline" size={18} color="#fff" />
          <Text style={styles.inactiveBtnText}>Try Again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── Not activated ────────────────────────────────────────────────────────────
  if (!activationData?.activated) {
    return (
      <View style={[styles.center, { paddingTop: insets.top, paddingHorizontal: 36 }]}>
        <LinearGradient
          colors={[Colors.primary + "22", Colors.primary + "08"]}
          style={styles.inactiveIconCircle}
        >
          <Ionicons name="lock-closed-outline" size={38} color={Colors.primary} />
        </LinearGradient>
        <Text style={styles.inactiveTitle}>Portal Not Activated</Text>
        <Text style={styles.inactiveSub}>
          Book any service to explore our Portal.
        </Text>
        <TouchableOpacity
          style={styles.inactiveBtn}
          onPress={() => router.push("/(tabs)/")}
          activeOpacity={0.85}
        >
          <Ionicons name="calendar-outline" size={18} color="#fff" />
          <Text style={styles.inactiveBtnText}>Book a Service</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── Lock-state loading (activated but AsyncStorage not yet read) ─────────────
  if (lockState === "loading") {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={Colors.primary} size="large" />
      </View>
    );
  }

  // ── Set Password ────────────────────────────────────────────────────────────
  if (lockState === "set-password") {
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "#FBF7F4" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={[styles.lockScroll, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 36 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <LinearGradient colors={[Colors.primary, "#FF9A5C"]} style={styles.lockIconGrad}>
            <Ionicons name="lock-closed-outline" size={38} color="#fff" />
          </LinearGradient>

          <Text style={styles.lockTitle}>Secure Your Portal</Text>
          <Text style={styles.lockSubtitle}>
            Set a password to protect this section. You'll need to enter it each time you open the Portal.
          </Text>

          <Text style={styles.inputLabel}>New Password</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="At least 4 characters"
              placeholderTextColor={Colors.textLight}
              secureTextEntry={!showPw}
              value={pw}
              onChangeText={v => { setPw(v); setPwError(""); }}
              autoCapitalize="none"
              returnKeyType="next"
            />
            <TouchableOpacity onPress={() => setShowPw(p => !p)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name={showPw ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.inputLabel, { marginTop: 16 }]}>Confirm Password</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="Re-enter password"
              placeholderTextColor={Colors.textLight}
              secureTextEntry={!showConfirm}
              value={confirmPw}
              onChangeText={v => { setConfirmPw(v); setPwError(""); }}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={handleSetPassword}
            />
            <TouchableOpacity onPress={() => setShowConfirm(p => !p)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name={showConfirm ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {!!pwError && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
              <Text style={styles.errorText}>{pwError}</Text>
            </View>
          )}

          <TouchableOpacity style={styles.primaryBtn} onPress={handleSetPassword} activeOpacity={0.85}>
            <Ionicons name="lock-closed" size={16} color="#fff" />
            <Text style={styles.primaryBtnText}>Set Password</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ── Locked ──────────────────────────────────────────────────────────────────
  if (lockState === "locked") {
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: "#FBF7F4" }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={[styles.lockScroll, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 36 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <LinearGradient colors={[Colors.primary, "#FF9A5C"]} style={styles.lockIconGrad}>
            <Ionicons name="lock-closed" size={38} color="#fff" />
          </LinearGradient>

          <Text style={styles.lockTitle}>Portal Locked</Text>
          <Text style={styles.lockSubtitle}>Enter your password to access the portal.</Text>

          <Text style={styles.inputLabel}>Password</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="Enter your password"
              placeholderTextColor={Colors.textLight}
              secureTextEntry={!showPw}
              value={pw}
              onChangeText={v => { setPw(v); setPwError(""); }}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={handleUnlock}
              autoFocus
            />
            <TouchableOpacity onPress={() => setShowPw(p => !p)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name={showPw ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {!!pwError && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
              <Text style={styles.errorText}>{pwError}</Text>
            </View>
          )}

          <TouchableOpacity style={styles.primaryBtn} onPress={handleUnlock} activeOpacity={0.85}>
            <Ionicons name="lock-open-outline" size={16} color="#fff" />
            <Text style={styles.primaryBtnText}>Unlock</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={handleReset} style={styles.resetBtn} activeOpacity={0.7}>
            <Ionicons name="refresh-outline" size={14} color={Colors.textSecondary} />
            <Text style={styles.resetBtnText}>Forgot password? Reset</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ── Unlocked ─────────────────────────────────────────────────────────────────
  return (
    <View style={{ flex: 1, backgroundColor: "#F2F2F7" }}>

      {/* Orange hero header */}
      <View style={[styles.hero, { paddingTop: insets.top + 10 }]}>
        {/* Top row: title + portal button + lock */}
        <View style={styles.heroTopRow}>
          <Text style={styles.heroPageTitle}>Patient Profile</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, position: "absolute", right: 0 }}>
            <TouchableOpacity
              onPress={handleOpenPortal}
              style={styles.portalBtn}
              activeOpacity={0.7}
              disabled={portalLoading}
            >
              {portalLoading
                ? <ActivityIndicator size="small" color="#fff" style={{ width: 13, height: 13 }} />
                : <Ionicons name="open-outline" size={13} color="#fff" />}
              <Text style={styles.lockBtnText}>Portal</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleLock} style={styles.lockBtn} activeOpacity={0.7}>
              <Ionicons name="lock-closed-outline" size={15} color="#fff" />
              <Text style={styles.lockBtnText}>Lock</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Avatar + info row */}
        <View style={styles.heroInfoRow}>
          {user?.profileImage ? (
            <Image source={{ uri: user.profileImage }} style={styles.heroAvatar} />
          ) : (
            <View style={styles.heroAvatarFallback}>
              <Text style={styles.heroAvatarInitials}>{user ? initials(user.fullName) : "?"}</Text>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.heroName}>{user?.fullName ?? "—"}</Text>
            {!!user?.age && (
              <Text style={styles.heroMeta}>{user.age} yrs</Text>
            )}
            {!!user?.email && (
              <Text style={styles.heroMeta} numberOfLines={1}>{user.email}</Text>
            )}
          </View>
        </View>
      </View>

      {/* Sliding tab bar */}
      <View style={styles.tabBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabBarScroll}
        >
          {TABS.map(tab => {
            const active = tab === activeTab;
            return (
              <TouchableOpacity
                key={tab}
                style={styles.tabItem}
                onPress={() => setActiveTab(tab)}
                activeOpacity={0.75}
              >
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab}</Text>
                {active && <View style={styles.tabUnderline} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Tab content */}
      <View style={{ flex: 1 }}>
        {activeTab === "Appointments"
          ? <AppointmentsTab user={user} />
          : <ComingSoonTab label={activeTab} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FBF7F4" },

  lockScroll:   { flexGrow: 1, paddingHorizontal: 28, alignItems: "center" },
  lockIconGrad: { width: 88, height: 88, borderRadius: 44, alignItems: "center", justifyContent: "center", marginBottom: 28,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.35, shadowRadius: 12, elevation: 6 },
  lockTitle:    { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 10 },
  lockSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 21, marginBottom: 32, paddingHorizontal: 8 },

  inputLabel: { alignSelf: "flex-start", fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 8, width: "100%" },
  inputRow:   { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderWidth: 1, borderColor: "#E8E8E8", borderRadius: 14, paddingHorizontal: 16, width: "100%", marginBottom: 4 },
  input:      { flex: 1, height: 52, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },

  errorBox:  { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginTop: 8, width: "100%" },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },

  primaryBtn:     { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, marginTop: 24, width: "100%",
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  primaryBtnText: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },

  resetBtn:     { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 20, paddingVertical: 8 },
  resetBtnText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  // Hero header
  hero:          { backgroundColor: Colors.primary, paddingHorizontal: 20, paddingBottom: 22 },
  heroTopRow:    { flexDirection: "row", alignItems: "center", justifyContent: "center", marginBottom: 18, position: "relative" },
  heroPageTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: "#fff" },
  portalBtn:     { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: "rgba(255,255,255,0.45)", backgroundColor: "rgba(255,255,255,0.15)" },
  lockBtn:       { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: "rgba(255,255,255,0.45)", backgroundColor: "rgba(255,255,255,0.15)" },
  lockBtnText:   { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },

  heroInfoRow:          { flexDirection: "row", alignItems: "center", gap: 16 },
  heroAvatar:           { width: 72, height: 72, borderRadius: 36, borderWidth: 2, borderColor: "rgba(255,255,255,0.5)" },
  heroAvatarFallback:   { width: 72, height: 72, borderRadius: 36, backgroundColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "rgba(255,255,255,0.4)" },
  heroAvatarInitials:   { fontSize: 26, fontFamily: "Inter_700Bold", color: "#fff" },
  heroName:             { fontSize: 20, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 4 },
  heroMeta:             { fontSize: 13, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", marginBottom: 2 },

  // Inactive (not activated) screen
  inactiveIconCircle: { width: 88, height: 88, borderRadius: 44, alignItems: "center", justifyContent: "center", marginBottom: 24 },
  errorIconCircle:    { width: 88, height: 88, borderRadius: 44, backgroundColor: Colors.primary + "18", alignItems: "center", justifyContent: "center", marginBottom: 24 },
  inactiveTitle:      { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10, textAlign: "center" },
  inactiveSub:        { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22, marginBottom: 32 },
  inactiveBtn:        { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 28 },
  inactiveBtnText:    { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Tab bar
  tabBarWrap:   { backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#EBEBEB" },
  tabBarScroll: { paddingHorizontal: 16, gap: 4 },
  tabItem:      { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 0, alignItems: "center", minWidth: 80 },
  tabLabel:     { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 10 },
  tabLabelActive: { color: Colors.primary, fontFamily: "Inter_700Bold" },
  tabUnderline: { height: 3, borderRadius: 2, backgroundColor: Colors.primary, alignSelf: "stretch", marginTop: -2 },
});
