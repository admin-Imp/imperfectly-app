import React, { useState, useMemo, useCallback } from "react";
import { View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList, ScrollView, Platform, LayoutChangeEvent } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, isToday, subDays, subMonths, isAfter } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

const MOODS = [
  { key: "happy", emoji: "\u{1F604}", label: "Very Happy", color: "#43A047" },
  { key: "calm", emoji: "\u{1F60A}", label: "Happy", color: "#66BB6A" },
  { key: "stressed", emoji: "\u{1F610}", label: "Neutral", color: "#42A5F5" },
  { key: "sad", emoji: "\u{1F61F}", label: "Sad", color: "#FB8C00" },
  { key: "angry", emoji: "\u{1F621}", label: "Very Angry", color: "#E53935" },
];

type TabView = "log" | "history" | "journal";
type ChartPeriod = "week" | "month" | "3months";

const MOOD_VALUE: Record<string, number> = { happy: 5, calm: 4, stressed: 3, sad: 2, angry: 1 };
const MOOD_DOT_COLOR: Record<string, string> = { happy: "#43A047", calm: "#66BB6A", stressed: "#EF6C00", sad: "#FB8C00", angry: "#E53935" };

const Y_AXIS_MOODS = [
  { key: "happy", emoji: "\u{1F604}", color: "#43A047" },
  { key: "calm", emoji: "\u{1F60A}", color: "#66BB6A" },
  { key: "neutral", emoji: "\u{1F610}", color: "#42A5F5" },
  { key: "sad", emoji: "\u{1F61F}", color: "#FB8C00" },
  { key: "angry", emoji: "\u{1F621}", color: "#E53935" },
];

const CHART_PERIODS: { key: ChartPeriod; label: string }[] = [
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
  { key: "3months", label: "Last 3 Months" },
];

const CHART_HEIGHT = 180;
const CHART_PADDING_TOP = 16;
const CHART_PADDING_BOTTOM = 16;
const CHART_INNER = CHART_HEIGHT - CHART_PADDING_TOP - CHART_PADDING_BOTTOM;

function getLineColor(value: number): string {
  if (value >= 3.5) return "#43A047";
  if (value >= 2.5) return "#66BB6A";
  if (value >= 1.5) return "#FB8C00";
  return "#E53935";
}

function getDotColor(value: number): string {
  if (value >= 4.5) return "#43A047";
  if (value >= 3.5) return "#66BB6A";
  if (value >= 2.5) return "#42A5F5";
  if (value >= 1.5) return "#FB8C00";
  return "#E53935";
}

function yPos(value: number): number {
  return CHART_PADDING_TOP + CHART_INNER - ((value - 1) / 4) * CHART_INNER;
}

function computeControlPoints(pts: { x: number; y: number }[], tension: number = 0.3) {
  const cps: { cp1x: number; cp1y: number; cp2x: number; cp2y: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = p2.y - (p3.y - p1.y) * tension;
    cps.push({ cp1x, cp1y, cp2x, cp2y });
  }
  return cps;
}

function buildCurvePath(pts: { x: number; y: number }[], cps: ReturnType<typeof computeControlPoints>): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < cps.length; i++) {
    const { cp1x, cp1y, cp2x, cp2y } = cps[i];
    const p2 = pts[i + 1];
    d += ` C${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`;
  }
  return d;
}

function buildAreaPath(pts: { x: number; y: number }[], cps: ReturnType<typeof computeControlPoints>, bottom: number): string {
  if (pts.length < 2) return "";
  const curvePart = buildCurvePath(pts, cps);
  const lastPt = pts[pts.length - 1];
  const firstPt = pts[0];
  return `${curvePart} L${lastPt.x},${bottom} L${firstPt.x},${bottom} Z`;
}

function MoodLineChart({ data, period, containerWidth }: { data: any[]; period: ChartPeriod; containerWidth: number }) {
  const hasData = data.some(b => b.count > 0);
  if (!hasData) {
    return (
      <View style={styles.chartEmptyContainer}>
        <Text style={styles.chartEmptyText}>Log moods to see your chart</Text>
      </View>
    );
  }

  const w = containerWidth > 0 ? containerWidth : 300;

  const allPoints = data.map((b, i) => ({
    x: ((i + 0.5) / data.length) * w,
    y: b.count > 0 ? yPos(b.avg) : null,
    avg: b.avg,
    mood: b.mood,
    count: b.count,
    date: b.date,
    idx: i,
  }));

  const validPoints = allPoints.filter(p => p.y !== null) as { x: number; y: number; avg: number; mood: string; count: number; date: Date; idx: number }[];
  const gridYs = [1, 2, 3, 4, 5].map(v => yPos(v));

  if (Platform.OS !== "web") {
    return (
      <View style={{ height: CHART_HEIGHT, position: "relative" }}>
        {gridYs.map((gy, i) => (
          <View key={i} style={{ position: "absolute", top: gy, left: 0, right: 0, height: 1, backgroundColor: "#E8E3DF", opacity: 0.6 }} />
        ))}
        {validPoints.map((pt) => (
          <View
            key={pt.idx}
            style={{
              position: "absolute",
              left: `${(pt.x / w) * 100 - 1.5}%`,
              top: pt.y - 6,
              width: 12,
              height: 12,
              borderRadius: 6,
              backgroundColor: getDotColor(pt.avg),
              borderWidth: 2,
              borderColor: "#fff",
            }}
          />
        ))}
      </View>
    );
  }

  const cps = validPoints.length >= 2 ? computeControlPoints(validPoints) : [];

  const greenSegLines: string[] = [];
  const orangeSegLines: string[] = [];
  const greenAreaPaths: string[] = [];
  const orangeAreaPaths: string[] = [];

  if (validPoints.length >= 2) {
    let runStart = 0;
    let runPositive = (validPoints[0].avg + validPoints[1].avg) / 2 >= 3;

    for (let i = 0; i < validPoints.length - 1; i++) {
      const segAvg = (validPoints[i].avg + validPoints[i + 1].avg) / 2;
      const isPositive = segAvg >= 3;

      if (isPositive !== runPositive || i === validPoints.length - 2) {
        const endIdx = (isPositive !== runPositive) ? i : i + 1;
        const runPts = validPoints.slice(runStart, endIdx + 1);
        const runCps = cps.slice(runStart, endIdx);

        if (runPts.length >= 2) {
          const linePath = buildCurvePath(runPts, runCps);
          const areaPath = buildAreaPath(runPts, runCps, CHART_HEIGHT);
          if (runPositive) {
            greenSegLines.push(linePath);
            greenAreaPaths.push(areaPath);
          } else {
            orangeSegLines.push(linePath);
            orangeAreaPaths.push(areaPath);
          }
        }

        if (isPositive !== runPositive) {
          runStart = i;
          runPositive = isPositive;
          if (i === validPoints.length - 2) {
            const lastPts = validPoints.slice(i, i + 2);
            const lastCps = cps.slice(i, i + 1);
            const lastLine = buildCurvePath(lastPts, lastCps);
            const lastArea = buildAreaPath(lastPts, lastCps, CHART_HEIGHT);
            if (isPositive) {
              greenSegLines.push(lastLine);
              greenAreaPaths.push(lastArea);
            } else {
              orangeSegLines.push(lastLine);
              orangeAreaPaths.push(lastArea);
            }
          }
        }
      }
    }
  }

  return (
    <View style={{ height: CHART_HEIGHT, position: "relative" }}>
      <svg
        width={w}
        height={CHART_HEIGHT}
        viewBox={`0 0 ${w} ${CHART_HEIGHT}`}
        style={{ position: "absolute", top: 0, left: 0, width: w, height: CHART_HEIGHT } as React.CSSProperties}
      >
        <defs>
          <linearGradient id="greenGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#43A047" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#43A047" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="orangeGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FB8C00" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#FB8C00" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {gridYs.map((gy, i) => (
          <line key={i} x1="0" y1={gy} x2={w} y2={gy} stroke="#E8E3DF" strokeWidth="1" />
        ))}

        {greenAreaPaths.map((d, i) => (
          <path key={`ga-${i}`} d={d} fill="url(#greenGrad)" />
        ))}
        {orangeAreaPaths.map((d, i) => (
          <path key={`oa-${i}`} d={d} fill="url(#orangeGrad)" />
        ))}

        {greenSegLines.map((d, i) => (
          <path key={`gl-${i}`} d={d} fill="none" stroke="#43A047" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {orangeSegLines.map((d, i) => (
          <path key={`ol-${i}`} d={d} fill="none" stroke="#FB8C00" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        ))}

        {validPoints.map((pt) => {
          const color = getDotColor(pt.avg);
          return (
            <circle
              key={`dot-${pt.idx}`}
              cx={pt.x}
              cy={pt.y}
              r="5"
              fill={color}
              stroke="#fff"
              strokeWidth="2"
            />
          );
        })}
      </svg>
    </View>
  );
}

export default function MoodScreen() {
  const { user } = useAuth();
  const [tab, setTab] = useState<TabView>("log");
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [journalContent, setJournalContent] = useState("");
  const [journalTags, setJournalTags] = useState("");
  const [chartPeriod, setChartPeriod] = useState<ChartPeriod>("week");
  const [chartWidth, setChartWidth] = useState(0);

  const onChartLayout = useCallback((e: LayoutChangeEvent) => {
    setChartWidth(e.nativeEvent.layout.width);
  }, []);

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

    const bucketCount = chartPeriod === "week" ? 7 : chartPeriod === "month" ? 8 : 10;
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
            <Text style={styles.chartHint}>Tap on the chart to see more</Text>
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
            <View style={styles.chartBox}>
              <View style={styles.chartYAxis}>
                {Y_AXIS_MOODS.map((m, i) => {
                  const top = yPos(5 - i) - 11;
                  return (
                    <Text key={m.key} style={[styles.chartYLabel, { position: "absolute", top }]}>{m.emoji}</Text>
                  );
                })}
              </View>
              <View style={styles.chartAreaContainer} onLayout={onChartLayout}>
                <MoodLineChart data={chartData} period={chartPeriod} containerWidth={chartWidth} />
                <View style={styles.chartXAxis}>
                  {chartData.map((bucket, i) => (
                    <Text key={i} style={styles.chartXLabel}>
                      {chartPeriod === "week" ? format(bucket.date, "EEE").charAt(0) : format(bucket.date, "d")}
                    </Text>
                  ))}
                </View>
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
  chartBox: { flexDirection: "row", backgroundColor: "#fff", borderRadius: 18, padding: 14, paddingBottom: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  chartYAxis: { width: 30, height: CHART_HEIGHT, position: "relative" as const, marginRight: 4 },
  chartYLabel: { fontSize: 18, textAlign: "center" as const },
  chartAreaContainer: { flex: 1 },
  chartEmptyContainer: { height: CHART_HEIGHT, alignItems: "center", justifyContent: "center" },
  chartEmptyText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight },
  chartXAxis: { flexDirection: "row", marginTop: 6 },
  chartXLabel: { flex: 1, textAlign: "center" as const, fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight },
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
