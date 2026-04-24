import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Platform, ScrollView, Image } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

const logoImage = require("@/assets/logo.png");

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mode?: string }>();
  const isExpert = params.mode === "expert";
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  const endpoint = isExpert
    ? "/api/expert/forgot-password"
    : "/api/auth/forgot-password";
  const fallbackSuccessMessage = isExpert
    ? "If an expert account exists for that email, a password reset link has been sent."
    : "If an account exists for that email, a password reset link has been sent.";
  const loginPath = "/(auth)/login";

  const handleRequestReset = async () => {
    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email address");
      return;
    }
    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const res = await apiRequest("POST", endpoint, {
        email: email.trim().toLowerCase(),
      });
      const data = await res.json().catch(() => ({}));
      setSuccess(data?.message || fallbackSuccessMessage);
    } catch (e: any) {
      // The endpoint always returns the same generic 200 to prevent account
      // enumeration, so any error here is a network or server-side fault.
      setError("Something went wrong. Please try again.");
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
            router.canGoBack()
              ? router.back()
              : router.replace({ pathname: loginPath, params: isExpert ? { mode: "expert" } : {} });
          }}
          testID="forgot-back"
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>

        <View style={styles.header}>
          <Image source={logoImage} style={styles.logo} resizeMode="contain" />
          <Text style={styles.title}>
            {isExpert ? "Expert Password Reset" : "Forgot Password"}
          </Text>
          <Text style={styles.subtitle}>
            {isExpert
              ? "Enter the email tied to your expert account and we'll send you a secure link to reset your password."
              : "Enter your email and we'll send you a secure link to reset your password."}
          </Text>
        </View>

        <View style={styles.form}>
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              placeholder="your@email.com"
              placeholderTextColor={Colors.textLight}
              value={email}
              onChangeText={(t) => { setEmail(t); setError(""); setSuccess(""); }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              testID="forgot-email"
              editable={!success}
            />
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}
          {success ? (
            <View style={styles.successBox}>
              <Ionicons name="mail-outline" size={20} color={Colors.primary} />
              <Text style={styles.successText} testID="forgot-success">{success}</Text>
            </View>
          ) : null}

          {!success ? (
            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={handleRequestReset}
              disabled={loading}
              testID="forgot-submit"
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>Send Reset Link</Text>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.button}
              onPress={() => router.replace({ pathname: loginPath, params: isExpert ? { mode: "expert" } : {} })}
              testID="forgot-back-to-login"
            >
              <Text style={styles.buttonText}>Back to Sign In</Text>
            </TouchableOpacity>
          )}

          {!success ? (
            <TouchableOpacity
              style={styles.linkButton}
              onPress={() =>
                router.canGoBack()
                  ? router.back()
                  : router.replace({ pathname: loginPath, params: isExpert ? { mode: "expert" } : {} })
              }
            >
              <Text style={styles.linkText}>
                Back to <Text style={styles.linkAccent}>Sign In</Text>
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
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
  error: { fontSize: 14, color: Colors.error, fontFamily: "Inter_500Medium", textAlign: "center" },
  successBox: {
    flexDirection: "row",
    backgroundColor: Colors.primary + "08",
    borderWidth: 1,
    borderColor: Colors.primary + "20",
    borderRadius: 14,
    padding: 16,
    gap: 12,
    alignItems: "flex-start",
  },
  successText: { flex: 1, fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, lineHeight: 20 },
  button: { backgroundColor: Colors.primary, borderRadius: 14, padding: 18, alignItems: "center", marginTop: 4 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  linkButton: { alignItems: "center", padding: 16 },
  linkText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  linkAccent: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
});
