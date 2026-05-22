import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { apiRequest, getApiUrl, queryClient } from "@/lib/query-client";
import { apiRequestWithTimeout } from "@/lib/fetch-with-timeout";
import { setAuthToken } from "@/lib/auth-token";
import { registerDeviceForPush, registerDeviceForPushAsExpert, unregisterDeviceForPush, unregisterDeviceForPushAsExpert } from "@/lib/push";

interface User {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  age?: string;
  city?: string;
  zipCode?: string;
  bio?: string;
  profileImage?: string;
  notificationsEnabled?: boolean;
}

interface Expert {
  id: number;
  name: string;
  email: string;
  doctorId: string;
  displayCode?: string | null;
  expertType: string;
  photoUrl?: string | null;
  area?: string | null;
  city?: string | null;
  pincode?: string | null;
  experienceYears?: number;
  availability?: Record<string, string[]>;
  skills?: string[];
  consultationModes?: string[];
  specialties?: string[];
  languages?: string[];
  qualifications?: string[];
  rating?: string;
  consultationFee?: number;
  status?: string;
}

type Role = "user" | "expert" | null;

interface AuthContextType {
  user: User | null;
  expert: Expert | null;
  // The role currently driving the app's UI. When the account has both a
  // patient and expert profile, `switchRole` flips this between them and
  // swaps the in-memory auth token accordingly.
  role: Role;
  // True when both a paired patient AND expert profile are loaded — the
  // mode-switch chip is rendered only in this case.
  isDualRole: boolean;
  loading: boolean;
  // True when the last expert push-token registration attempt returned 422
  // (expert account exists but doctors.userId is null — not yet paired with
  // a user profile). Cleared automatically if a subsequent attempt succeeds.
  expertPushBlocked: boolean;
  login: (email: string, password: string) => Promise<void>;
  loginExpert: (email: string, password: string) => Promise<void>;
  loginUnified: (email: string, password: string) => Promise<"user" | "expert">;
  register: (data: any) => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (data: Partial<User>) => Promise<void>;
  updateExpert: (data: Partial<Expert>) => void;
  switchRole: (target: "user" | "expert") => Promise<void>;
  // First-time onboarding hint surfaced after a role switch. Set to the
  // target role on the first switch into that mode (per device, gated by
  // AsyncStorage), null otherwise. The destination profile screen renders
  // a coach-mark when this matches its own role and calls
  // `dismissSwitchHint` to acknowledge it.
  pendingSwitchHint: "user" | "expert" | null;
  dismissSwitchHint: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  expert: null,
  role: null,
  isDualRole: false,
  loading: true,
  expertPushBlocked: false,
  login: async () => {},
  loginExpert: async () => {},
  loginUnified: async () => "user",
  register: async () => {},
  logout: async () => {},
  updateProfile: async () => {},
  updateExpert: () => {},
  switchRole: async () => {},
  pendingSwitchHint: null,
  dismissSwitchHint: async () => {},
});

// AsyncStorage keys. The two *Token keys hold per-role tokens so a paired
// account can flip modes without re-authenticating. `activeRole` records
// which side is currently driving the UI so we restore the correct
// dashboard on cold-boot. Legacy keys (`authToken`, `role`) are migrated
// once during the first cold-boot after this change ships.
const KEY_USER_TOKEN = "userToken";
const KEY_EXPERT_TOKEN = "expertToken";
const KEY_ACTIVE_ROLE = "activeRole";
const KEY_USER = "user";
const KEY_EXPERT = "expert";
const LEGACY_TOKEN = "authToken";
const LEGACY_ROLE = "role";
// One-shot onboarding flags for the first switch into each mode. Stored
// per device (not per account) — a coach-mark explaining the patient/expert
// data separation only needs to be seen once.
const KEY_HINT_SEEN_USER = "switchHintSeen:user";
const KEY_HINT_SEEN_EXPERT = "switchHintSeen:expert";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [expert, setExpert] = useState<Expert | null>(null);
  const [userToken, setUserTokenState] = useState<string | null>(null);
  const [expertToken, setExpertTokenState] = useState<string | null>(null);
  const [role, setRole] = useState<Role>(null);
  const [loading, setLoading] = useState(true);
  const [pendingSwitchHint, setPendingSwitchHint] = useState<"user" | "expert" | null>(null);
  // Tracks whether the last expert push registration returned HTTP 422
  // (doctors.userId is null — account not paired). Cleared on success.
  const [expertPushBlocked, setExpertPushBlocked] = useState(false);

  // Hydrate from AsyncStorage on cold-boot. Handles three shapes:
  //   1. Brand-new install — nothing stored, stays logged out.
  //   2. Legacy install (single token + role) — migrate into the per-role
  //      keys before reading, so subsequent boots take the new path.
  //   3. New install — read both per-role tokens + activeRole and refresh
  //      each profile from the server in parallel. If the active token is
  //      rejected, clear everything.
  useEffect(() => {
    (async () => {
      try {
        // ---- Migration from legacy single-token storage ----------------
        const [legacyToken, legacyRole, existingActive] = await Promise.all([
          AsyncStorage.getItem(LEGACY_TOKEN),
          AsyncStorage.getItem(LEGACY_ROLE),
          AsyncStorage.getItem(KEY_ACTIVE_ROLE),
        ]);
        if (legacyToken && !existingActive) {
          if (legacyRole === "expert") {
            await AsyncStorage.setItem(KEY_EXPERT_TOKEN, legacyToken);
          } else {
            await AsyncStorage.setItem(KEY_USER_TOKEN, legacyToken);
          }
          await AsyncStorage.setItem(KEY_ACTIVE_ROLE, legacyRole === "expert" ? "expert" : "user");
          await AsyncStorage.multiRemove([LEGACY_TOKEN, LEGACY_ROLE]);
        }

        // ---- Read per-role tokens + cached profiles --------------------
        const [storedUserToken, storedExpertToken, storedActive, storedUser, storedExpert] = await Promise.all([
          AsyncStorage.getItem(KEY_USER_TOKEN),
          AsyncStorage.getItem(KEY_EXPERT_TOKEN),
          AsyncStorage.getItem(KEY_ACTIVE_ROLE),
          AsyncStorage.getItem(KEY_USER),
          AsyncStorage.getItem(KEY_EXPERT),
        ]);

        if (storedUserToken) setUserTokenState(storedUserToken);
        if (storedExpertToken) setExpertTokenState(storedExpertToken);
        if (storedUser) {
          try { setUser(JSON.parse(storedUser)); } catch {}
        }
        if (storedExpert) {
          try { setExpert(JSON.parse(storedExpert)); } catch {}
        }

        // Resolve initial active role. Honour the stored value if it
        // points at a slot we actually have a token for; otherwise fall
        // back to whichever slot is populated.
        let activeRole: Role = null;
        if (storedActive === "expert" && storedExpertToken) activeRole = "expert";
        else if (storedActive === "user" && storedUserToken) activeRole = "user";
        else if (storedUserToken) activeRole = "user";
        else if (storedExpertToken) activeRole = "expert";

        if (activeRole === "expert" && storedExpertToken) {
          setAuthToken(storedExpertToken);
          setRole("expert");
          // Refresh from server — clear the expert slot only if the token
          // is actually rejected (401/403). Network/timeouts leave the
          // cached state in place so offline cold-boot still works.
          try {
            const res = await fetch(new URL(`/api/expert/me`, getApiUrl()).toString(), {
              headers: { Authorization: `Bearer ${storedExpertToken}` },
            });
            if (res.ok) {
              const fresh = await res.json();
              setExpert(fresh);
              await AsyncStorage.setItem(KEY_EXPERT, JSON.stringify(fresh));
              registerDeviceForPushAsExpert().then(r => {
                if (r.ok) setExpertPushBlocked(false);
                else if (r.blocked) setExpertPushBlocked(true);
                // Other failures (network, permission denied, etc.) leave
                // the existing flag in place — account-link status is unknown.
              }).catch(() => {});
            } else if (res.status === 401 || res.status === 403) {
              setAuthToken(null);
              setExpert(null);
              setExpertTokenState(null);
              await AsyncStorage.multiRemove([KEY_EXPERT_TOKEN, KEY_EXPERT]);
              // If a paired user token still exists, fall back to that.
              if (storedUserToken) {
                setAuthToken(storedUserToken);
                setRole("user");
                await AsyncStorage.setItem(KEY_ACTIVE_ROLE, "user");
              } else {
                setRole(null);
                await AsyncStorage.removeItem(KEY_ACTIVE_ROLE);
              }
            }
          } catch {}
        } else if (activeRole === "user" && storedUserToken && storedUser) {
          setAuthToken(storedUserToken);
          setRole("user");
          try {
            const parsed = JSON.parse(storedUser);
            const res = await fetch(new URL(`/api/users/${parsed.id}`, getApiUrl()).toString(), {
              headers: { Authorization: `Bearer ${storedUserToken}` },
            });
            if (res.ok) {
              const fresh = await res.json();
              setUser(fresh);
              await AsyncStorage.setItem(KEY_USER, JSON.stringify(fresh));
              void registerDeviceForPush();
            } else if (res.status === 401 || res.status === 403) {
              setAuthToken(null);
              setUser(null);
              setUserTokenState(null);
              await AsyncStorage.multiRemove([KEY_USER_TOKEN, KEY_USER]);
              if (storedExpertToken) {
                setAuthToken(storedExpertToken);
                setRole("expert");
                await AsyncStorage.setItem(KEY_ACTIVE_ROLE, "expert");
              } else {
                setRole(null);
                await AsyncStorage.removeItem(KEY_ACTIVE_ROLE);
              }
            }
          } catch {}
        }
      } catch {
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // Apply a login response that may contain BOTH a primary token + (when
  // paired) the secondary token + profile. `primaryRole` decides which
  // side becomes the active role on this device for this login.
  const applyLoginResponse = useCallback(async (
    primaryRole: "user" | "expert",
    primary: any,
    paired: { otherToken: string | null; otherProfile: any | null },
  ) => {
    const primaryToken = primary.token as string | undefined;
    if (!primaryToken) return;

    if (primaryRole === "user") {
      const userFields = { ...primary };
      delete userFields.token;
      delete userFields.role;
      delete userFields.expertToken;
      delete userFields.expert;
      delete userFields.userToken;
      setUser(userFields);
      setUserTokenState(primaryToken);
      await AsyncStorage.multiSet([
        [KEY_USER_TOKEN, primaryToken],
        [KEY_USER, JSON.stringify(userFields)],
        [KEY_ACTIVE_ROLE, "user"],
      ]);
      if (paired.otherToken && paired.otherProfile) {
        setExpert(paired.otherProfile);
        setExpertTokenState(paired.otherToken);
        await AsyncStorage.multiSet([
          [KEY_EXPERT_TOKEN, paired.otherToken],
          [KEY_EXPERT, JSON.stringify(paired.otherProfile)],
        ]);
      } else {
        setExpert(null);
        setExpertTokenState(null);
        await AsyncStorage.multiRemove([KEY_EXPERT_TOKEN, KEY_EXPERT]);
      }
      setRole("user");
      setAuthToken(primaryToken);
      void registerDeviceForPush();
    } else {
      const expertFields = { ...primary };
      delete expertFields.token;
      delete expertFields.role;
      delete expertFields.userToken;
      delete expertFields.user;
      delete expertFields.expertToken;
      setExpert(expertFields);
      setExpertTokenState(primaryToken);
      await AsyncStorage.multiSet([
        [KEY_EXPERT_TOKEN, primaryToken],
        [KEY_EXPERT, JSON.stringify(expertFields)],
        [KEY_ACTIVE_ROLE, "expert"],
      ]);
      if (paired.otherToken && paired.otherProfile) {
        setUser(paired.otherProfile);
        setUserTokenState(paired.otherToken);
        await AsyncStorage.multiSet([
          [KEY_USER_TOKEN, paired.otherToken],
          [KEY_USER, JSON.stringify(paired.otherProfile)],
        ]);
      } else {
        setUser(null);
        setUserTokenState(null);
        await AsyncStorage.multiRemove([KEY_USER_TOKEN, KEY_USER]);
      }
      setRole("expert");
      setAuthToken(primaryToken);
      registerDeviceForPushAsExpert().then(r => {
        if (r.ok) setExpertPushBlocked(false);
        else if (r.blocked) setExpertPushBlocked(true);
        // Other failures leave the existing flag in place.
      }).catch(() => {});
    }
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res  = await apiRequest("POST", "/api/auth/login", { email, password });
    const data = await res.json();
    await applyLoginResponse("user", data, {
      otherToken: data.expertToken ?? null,
      otherProfile: data.expert ?? null,
    });
  }, [applyLoginResponse]);

  const loginExpert = useCallback(async (email: string, password: string) => {
    const res  = await apiRequest("POST", "/api/auth/expert/login", { email, password });
    const data = await res.json();
    await applyLoginResponse("expert", data, {
      otherToken: data.userToken ?? null,
      otherProfile: data.user ?? null,
    });
  }, [applyLoginResponse]);

  // Single login that handles BOTH patient and expert credentials. The
  // server's `/api/auth/login-unified` endpoint tries the patients table
  // first, then the experts table, and returns the matching account along
  // with a `role` discriminator AND (when paired) the other side's token +
  // profile so the client can flip modes immediately.
  const loginUnified = useCallback(async (email: string, password: string): Promise<"user" | "expert"> => {
    const res  = await apiRequest("POST", "/api/auth/login-unified", { email, password });
    const data = await res.json();
    const returnedRole: "user" | "expert" = data?.role === "expert" ? "expert" : "user";
    if (returnedRole === "expert") {
      await applyLoginResponse("expert", data, {
        otherToken: data.userToken ?? null,
        otherProfile: data.user ?? null,
      });
    } else {
      await applyLoginResponse("user", data, {
        otherToken: data.expertToken ?? null,
        otherProfile: data.expert ?? null,
      });
    }
    return returnedRole;
  }, [applyLoginResponse]);

  const register = useCallback(async (formData: any) => {
    const res  = await apiRequest("POST", "/api/auth/register", formData);
    const data = await res.json();
    // Registration is patient-only — no paired expert is possible at
    // signup time.
    await applyLoginResponse("user", data, { otherToken: null, otherProfile: null });
  }, [applyLoginResponse]);

  const logout = useCallback(async () => {
    // Drop the server-side push registrations BEFORE clearing the auth tokens
    // — the DELETE endpoints are auth-protected, so once the tokens are gone
    // the requests would 401 and leave stale rows pointing at this device.
    try {
      // Pass expert token explicitly so the expert unregister call uses
      // the correct Bearer token regardless of which role is currently active.
      await Promise.all([
        unregisterDeviceForPush(),
        unregisterDeviceForPushAsExpert(expertToken),
      ]);
    } catch {}
    setAuthToken(null);
    setUser(null);
    setExpert(null);
    setUserTokenState(null);
    setExpertTokenState(null);
    setRole(null);
    // Drop any unacknowledged onboarding hint and push-blocked flag so
    // they don't carry over into the next account that signs in on this device.
    setPendingSwitchHint(null);
    setExpertPushBlocked(false);
    await AsyncStorage.multiRemove([
      KEY_USER_TOKEN, KEY_EXPERT_TOKEN, KEY_USER, KEY_EXPERT, KEY_ACTIVE_ROLE,
      // Sweep the legacy keys too in case a stale install still carries them.
      LEGACY_TOKEN, LEGACY_ROLE,
    ]);
  }, [expertToken]);

  const updateProfile = useCallback(async (data: Partial<User>) => {
    if (!user) return;
    const res     = await apiRequestWithTimeout("PUT", `/api/users/${user.id}`, data);
    const updated = await res.json();
    setUser(updated);
    await AsyncStorage.setItem(KEY_USER, JSON.stringify(updated));
  }, [user]);

  const updateExpert = useCallback((data: Partial<Expert>) => {
    setExpert(prev => {
      if (!prev) return prev;
      const merged = { ...prev, ...data };
      AsyncStorage.setItem(KEY_EXPERT, JSON.stringify(merged)).catch(() => {});
      return merged;
    });
  }, []);

  // Flip the active role for a dual-role account. Only swaps the
  // in-memory auth token + persisted activeRole — both per-role tokens
  // stay cached so the next switch is instant. No-op for accounts that
  // don't have both slots populated.
  const switchRole = useCallback(async (target: "user" | "expert") => {
    if (target === role) return;
    if (target === "expert") {
      if (!expertToken || !expert) return;
      setAuthToken(expertToken);
      setRole("expert");
      await AsyncStorage.setItem(KEY_ACTIVE_ROLE, "expert");
    } else {
      if (!userToken || !user) return;
      setAuthToken(userToken);
      setRole("user");
      await AsyncStorage.setItem(KEY_ACTIVE_ROLE, "user");
    }
    // Register push token for the newly active role so this device
    // receives DM push notifications under the correct identity.
    if (target === "expert") {
      registerDeviceForPushAsExpert().then(r => {
        if (r.ok) setExpertPushBlocked(false);
        else if (r.blocked) setExpertPushBlocked(true);
        // Other failures leave the existing flag in place.
      }).catch(() => {});
    } else {
      void registerDeviceForPush();
    }
    // Clear React Query cache so the new mode doesn't paint stale data
    // owned by the other role (e.g. patient appointments leaking into the
    // expert dashboard or vice-versa). Each subsequent screen re-fetches
    // with the freshly-swapped Authorization header.
    queryClient.clear();
    // First-time hint: if the user has never landed on `target`'s side
    // before (per device), surface a coach-mark on the destination profile
    // explaining that this is a separate dataset. Subsequent switches in
    // the same direction are silent.
    try {
      const hintKey = target === "expert" ? KEY_HINT_SEEN_EXPERT : KEY_HINT_SEEN_USER;
      const seen = await AsyncStorage.getItem(hintKey);
      if (!seen) setPendingSwitchHint(target);
    } catch {
      // Storage failures are non-fatal — at worst the user sees the hint
      // again on a future switch, which is acceptable.
    }
  }, [role, userToken, expertToken, user, expert]);

  const dismissSwitchHint = useCallback(async () => {
    const target = pendingSwitchHint;
    if (!target) return;
    setPendingSwitchHint(null);
    try {
      const hintKey = target === "expert" ? KEY_HINT_SEEN_EXPERT : KEY_HINT_SEEN_USER;
      await AsyncStorage.setItem(hintKey, "1");
    } catch {
      // If persistence fails the hint may resurface next time — harmless.
    }
  }, [pendingSwitchHint]);

  const isDualRole = !!user && !!expert && !!userToken && !!expertToken;

  return (
    <AuthContext.Provider value={{
      user, expert, role, isDualRole, loading,
      expertPushBlocked,
      login, loginExpert, loginUnified, register, logout,
      updateProfile, updateExpert, switchRole,
      pendingSwitchHint, dismissSwitchHint,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
