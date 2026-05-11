import { useMemo } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";

type RxSummary = { id: number; updatedAt?: string | null; createdAt: string };

export function rxLastSeenKey(userId?: string | null): string {
  return userId ? `rx_last_seen_at:${userId}` : "rx_last_seen_at";
}

function rxLastSeenQueryKey(userId: string) {
  return ["rx_badge_last_seen", userId] as const;
}

export async function markPrescriptionsAsSeen(
  userId: string,
  queryClient: QueryClient,
): Promise<void> {
  const iso = new Date().toISOString();
  await AsyncStorage.setItem(rxLastSeenKey(userId), iso).catch(() => {});
  queryClient.setQueryData(rxLastSeenQueryKey(userId), iso);
}

export function usePrescriptionBadge(): number {
  const { user } = useAuth();

  const { data: rxList = [] } = useQuery<RxSummary[]>({
    queryKey: ["/api/patient/prescriptions"],
    enabled: !!user?.id,
    select: (data: RxSummary[]) => data.map((rx) => ({
      id: rx.id,
      updatedAt: rx.updatedAt ?? null,
      createdAt: rx.createdAt,
    })),
  });

  const { data: lastSeenIso = null } = useQuery<string | null>({
    queryKey: user?.id ? rxLastSeenQueryKey(user.id) : ["rx_badge_last_seen", ""],
    enabled: !!user?.id,
    queryFn: () => (user?.id ? AsyncStorage.getItem(rxLastSeenKey(user.id)) : Promise.resolve(null)),
    staleTime: 0,
  });

  return useMemo(() => {
    if (!user?.id) return 0;
    const lastSeen = lastSeenIso ? new Date(lastSeenIso) : null;
    return rxList.filter((rx) => {
      // Use updatedAt so draft→submitted transitions (updatedAt bumped, createdAt unchanged)
      // correctly appear as new prescriptions.
      const ts = rx.updatedAt || rx.createdAt;
      if (!ts) return false;
      if (!lastSeen) return true;
      return new Date(ts) > lastSeen;
    }).length;
  }, [rxList, lastSeenIso, user?.id]);
}
