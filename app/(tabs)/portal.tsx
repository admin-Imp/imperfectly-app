import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert, Linking, Platform, ScrollView, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import TopBar from "@/components/TopBar";
import { apiRequest } from "@/lib/query-client";

const PORTAL_BASE = "https://portal.imperfectly.co";

async function fetchSsoToken(): Promise<string | null> {
  try {
    const res = await apiRequest("GET", "/api/portal/sso-token");
    const data = await res.json();
    return data?.token ?? null;
  } catch {
    return null;
  }
}

function openWithToken(token: string | null, context: "patient" | "expert") {
  const url = token ? `${PORTAL_BASE}/bridge/sso?token=${encodeURIComponent(token)}` : PORTAL_BASE;
  const title = context === "patient" ? "Open Patient Portal" : "Open Expert Portal";
  const label = context === "patient" ? "Imperfectly Patient Portal" : "Imperfectly Expert Portal";

  if (Platform.OS === "web") {
    const confirmed = window.confirm(`You are about to leave the app and visit the ${label}. Continue?`);
    if (confirmed) window.open(url, "_blank");
  } else {
    Alert.alert(title, `You are about to leave the app and visit the ${label}.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Continue", onPress: () => Linking.openURL(url) },
    ]);
  }
}

export default function PortalScreen() {
  const [loading, setLoading] = useState(false);

  const openPortal = async () => {
    setLoading(true);
    try {
      const token = await fetchSsoToken();
      openWithToken(token, "patient");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <TopBar title="Patient Portal" />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <Text style={styles.pageSubtitle}>Manage your health journey</Text>

        <LinearGradient
          colors={["#8B7BDB", "#7B6BC4", "#6A5ACD"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <View style={styles.heroIconWrap}>
            <Ionicons name="globe-outline" size={48} color="#fff" />
          </View>
          <Text style={styles.heroTitle}>Access Your Portal</Text>
          <Text style={styles.heroDesc}>View health records, schedule appointments, and message your care team securely.</Text>
          <TouchableOpacity style={styles.heroBtn} onPress={openPortal} disabled={loading}>
            {loading ? (
              <>
                <ActivityIndicator size="small" color={Colors.textPrimary} />
                <Text style={styles.heroBtnText}>Opening portal…</Text>
              </>
            ) : (
              <>
                <Text style={styles.heroBtnText}>Login</Text>
                <Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} />
              </>
            )}
          </TouchableOpacity>
        </LinearGradient>

        <Text style={styles.featuresLabel}>What you can do</Text>
        <View style={styles.featureGrid}>
          {[
            { icon: "shield-checkmark-outline" as const, title: "Secure Access", desc: "HIPAA compliant portal" },
            { icon: "calendar-outline" as const, title: "Appointments", desc: "Schedule & manage visits" },
            { icon: "document-text-outline" as const, title: "Health Records", desc: "View your full history" },
            { icon: "chatbubbles-outline" as const, title: "Messaging", desc: "Contact your care team" },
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

      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scrollContent: { padding: 20, paddingBottom: 40 },
  pageSubtitle: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 20 },
  heroCard: { borderRadius: 20, padding: 28, alignItems: "center", overflow: "hidden" },
  heroIconWrap: { width: 80, height: 80, borderRadius: 40, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center", marginBottom: 20 },
  heroTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 8 },
  heroDesc: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", textAlign: "center", lineHeight: 20, marginBottom: 24, maxWidth: 280 },
  heroBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 14, paddingHorizontal: 28, borderRadius: 24, minWidth: 100, justifyContent: "center" },
  heroBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  featuresLabel: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 28, marginBottom: 14 },
  featureGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  featureCard: { width: "47%", flexGrow: 1, backgroundColor: "#fff", borderRadius: 16, padding: 18, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  featureIconWrap: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  featureTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 4 },
  featureDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 16 },
});
