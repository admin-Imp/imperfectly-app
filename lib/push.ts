// Device-side helpers for Expo push notifications. The server-side wire-up
// lives in `server/push/notifications.ts` — this file is purely about
// requesting permission, fetching an Expo push token, and persisting it on
// the backend so reminder ticks know where to deliver.
//
// Designed to be safe to call unconditionally:
//   - Web has no Expo push support; we no-op without throwing.
//   - Expo Go on Android still produces a token via the legacy FCM bridge
//     for testing; in standalone builds the same call hits APNs/FCM directly.
//   - If permission is denied or the call fails, we log and move on — the
//     1-hour email reminder still fires.
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { apiRequest, getApiUrl } from "@/lib/query-client";
import { getAuthToken } from "@/lib/auth-token";

// Local cache of the most recently registered token so logout can ask the
// server to evict only that token without enumerating every device the user
// might be signed in on.
const PUSH_TOKEN_STORAGE_KEY = "pushToken";

// How tap-handling notifications appear in the foreground. Without this the
// system tray icon shows but iOS won't surface a banner while the app is
// open — which is exactly when the 1-hour reminder is most actionable.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// Read the projectId from app config — required by Expo's push service in
// SDK 49+. Falls back to undefined; the call still works in Expo Go because
// the legacy push proxy infers the project from the experience URL.
function getProjectId(): string | undefined {
  // expoConfig.extra is typed as Record<string, any> by @expo/config-types, so
  // narrowing the `eas` object explicitly avoids `as any` while keeping the
  // lookup tolerant of older builds that don't populate it.
  const eas = Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined;
  const fromExpo = eas?.projectId;
  const fromEasConfig = Constants.easConfig?.projectId;
  return fromExpo || fromEasConfig;
}

// Register all Android notification channels the server may target.
// Must be called at app startup — independent of whether push permission has
// been granted — so that Android can display notifications (including wallet
// alerts) even when the user initially declined the push-token prompt.
// Calling this more than once is safe: setNotificationChannelAsync is idempotent.
export async function registerAndroidNotificationChannels(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.setNotificationChannelAsync("appointments", {
      name: "Appointment reminders",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      vibrationPattern: [0, 250, 250, 250],
    });
    await Notifications.setNotificationChannelAsync("wallet", {
      name: "Wallet & purchases",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      vibrationPattern: [0, 250, 250, 250],
    });
    await Notifications.setNotificationChannelAsync("messages", {
      name: "Chat messages",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      vibrationPattern: [0, 250, 250, 250],
    });
  } catch (err) {
    console.warn("[push] failed to register Android notification channels:", err);
  }
}

// Best-effort permission + token fetch. Returns the Expo push token string,
// or null if any of:
//   - running on web
//   - running in a simulator (no real push pipe)
//   - the user denied permission
//   - any underlying call threw
export async function getExpoPushTokenSafe(): Promise<string | null> {
  if (Platform.OS === "web") return null;

  // Real device check — push tokens issued in iOS simulators / Android
  // emulators are never deliverable, so requesting one only burns a
  // permission prompt for nothing.
  if (!Device.isDevice) return null;

  try {
    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }
    if (status !== "granted") return null;

    // Ensure channels are registered (no-op if already done at startup).
    await registerAndroidNotificationChannels();

    const projectId = getProjectId();
    const tokenResp = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    return tokenResp?.data || null;
  } catch (err) {
    console.warn("[push] failed to get Expo push token:", err);
    return null;
  }
}

// Register the device with the backend so 1-hour reminder ticks can target
// it. Safe to call after every login/restore — the server upserts by token
// so re-calling is idempotent. Errors are swallowed: a failed registration
// shouldn't prevent the user from using the app.
export async function registerDeviceForPush(): Promise<void> {
  const token = await getExpoPushTokenSafe();
  if (!token) return;
  try {
    await apiRequest("POST", "/api/users/me/push-token", {
      token,
      platform: Platform.OS,
    });
    await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, token);
  } catch (err) {
    console.warn("[push] failed to register token with server:", err);
  }
}

// Expert-side equivalent of registerDeviceForPush. Hits
// POST /api/expert/me/push-token (expertAuth-guarded) which stores the
// token under doctors.userId so the DM push lookup finds it.
// Safe to call unconditionally — silently no-ops on web, simulators, or
// when permission is denied.
//
// Returns { ok: true } on success, { ok: false, blocked: true } when the
// server returns 422 (expert not linked to a user profile), or
// { ok: false, blocked: false } on other errors / no token available.
const EXPERT_PUSH_TOKEN_STORAGE_KEY = "expertPushToken";

export type ExpertPushResult =
  | { ok: true }
  | { ok: false; blocked: boolean };

export async function registerDeviceForPushAsExpert(): Promise<ExpertPushResult> {
  const token = await getExpoPushTokenSafe();
  if (!token) return { ok: false, blocked: false };
  try {
    const authHeader = getAuthToken();
    const baseUrl = getApiUrl();
    const url = new URL("/api/expert/me/push-token", baseUrl);
    const res = await fetch(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authHeader ? { Authorization: `Bearer ${authHeader}` } : {}),
      },
      credentials: "include",
      body: JSON.stringify({ token, platform: Platform.OS }),
    });
    if (res.status === 422) {
      // The expert account exists but hasn't been linked to a user profile
      // yet (doctors.userId is null). Push tokens are stored under userId so
      // without the link we cannot deliver notifications. The admin panel
      // flags these experts with a "⚠ no push" badge.
      console.warn("[push] expert account not linked to a user profile — push notifications unavailable until paired");
      return { ok: false, blocked: true };
    }
    if (!res.ok) {
      console.warn(`[push] expert push token registration returned ${res.status}`);
      return { ok: false, blocked: false };
    }
    await AsyncStorage.setItem(EXPERT_PUSH_TOKEN_STORAGE_KEY, token);
    return { ok: true };
  } catch (err) {
    console.warn("[push] failed to register expert token with server:", err);
    return { ok: false, blocked: false };
  }
}

// Counterpart to registerDeviceForPush — called from logout. Removes only
// THIS device's token (not every token for this user) so a user logged in
// on multiple devices keeps receiving notifications on the others.
export async function unregisterDeviceForPush(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
    if (!token) return;
    try {
      await apiRequest("DELETE", `/api/users/me/push-token?token=${encodeURIComponent(token)}`);
    } catch (err) {
      // Network/auth failure is not fatal — the server-side cleanup happens
      // automatically when Expo reports the token as DeviceNotRegistered.
      console.warn("[push] failed to unregister token from server:", err);
    }
    await AsyncStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
  } catch (err) {
    console.warn("[push] failed to clear stored token:", err);
  }
}

// Expert-side counterpart to unregisterDeviceForPush — called on expert
// logout to remove the expert push token so the device no longer receives
// DM notifications after sign-out.
//
// `explicitAuthToken` allows the caller to pass the expert Bearer token
// directly, which is necessary when the global auth token may already be
// set to a different role's token (e.g. during full logout from user mode).
export async function unregisterDeviceForPushAsExpert(
  explicitAuthToken?: string | null,
): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(EXPERT_PUSH_TOKEN_STORAGE_KEY);
    if (!token) return;
    let serverDeleted = false;
    try {
      const authHeader = explicitAuthToken ?? getAuthToken();
      const baseUrl = getApiUrl();
      const url = new URL(
        `/api/expert/me/push-token?token=${encodeURIComponent(token)}`,
        baseUrl,
      );
      const res = await fetch(url.toString(), {
        method: "DELETE",
        headers: authHeader ? { Authorization: `Bearer ${authHeader}` } : {},
        credentials: "include",
      });
      serverDeleted = res.ok;
      if (!res.ok) {
        console.warn(`[push] expert token server DELETE returned ${res.status} — token may linger on server`);
      }
    } catch (err) {
      console.warn("[push] failed to unregister expert token from server:", err);
    }
    // Only clear local token after confirmed server removal. If the server
    // call failed we keep it locally so a future logout or re-register can
    // retry. The token will be overwritten on the next successful registration.
    if (serverDeleted) {
      await AsyncStorage.removeItem(EXPERT_PUSH_TOKEN_STORAGE_KEY);
    }
  } catch (err) {
    console.warn("[push] failed to clear stored expert token:", err);
  }
}
