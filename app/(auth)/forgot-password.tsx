import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Platform, ScrollView, Image } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

const logoImage = require("@/assets/logo.png");

type Step = "email" | "code";

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [displayCode, setDisplayCode] = useState("");
  const [enteredCode, setEnteredCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  const handleRequestCode = async () => {
    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email address");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await apiRequest("POST", "/api/auth/forgot-password", {
        email: email.trim().toLowerCase(),
      });
      const data = await res.json();
      setDisplayCode(data.code);
      setStep("code");
    } catch (e: any) {
      const msg = e.message || "";
      if (msg.includes("404")) {
        setError("No account found with that email");
      } else {
        setError("Something went wrong. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!enteredCode.trim()) {
      setError("Please enter the reset code");
      return;
    }
    if (newPassword.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    setError("");
    try {
      await apiRequest("POST", "/api/auth/reset-password", {
        email: email.trim().toLowerCase(),
        code: enteredCode.trim(),
        newPassword,
      });
      setSuccess("Password reset successfully! Redirecting...");
      setTimeout(() => {
        router.replace({ pathname: "/(auth)/login", params: { resetSuccess: "1" } });
      }, 1500);
    } catch (e: any) {
      const msg = e.message || "";
      if (msg.includes("400")) {
        setError("Invalid or expired reset code");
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
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => {
            if (step === "code") {
              setStep("email");
              setDisplayCode("");
              setEnteredCode("");
              setNewPassword("");
              setConfirmPassword("");
              setError("");
              setSuccess("");
            } else {
              router.canGoBack() ? router.back() : router.replace("/(auth)/login");
            }
          }}
          testID="forgot-back"
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>

        <View style={styles.header}>
          <Image source={logoImage} style={styles.logo} resizeMode="contain" />
          <Text style={styles.title}>
            {step === "email" ? "Forgot Password" : "Reset Password"}
          </Text>
          <Text style={styles.subtitle}>
            {step === "email"
              ? "Enter your email to receive a reset code"
              : "Enter the code and your new password"}
          </Text>
        </View>

        {step === "email" && (
          <View style={styles.form}>
            <View style={styles.inputGroup}>
              <Text style={styles.label}>Email</Text>
              <TextInput
                style={styles.input}
                placeholder="your@email.com"
                placeholderTextColor={Colors.textLight}
                value={email}
                onChangeText={(t) => { setEmail(t); setError(""); }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                testID="forgot-email"
              />
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={handleRequestCode}
              disabled={loading}
              testID="forgot-submit"
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>Send Reset Code</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.linkButton}
              onPress={() => router.canGoBack() ? router.back() : router.replace("/(auth)/login")}
            >
              <Text style={styles.linkText}>
                Back to <Text style={styles.linkAccent}>Sign In</Text>
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {step === "code" && (
          <View style={styles.form}>
            {displayCode ? (
              <View style={styles.codeDisplay}>
                <Ionicons name="key-outline" size={20} color={Colors.primary} />
                <View style={styles.codeInfo}>
                  <Text style={styles.codeLabel}>Your reset code</Text>
                  <Text style={styles.codeValue} testID="reset-code-display">{displayCode}</Text>
                  <Text style={styles.codeNote}>
                    In production, this code would be sent to your email. It expires in 15 minutes.
                  </Text>
                </View>
              </View>
            ) : null}

            <View style={styles.inputGroup}>
              <Text style={styles.label}>Reset Code</Text>
              <TextInput
                style={styles.input}
                placeholder="Enter 6-digit code"
                placeholderTextColor={Colors.textLight}
                value={enteredCode}
                onChangeText={(t) => { setEnteredCode(t); setError(""); }}
                keyboardType="number-pad"
                maxLength={6}
                testID="forgot-code"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>New Password</Text>
              <View style={styles.passwordContainer}>
                <TextInput
                  style={[styles.input, styles.passwordInput]}
                  placeholder="At least 6 characters"
                  placeholderTextColor={Colors.textLight}
                  value={newPassword}
                  onChangeText={(t) => { setNewPassword(t); setError(""); }}
                  secureTextEntry={!showPassword}
                  testID="forgot-new-password"
                />
                <TouchableOpacity
                  style={styles.eyeButton}
                  onPress={() => setShowPassword(!showPassword)}
                >
                  <Ionicons
                    name={showPassword ? "eye-off-outline" : "eye-outline"}
                    size={22}
                    color={Colors.textLight}
                  />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>Confirm Password</Text>
              <TextInput
                style={styles.input}
                placeholder="Re-enter your password"
                placeholderTextColor={Colors.textLight}
                value={confirmPassword}
                onChangeText={(t) => { setConfirmPassword(t); setError(""); }}
                secureTextEntry={!showPassword}
                testID="forgot-confirm-password"
              />
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}
            {success ? <Text style={styles.success}>{success}</Text> : null}

            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={handleResetPassword}
              disabled={loading}
              testID="forgot-reset-submit"
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>Reset Password</Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { flexGrow: 1, padding: 24 },
  backButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center", marginBottom: 8 },
  header: { marginBottom: 36, alignItems: "center" },
  logo: { width: 80, height: 80, marginBottom: 16 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8 },
  subtitle: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  form: { gap: 18 },
  inputGroup: { gap: 6 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  input: { backgroundColor: Colors.surface, borderWidth: 2, borderColor: Colors.border, borderRadius: 14, padding: 16, fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  passwordContainer: { position: "relative" as const },
  passwordInput: {},
  eyeButton: { position: "absolute", right: 16, top: 0, bottom: 0, justifyContent: "center", alignItems: "center", width: 40 },
  error: { fontSize: 14, color: Colors.error, fontFamily: "Inter_500Medium", textAlign: "center" },
  success: { fontSize: 14, color: "#43A047", fontFamily: "Inter_600SemiBold", textAlign: "center" },
  button: { backgroundColor: Colors.primary, borderRadius: 14, padding: 18, alignItems: "center", marginTop: 4 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  linkButton: { alignItems: "center", padding: 16 },
  linkText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  linkAccent: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  codeDisplay: {
    flexDirection: "row",
    backgroundColor: Colors.primary + "08",
    borderWidth: 1,
    borderColor: Colors.primary + "20",
    borderRadius: 14,
    padding: 16,
    gap: 12,
    alignItems: "flex-start",
  },
  codeInfo: { flex: 1 },
  codeLabel: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 4 },
  codeValue: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.primary, letterSpacing: 6, marginBottom: 6 },
  codeNote: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, lineHeight: 16 },
});
