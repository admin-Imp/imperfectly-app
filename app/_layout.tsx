import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import { QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import { router, Stack, type Href } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import * as Notifications from "expo-notifications";
import * as Linking from "expo-linking";
import React, { useEffect } from "react";
import { AppState, type AppStateStatus, Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { queryClient } from "@/lib/query-client";
import { AuthProvider } from "@/contexts/AuthContext";
import { registerAndroidNotificationChannels } from "@/lib/push";

SplashScreen.preventAutoHideAsync();

// Routes a notification's data payload to the right place inside the app.
// Push messages from the 1-hour reminder include either a `meetingLink`
// (online sessions — open the meeting directly so the patient is one tap
// from joining) or a `deepLink` (in-app route to the appointments list).
function handleNotificationData(data: unknown): void {
  if (!data || typeof data !== "object") return;
  const d = data as Record<string, unknown>;

  if (d.type === "portal-tool-refund") {
    const deepLink = typeof d.deepLink === "string" ? d.deepLink : "/(tabs)/profile?view=wallet";
    router.push(deepLink as Href);
    return;
  }

  if (d.type === "dm-message") {
    const deepLink = typeof d.deepLink === "string" ? d.deepLink : null;
    if (deepLink) router.push(deepLink as Href);
    return;
  }

  if (d.type !== "appointment-starting-soon") return;

  const meetingLink = typeof d.meetingLink === "string" ? d.meetingLink : "";
  const deepLink = typeof d.deepLink === "string" ? d.deepLink : "";

  // Online sessions: jump straight to the meeting URL via the device's
  // browser/app handler. This matches the spec's "opens the meeting link
  // directly for online sessions" requirement.
  if (meetingLink) {
    Linking.openURL(meetingLink).catch((err) => {
      console.warn("[push] failed to open meeting link, falling back to in-app route:", err);
      // Cast to Href (not any): the deep link is a runtime-built string that
      // can't be statically validated against typed routes, but it IS a route
      // string — typing it as Href documents intent and keeps `any` out.
      if (deepLink) router.push(deepLink as Href);
    });
    return;
  }

  // Otherwise fall back to the in-app appointments view so the patient at
  // least lands on the right screen.
  if (deepLink) {
    router.push(deepLink as Href);
  }
}

function RootLayoutNav() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      <Stack.Screen name="reset-password" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="(expert)" options={{ headerShown: false }} />
      <Stack.Screen name="assessment/index" options={{ headerShown: false, presentation: "modal" }} />
      <Stack.Screen name="assessment/wellness" options={{ headerShown: false, presentation: "modal" }} />
      <Stack.Screen name="doctors/index" options={{ headerShown: false }} />
      <Stack.Screen name="doctors/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="appointments/book" options={{ headerShown: false }} />
      <Stack.Screen name="dm/[id]" options={{ headerShown: false }} />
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
      // Prevent iOS/Android browser auto-zoom on input focus.
      // Browsers zoom in when a focused input has font-size < 16px.
      // Setting font-size: 16px on all inputs suppresses the zoom
      // while keeping visual size controlled by the component styles.
      const style = document.createElement("style");
      style.id = "no-input-zoom";
      style.textContent = `
        input, textarea, select {
          font-size: 16px !important;
        }
      `;
      if (!document.getElementById("no-input-zoom")) {
        document.head.appendChild(style);
      }
    }
  }, []);

  // Register Android notification channels at startup, unconditionally — before
  // any push-permission prompt. This ensures wallet and appointment alerts are
  // displayed even when the user initially declines the push-token request,
  // because channel registration does not require push permission on Android.
  useEffect(() => {
    registerAndroidNotificationChannels();
  }, []);

  // Wire React Query's focus manager to React Native's AppState. Without this
  // RN doesn't fire `window` focus/blur events, so `refetchOnWindowFocus` is a
  // no-op on iOS/Android — bookings, wallet balance, schedules etc. would
  // still feel stale after switching back from another app even with our 20s
  // polling enabled. With it, foregrounding the app immediately refetches all
  // stale queries (so the user sees fresh data on the very first paint) and
  // the polling loop resumes promptly. Browser tab focus already works on web,
  // so we only need this branch on native.
  useEffect(() => {
    if (Platform.OS === "web") return;
    function onAppStateChange(status: AppStateStatus) {
      focusManager.setFocused(status === "active");
    }
    const sub = AppState.addEventListener("change", onAppStateChange);
    return () => sub.remove();
  }, []);

  // Treat the app as "online" by default and let the browser's native online
  // events drive reconnect refetches on web. On native we don't have NetInfo
  // wired up here, so we just leave `onlineManager` in its default online
  // state — failed fetches will still surface via React Query and the next
  // poll/focus event will retry once connectivity returns.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const setOnline = () => onlineManager.setOnline(true);
    const setOffline = () => onlineManager.setOnline(false);
    window.addEventListener("online", setOnline);
    window.addEventListener("offline", setOffline);
    return () => {
      window.removeEventListener("online", setOnline);
      window.removeEventListener("offline", setOffline);
    };
  }, []);

  // Wire up the push tap-handler.
  //
  // We have to handle two distinct cases:
  //   1. The app is already running (foreground or background) when the
  //      user taps the notification — `addNotificationResponseReceivedListener`
  //      fires for every tap as long as the JS runtime is alive.
  //   2. The app was completely killed and the user tapped the notification
  //      to LAUNCH it — we have to read the cold-start tap with
  //      `getLastNotificationResponseAsync()` because no listener was
  //      registered when the OS delivered the tap.
  // Without (2) the patient would tap "join your session" from the lock
  // screen, see the home screen, and have to navigate manually — defeating
  // the point of the deep link.
  useEffect(() => {
    if (Platform.OS === "web") return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      handleNotificationData(response.notification.request.content.data);
    });

    let cancelled = false;
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (cancelled || !response) return;
        handleNotificationData(response.notification.request.content.data);
        // Clear the cached cold-start response so the same tap isn't re-applied
        // on subsequent app launches. Without this, killing the app and
        // re-opening it (without tapping the notification again) would
        // navigate the user to the meeting / appointments view a second time
        // — the OS keeps the last response cached until something clears it.
        // Wrapped in try/catch because the API is platform-conditional and
        // we don't want a missing implementation on web/Expo Go to break
        // the tap handler.
        try {
          Notifications.clearLastNotificationResponseAsync?.()?.catch(() => {});
        } catch {}
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  if (!fontsLoaded && !fontError) return null;

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <KeyboardProvider>
              <View style={{ flex: 1 }}>
                <RootLayoutNav />
              </View>
            </KeyboardProvider>
          </GestureHandlerRootView>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
