import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { queryClient } from "@/lib/query-client";
import { AuthProvider } from "@/contexts/AuthContext";

SplashScreen.preventAutoHideAsync();

function RootLayoutNav() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      <Stack.Screen name="reset-password" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="(expert)" options={{ headerShown: false }} />
      <Stack.Screen name="assessment/index" options={{ headerShown: false, presentation: "modal" }} />
      <Stack.Screen name="doctors/index" options={{ headerShown: false }} />
      <Stack.Screen name="doctors/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="appointments/book" options={{ headerShown: false }} />
      <Stack.Screen name="services/index" options={{ headerShown: true, title: "Services" }} />
      <Stack.Screen name="services/category/[id]" options={{ headerShown: true, title: "Category" }} />
      <Stack.Screen name="services/subcategory/[id]" options={{ headerShown: true, title: "Service" }} />
      <Stack.Screen name="services/[id]" options={{ headerShown: true, title: "Service Details" }} />
      <Stack.Screen name="packages/[id]" options={{ headerShown: true, title: "Package Details" }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    if (Platform.OS === "web") {
      document.body.style.overscrollBehavior = "none";
      try { (window as any).WTN?.enablePullToRefresh?.(false); } catch {}
    }
  }, []);

  if (!fontsLoaded && !fontError) return null;

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <KeyboardProvider>
              <RootLayoutNav />
            </KeyboardProvider>
          </GestureHandlerRootView>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
