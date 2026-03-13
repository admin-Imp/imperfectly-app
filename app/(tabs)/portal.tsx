import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert, Linking, Platform, ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import TopBar from "@/components/TopBar";

export default function PortalScreen() {
  const openPortal = () => {
    const url = "https://portal.imperfectly.co";
    if (Platform.OS === "web") {
      const confirmed = window.confirm("You are about to leave the app and visit the Imperfectly Patient Portal. Continue?");
      if (confirmed) window.open(url, "_blank");
    } else {
      Alert.alert("Open Patient Portal", "You are about to leave the app and visit the Imperfectly Patient Portal.", [
        { text: "Cancel", style: "cancel" },
        { text: "Continue", onPress: () => Linking.openURL(url) },
      ]);
    }
  };

  const openServices = () => {
    const url = "https://services.imperfectly.co/";
    if (Platform.OS === "web") {
      const confirmed = window.confirm("You are about to leave the app and visit Imperfectly Services. Continue?");
      if (confirmed) window.open(url, "_blank");
    } else {
      Alert.alert("Open Our Services", "You are about to leave the app and visit Imperfectly Services.", [
        { text: "Cancel", style: "cancel" },
        { text: "Continue", onPress: () => Linking.openURL(url) },
      ]);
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
          <TouchableOpacity style={styles.heroBtn} onPress={openPortal}>
            <Text style={styles.heroBtnText}>Login</Text>
            <Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} />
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

        <LinearGradient
          colors={["#2AA876", "#1D9467", "#0F7A52"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.heroCard, styles.servicesCard]}
        >
          <View style={[styles.heroIconWrap, styles.servicesIconWrap]}>
            <Ionicons name="grid-outline" size={48} color="#fff" />
          </View>
          <Text style={styles.heroTitle}>Our Services</Text>
          <Text style={styles.heroDesc}>Explore the full range of wellness and mental health services we offer to support your journey.</Text>
          <TouchableOpacity style={styles.heroBtn} onPress={openServices}>
            <Text style={styles.heroBtnText}>Explore</Text>
            <Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} />
          </TouchableOpacity>
        </LinearGradient>

        <Text style={styles.featuresLabel}>Our offerings</Text>
        <View style={styles.featureGrid}>
          {[
            { icon: "heart-outline" as const, title: "Mental Wellness", desc: "Personalized care plans", color: "#E8F5E9", iconColor: "#2AA876" },
            { icon: "people-outline" as const, title: "Group Sessions", desc: "Community support groups", color: "#E8F5E9", iconColor: "#2AA876" },
            { icon: "ribbon-outline" as const, title: "Therapy", desc: "Licensed therapists", color: "#E8F5E9", iconColor: "#2AA876" },
            { icon: "star-outline" as const, title: "Coaching", desc: "1-on-1 life coaching", color: "#E8F5E9", iconColor: "#2AA876" },
          ].map((item, i) => (
            <View key={i} style={styles.featureCard}>
              <View style={[styles.featureIconWrap, { backgroundColor: item.color }]}>
                <Ionicons name={item.icon} size={22} color={item.iconColor} />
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
  servicesCard: { marginTop: 32, marginBottom: 0 },
  heroIconWrap: { width: 80, height: 80, borderRadius: 40, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center", marginBottom: 20 },
  servicesIconWrap: { backgroundColor: "rgba(255,255,255,0.18)" },
  heroTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 8 },
  heroDesc: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", textAlign: "center", lineHeight: 20, marginBottom: 24, maxWidth: 280 },
  heroBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 14, paddingHorizontal: 28, borderRadius: 24 },
  heroBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  featuresLabel: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 28, marginBottom: 14 },
  featureGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  featureCard: { width: "47%", flexGrow: 1, backgroundColor: "#fff", borderRadius: 16, padding: 18, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  featureIconWrap: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  featureTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 4 },
  featureDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 16 },
});
