import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { apiRequest, getApiUrl } from "@/lib/query-client";
import { setAuthToken } from "@/lib/auth-token";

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

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: any) => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (data: Partial<User>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  login: async () => {},
  register: async () => {},
  logout: async () => {},
  updateProfile: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const storedToken = await AsyncStorage.getItem("authToken");
        if (storedToken) setAuthToken(storedToken);

        const stored = await AsyncStorage.getItem("user");
        if (stored) {
          const parsed = JSON.parse(stored);
          const res = await fetch(new URL(`/api/users/${parsed.id}`, getApiUrl()).toString());
          if (res.ok) {
            const fresh = await res.json();
            setUser(fresh);
            await AsyncStorage.setItem("user", JSON.stringify(fresh));
          } else {
            setUser(parsed);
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
    await AsyncStorage.setItem("user", JSON.stringify(userFields));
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
    await AsyncStorage.setItem("user", JSON.stringify(userFields));
  }, []);

  const logout = useCallback(async () => {
    setAuthToken(null);
    setUser(null);
    await AsyncStorage.removeItem("authToken");
    await AsyncStorage.removeItem("user");
  }, []);

  const updateProfile = useCallback(async (data: Partial<User>) => {
    if (!user) return;
    const res     = await apiRequest("PUT", `/api/users/${user.id}`, data);
    const updated = await res.json();
    setUser(updated);
    await AsyncStorage.setItem("user", JSON.stringify(updated));
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, updateProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
