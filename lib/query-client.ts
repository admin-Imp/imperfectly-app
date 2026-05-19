import { Platform } from "react-native";
import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { getAuthTokenAsync } from "@/lib/auth-token";

export function getApiUrl(): string {
  const domain = process.env.EXPO_PUBLIC_DOMAIN;

  if (Platform.OS === "web" && typeof window !== "undefined" && !domain) {
    return window.location.origin + "/";
  }

  if (!domain) {
    throw new Error("EXPO_PUBLIC_DOMAIN is not set");
  }

  return `https://${domain.replace(/^https?:\/\//, "")}/`;
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  route: string,
  data?: unknown | undefined,
  options?: { signal?: AbortSignal },
): Promise<Response> {
  const baseUrl = getApiUrl();
  const url = new URL(route, baseUrl);

  const token = await getAuthTokenAsync();
  const headers: Record<string, string> = data ? { "Content-Type": "application/json" } : {};
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(url.toString(), {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
    signal: options?.signal,
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey, signal }) => {
    const baseUrl = getApiUrl();
    const url = new URL(queryKey.join("/") as string, baseUrl);

    const token = await getAuthTokenAsync();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch(url.toString(), {
      headers,
      credentials: "include",
      signal,
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

// Live-data defaults. Without these the app would only fetch on first mount
// and require a manual refresh to see new bookings, payments, wallet balance,
// schedule changes, etc. With these enabled:
//   - polling: every 20s while a screen is open and in foreground (no background
//     polling — that's React Query's default — so we don't burn battery/data
//     when the app is minimized).
//   - focus refetch: when the user switches back to the app (mobile foreground
//     or browser tab focus) any stale query is refetched immediately, so the
//     first paint after switching back already reflects fresh data.
//   - reconnect refetch: same idea after the device regains connectivity.
//   - staleTime 10s: re-mounting a screen within 10s of the last fetch reuses
//     the cached value (no flicker), but anything older refetches.
// Mutations (booking, wallet recharge, etc.) still invalidate their related
// query keys explicitly — the polling/focus behaviour is the safety net.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: 20_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      refetchOnMount: true,
      staleTime: 10_000,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
