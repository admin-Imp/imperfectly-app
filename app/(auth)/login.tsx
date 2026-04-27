import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Platform, ScrollView, Image } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

const logoImage = require("@/assets/logo.png");

export default function LoginScreen() {
  const { loginUnified } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ resetSuccess?: string }>();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
      // The unified endpoint figures out whether this is a patient or an
      // expert account and returns the role. We branch on that to land the
      // user on the right home screen — the router could also do this via
      // app/index.tsx's role check, but doing it here means there's no
      // intermediate flicker.
      const role = await loginUnified(email.trim().toLowerCase(), password);
      if (role === "expert") {
        router.replace("/(expert)" as any);
      } else {
        router.replace("/(tabs)");
      }
    } catch (e: any) {
      const msg = e.message || "";
      if (msg.includes("401")) {
        // Single generic message — never reveal whether the email belongs
        // to a patient or an expert account.
        setError("Invalid email or password");
      } else {
        setError("Something went wrong. Please try again.");
      }
    } finally {
      setLoading(false);
    }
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
          <Text style={styles.subtitle}>Welcome back</Text>
        </View>

        <View style={styles.form}>
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              placeholder="your@email.com"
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
            <View style={styles.passwordRow}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                placeholder="Enter your password"
                placeholderTextColor={Colors.textLight}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                testID="login-password"
              />
              <TouchableOpacity
                style={styles.eyeBtn}
                onPress={() => setShowPassword(s => !s)}
                accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                testID="login-password-toggle"
              >
                <Ionicons
                  name={showPassword ? "eye-off-outline" : "eye-outline"}
                  size={22}
                  color={Colors.textSecondary}
                />
              </TouchableOpacity>
            </View>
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
              <Text style={styles.buttonText}>Sign In</Text>
            )}
          </TouchableOpacity>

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
  form: { gap: 20 },
  inputGroup: { gap: 6 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  input: { backgroundColor: Colors.surface, borderWidth: 2, borderColor: Colors.border, borderRadius: 14, padding: 16, fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  passwordRow: { position: "relative", justifyContent: "center" },
  passwordInput: { paddingRight: 52 },
  eyeBtn: {
    position: "absolute",
    right: 8,
    top: 0,
    bottom: 0,
    width: 44,
    alignItems: "center",
    justifyContent: "center",
  },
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
});
