import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Linking, ScrollView, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import TopBar from "@/components/TopBar";

const PORTAL_URL = "https://portal.imperfectly.co/";

export default function ExpertPortalScreen() {
  const [loading, setLoading] = useState(false);

  const handlePress = async () => {
    setLoading(true);
    await Linking.openURL(PORTAL_URL).catch(() => {});
    setLoading(false);
  };

  return (
    <View style={styles.container}>
      <TopBar title="Expert Portal" />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <Text style={styles.pageSubtitle}>Manage your practice on the web</Text>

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
          <Text style={styles.heroDesc}>
            Manage appointments, notes, and patient communication securely from any browser.
          </Text>

          <TouchableOpacity
            style={styles.heroBtn}
            onPress={handlePress}
            disabled={loading}
            testID="portal-login-btn"
          >
            {loading ? (
              <ActivityIndicator size="small" color={Colors.textPrimary} />
            ) : (
              <>
                <Text style={styles.heroBtnText}>Open Portal</Text>
                <Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} />
              </>
            )}
          </TouchableOpacity>
        </LinearGradient>

        <Text style={styles.featuresLabel}>What you can do</Text>
        <View style={styles.featureGrid}>
          {[
            { icon: "shield-checkmark-outline" as const, title: "Secure Access", desc: "HIPAA compliant portal" },
            { icon: "calendar-outline" as const, title: "Appointments", desc: "Manage your schedule" },
            { icon: "document-text-outline" as const, title: "Patient Notes", desc: "Review session history" },
            { icon: "chatbubbles-outline" as const, title: "Messaging", desc: "Stay in touch with patients" },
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
  heroBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 14, paddingHorizontal: 28, borderRadius: 24, minWidth: 140, justifyContent: "center" },
  heroBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  featuresLabel: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 28, marginBottom: 14 },
  featureGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  featureCard: { width: "47%", flexGrow: 1, backgroundColor: "#fff", borderRadius: 16, padding: 18, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  featureIconWrap: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  featureTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 4 },
  featureDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 16 },
});
