import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Platform, ScrollView, Image } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

const logoImage = require("@/assets/logo.png");

type Mode = "patient" | "expert";

export default function LoginScreen() {
  const { login, loginExpert } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ resetSuccess?: string }>();
  const [mode, setMode] = useState<Mode>("patient");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState(params.resetSuccess === "1" ? "Password reset successfully! Please sign in." : "");

  const handleLogin = async () => {
    if (!email || !password) {
      setError("Please fill in all fields");
      return;
    }
    setLoading(true);
    setError("");
    setSuccessMsg("");
    try {
      if (mode === "expert") {
        await loginExpert(email.trim().toLowerCase(), password);
        router.replace("/(expert)" as any);
      } else {
        await login(email.trim().toLowerCase(), password);
        router.replace("/(tabs)");
      }
    } catch (e: any) {
      const msg = e.message || "";
      if (msg.includes("401")) {
        setError("Invalid email or password");
      } else {
        setError("Something went wrong. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setError("");
    setSuccessMsg("");
  };

  const topInset = Platform.OS === "web" ? 67 : insets.top;

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <View style={styles.header}>
          <Image source={logoImage} style={styles.logo} resizeMode="contain" />
          <Text style={styles.brand}>Imperfectly</Text>
          <Text style={styles.subtitle}>
            {mode === "expert" ? "Expert sign in" : "Welcome back"}
          </Text>
        </View>

        <View style={styles.tabRow}>
          <TouchableOpacity
            style={[styles.tab, mode === "patient" && styles.tabActive]}
            onPress={() => switchMode("patient")}
            activeOpacity={0.85}
          >
            <Ionicons
              name="person-outline"
              size={16}
              color={mode === "patient" ? "#fff" : Colors.textSecondary}
            />
            <Text style={[styles.tabText, mode === "patient" && styles.tabTextActive]}>Patient</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, mode === "expert" && styles.tabActive]}
            onPress={() => switchMode("expert")}
            activeOpacity={0.85}
          >
            <Ionicons
              name="medical-outline"
              size={16}
              color={mode === "expert" ? "#fff" : Colors.textSecondary}
            />
            <Text style={[styles.tabText, mode === "expert" && styles.tabTextActive]}>Expert</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.form}>
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              placeholder={mode === "expert" ? "expert@imperfectly.co" : "your@email.com"}
              placeholderTextColor={Colors.textLight}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              testID="login-email"
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Password</Text>
            <TextInput
              style={styles.input}
              placeholder="Enter your password"
              placeholderTextColor={Colors.textLight}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              testID="login-password"
            />
          </View>

          {successMsg ? (
            <View style={styles.successBanner}>
              <Ionicons name="checkmark-circle" size={18} color="#43A047" />
              <Text style={styles.successText}>{successMsg}</Text>
            </View>
          ) : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleLogin}
            disabled={loading}
            testID="login-button"
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.buttonText}>
                {mode === "expert" ? "Sign In as Expert" : "Sign In"}
              </Text>
            )}
          </TouchableOpacity>

          {mode === "patient" ? (
            <>
              <TouchableOpacity
                style={styles.forgotButton}
                onPress={() => router.push("/(auth)/forgot-password")}
                testID="forgot-password-link"
              >
                <Text style={styles.forgotText}>Forgot Password?</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.linkButton}
                onPress={() => router.push("/(auth)/register")}
              >
                <Text style={styles.linkText}>
                  Don't have an account? <Text style={styles.linkAccent}>Sign Up</Text>
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <View style={styles.expertHint}>
              <Ionicons name="information-circle-outline" size={16} color={Colors.textSecondary} />
              <Text style={styles.expertHintText}>
                Demo experts: sarah@imperfectly.co, arjun@imperfectly.co, priya@imperfectly.co — password{" "}
                <Text style={styles.expertHintCode}>expert123</Text>
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { flexGrow: 1, justifyContent: "center", padding: 24 },
  header: { marginBottom: 28, alignItems: "center" },
  logo: { width: 100, height: 100, marginBottom: 16 },
  brand: { fontSize: 36, fontFamily: "Inter_700Bold", color: Colors.primary, marginBottom: 8 },
  subtitle: { fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  tabRow: {
    flexDirection: "row",
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 4,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  tab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: 10,
  },
  tabActive: {
    backgroundColor: Colors.primary,
  },
  tabText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  tabTextActive: { color: "#fff" },
  form: { gap: 20 },
  inputGroup: { gap: 6 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  input: { backgroundColor: Colors.surface, borderWidth: 2, borderColor: Colors.border, borderRadius: 14, padding: 16, fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  successBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#43A04710",
    borderWidth: 1,
    borderColor: "#43A04730",
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  successText: { fontSize: 14, fontFamily: "Inter_500Medium", color: "#43A047", flex: 1 },
  error: { fontSize: 14, color: Colors.error, fontFamily: "Inter_500Medium", textAlign: "center" },
  button: { backgroundColor: Colors.primary, borderRadius: 14, padding: 18, alignItems: "center", marginTop: 8 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  forgotButton: { alignItems: "center", paddingTop: 12 },
  forgotText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.primary },
  linkButton: { alignItems: "center", padding: 16 },
  linkText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  linkAccent: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  expertHint: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 14,
    marginTop: 8,
  },
  expertHintText: {
    flex: 1,
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  expertHintCode: {
    fontFamily: "Inter_600SemiBold",
    color: Colors.textPrimary,
  },
});
