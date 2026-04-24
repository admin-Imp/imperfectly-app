import React from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform, Image, Alert } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
// (router used for both edit profile and logout navigation)
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { getApiUrl } from "@/lib/query-client";
import { expertDisplayLabel } from "@/lib/expert";

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

export default function ExpertProfile() {
  const { expert, logout } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;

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
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0])
    .join("")
    .toUpperCase();

  const InfoRow = ({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string | number | null | undefined }) => {
    if (value === null || value === undefined || value === "") return null;
    return (
      <View style={styles.infoRow}>
        <View style={styles.infoIcon}>
          <Ionicons name={icon} size={16} color={Colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.infoLabel}>{label}</Text>
          <Text style={styles.infoValue}>{String(value)}</Text>
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Header card */}
        <View style={styles.headerCard}>
          {photoUrl ? (
            <Image source={{ uri: photoUrl }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Text style={styles.avatarInitials}>{initials}</Text>
            </View>
          )}
          <Text style={styles.name}>{expertDisplayLabel(expert)}</Text>
          <Text style={styles.role}>{expert?.expertType}</Text>
          {expert?.email ? <Text style={styles.email}>{expert.email}</Text> : null}
          <TouchableOpacity
            style={styles.editBtn}
            onPress={() => router.push("/(expert)/edit-profile" as any)}
            activeOpacity={0.85}
          >
            <Ionicons name="create-outline" size={16} color={Colors.primary} />
            <Text style={styles.editBtnText}>Edit Profile</Text>
          </TouchableOpacity>
        </View>

        {/* Quick stats */}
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

        {/* Profile details */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Profile</Text>
          <View style={styles.sectionCard}>
            <InfoRow icon="card-outline" label="Expert ID" value={expert?.displayCode || expert?.doctorId} />
            <InfoRow icon="person-outline" label="Registered Name" value={expert?.name} />
            <InfoRow icon="location-outline" label="Location" value={[expert?.area, expert?.city].filter(Boolean).join(", ")} />
            <InfoRow icon="pin-outline" label="Pincode" value={expert?.pincode} />
          </View>
        </View>

        {/* Specialties */}
        {expert?.specialties && expert.specialties.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Specialties</Text>
            <View style={styles.tagsBox}>
              {expert.specialties.map((s, i) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Skills */}
        {expert?.skills && expert.skills.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Skills</Text>
            <View style={styles.tagsBox}>
              {expert.skills.map((s, i) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Consultation modes */}
        {expert?.consultationModes && expert.consultationModes.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Consultation Modes</Text>
            <View style={styles.tagsBox}>
              {expert.consultationModes.map((s, i) => (
                <View key={i} style={[styles.tag, { backgroundColor: "#FFF0E6" }]}>
                  <Text style={[styles.tagText, { color: Colors.primary }]}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Languages */}
        {expert?.languages && expert.languages.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Languages</Text>
            <View style={styles.tagsBox}>
              {expert.languages.map((s, i) => (
                <View key={i} style={styles.tag}>
                  <Text style={styles.tagText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.85}>
          <Ionicons name="log-out-outline" size={18} color={Colors.error} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scroll: { padding: 20 },
  headerCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, alignItems: "center", marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  avatar: { width: 84, height: 84, borderRadius: 42, marginBottom: 12, backgroundColor: Colors.surface },
  avatarFallback: { alignItems: "center", justifyContent: "center", backgroundColor: Colors.primary },
  avatarInitials: { color: "#fff", fontFamily: "Inter_700Bold", fontSize: 30 },
  name: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center" },
  role: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  email: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 6 },
  editBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 14, paddingHorizontal: 18, paddingVertical: 9, borderRadius: 18, borderWidth: 1.5, borderColor: Colors.primary, backgroundColor: "#fff" },
  editBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 16 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 14, paddingVertical: 14, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 },
  statValue: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 2 },
  section: { marginBottom: 18 },
  sectionTitle: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10, paddingHorizontal: 4 },
  sectionCard: { backgroundColor: "#fff", borderRadius: 14, paddingHorizontal: 16, paddingVertical: 6, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 },
  infoRow: { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  infoIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginRight: 12 },
  infoLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  infoValue: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, marginTop: 2 },
  tagsBox: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tag: { backgroundColor: "#fff", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: Colors.border },
  tagText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  logoutBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#fff", borderWidth: 1, borderColor: "#FFEBEE", borderRadius: 14, paddingVertical: 14, marginTop: 8 },
  logoutText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.error },
});
