import React, { useState } from "react";
import { View, Text, TextInput, StyleSheet, ScrollView, TouchableOpacity, Platform, ActivityIndicator, Alert, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, getApiUrl } from "@/lib/query-client";

const EXPERT_TYPES = ["Psychiatrist", "Psychologist", "Therapist", "Counselor", "Coach"];
const MODE_OPTIONS = ["Video Call", "Audio Call", "Chat", "In Clinic", "Home Visit"];

function arrayToText(arr: string[] | undefined | null): string {
  return (arr ?? []).join(", ");
}
function textToArray(t: string): string[] {
  return t.split(",").map(s => s.trim()).filter(Boolean);
}

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

export default function ExpertEditProfile() {
  const { expert, updateExpert } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  const [name, setName] = useState(expert?.name ?? "");
  const [expertType, setExpertType] = useState(expert?.expertType ?? "");
  const [photoUrl, setPhotoUrl] = useState(expert?.photoUrl ?? "");
  const [area, setArea] = useState(expert?.area ?? "");
  const [city, setCity] = useState(expert?.city ?? "");
  const [pincode, setPincode] = useState(expert?.pincode ?? "");
  const [experienceYears, setExperienceYears] = useState(String(expert?.experienceYears ?? ""));
  const [consultationFee, setConsultationFee] = useState(String(expert?.consultationFee ?? ""));
  const [skills, setSkills] = useState(arrayToText(expert?.skills));
  const [specialties, setSpecialties] = useState(arrayToText(expert?.specialties));
  const [languages, setLanguages] = useState(arrayToText(expert?.languages));
  const [modes, setModes] = useState<string[]>(expert?.consultationModes ?? []);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const showAlert = (title: string, msg: string) => {
    if (Platform.OS === "web") window.alert(`${title}\n\n${msg}`);
    else Alert.alert(title, msg);
  };

  const profileMutation = useMutation({
    mutationFn: async () => {
      const payload: any = {
        name: name.trim(),
        expertType: expertType.trim(),
        photoUrl: photoUrl.trim() || null,
        area: area.trim() || null,
        city: city.trim() || null,
        pincode: pincode.trim() || null,
        skills: textToArray(skills),
        specialties: textToArray(specialties),
        languages: textToArray(languages),
        consultationModes: modes,
      };
      const yrs = parseInt(experienceYears, 10);
      if (!Number.isNaN(yrs)) payload.experienceYears = yrs;
      const fee = parseInt(consultationFee, 10);
      if (!Number.isNaN(fee)) payload.consultationFee = fee;
      const res = await apiRequest("PUT", "/api/expert/profile", payload);
      return res.json();
    },
    onSuccess: (data: any) => {
      const { password: _, ...safe } = data ?? {};
      updateExpert(safe);
      qc.invalidateQueries({ queryKey: ["/api/expert/me"] });
      showAlert("Saved", "Your profile has been updated.");
      router.back();
    },
    onError: (e: any) => showAlert("Error", e?.message || "Failed to save profile"),
  });

  const passwordMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/expert/password", {
        currentPassword,
        newPassword,
      });
      return res.json();
    },
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      showAlert("Password Updated", "Your password has been changed.");
    },
    onError: (e: any) => showAlert("Error", e?.message || "Failed to change password"),
  });

  const handleSaveProfile = () => {
    if (!name.trim()) return showAlert("Missing field", "Name is required");
    if (!expertType.trim()) return showAlert("Missing field", "Expert type is required");
    profileMutation.mutate();
  };

  const handleChangePassword = () => {
    if (!newPassword || newPassword.length < 6) {
      return showAlert("Weak password", "Password must be at least 6 characters.");
    }
    if (newPassword !== confirmPassword) {
      return showAlert("Mismatch", "New password and confirmation do not match.");
    }
    passwordMutation.mutate();
  };

  const toggleMode = (m: string) => {
    setModes(prev => prev.includes(m) ? prev.filter(x => x !== m) : [...prev, m]);
  };

  const photoPreview = resolveUrl(photoUrl);

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} activeOpacity={0.7}>
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Edit Profile</Text>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAwareScrollView
        contentContainerStyle={styles.scroll}
        bottomOffset={20}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Photo preview */}
        <View style={styles.photoSection}>
          {photoPreview ? (
            <Image source={{ uri: photoPreview }} style={styles.photo} />
          ) : (
            <View style={[styles.photo, styles.photoFallback]}>
              <Ionicons name="person" size={42} color="#fff" />
            </View>
          )}
          <Text style={styles.photoHint}>Paste a photo URL below to update</Text>
        </View>

        {/* Basic info */}
        <Section title="Basic Info">
          <Field label="Full Name *" value={name} onChangeText={setName} placeholder="Dr. Sarah Patel" />
          <Field label="Photo URL" value={photoUrl ?? ""} onChangeText={setPhotoUrl} placeholder="https://…" autoCapitalize="none" keyboardType="url" />

          <Text style={styles.label}>Expert Type *</Text>
          <View style={styles.chipRow}>
            {EXPERT_TYPES.map(t => {
              const active = expertType === t;
              return (
                <TouchableOpacity
                  key={t}
                  onPress={() => setExpertType(t)}
                  style={[styles.chip, active && styles.chipActive]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{t}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Field label="Years of Experience" value={experienceYears} onChangeText={setExperienceYears} placeholder="12" keyboardType="number-pad" />
          <Field label="Consultation Fee (₹)" value={consultationFee} onChangeText={setConsultationFee} placeholder="1500" keyboardType="number-pad" />
        </Section>

        {/* Location */}
        <Section title="Location">
          <Field label="Area" value={area ?? ""} onChangeText={setArea} placeholder="Bandra West" />
          <Field label="City" value={city ?? ""} onChangeText={setCity} placeholder="Mumbai" />
          <Field label="Pincode" value={pincode ?? ""} onChangeText={setPincode} placeholder="400050" keyboardType="number-pad" />
        </Section>

        {/* Practice */}
        <Section title="Practice">
          <Text style={styles.label}>Consultation Modes</Text>
          <View style={styles.chipRow}>
            {MODE_OPTIONS.map(m => {
              const active = modes.includes(m);
              return (
                <TouchableOpacity
                  key={m}
                  onPress={() => toggleMode(m)}
                  style={[styles.chip, active && styles.chipActive]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{m}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Field
            label="Specialties"
            value={specialties}
            onChangeText={setSpecialties}
            placeholder="Adult Psychiatry, Anxiety, Depression"
            hint="Comma-separated"
          />
          <Field
            label="Skills"
            value={skills}
            onChangeText={setSkills}
            placeholder="OCD, PTSD, Mood Disorders"
            hint="Comma-separated"
          />
          <Field
            label="Languages"
            value={languages}
            onChangeText={setLanguages}
            placeholder="English, Hindi, Marathi"
            hint="Comma-separated"
          />
        </Section>

        <TouchableOpacity
          style={[styles.saveBtn, profileMutation.isPending && styles.btnDisabled]}
          onPress={handleSaveProfile}
          disabled={profileMutation.isPending}
          activeOpacity={0.85}
        >
          {profileMutation.isPending ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <>
              <Ionicons name="save-outline" size={18} color="#fff" />
              <Text style={styles.saveBtnText}>Save Profile</Text>
            </>
          )}
        </TouchableOpacity>

        {/* Change password */}
        <Section title="Change Password">
          <Field
            label="Current Password"
            value={currentPassword}
            onChangeText={setCurrentPassword}
            placeholder="Optional — for your records"
            secureTextEntry
            autoCapitalize="none"
          />
          <Field
            label="New Password *"
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder="At least 6 characters"
            secureTextEntry
            autoCapitalize="none"
          />
          <Field
            label="Confirm New Password *"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Re-enter new password"
            secureTextEntry
            autoCapitalize="none"
          />
        </Section>

        <TouchableOpacity
          style={[styles.passwordBtn, passwordMutation.isPending && styles.btnDisabled]}
          onPress={handleChangePassword}
          disabled={passwordMutation.isPending}
          activeOpacity={0.85}
        >
          {passwordMutation.isPending ? (
            <ActivityIndicator color={Colors.primary} />
          ) : (
            <>
              <Ionicons name="key-outline" size={18} color={Colors.primary} />
              <Text style={styles.passwordBtnText}>Update Password</Text>
            </>
          )}
        </TouchableOpacity>

        <View style={{ height: 60 }} />
      </KeyboardAwareScrollView>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  secureTextEntry,
  autoCapitalize,
  hint,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  keyboardType?: any;
  secureTextEntry?: boolean;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  hint?: string;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={Colors.textLight}
        keyboardType={keyboardType}
        secureTextEntry={secureTextEntry}
        autoCapitalize={autoCapitalize ?? "sentences"}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderLight,
    backgroundColor: "#fff",
  },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20 },
  headerTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  scroll: { padding: 20, paddingBottom: 40 },
  photoSection: { alignItems: "center", marginBottom: 18 },
  photo: { width: 96, height: 96, borderRadius: 48, backgroundColor: Colors.surface },
  photoFallback: { backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  photoHint: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 8 },
  section: { marginBottom: 18 },
  sectionTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10, paddingHorizontal: 4 },
  sectionCard: { backgroundColor: "#fff", borderRadius: 14, padding: 16, gap: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 },
  fieldGroup: { gap: 6 },
  label: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.4 },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: Platform.OS === "ios" ? 12 : 10, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff" },
  hint: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: "#fff" },
  saveBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, marginTop: 4 },
  saveBtnText: { color: "#fff", fontSize: 15, fontFamily: "Inter_600SemiBold" },
  passwordBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#fff", borderRadius: 14, paddingVertical: 16, marginTop: 4, borderWidth: 1.5, borderColor: Colors.primary },
  passwordBtnText: { color: Colors.primary, fontSize: 15, fontFamily: "Inter_600SemiBold" },
  btnDisabled: { opacity: 0.6 },
});
