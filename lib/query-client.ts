import { Platform } from "react-native";
import { QueryClient, QueryFunction } from "@tanstack/react-query";

function getFetch() {
  if (Platform.OS === "web") {
    return globalThis.fetch.bind(globalThis);
  }
  try {
    return require("expo/fetch").fetch;
  } catch {
    return globalThis.fetch.bind(globalThis);
  }
}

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
): Promise<Response> {
  const baseUrl = getApiUrl();
  const url = new URL(route, baseUrl);

  const res = await getFetch()(url.toString(), {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const baseUrl = getApiUrl();
    const url = new URL(queryKey.join("/") as string, baseUrl);

    const res = await getFetch()(url.toString(), {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
