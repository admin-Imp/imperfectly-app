import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { apiRequest, getApiUrl } from "@/lib/query-client";
import { setAuthToken } from "@/lib/auth-token";
import { registerDeviceForPush, unregisterDeviceForPush } from "@/lib/push";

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
  rating?: string;
  consultationFee?: number;
  status?: string;
}

type Role = "user" | "expert" | null;

interface AuthContextType {
  user: User | null;
  expert: Expert | null;
  role: Role;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  loginExpert: (email: string, password: string) => Promise<void>;
  loginUnified: (email: string, password: string) => Promise<"user" | "expert">;
  register: (data: any) => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (data: Partial<User>) => Promise<void>;
  updateExpert: (data: Partial<Expert>) => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  expert: null,
  role: null,
  loading: true,
  login: async () => {},
  loginExpert: async () => {},
  loginUnified: async () => "user",
  register: async () => {},
  logout: async () => {},
  updateProfile: async () => {},
  updateExpert: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [expert, setExpert] = useState<Expert | null>(null);
  const [role, setRole] = useState<Role>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const storedToken = await AsyncStorage.getItem("authToken");
        if (storedToken) setAuthToken(storedToken);

        const storedRole = (await AsyncStorage.getItem("role")) as Role;

        if (storedRole === "expert") {
          const storedExpert = await AsyncStorage.getItem("expert");
          if (storedExpert) {
            const parsed = JSON.parse(storedExpert);
            setExpert(parsed);
            setRole("expert");
            // Refresh from server — clear state if token is invalid/expired
            try {
              const res = await fetch(new URL(`/api/expert/me`, getApiUrl()).toString(), {
                headers: storedToken ? { Authorization: `Bearer ${storedToken}` } : {},
              });
              if (res.ok) {
                const fresh = await res.json();
                setExpert(fresh);
                await AsyncStorage.setItem("expert", JSON.stringify(fresh));
              } else if (res.status === 401 || res.status === 403) {
                // 401 = missing/expired token; 403 = token belongs to a
                // different account. Both mean the cached session is no
                // longer trustworthy — clear everything so the user is
                // prompted to log in fresh instead of getting opaque
                // 401s from wallet/payment endpoints later.
                setAuthToken(null);
                setExpert(null);
                setRole(null);
                await AsyncStorage.multiRemove(["authToken", "expert", "role"]);
              }
            } catch {}
          }
        } else {
          const stored = await AsyncStorage.getItem("user");
          if (stored) {
            const parsed = JSON.parse(stored);
            setUser(parsed);
            setRole("user");
            try {
              const res = await fetch(new URL(`/api/users/${parsed.id}`, getApiUrl()).toString(), {
                headers: storedToken ? { Authorization: `Bearer ${storedToken}` } : {},
              });
              if (res.ok) {
                const fresh = await res.json();
                setUser(fresh);
                await AsyncStorage.setItem("user", JSON.stringify(fresh));
                // Re-bind this device to the restored user. Idempotent — the
                // server upserts by token, so re-running on every cold-boot
                // is harmless and self-heals if a previous session never
                // managed to register (offline at login, etc.).
                void registerDeviceForPush();
              } else if (res.status === 401 || res.status === 403) {
                // Same handling as the expert branch above: 401 (no/expired
                // token) or 403 (token belongs to a different account)
                // both invalidate the cached session.
                setAuthToken(null);
                setUser(null);
                setRole(null);
                await AsyncStorage.multiRemove(["authToken", "user", "role"]);
              }
            } catch {}
          }
        }
      } catch {
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res  = await apiRequest("POST", "/api/auth/login", { email, password });
    const data = await res.json();
    const { token, ...userFields } = data;
    if (token) {
      setAuthToken(token);
      await AsyncStorage.setItem("authToken", token);
    }
    setUser(userFields);
    setExpert(null);
    setRole("user");
    await AsyncStorage.setItem("user", JSON.stringify(userFields));
    await AsyncStorage.setItem("role", "user");
    await AsyncStorage.removeItem("expert");
    // Fire-and-forget: prompt for permission and register the device's push
    // token so the 1-hour reminder cron has somewhere to deliver. Failure
    // here doesn't block login; the email reminder still fires and the
    // restore-from-AsyncStorage path will retry on the next cold boot.
    void registerDeviceForPush();
  }, []);

  const loginExpert = useCallback(async (email: string, password: string) => {
    const res  = await apiRequest("POST", "/api/auth/expert/login", { email, password });
    const data = await res.json();
    const { token, ...expertFields } = data;
    if (token) {
      setAuthToken(token);
      await AsyncStorage.setItem("authToken", token);
    }
    setExpert(expertFields);
    setUser(null);
    setRole("expert");
    await AsyncStorage.setItem("expert", JSON.stringify(expertFields));
    await AsyncStorage.setItem("role", "expert");
    await AsyncStorage.removeItem("user");
  }, []);

  // Single login that handles BOTH patient and expert credentials. The
  // server's `/api/auth/login-unified` endpoint tries the patients table
  // first, then the experts table, and returns the matching account along
  // with a `role` discriminator. We populate the right state slot, persist
  // the right AsyncStorage keys, and return the role so the caller can
  // route to the correct dashboard.
  const loginUnified = useCallback(async (email: string, password: string): Promise<"user" | "expert"> => {
    const res  = await apiRequest("POST", "/api/auth/login-unified", { email, password });
    const data = await res.json();
    const { token, role: returnedRole, ...accountFields } = data || {};
    if (token) {
      setAuthToken(token);
      await AsyncStorage.setItem("authToken", token);
    }
    if (returnedRole === "expert") {
      setExpert(accountFields);
      setUser(null);
      setRole("expert");
      await AsyncStorage.setItem("expert", JSON.stringify(accountFields));
      await AsyncStorage.setItem("role", "expert");
      await AsyncStorage.removeItem("user");
      // Experts don't currently have a registered-push flow on the server
      // (the cron only sends to patients), so we deliberately skip the push
      // registration here. If we ever add expert push notifications, gate
      // the call so logout's `unregisterDeviceForPush()` still works.
      return "expert";
    }
    // Default branch: treat as a patient. The server only ever returns
    // role: "user" or role: "expert" — we fall through to "user" for any
    // unexpected value so the worst case is a wrong dashboard, not a crash.
    setUser(accountFields);
    setExpert(null);
    setRole("user");
    await AsyncStorage.setItem("user", JSON.stringify(accountFields));
    await AsyncStorage.setItem("role", "user");
    await AsyncStorage.removeItem("expert");
    void registerDeviceForPush();
    return "user";
  }, []);

  const register = useCallback(async (formData: any) => {
    const res  = await apiRequest("POST", "/api/auth/register", formData);
    const data = await res.json();
    const { token, ...userFields } = data;
    if (token) {
      setAuthToken(token);
      await AsyncStorage.setItem("authToken", token);
    }
    setUser(userFields);
    setExpert(null);
    setRole("user");
    await AsyncStorage.setItem("user", JSON.stringify(userFields));
    await AsyncStorage.setItem("role", "user");
    await AsyncStorage.removeItem("expert");
    void registerDeviceForPush();
  }, []);

  const logout = useCallback(async () => {
    // Drop the server-side push registration BEFORE clearing the auth token
    // — the DELETE endpoint is auth-protected, so once the token is gone
    // the request would 401 and leave a stale row pointing at this device.
    try {
      await unregisterDeviceForPush();
    } catch {}
    setAuthToken(null);
    setUser(null);
    setExpert(null);
    setRole(null);
    await AsyncStorage.removeItem("authToken");
    await AsyncStorage.removeItem("user");
    await AsyncStorage.removeItem("expert");
    await AsyncStorage.removeItem("role");
  }, []);

  const updateProfile = useCallback(async (data: Partial<User>) => {
    if (!user) return;
    const res     = await apiRequest("PUT", `/api/users/${user.id}`, data);
    const updated = await res.json();
    setUser(updated);
    await AsyncStorage.setItem("user", JSON.stringify(updated));
  }, [user]);

  const updateExpert = useCallback((data: Partial<Expert>) => {
    setExpert(prev => {
      if (!prev) return prev;
      const merged = { ...prev, ...data };
      AsyncStorage.setItem("expert", JSON.stringify(merged)).catch(() => {});
      return merged;
    });
  }, []);

  return (
    <AuthContext.Provider value={{ user, expert, role, loading, login, loginExpert, loginUnified, register, logout, updateProfile, updateExpert }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
