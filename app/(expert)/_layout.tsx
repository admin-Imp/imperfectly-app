import React from "react";
import { Platform } from "react-native";
import { Tabs, Redirect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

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
