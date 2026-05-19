import React from "react";
import { Platform, View, Text, StyleSheet } from "react-native";
import { Tabs, Redirect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";

function MessagesBadgeIcon({ color, size }: { color: string; size: number }) {
  const { data } = useQuery<{ unread: number }>({
    queryKey: ["/api/expert/dm/unread"],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", "/api/expert/dm/unread", undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    refetchInterval: 20_000,
  });
  const count = data?.unread ?? 0;
  return (
    <View>
      <Ionicons name="chatbubbles-outline" size={size} color={color} />
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count > 9 ? "9+" : count}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: "absolute", top: -4, right: -6,
    backgroundColor: Colors.primary,
    borderRadius: 8, minWidth: 16, height: 16,
    alignItems: "center", justifyContent: "center",
    paddingHorizontal: 3,
  },
  badgeText: { fontSize: 9, fontFamily: "Inter_700Bold", color: "#fff" },
});

export default function ExpertLayout() {
  const { expert, role, loading } = useAuth();

  if (loading) return null;
  // If the active role flipped to "user" (dual-role account toggled into
  // Patient Mode), bounce to the patient tabs root instead of the login
  // screen — the user is still signed in, just on the other side.
  if (role === "user") return <Redirect href={"/(tabs)" as any} />;
  if (role !== "expert" || !expert) return <Redirect href="/(auth)/login" />;

  // Note: GlobalRoleBadge is mounted in the root app/_layout.tsx — see the
  // matching note in app/(tabs)/_layout.tsx.
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.textLight,
        tabBarLabelStyle: {
          fontFamily: "Inter_500Medium",
          fontSize: 11,
        },
        tabBarStyle: {
          backgroundColor: Colors.white,
          borderTopColor: Colors.borderLight,
          height: Platform.OS === "web" ? 84 : undefined,
          paddingTop: 4,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="home-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="appointments"
        options={{
          title: "Appointments",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="calendar-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen name="availability" options={{ href: null }} />
      <Tabs.Screen
        name="patients"
        options={{
          title: "Patients",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: "Messages",
          tabBarIcon: ({ color, size }) => (
            <MessagesBadgeIcon color={color} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="portal"
        options={{
          title: "Tools",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="construct-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen name="wallet" options={{ href: null }} />
      <Tabs.Screen name="edit-profile" options={{ href: null }} />
      <Tabs.Screen name="patient-detail" options={{ href: null }} />
      <Tabs.Screen name="referred-patient-detail" options={{ href: null }} />
      <Tabs.Screen name="AppointmentNotesModal" options={{ href: null }} />
      <Tabs.Screen name="AssignHomeworkModal" options={{ href: null }} />
    </Tabs>
  );
}
