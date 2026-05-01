import React from "react";
import { Platform, View } from "react-native";
import { Tabs, Redirect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { GlobalRoleBadge } from "@/components/RoleSwitcher";

export default function ExpertLayout() {
  const { expert, role, loading } = useAuth();

  if (loading) return null;
  // If the active role flipped to "user" (dual-role account toggled into
  // Patient Mode), bounce to the patient tabs root instead of the login
  // screen — the user is still signed in, just on the other side.
  if (role === "user") return <Redirect href={"/(tabs)" as any} />;
  if (role !== "expert" || !expert) return <Redirect href="/(auth)/login" />;

  return (
    <View style={{ flex: 1 }}>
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
          title: "Dashboard",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="grid-outline" size={size} color={color} />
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
      <Tabs.Screen
        name="availability"
        options={{
          title: "Schedule",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="time-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="portal"
        options={{
          title: "Portal",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="globe-outline" size={size} color={color} />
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
      <Tabs.Screen name="edit-profile" options={{ href: null }} />
    </Tabs>
    {/* Floats above the tab content so the active mode is visible from
        any expert screen. Renders null for non-dual-role accounts. */}
    <GlobalRoleBadge />
    </View>
  );
}
