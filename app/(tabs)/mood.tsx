import React, { useState, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList, ScrollView, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, isToday, subDays, subMonths, isAfter } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

const MOODS = [
  { key: "happy", emoji: "\u{1F60A}", label: "Happy", color: "#43A047" },
  { key: "calm", emoji: "\u{1F60C}", label: "Calm", color: "#1565C0" },
  { key: "sad", emoji: "\u{1F614}", label: "Sad", color: "#FB8C00" },
  { key: "stressed", emoji: "\u{1F92F}", label: "Stressed", color: "#6A1B9A" },
  { key: "angry", emoji: "\u{1F621}", label: "Angry", color: "#E53935" },
];

type TabView = "log" | "history" | "journal";
type ChartPeriod = "week" | "month" | "3months";

const MOOD_VALUE: Record<string, number> = { happy: 5, calm: 4, stressed: 3, sad: 2, angry: 1 };
const MOOD_COLOR: Record<string, string> = { happy: "#43A047", calm: "#1565C0", stressed: "#6A1B9A", sad: "#FB8C00", angry: "#E53935" };
const Y_AXIS_MOODS = [
  { key: "happy", emoji: "\u{1F60A}" },
  { key: "calm", emoji: "\u{1F60C}" },
  { key: "stressed", emoji: "\u{1F92F}" },
  { key: "sad", emoji: "\u{1F614}" },
  { key: "angry", emoji: "\u{1F621}" },
];

const CHART_PERIODS: { key: ChartPeriod; label: string }[] = [
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
  { key: "3months", label: "Last 3 Months" },
];

export default function MoodScreen() {
  const { user } = useAuth();
  const [tab, setTab] = useState<TabView>("log");
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [journalContent, setJournalContent] = useState("");
  const [journalTags, setJournalTags] = useState("");
  const [chartPeriod, setChartPeriod] = useState<ChartPeriod>("week");

  const { data: moods = [] } = useQuery<any[]>({
    queryKey: ["/api/mood", user?.id],
    enabled: !!user,
  });

  const { data: journals = [] } = useQuery<any[]>({
    queryKey: ["/api/journal", user?.id],
    enabled: !!user,
  });

  const logMood = useMutation({
    mutationFn: async () => {
      if (!selectedMood) return;
      await apiRequest("POST", "/api/mood", {
        userId: user?.id,
        mood: selectedMood,
        note: note.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mood", user?.id] });
      setSelectedMood(null);
      setNote("");
    },
  });

  const saveJournal = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/journal", {
        userId: user?.id,
        content: journalContent.trim(),
        tags: journalTags.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/journal", user?.id] });
      setJournalContent("");
      setJournalTags("");
    },
  });

  const todayCount = moods.filter((m: any) => isToday(new Date(m.createdAt))).length;

  const chartData = useMemo(() => {
    const now = new Date();
    let startDate: Date;
    let days: number;
    if (chartPeriod === "week") { startDate = subDays(now, 6); days = 7; }
    else if (chartPeriod === "month") { startDate = subDays(now, 29); days = 30; }
    else { startDate = subMonths(now, 3); days = 90; }

    const filtered = moods.filter((m: any) => isAfter(new Date(m.createdAt), startDate));

    const bucketCount = Math.min(days, 10);
    const bucketSize = Math.ceil(days / bucketCount);
    const buckets = Array.from({ length: bucketCount }, (_, i) => {
      const bucketStart = subDays(now, days - i * bucketSize);
      const bucketEnd = subDays(now, Math.max(days - (i + 1) * bucketSize, 0));
      const bucketMoods = filtered.filter((m: any) => {
        const d = new Date(m.createdAt);
        return d >= bucketStart && d <= bucketEnd;
      });
      const avg = bucketMoods.length > 0
        ? bucketMoods.reduce((sum: number, m: any) => sum + (MOOD_VALUE[m.mood] || 3), 0) / bucketMoods.length
        : 0;
      const dominantMood = bucketMoods.length > 0
        ? bucketMoods.sort((a: any, b: any) => (MOOD_VALUE[b.mood] || 3) - (MOOD_VALUE[a.mood] || 3))[Math.floor(bucketMoods.length / 2)]?.mood || "calm"
        : "calm";
      return { date: bucketEnd, avg, count: bucketMoods.length, mood: dominantMood };
    });
    return buckets;
  }, [moods, chartPeriod]);

  return (
    <View style={styles.container}>
      <TopBar title="Mood & Journal" />

      <View style={styles.header}>
        <Text style={styles.subtitle}>{todayCount} entries today</Text>
      </View>

      <View style={styles.tabs}>
        {(["log", "history", "journal"] as TabView[]).map(t => (
          <TouchableOpacity
            key={t}
            style={[styles.tab, tab === t && styles.tabActive]}
            onPress={() => setTab(t)}
          >
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
              {t === "log" ? "Log Mood" : t === "history" ? "History" : "Journal"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === "log" && (
        <ScrollView contentContainerStyle={styles.logContent} showsVerticalScrollIndicator={false}>
          <Text style={styles.sectionLabel}>How are you feeling right now?</Text>
          <View style={styles.moodRow}>
            {MOODS.map(m => (
              <TouchableOpacity
                key={m.key}
                style={[styles.moodCard, selectedMood === m.key && { borderColor: Colors.primary, backgroundColor: Colors.primary + "08" }]}
                onPress={() => setSelectedMood(m.key)}
              >
                <Text style={styles.moodEmoji}>{m.emoji}</Text>
                <Text style={[styles.moodName, selectedMood === m.key && { color: Colors.primary }]}>{m.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            style={styles.noteInput}
            placeholder="Add a note (optional)"
            placeholderTextColor={Colors.textLight}
            value={note}
            onChangeText={setNote}
            multiline
            numberOfLines={3}
          />
          <TouchableOpacity
            style={[styles.submitBtn, !selectedMood && styles.submitBtnDisabled]}
            onPress={() => logMood.mutate()}
            disabled={!selectedMood || logMood.isPending}
          >
            <Text style={styles.submitText}>{logMood.isPending ? "Saving..." : "Log Mood"}</Text>
          </TouchableOpacity>

          <View style={styles.chartSection}>
            <Text style={styles.chartTitle}>Mood Chart</Text>
            <Text style={styles.chartHint}>Tap a period to filter</Text>
            <View style={styles.periodRow}>
              {CHART_PERIODS.map(p => (
                <TouchableOpacity
                  key={p.key}
                  style={[styles.periodBtn, chartPeriod === p.key && styles.periodBtnActive]}
                  onPress={() => setChartPeriod(p.key)}
                >
                  <Text style={[styles.periodText, chartPeriod === p.key && styles.periodTextActive]}>{p.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.chart}>
              <View style={styles.chartYAxis}>
                {Y_AXIS_MOODS.map(m => (
                  <Text key={m.key} style={styles.chartYLabel}>{m.emoji}</Text>
                ))}
              </View>
              <View style={styles.chartArea}>
                {Platform.OS === "web" && chartData.some(b => b.count > 0) && (
                  <View style={StyleSheet.absoluteFill} pointerEvents="none">
                    <svg width="100%" height="140" style={{ position: "absolute" as any, top: 0, left: 0 }}>
                      {(() => {
                        const points = chartData
                          .map((b, i) => b.count > 0 ? { x: ((i + 0.5) / chartData.length) * 100, y: 140 - ((b.avg - 1) / 4) * 140, mood: b.mood, idx: i } : null)
                          .filter(Boolean) as { x: number; y: number; mood: string; idx: number }[];
                        return points.map((pt, i) => {
                          const next = points[i + 1];
                          const color = MOOD_COLOR[pt.mood] || Colors.primary;
                          return (
                            <React.Fragment key={pt.idx}>
                              {next && (
                                <line
                                  x1={`${pt.x}%`} y1={pt.y}
                                  x2={`${next.x}%`} y2={next.y}
                                  stroke={color} strokeWidth="2.5" strokeLinecap="round"
                                />
                              )}
                              <circle cx={`${pt.x}%`} cy={pt.y} r="6" fill={color} />
                            </React.Fragment>
                          );
                        });
                      })()}
                    </svg>
                  </View>
                )}
                {chartData.map((bucket, i) => (
                  <View key={i} style={styles.chartCol}>
                    <View style={styles.chartBarContainer}>
                      {Platform.OS !== "web" && bucket.count > 0 && (
                        <View style={[styles.chartDot, { bottom: `${((bucket.avg - 1) / 4) * 100}%` }]}>
                          <View style={[styles.chartDotInner, { backgroundColor: MOOD_COLOR[bucket.mood] || Colors.primary }]} />
                        </View>
                      )}
                    </View>
                    <Text style={styles.chartDay}>
                      {chartPeriod === "week" ? format(bucket.date, "EEE").charAt(0) : format(bucket.date, "d")}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </ScrollView>
      )}

      {tab === "history" && (
        <FlatList
          data={moods}
          keyExtractor={(item: any) => item.id.toString()}
          contentContainerStyle={styles.historyList}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }: { item: any }) => {
            const moodInfo = MOODS.find(m => m.key === item.mood);
            return (
              <View style={styles.historyItem}>
                <View style={[styles.historyIcon, { backgroundColor: (moodInfo?.color || Colors.textLight) + "15" }]}>
                  <Text style={{ fontSize: 22 }}>{moodInfo?.emoji || "\u{1F610}"}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.historyMood}>{moodInfo?.label || item.mood}</Text>
                  {item.note && <Text style={styles.historyNote}>{item.note}</Text>}
                  <Text style={styles.historyDate}>{format(new Date(item.createdAt), "MMM d, yyyy · h:mm a")}</Text>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Ionicons name="analytics-outline" size={40} color={Colors.textLight} />
              <Text style={styles.emptyText}>No mood history yet</Text>
            </View>
          }
        />
      )}

      {tab === "journal" && (
        <View style={styles.journalContent}>
          <TextInput
            style={styles.journalInput}
            placeholder="What's on your mind?"
            placeholderTextColor={Colors.textLight}
            value={journalContent}
            onChangeText={setJournalContent}
            multiline
            numberOfLines={6}
          />
          <TextInput
            style={styles.tagsInput}
            placeholder="Tags (e.g., gratitude, goals)"
            placeholderTextColor={Colors.textLight}
            value={journalTags}
            onChangeText={setJournalTags}
          />
          <TouchableOpacity
            style={[styles.submitBtn, !journalContent.trim() && styles.submitBtnDisabled]}
            onPress={() => saveJournal.mutate()}
            disabled={!journalContent.trim() || saveJournal.isPending}
          >
            <Text style={styles.submitText}>{saveJournal.isPending ? "Saving..." : "Save Entry"}</Text>
          </TouchableOpacity>

          <FlatList
            data={journals}
            keyExtractor={(item: any) => item.id.toString()}
            style={styles.journalList}
            showsVerticalScrollIndicator={false}
            renderItem={({ item }: { item: any }) => (
              <View style={styles.journalCard}>
                <Text style={styles.journalDate}>{format(new Date(item.createdAt), "MMM d, yyyy")}</Text>
                <Text style={styles.journalText} numberOfLines={4}>{item.content}</Text>
                {item.tags && <Text style={styles.journalTagsText}>{item.tags}</Text>}
              </View>
            )}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <Ionicons name="document-text-outline" size={40} color={Colors.textLight} />
                <Text style={styles.emptyText}>No journal entries yet</Text>
              </View>
            }
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  subtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  tabs: { flexDirection: "row", marginHorizontal: 20, marginTop: 16, marginBottom: 8, backgroundColor: "#fff", borderRadius: 12, padding: 4 },
  tab: { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  tabActive: { backgroundColor: Colors.primary },
  tabText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  tabTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  logContent: { padding: 20 },
  sectionLabel: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 16 },
  moodRow: { flexDirection: "row", gap: 8, marginBottom: 16 },
  moodCard: { flex: 1, alignItems: "center", paddingVertical: 14, paddingHorizontal: 4, backgroundColor: "#F5F0ED", borderRadius: 16, borderWidth: 2, borderColor: "transparent" },
  moodEmoji: { fontSize: 28 },
  moodName: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 6 },
  noteInput: { backgroundColor: "#fff", borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 16, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, minHeight: 80, textAlignVertical: "top", marginBottom: 16 },
  submitBtn: { backgroundColor: Colors.primary, borderRadius: 14, padding: 16, alignItems: "center" },
  submitBtnDisabled: { opacity: 0.4 },
  submitText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  chartSection: { marginTop: 24 },
  chartTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  chartHint: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2, marginBottom: 12 },
  periodRow: { flexDirection: "row", gap: 8, marginBottom: 16 },
  periodBtn: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 20, backgroundColor: "#F5F0ED" },
  periodBtnActive: { backgroundColor: Colors.primary },
  periodText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  periodTextActive: { color: "#fff" },
  chart: { flexDirection: "row", backgroundColor: "#fff", borderRadius: 16, padding: 12, paddingBottom: 8, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  chartYAxis: { marginRight: 8, height: 140 },
  chartYLabel: { fontSize: 16, height: 28, lineHeight: 28, textAlign: "center" as const },
  chartArea: { flex: 1, flexDirection: "row" },
  chartCol: { flex: 1, alignItems: "center" },
  chartBarContainer: { height: 140, width: "100%", position: "relative" as const },
  chartDot: { position: "absolute" as const, left: 0, right: 0, alignItems: "center", marginBottom: -5 },
  chartDotInner: { width: 12, height: 12, borderRadius: 6, backgroundColor: Colors.primary },
  chartDay: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight, marginTop: 6 },
  historyList: { padding: 20, paddingBottom: 40 },
  historyItem: { flexDirection: "row", alignItems: "center", paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  historyIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", marginRight: 14 },
  historyMood: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  historyNote: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  historyDate: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4 },
  journalContent: { flex: 1, padding: 20 },
  journalInput: { backgroundColor: "#fff", borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 16, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, minHeight: 120, textAlignVertical: "top", marginBottom: 12 },
  tagsInput: { backgroundColor: "#fff", borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 14, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 16 },
  journalList: { marginTop: 20, flex: 1 },
  journalCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  journalDate: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.primary, marginBottom: 8 },
  journalText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 20 },
  journalTagsText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 8 },
  emptyState: { alignItems: "center", paddingVertical: 40 },
  emptyText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 12 },
});
