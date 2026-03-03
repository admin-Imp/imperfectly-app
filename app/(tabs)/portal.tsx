import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert, Linking, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";

export default function PortalScreen() {
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  const openPortal = () => {
    const url = "https://portal.imperfectly.co";
    if (Platform.OS === "web") {
      const confirmed = window.confirm("You are about to leave the app and visit the Imperfectly Patient Portal. Continue?");
      if (confirmed) {
        window.open(url, "_blank");
      }
    } else {
      Alert.alert(
        "Open Patient Portal",
        "You are about to leave the app and visit the Imperfectly Patient Portal.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Continue", onPress: () => Linking.openURL(url) },
        ]
      );
    }
  };

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.content}>
        <View style={styles.iconContainer}>
          <Ionicons name="globe-outline" size={64} color={Colors.primary} />
        </View>

        <Text style={styles.title}>Patient Portal</Text>
        <Text style={styles.description}>
          Access your complete health records, appointment scheduling, and communication with your care team through our secure portal.
        </Text>

        <TouchableOpacity style={styles.button} onPress={openPortal} activeOpacity={0.8}>
          <Ionicons name="open-outline" size={20} color="#fff" />
          <Text style={styles.buttonText}>Open Portal</Text>
        </TouchableOpacity>

        <View style={styles.featureList}>
          {[
            { icon: "shield-checkmark-outline" as const, text: "Secure & HIPAA Compliant" },
            { icon: "calendar-outline" as const, text: "Schedule Appointments" },
            { icon: "document-text-outline" as const, text: "View Health Records" },
            { icon: "chatbubbles-outline" as const, text: "Message Care Team" },
          ].map((item, i) => (
            <View key={i} style={styles.featureItem}>
              <Ionicons name={item.icon} size={20} color={Colors.primary} />
              <Text style={styles.featureText}>{item.text}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { flex: 1, justifyContent: "center", alignItems: "center", padding: 32 },
  iconContainer: { width: 120, height: 120, borderRadius: 60, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center", marginBottom: 32 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },
  description: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22, marginBottom: 32, maxWidth: 320 },
  button: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: Colors.primary, paddingVertical: 16, paddingHorizontal: 40, borderRadius: 16 },
  buttonText: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: "#fff" },
  featureList: { marginTop: 48, gap: 16, width: "100%", maxWidth: 320 },
  featureItem: { flexDirection: "row", alignItems: "center", gap: 12 },
  featureText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
});
