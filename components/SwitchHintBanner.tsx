import React, { useEffect, useRef } from "react";
import { TouchableOpacity, Text, StyleSheet, View, AccessibilityInfo, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

// One-time onboarding coach-mark shown on the destination profile screen
// the very first time a dual-role account switches into that mode. The
// goal is to short-circuit the "where did all my data go?" panic that hits
// experts the first time they land on the patient dashboard (₹0 wallet,
// no journal entries, no mood history) and vice-versa.
//
// The banner is gated by `pendingSwitchHint` on AuthContext, which is set
// inside `switchRole` only when the per-direction AsyncStorage flag is
// missing. Tapping the banner — anywhere on it — dismisses it and writes
// the flag, so it stays gone for good on this device.
export function SwitchHintBanner({ forRole }: { forRole: "user" | "expert" }) {
  const { pendingSwitchHint, dismissSwitchHint } = useAuth();
  const visible = pendingSwitchHint === forRole;
  const announced = useRef(false);

  // Mirror the visual hint to screen readers AND burn the seen-flag on
  // first display. Persisting on display (rather than only on dismissal)
  // upholds the "at most once per direction per device" contract even if
  // the user navigates away without explicitly tapping the card.
  useEffect(() => {
    if (visible && !announced.current) {
      announced.current = true;
      AccessibilityInfo.announceForAccessibility(message(forRole));
      const hintKey = forRole === "expert" ? "switchHintSeen:expert" : "switchHintSeen:user";
      AsyncStorage.setItem(hintKey, "1").catch(() => {
        // Non-fatal — hint may resurface on a future switch, harmless.
      });
    }
    if (!visible) announced.current = false;
  }, [visible, forRole]);

  if (!visible) return null;

  const isPatient = forRole === "user";
  const title = isPatient ? "This is your personal patient profile" : "This is your expert dashboard";
  const body = isPatient
    ? "Totally separate from your expert work. Your wallet, journal and mood history here are just for you."
    : "Manage clients, appointments and availability. Your personal patient data lives on the other side.";

  return (
    <TouchableOpacity
      onPress={dismissSwitchHint}
      activeOpacity={0.85}
      testID={`switch-hint-${forRole}`}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${body}`}
      accessibilityHint="Tap to dismiss this tip"
      style={styles.card}
    >
      <View style={styles.iconWrap}>
        <Ionicons
          name={isPatient ? "person-circle" : "briefcase"}
          size={20}
          color={Colors.primary}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.body}>{body}</Text>
        <Text style={styles.dismiss}>Tap to dismiss</Text>
      </View>
      <Ionicons name="close" size={18} color={Colors.textSecondary} />
    </TouchableOpacity>
  );
}

function message(forRole: "user" | "expert") {
  return forRole === "user"
    ? "This is your personal patient profile, separate from your expert work. Tap to dismiss."
    : "This is your expert dashboard, separate from your personal patient profile. Tap to dismiss.";
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    backgroundColor: "#FFF8EC",
    borderWidth: 1,
    borderColor: "#FFE0A6",
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
      },
      android: { elevation: 2 },
      default: {},
    }),
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 14,
    fontFamily: "Inter_700Bold",
    color: Colors.textPrimary,
  },
  body: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.textSecondary,
    marginTop: 4,
    lineHeight: 17,
  },
  dismiss: {
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
    color: Colors.primary,
    marginTop: 6,
    letterSpacing: 0.3,
  },
});
