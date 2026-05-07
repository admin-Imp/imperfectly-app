import React, { useState, useEffect, useRef } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, Alert, Platform,
  ScrollView, ActivityIndicator, TextInput, KeyboardAvoidingView,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as WebBrowser from "expo-web-browser";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import TopBar from "@/components/TopBar";
import { apiRequest } from "@/lib/query-client";

const PORTAL_BASE  = "https://portal.imperfectly.co";
const SSO_TIMEOUT  = 9000;
const LOCK_KEY     = "portal_lock_password_v1";

// ── SecureStore helpers ───────────────────────────────────────────────────────

async function getStoredPw(): Promise<string | null> {
  try { return await AsyncStorage.getItem(LOCK_KEY); } catch { return null; }
}
async function saveStoredPw(pw: string) {
  await AsyncStorage.setItem(LOCK_KEY, pw);
}
async function clearStoredPw() {
  await AsyncStorage.removeItem(LOCK_KEY);
}

// ── SSO helper ────────────────────────────────────────────────────────────────

async function fetchSsoToken(): Promise<string | null> {
  const ctrl  = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("timeout")), SSO_TIMEOUT);
  try {
    const res  = await apiRequest("GET", "/api/portal/sso-token", undefined, { signal: ctrl.signal });
    const data = await res.json();
    return data?.token ?? null;
  } catch { return null; }
  finally { clearTimeout(timer); }
}

// ── Lock states ───────────────────────────────────────────────────────────────

type LockState = "loading" | "set-password" | "locked" | "unlocked";

// ── Main screen ───────────────────────────────────────────────────────────────

export default function PortalScreen() {
  const insets = useSafeAreaInsets();
  const [lockState, setLockState]   = useState<LockState>("loading");
  const [pw, setPw]                 = useState("");
  const [confirmPw, setConfirmPw]   = useState("");
  const [pwError, setPwError]       = useState("");
  const [showPw, setShowPw]         = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [portalStatus, setPortalStatus] = useState<"idle" | "loading" | "error">("idle");

  useEffect(() => {
    getStoredPw().then(stored => setLockState(stored ? "locked" : "set-password"));
  }, []);

  // ── Set password ────────────────────────────────────────────────────────────
  const handleSetPassword = async () => {
    setPwError("");
    if (pw.trim().length < 4) { setPwError("Password must be at least 4 characters."); return; }
    if (pw !== confirmPw)      { setPwError("Passwords do not match."); return; }
    await saveStoredPw(pw.trim());
    setPw(""); setConfirmPw("");
    setLockState("unlocked");
  };

  // ── Unlock ──────────────────────────────────────────────────────────────────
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

  // ── Reset password ──────────────────────────────────────────────────────────
  const handleReset = () => {
    Alert.alert(
      "Reset Portal Password",
      "Your current portal password will be removed. You will need to set a new one.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset Password", style: "destructive",
          onPress: async () => {
            await clearStoredPw();
            setPw(""); setConfirmPw(""); setPwError("");
            setLockState("set-password");
          },
        },
      ]
    );
  };

  // ── Change password (from unlocked state) ───────────────────────────────────
  const handleChangePw = () => {
    Alert.alert(
      "Change Portal Password",
      "This will let you set a new portal password.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Continue", onPress: async () => {
            await clearStoredPw();
            setPw(""); setConfirmPw(""); setPwError("");
            setLockState("set-password");
          },
        },
      ]
    );
  };

  // ── Open portal ─────────────────────────────────────────────────────────────
  const openPortal = async () => {
    setPortalStatus("loading");
    try {
      const token = await fetchSsoToken();
      if (!token) {
        setPortalStatus("error");
        Alert.alert(
          "Could Not Open Portal",
          "We were unable to connect right now. Please try again.",
          [
            { text: "Cancel", style: "cancel", onPress: () => setPortalStatus("idle") },
            { text: "Try Again", onPress: openPortal },
          ]
        );
        return;
      }
      const url = `${PORTAL_BASE}/bridge/sso?token=${encodeURIComponent(token)}`;
      if (Platform.OS === "web") { window.open(url, "_blank"); setPortalStatus("idle"); }
      else { await WebBrowser.openBrowserAsync(url); setPortalStatus("idle"); }
    } catch {
      setPortalStatus("error");
      Alert.alert("Error", "Something went wrong. Please try again.", [
        { text: "Cancel", style: "cancel", onPress: () => setPortalStatus("idle") },
        { text: "Try Again", onPress: openPortal },
      ]);
    }
  };

  // ── Loading ─────────────────────────────────────────────────────────────────
  if (lockState === "loading") {
    return (
      <View style={styles.container}>
        <TopBar title="Patient Portal" />
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={Colors.primary} size="large" />
        </View>
      </View>
    );
  }

  // ── Set Password ────────────────────────────────────────────────────────────
  if (lockState === "set-password") {
    return (
      <View style={styles.container}>
        <TopBar title="Patient Portal" />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={[styles.lockScroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
            <View style={styles.lockIconOuter}>
              <LinearGradient colors={[Colors.primary, "#FF9A5C"]} style={styles.lockIconGrad}>
                <Ionicons name="lock-closed-outline" size={36} color="#fff" />
              </LinearGradient>
            </View>
            <Text style={styles.lockTitle}>Secure Your Portal</Text>
            <Text style={styles.lockSubtitle}>
              Set a password to protect access to your Patient Portal. You'll need it each time you open this section.
            </Text>

            <View style={styles.inputGroup}>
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
                <TouchableOpacity onPress={() => setShowPw(p => !p)} style={styles.eyeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Ionicons name={showPw ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Confirm Password</Text>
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
                <TouchableOpacity onPress={() => setShowConfirm(p => !p)} style={styles.eyeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Ionicons name={showConfirm ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
            </View>

            {pwError ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
                <Text style={styles.errorText}>{pwError}</Text>
              </View>
            ) : null}

            <TouchableOpacity style={styles.primaryBtn} onPress={handleSetPassword} activeOpacity={0.85}>
              <Ionicons name="lock-closed" size={16} color="#fff" />
              <Text style={styles.primaryBtnText}>Set Password</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    );
  }

  // ── Locked ──────────────────────────────────────────────────────────────────
  if (lockState === "locked") {
    return (
      <View style={styles.container}>
        <TopBar title="Patient Portal" />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={[styles.lockScroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
            <View style={styles.lockIconOuter}>
              <LinearGradient colors={[Colors.primary, "#FF9A5C"]} style={styles.lockIconGrad}>
                <Ionicons name="lock-closed" size={36} color="#fff" />
              </LinearGradient>
            </View>
            <Text style={styles.lockTitle}>Portal Locked</Text>
            <Text style={styles.lockSubtitle}>
              Enter your portal password to access your health records and appointments.
            </Text>

            <View style={styles.inputGroup}>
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
                <TouchableOpacity onPress={() => setShowPw(p => !p)} style={styles.eyeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Ionicons name={showPw ? "eye-off-outline" : "eye-outline"} size={20} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
            </View>

            {pwError ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={14} color="#C62828" />
                <Text style={styles.errorText}>{pwError}</Text>
              </View>
            ) : null}

            <TouchableOpacity style={styles.primaryBtn} onPress={handleUnlock} activeOpacity={0.85}>
              <Ionicons name="lock-open-outline" size={16} color="#fff" />
              <Text style={styles.primaryBtnText}>Unlock</Text>
            </TouchableOpacity>

            <TouchableOpacity onPress={handleReset} style={styles.resetBtn} activeOpacity={0.7}>
              <Ionicons name="refresh-outline" size={15} color={Colors.textSecondary} />
              <Text style={styles.resetBtnText}>Forgot password? Reset</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    );
  }

  // ── Unlocked — portal content ───────────────────────────────────────────────
  const loading  = portalStatus === "loading";
  const ssoError = portalStatus === "error";

  return (
    <View style={styles.container}>
      <TopBar title="Patient Portal" />
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <Text style={styles.pageSubtitle}>Manage your health journey</Text>

        <LinearGradient
          colors={["#8B7BDB", "#7B6BC4", "#6A5ACD"]}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={styles.heroIconWrap}>
            <Ionicons name="globe-outline" size={48} color="#fff" />
          </View>
          <Text style={styles.heroTitle}>Access Your Portal</Text>
          <Text style={styles.heroDesc}>View health records, schedule appointments, and message your care team securely.</Text>
          {ssoError && <Text style={styles.ssoError}>Connection failed — please try again.</Text>}
          <TouchableOpacity style={styles.heroBtn} onPress={openPortal} disabled={loading} testID="portal-login-btn">
            {loading ? (
              <><ActivityIndicator size="small" color={Colors.textPrimary} /><Text style={styles.heroBtnText}>Opening portal…</Text></>
            ) : ssoError ? (
              <><Ionicons name="refresh-outline" size={16} color={Colors.textPrimary} /><Text style={styles.heroBtnText}>Try Again</Text></>
            ) : (
              <><Text style={styles.heroBtnText}>Login</Text><Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} /></>
            )}
          </TouchableOpacity>
        </LinearGradient>

        <Text style={styles.featuresLabel}>What you can do</Text>
        <View style={styles.featureGrid}>
          {[
            { icon: "shield-checkmark-outline" as const, title: "Secure Access",  desc: "HIPAA compliant portal" },
            { icon: "calendar-outline"          as const, title: "Appointments",   desc: "Schedule & manage visits" },
            { icon: "document-text-outline"     as const, title: "Health Records", desc: "View your full history" },
            { icon: "chatbubbles-outline"        as const, title: "Messaging",      desc: "Contact your care team" },
          ].map((item, i) => (
            <View key={i} style={styles.featureCard}>
              <View style={styles.featureIconWrap}>
                <Ionicons name={item.icon} size={22} color={Colors.primary} />
              </View>
              <Text style={styles.featureTitle}>{item.title}</Text>
              <Text style={styles.featureDesc}>{item.desc}</Text>
            </View>
          ))}
        </View>

        {/* Lock controls */}
        <View style={styles.lockControls}>
          <TouchableOpacity style={styles.lockControlBtn} onPress={handleChangePw} activeOpacity={0.7}>
            <Ionicons name="key-outline" size={15} color={Colors.primary} />
            <Text style={styles.lockControlText}>Change Portal Password</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.lockControlBtn, { borderColor: "#FFCDD2" }]} onPress={handleReset} activeOpacity={0.7}>
            <Ionicons name="lock-closed-outline" size={15} color="#C62828" />
            <Text style={[styles.lockControlText, { color: "#C62828" }]}>Reset & Lock Portal</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },

  // ── Portal content ──
  scrollContent:  { padding: 20, paddingBottom: 48 },
  pageSubtitle:   { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 20 },
  heroCard:       { borderRadius: 20, padding: 28, alignItems: "center" },
  heroIconWrap:   { width: 80, height: 80, borderRadius: 40, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center", marginBottom: 20 },
  heroTitle:      { fontSize: 22, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 8 },
  heroDesc:       { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", textAlign: "center", lineHeight: 20, marginBottom: 24, maxWidth: 280 },
  ssoError:       { fontSize: 13, fontFamily: "Inter_400Regular", color: "rgba(255,220,200,1)", marginBottom: 12, textAlign: "center" },
  heroBtn:        { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 14, paddingHorizontal: 28, borderRadius: 24, minWidth: 100, justifyContent: "center" },
  heroBtnText:    { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  featuresLabel:  { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 28, marginBottom: 14 },
  featureGrid:    { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  featureCard:    { width: "47%", flexGrow: 1, backgroundColor: "#fff", borderRadius: 16, padding: 18, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  featureIconWrap:{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  featureTitle:   { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 4 },
  featureDesc:    { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 16 },
  lockControls:   { marginTop: 28, gap: 10 },
  lockControlBtn: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: Colors.primary + "40", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16 },
  lockControlText:{ fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.primary },

  // ── Lock screens ──
  lockScroll:   { flexGrow: 1, paddingHorizontal: 24, paddingTop: 32 },
  lockIconOuter:{ alignItems: "center", marginBottom: 24 },
  lockIconGrad: { width: 80, height: 80, borderRadius: 40, alignItems: "center", justifyContent: "center" },
  lockTitle:    { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 10 },
  lockSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 21, marginBottom: 32, paddingHorizontal: 8 },

  inputGroup:  { marginBottom: 16 },
  inputLabel:  { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 8 },
  inputRow:    { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderWidth: 1, borderColor: "#E8E8E8", borderRadius: 14, paddingHorizontal: 16 },
  input:       { flex: 1, height: 52, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  eyeBtn:      { paddingLeft: 8 },

  errorBox:  { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFEBEE", borderRadius: 10, padding: 12, marginBottom: 12 },
  errorText: { fontSize: 13, fontFamily: "Inter_400Regular", color: "#C62828", flex: 1 },

  primaryBtn:     { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, marginTop: 8 },
  primaryBtnText: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },

  resetBtn:     { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 20, paddingVertical: 8 },
  resetBtnText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
});
