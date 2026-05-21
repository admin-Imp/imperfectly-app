import React, { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { Tabs, Redirect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { useQuery } from "@tanstack/react-query";
import { io, Socket } from "socket.io-client";
import { getApiUrl, queryClient } from "@/lib/query-client";
import { getAuthToken } from "@/lib/auth-token";

export default function TabLayout() {
  const { user, role, loading } = useAuth();
  const socketRef = useRef<Socket | null>(null);

  const { data: unreadData } = useQuery<{ unread: number }>({
    queryKey: ["/api/dm/unread"],
    enabled: !!user && role !== "expert",
    refetchInterval: 30_000,
  });
  const unreadCount = unreadData?.unread ?? 0;

  // Connect a socket for patients so the unread badge updates instantly
  // when an expert sends a message, instead of waiting for the poll interval.
  useEffect(() => {
    if (!user || role === "expert") return;
    const token = getAuthToken();
    if (!token) return;
    const baseUrl = getApiUrl().replace(/\/$/, "");
    const socket = io(baseUrl, {
      auth: { token },
      path: "/socket.io",
      transports: ["websocket"],
    });
    socketRef.current = socket;
    socket.on("unread_count", () => {
      queryClient.invalidateQueries({ queryKey: ["/api/dm/unread"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dm/conversations"] });
    });
    socket.on("team_updated", () => {
      queryClient.invalidateQueries({ queryKey: ["/api/patient/packages", "v2"] });
    });
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, role]);

  if (loading) return null;
  if (role === "expert") return <Redirect href={"/(expert)" as any} />;
  if (!user) return <Redirect href="/(auth)/login" />;

  // Note: GlobalRoleBadge is mounted in the root app/_layout.tsx so it
  // floats above ALL stack screens — not just these tabs. Don't add it
  // here; it would render twice.
  //
  // The Prescriptions tab has href:null (hidden from the tab bar), so the
  // unread badge is surfaced on the Home tab instead — Home hosts the
  // Prescriptions quick-action card that takes patients to that screen.
  return (
    <Tabs
      initialRouteName="portal"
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
        name="services"
        options={{
          title: "Services",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="grid-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="music"
        options={{
          href: null,
          title: "Music",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="musical-notes-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="experts"
        options={{
          title: "Experts",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people-outline" size={size} color={color} />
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
        name="homework"
        options={{ href: null }}
      />
      <Tabs.Screen
        name="tools"
        options={{ href: null }}
      />
      <Tabs.Screen
        name="mood"
        options={{
          title: "Mood",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="heart-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="prescriptions"
        options={{
          href: null,
          title: "Prescriptions",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="receipt-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          href: null,
          title: "Search",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="search-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen name="messages" options={{ href: null }} />
      <Tabs.Screen
        name="profile"
        options={{
          href: null,
          title: "Profile",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" size={size} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
