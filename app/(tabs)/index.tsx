import React, { useState, useCallback } from "react";
import { View, Text, StyleSheet, TouchableOpacity, FlatList, RefreshControl, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, isToday, isYesterday, startOfWeek, endOfWeek } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";

const MOODS = [
  { key: "happy", icon: "sunny-outline" as const, label: "Happy", color: "#43A047" },
  { key: "calm", icon: "leaf-outline" as const, label: "Calm", color: "#1565C0" },
  { key: "sad", icon: "rainy-outline" as const, label: "Sad", color: "#FB8C00" },
  { key: "anxious", icon: "flash-outline" as const, label: "Anxious", color: "#6A1B9A" },
  { key: "angry", icon: "flame-outline" as const, label: "Angry", color: "#E53935" },
];

function formatDate(dateStr: string) {
  const d = new Date(dateStr);
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "MMM d");
}

export default function HomeScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  const { data: moods = [], refetch, isLoading } = useQuery<any[]>({
    queryKey: ["/api/mood", user?.id],
    enabled: !!user,
  });

  const { data: journals = [] } = useQuery<any[]>({
    queryKey: ["/api/journal", user?.id],
    enabled: !!user,
  });

  const logMood = useMutation({
    mutationFn: async (mood: string) => {
      await apiRequest("POST", "/api/mood", { userId: user?.id, mood });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mood", user?.id] });
      setSelectedMood(null);
    },
  });

  const todayMoods = moods.filter((m: any) => isToday(new Date(m.createdAt)));
  const weekStart = startOfWeek(new Date());
  const weekEnd = endOfWeek(new Date());
  const weekMoods = moods.filter((m: any) => {
    const d = new Date(m.createdAt);
    return d >= weekStart && d <= weekEnd;
  });

  const getMoodStats = () => {
    if (weekMoods.length === 0) return null;
    const counts: Record<string, number> = {};
    weekMoods.forEach((m: any) => { counts[m.mood] = (counts[m.mood] || 0) + 1; });
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return top ? MOODS.find(m => m.key === top[0]) : null;
  };

  const topMood = getMoodStats();
  const firstName = user?.fullName?.split(" ")[0] || "there";

  const greeting = () => {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  };

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <FlatList
        data={moods.slice(0, 10)}
        keyExtractor={(item: any) => item.id.toString()}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} tintColor={Colors.primary} />}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <>
            <View style={styles.header}>
              <View>
                <Text style={styles.greeting}>{greeting()},</Text>
                <Text style={styles.name}>{firstName}</Text>
              </View>
              <TouchableOpacity
                style={styles.profileBtn}
                onPress={() => router.push("/(tabs)/profile")}
              >
                <Ionicons name="person-circle-outline" size={36} color={Colors.primary} />
              </TouchableOpacity>
            </View>

            <View style={styles.quickLogCard}>
              <Text style={styles.cardTitle}>How are you feeling?</Text>
              <View style={styles.moodRow}>
                {MOODS.map(m => (
                  <TouchableOpacity
                    key={m.key}
                    style={[styles.moodBtn, selectedMood === m.key && { backgroundColor: m.color + "15", borderColor: m.color }]}
                    onPress={() => {
                      setSelectedMood(m.key);
                      logMood.mutate(m.key);
                    }}
                  >
                    <Ionicons name={m.icon} size={24} color={selectedMood === m.key ? m.color : Colors.textSecondary} />
                    <Text style={[styles.moodLabel, selectedMood === m.key && { color: m.color }]}>{m.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {topMood && (
              <View style={[styles.insightCard, { borderLeftColor: topMood.color }]}>
                <Ionicons name="analytics-outline" size={20} color={topMood.color} />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.insightTitle}>Weekly Insight</Text>
                  <Text style={styles.insightText}>You've been feeling mostly <Text style={{ color: topMood.color, fontFamily: "Inter_600SemiBold" }}>{topMood.label}</Text> this week ({weekMoods.length} entries)</Text>
                </View>
              </View>
            )}

            <View style={styles.quickActions}>
              <TouchableOpacity style={styles.actionCard} onPress={() => router.push("/assessment")}>
                <Ionicons name="clipboard-outline" size={22} color={Colors.primary} />
                <Text style={styles.actionText}>Self Assessment</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.actionCard} onPress={() => router.push("/(tabs)/music")}>
                <Ionicons name="musical-notes-outline" size={22} color={Colors.primary} />
                <Text style={styles.actionText}>Calm Music</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.sectionTitle}>Recent Activity</Text>
          </>
        }
        renderItem={({ item }: { item: any }) => {
          const moodInfo = MOODS.find(m => m.key === item.mood);
          return (
            <View style={styles.activityItem}>
              <View style={[styles.activityDot, { backgroundColor: moodInfo?.color || Colors.textLight }]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.activityMood}>{moodInfo?.label || item.mood}</Text>
                {item.note && <Text style={styles.activityNote}>{item.note}</Text>}
              </View>
              <Text style={styles.activityDate}>{formatDate(item.createdAt)}</Text>
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Ionicons name="heart-outline" size={40} color={Colors.textLight} />
            <Text style={styles.emptyText}>No mood entries yet</Text>
            <Text style={styles.emptySubtext}>Tap above to log your first mood</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  listContent: { padding: 20, paddingBottom: 40 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 24 },
  greeting: { fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  name: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  profileBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  quickLogCard: { backgroundColor: Colors.card, borderRadius: 20, padding: 24, marginBottom: 16, ...Colors.cardShadow },
  cardTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 16 },
  moodRow: { flexDirection: "row", justifyContent: "space-between" },
  moodBtn: { alignItems: "center", padding: 12, borderRadius: 14, borderWidth: 2, borderColor: "transparent", flex: 1, marginHorizontal: 3 },
  moodLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 6 },
  insightCard: { backgroundColor: Colors.card, borderRadius: 16, padding: 16, marginBottom: 16, flexDirection: "row", alignItems: "center", borderLeftWidth: 4, ...Colors.cardShadow },
  insightTitle: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 4 },
  insightText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 20 },
  quickActions: { flexDirection: "row", gap: 12, marginBottom: 24 },
  actionCard: { flex: 1, backgroundColor: Colors.card, borderRadius: 16, padding: 20, alignItems: "center", gap: 8, ...Colors.cardShadow },
  actionText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  sectionTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 12 },
  activityItem: { flexDirection: "row", alignItems: "center", paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  activityDot: { width: 10, height: 10, borderRadius: 5, marginRight: 12 },
  activityMood: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  activityNote: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  activityDate: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textLight },
  emptyState: { alignItems: "center", paddingVertical: 40 },
  emptyText: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginTop: 12 },
  emptySubtext: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4 },
});
