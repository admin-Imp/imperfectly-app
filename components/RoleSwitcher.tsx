import React from "react";
import { TouchableOpacity, Text, StyleSheet, View, Platform, Alert } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

// Renders the "Switch to Patient/Expert Mode" pill on a profile screen.
// Only paints when the signed-in account has BOTH a paired patient and
// expert profile (controlled by AuthContext.isDualRole). Solo accounts
// see nothing — no extra UI noise for plain patients.
//
// `from` is the role of the screen rendering the switcher; we flip the
// active role to the opposite side and route to that section's root.
export function RoleSwitcher({ from }: { from: "user" | "expert" }) {
  const { isDualRole, switchRole } = useAuth();
  const router = useRouter();

  if (!isDualRole) return null;

  const target = from === "user" ? "expert" : "user";
  const targetLabel = target === "expert" ? "Expert Mode" : "Patient Mode";
  const targetIcon: keyof typeof Ionicons.glyphMap = target === "expert" ? "briefcase" : "person";
  const targetRoute = target === "expert" ? "/(expert)" : "/(tabs)";

  const handle = async () => {
    const proceed = async () => {
      await switchRole(target);
      router.replace(targetRoute as any);
    };
    if (Platform.OS === "web") {
      await proceed();
    } else {
      Alert.alert(
        `Switch to ${targetLabel}?`,
        target === "expert"
          ? "You'll see your expert dashboard, appointments, and availability."
          : "You'll see your personal mood, journal, and bookings.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Switch", style: "default", onPress: proceed },
        ],
      );
    }
  };

  return (
    <TouchableOpacity
      style={styles.btn}
      onPress={handle}
      activeOpacity={0.85}
      testID={`role-switcher-from-${from}`}
      accessibilityRole="button"
      accessibilityLabel={`Switch to ${targetLabel}`}
      accessibilityHint={
        target === "expert"
          ? "Open your expert dashboard, appointments, and availability"
          : "Open your personal mood, journal, and bookings"
      }
    >
      <View style={styles.iconWrap}>
        <Ionicons name={targetIcon} size={16} color={Colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.label}>Switch to {targetLabel}</Text>
        <Text style={styles.sub}>
          {target === "expert"
            ? "Manage clients, appointments & availability"
            : "Your personal mood, journal & bookings"}
        </Text>
      </View>
      <Ionicons name="swap-horizontal" size={18} color={Colors.primary} />
    </TouchableOpacity>
  );
}

// A compact chip variant for use in headers or tight spots — same
// behaviour, smaller footprint.
export function RoleChip({ from }: { from: "user" | "expert" }) {
  const { isDualRole, role } = useAuth();
  if (!isDualRole) return null;
  const label = role === "expert" ? "Expert Mode" : "Patient Mode";
  const icon: keyof typeof Ionicons.glyphMap = role === "expert" ? "briefcase" : "person";
  return (
    <View style={styles.chip}>
      <Ionicons name={icon} size={11} color={Colors.primary} />
      <Text style={styles.chipText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFF0E6",
    borderWidth: 1,
    borderColor: "#FFD7BA",
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  iconWrap: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "#fff",
    alignItems: "center", justifyContent: "center",
  },
  label: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  sub: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  chip: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: "#FFF0E6",
    paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: 10,
    alignSelf: "flex-start",
  },
  chipText: {
    fontSize: 10, fontFamily: "Inter_600SemiBold", color: Colors.primary,
    letterSpacing: 0.3,
  },
});
