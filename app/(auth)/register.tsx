import React, { useState, useRef } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView, Dimensions, Platform } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

const { width: SCREEN_WIDTH } = Dimensions.get("window");

const STEPS = [
  { key: "fullName", label: "What's your name?", placeholder: "Full name", keyboard: "default" as const },
  { key: "email", label: "Your email address", placeholder: "your@email.com", keyboard: "email-address" as const },
  { key: "phone", label: "Phone number", placeholder: "(555) 123-4567", keyboard: "phone-pad" as const },
  { key: "age", label: "How old are you?", placeholder: "Age", keyboard: "number-pad" as const },
  { key: "city", label: "What city do you live in?", placeholder: "City", keyboard: "default" as const },
  { key: "zipCode", label: "Your zip code", placeholder: "12345", keyboard: "number-pad" as const },
  { key: "bio", label: "Tell us about yourself", placeholder: "A few words about you...", keyboard: "default" as const, multiline: true },
  { key: "password", label: "Create a password", placeholder: "At least 6 characters", keyboard: "default" as const, secure: true },
];

export default function RegisterScreen() {
  const { register } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const current = STEPS[step];
  const value = form[current.key] || "";

  const updateField = (val: string) => {
    setForm(prev => ({ ...prev, [current.key]: val }));
    setError("");
  };

  const canProceed = () => {
    if (step === 6) return true;
    if (step === 1 && (!value.trim() || !value.includes("@"))) return false;
    if (step === 7 && value.length < 6) return false;
    if (!value.trim()) return false;
    return true;
  };

  const nextStep = async () => {
    if (!canProceed()) {
      if (step === 7) setError("Password must be at least 6 characters");
      else if (step === 1) setError("Please enter a valid email");
      else setError("This field is required");
      return;
    }

    if (step < STEPS.length - 1) {
      setStep(step + 1);
      setError("");
      scrollRef.current?.scrollTo({ x: (step + 1) * SCREEN_WIDTH, animated: true });
    } else {
      setLoading(true);
      setError("");
      try {
        await register({
          fullName: form.fullName?.trim(),
          email: form.email?.trim().toLowerCase(),
          phone: form.phone?.trim(),
          age: form.age?.trim(),
          city: form.city?.trim(),
          zipCode: form.zipCode?.trim(),
          bio: form.bio?.trim() || undefined,
          password: form.password,
        });
        router.replace("/(tabs)");
      } catch (e: any) {
        const msg = e.message || "";
        if (msg.includes("409")) {
          setError("This email is already registered");
        } else if (msg.includes("400")) {
          setError("Please fill in all required fields");
        } else {
          const serverMsg = msg.replace(/^\d+:\s*/, "").replace(/[{}"]/g, "");
          setError(serverMsg || "Registration failed. Please try again.");
        }
      } finally {
        setLoading(false);
      }
    }
  };

  const prevStep = () => {
    if (step > 0) {
      setStep(step - 1);
      setError("");
      scrollRef.current?.scrollTo({ x: (step - 1) * SCREEN_WIDTH, animated: true });
    } else {
      router.canGoBack() ? router.back() : router.replace("/(auth)/login");
    }
  };

  const isRequired = step !== 6;
  const isLast = step === STEPS.length - 1;
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  return (
    <View style={[styles.container, { paddingTop: topInset + 16 }]}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={prevStep} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.progressContainer}>
          {STEPS.map((_, i) => (
            <View key={i} style={[styles.progressDot, i <= step && styles.progressDotActive]} />
          ))}
        </View>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        style={styles.scrollView}
      >
        {STEPS.map((s, i) => (
          <View key={s.key} style={[styles.slide, { width: SCREEN_WIDTH }]}>
            <View style={styles.slideContent}>
              <Text style={styles.stepLabel}>Step {i + 1} of {STEPS.length}</Text>
              <Text style={styles.question}>{s.label}</Text>
              {step === 6 && step === i && (
                <Text style={styles.optional}>Optional</Text>
              )}
              <View style={s.secure ? styles.passwordContainer : undefined}>
                <TextInput
                  style={[
                    styles.input,
                    s.multiline && styles.inputMultiline,
                    s.secure && styles.passwordInput,
                  ]}
                  placeholder={s.placeholder}
                  placeholderTextColor={Colors.textLight}
                  value={form[s.key] || ""}
                  onChangeText={updateField}
                  keyboardType={s.keyboard}
                  secureTextEntry={s.secure ? !showPassword : false}
                  multiline={!!s.multiline}
                  numberOfLines={s.multiline ? 4 : 1}
                  autoCapitalize={s.key === "email" ? "none" : "sentences"}
                  autoFocus={i === 0}
                  testID={`register-${s.key}`}
                />
                {s.secure && (
                  <TouchableOpacity
                    style={styles.eyeButton}
                    onPress={() => setShowPassword(!showPassword)}
                    testID="toggle-password"
                  >
                    <Ionicons
                      name={showPassword ? "eye-off-outline" : "eye-outline"}
                      size={22}
                      color={Colors.textLight}
                    />
                  </TouchableOpacity>
                )}
              </View>
              {error && step === i ? <Text style={styles.error}>{error}</Text> : null}
            </View>
          </View>
        ))}
      </ScrollView>

      <View style={[styles.bottomBar, { paddingBottom: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 16) }]}>
        {step === 6 && (
          <TouchableOpacity onPress={nextStep} style={styles.skipBtn}>
            <Text style={styles.skipText}>Skip</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={[styles.nextButton, loading && styles.buttonDisabled]}
          onPress={nextStep}
          disabled={loading}
          testID="register-next"
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <>
              <Text style={styles.nextText}>{isLast ? "Create Account" : "Continue"}</Text>
              {!isLast && <Ionicons name="arrow-forward" size={20} color="#fff" />}
            </>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, marginBottom: 8 },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  progressContainer: { flexDirection: "row", gap: 6 },
  progressDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.border },
  progressDotActive: { backgroundColor: Colors.primary, width: 24 },
  scrollView: { flex: 1 },
  slide: { flex: 1, justifyContent: "center" },
  slideContent: { paddingHorizontal: 32 },
  stepLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, marginBottom: 12, textTransform: "uppercase", letterSpacing: 0.5 },
  question: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8 },
  optional: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight, marginBottom: 16 },
  input: { backgroundColor: Colors.surface, borderWidth: 2, borderColor: Colors.border, borderRadius: 14, padding: 18, fontSize: 18, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginTop: 24 },
  inputMultiline: { height: 120, textAlignVertical: "top" },
  passwordContainer: { flexDirection: "row", alignItems: "center", marginTop: 24 },
  passwordInput: { flex: 1, marginTop: 0 },
  eyeButton: { position: "absolute", right: 16, top: 0, bottom: 0, justifyContent: "center", alignItems: "center", width: 40 },
  error: { fontSize: 14, color: Colors.error, fontFamily: "Inter_500Medium", marginTop: 12 },
  bottomBar: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: 24, gap: 16, paddingTop: 16 },
  skipBtn: { padding: 14 },
  skipText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  nextButton: { backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, paddingHorizontal: 32, flexDirection: "row", alignItems: "center", gap: 8 },
  buttonDisabled: { opacity: 0.6 },
  nextText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
});
