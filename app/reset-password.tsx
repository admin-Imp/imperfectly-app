import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Platform,
  ScrollView,
  Image,
} from "react-native";
import { useRouter, useLocalSearchParams, Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

const logoImage = require("@/assets/logo.png");

export default function ResetPasswordScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { token, type } = useLocalSearchParams<{ token?: string; type?: string }>();
  const isExpert = type === "expert";
  const resetEndpoint = isExpert
    ? "/api/expert/reset-password"
    : "/api/auth/reset-password";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const tokenMissing = !token || typeof token !== "string" || token.length < 8;

  const handleReset = async () => {
    if (tokenMissing) {
      setError("This reset link is invalid. Please request a new one.");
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
      await apiRequest("POST", resetEndpoint, {
        token,
        newPassword,
      });
      setDone(true);
      setTimeout(() => {
        router.replace({
          pathname: "/(auth)/login",
          params: isExpert
            ? { resetSuccess: "1", mode: "expert" }
            : { resetSuccess: "1" },
        });
      }, 1500);
    } catch (e: any) {
      const msg = e?.message || "";
      if (msg.includes("400")) {
        setError("This reset link is invalid or has expired. Please request a new one.");
      } else {
        setError("Something went wrong. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const topInset = Platform.OS === "web" ? 67 : insets.top;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.container, { paddingTop: topInset }]}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
        >
          <View style={styles.header}>
            <Image source={logoImage} style={styles.logo} resizeMode="contain" />
            <Text style={styles.title}>Set a new password</Text>
            <Text style={styles.subtitle}>
              Choose a new password for your Imperfectly account.
            </Text>
          </View>

          {tokenMissing ? (
            <View style={styles.form}>
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={20} color={Colors.error} />
                <Text style={styles.errorBoxText}>
                  This reset link is invalid. Please request a new one from the
                  Forgot Password screen.
                </Text>
              </View>
              <TouchableOpacity
                style={styles.button}
                onPress={() =>
                  router.replace({
                    pathname: "/(auth)/forgot-password",
                    params: isExpert ? { mode: "expert" } : {},
                  })
                }
                testID="reset-request-new"
              >
                <Text style={styles.buttonText}>Request a new link</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.linkButton}
                onPress={() =>
                  router.replace({
                    pathname: "/(auth)/login",
                    params: isExpert ? { mode: "expert" } : {},
                  })
                }
              >
                <Text style={styles.linkText}>
                  Back to <Text style={styles.linkAccent}>Sign In</Text>
                </Text>
              </TouchableOpacity>
            </View>
          ) : done ? (
            <View style={styles.form}>
              <View style={styles.successBox}>
                <Ionicons name="checkmark-circle" size={20} color={Colors.primary} />
                <Text style={styles.successText} testID="reset-done">
                  Password reset successfully! Redirecting you to sign in…
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.form}>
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
                    testID="reset-new-password"
                    autoCapitalize="none"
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
                  testID="reset-confirm-password"
                  autoCapitalize="none"
                />
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <TouchableOpacity
                style={[styles.button, loading && styles.buttonDisabled]}
                onPress={handleReset}
                disabled={loading}
                testID="reset-submit"
              >
                {loading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.buttonText}>Reset Password</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.linkButton}
                onPress={() =>
                  router.replace({
                    pathname: "/(auth)/login",
                    params: isExpert ? { mode: "expert" } : {},
                  })
                }
              >
                <Text style={styles.linkText}>
                  Back to <Text style={styles.linkAccent}>Sign In</Text>
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { flexGrow: 1, padding: 24 },
  header: { marginBottom: 36, marginTop: 24, alignItems: "center" },
  logo: { width: 80, height: 80, marginBottom: 16 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8, textAlign: "center" },
  subtitle: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  form: { gap: 18 },
  inputGroup: { gap: 6 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  input: { backgroundColor: Colors.surface, borderWidth: 2, borderColor: Colors.border, borderRadius: 14, padding: 16, fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  passwordContainer: { position: "relative" as const },
  passwordInput: {},
  eyeButton: { position: "absolute", right: 16, top: 0, bottom: 0, justifyContent: "center", alignItems: "center", width: 40 },
  error: { fontSize: 14, color: Colors.error, fontFamily: "Inter_500Medium", textAlign: "center" },
  errorBox: {
    flexDirection: "row",
    backgroundColor: Colors.error + "10",
    borderWidth: 1,
    borderColor: Colors.error + "30",
    borderRadius: 14,
    padding: 16,
    gap: 12,
    alignItems: "flex-start",
  },
  errorBoxText: { flex: 1, fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, lineHeight: 20 },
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
  successText: { flex: 1, fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, lineHeight: 20 },
  button: { backgroundColor: Colors.primary, borderRadius: 14, padding: 18, alignItems: "center", marginTop: 4 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  linkButton: { alignItems: "center", padding: 16 },
  linkText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  linkAccent: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
});
