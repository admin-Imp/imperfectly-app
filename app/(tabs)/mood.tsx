import React, { useState, useMemo, useCallback } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  FlatList, ScrollView, LayoutChangeEvent, Modal, Pressable, Alert,
} from "react-native";
import Svg, {
  Path, Circle, Line, Defs, LinearGradient, Stop, ClipPath, Rect, G,
} from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, isToday, subDays, subMonths, isAfter } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { queryClient } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

const MOODS = [
  { key: "happy",    emoji: "😄", label: "Very Happy", color: "#43A047" },
  { key: "calm",     emoji: "🙂", label: "Happy",      color: "#66BB6A" },
  { key: "stressed", emoji: "😐", label: "Neutral",    color: "#42A5F5" },
  { key: "sad",      emoji: "😟", label: "Sad",        color: "#FB8C00" },
  { key: "angry",    emoji: "😡", label: "Very Sad",   color: "#E53935" },
];

type TabView = "log" | "history" | "journal";
type ChartPeriod = "week" | "month" | "3months";

const MOOD_VALUE: Record<string, number> = {
  happy: 5, calm: 4, stressed: 3, sad: 2, angry: 1,
};

const Y_AXIS_MOODS = [
  { key: "happy",   emoji: "😄", color: "#43A047", value: 5 },
  { key: "calm",    emoji: "🙂", color: "#66BB6A", value: 4 },
  { key: "neutral", emoji: "😐", color: "#42A5F5", value: 3 },
  { key: "sad",     emoji: "😟", color: "#FB8C00", value: 2 },
  { key: "angry",   emoji: "😡", color: "#E53935", value: 1 },
];

const CHART_PERIODS: { key: ChartPeriod; label: string }[] = [
  { key: "week",    label: "This Week"     },
  { key: "month",   label: "This Month"    },
  { key: "3months", label: "Last 3 Months" },
];

const CHART_H   = 260;
const PAD_TOP   = 24;
const PAD_BOT   = 24;
const PAD_L     = 14;
const PAD_R     = 14;
const INNER_H   = CHART_H - PAD_TOP - PAD_BOT;
const Y_AXIS_W  = 38;
const X_AXIS_H  = 26;

function getDotColor(v: number): string {
  if (v >= 4.5) return "#43A047";
  if (v >= 3.5) return "#66BB6A";
  if (v >= 2.5) return "#42A5F5";
  if (v >= 1.5) return "#FB8C00";
  return "#E53935";
}

function yPos(value: number): number {
  return PAD_TOP + INNER_H - ((value - 1) / 4) * INNER_H;
}

function xPos(i: number, total: number, w: number): number {
  if (total <= 1) return PAD_L + (w - PAD_L - PAD_R) / 2;
  return PAD_L + (i / (total - 1)) * (w - PAD_L - PAD_R);
}

function computeControlPoints(pts: { x: number; y: number }[], tension = 0.2) {
  const cps: { cp1x: number; cp1y: number; cp2x: number; cp2y: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    cps.push({
      cp1x: p1.x + (p2.x - p0.x) * tension,
      cp1y: p1.y + (p2.y - p0.y) * tension,
      cp2x: p2.x - (p3.x - p1.x) * tension,
      cp2y: p2.y - (p3.y - p1.y) * tension,
    });
  }
  return cps;
}

type CPS = ReturnType<typeof computeControlPoints>;

function buildCurvePath(pts: { x: number; y: number }[], cps: CPS): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0].x},${pts[0].y}`;
  let d = `M${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < cps.length; i++) {
    const { cp1x, cp1y, cp2x, cp2y } = cps[i];
    d += ` C${cp1x.toFixed(2)},${cp1y.toFixed(2)} ${cp2x.toFixed(2)},${cp2y.toFixed(2)} ${pts[i + 1].x.toFixed(2)},${pts[i + 1].y.toFixed(2)}`;
  }
  return d;
}

function buildAreaPath(pts: { x: number; y: number }[], cps: CPS): string {
  if (pts.length < 2) return "";
  const bottom = CHART_H - PAD_BOT;
  const curve  = buildCurvePath(pts, cps);
  const last   = pts[pts.length - 1];
  const first  = pts[0];
  return `${curve} L${last.x.toFixed(2)},${bottom} L${first.x.toFixed(2)},${bottom} Z`;
}

type BucketLog = { mood: string; note?: string; createdAt: string };

type BucketData = {
  date: Date;
  startDate: Date;
  avg: number;
  count: number;
  logs: BucketLog[];
};

type ValidPt = { x: number; y: number; avg: number; idx: number };

function segmentByColor(pts: ValidPt[], cps: CPS) {
  type Seg = { positive: boolean; pts: ValidPt[]; cps: CPS };
  const segs: Seg[] = [];
  if (pts.length < 2) return segs;
  const segColors: boolean[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    segColors.push((pts[i].avg + pts[i + 1].avg) / 2 >= 3);
  }
  let runStart = 0;
  let runColor = segColors[0];
  for (let s = 1; s < segColors.length; s++) {
    if (segColors[s] !== runColor) {
      segs.push({ positive: runColor, pts: pts.slice(runStart, s + 1), cps: cps.slice(runStart, s) });
      runStart = s;
      runColor = segColors[s];
    }
  }
  segs.push({ positive: runColor, pts: pts.slice(runStart), cps: cps.slice(runStart) });
  return segs;
}

function getMoodEmoji(avg: number): string {
  if (avg >= 4.5) return "😄";
  if (avg >= 3.5) return "🙂";
  if (avg >= 2.5) return "😐";
  if (avg >= 1.5) return "😟";
  return "😡";
}

function getMoodLabel(avg: number): string {
  if (avg >= 4.5) return "Very Happy";
  if (avg >= 3.5) return "Happy";
  if (avg >= 2.5) return "Neutral";
  if (avg >= 1.5) return "Sad";
  return "Very Sad";
}

function MoodLineChart({
  data,
  xLabels,
  containerWidth,
  onDotPress,
  selectedIdx,
}: {
  data: BucketData[];
  period: ChartPeriod;
  xLabels: string[];
  containerWidth: number;
  onDotPress: (bucket: BucketData, idx: number) => void;
  selectedIdx: number | null;
}) {
  const hasData = data.some((b) => b.count > 0);
  if (!hasData) {
    return (
      <View style={styles.chartEmpty}>
        <Ionicons name="analytics-outline" size={32} color={Colors.textLight} />
        <Text style={styles.chartEmptyText}>Log moods to see your chart</Text>
      </View>
    );
  }

  const w = Math.max(containerWidth, 10);
  const totalH = CHART_H + X_AXIS_H;

  const allPoints = data.map((b, i) => ({
    x:     xPos(i, data.length, w),
    y:     b.count > 0 ? yPos(b.avg) : null,
    avg:   b.avg,
    count: b.count,
    idx:   i,
  }));

  const validPoints = allPoints.filter((p) => p.y !== null) as ValidPt[];
  const gridYs      = [5, 4, 3, 2, 1].map((v) => yPos(v));
  const cps         = validPoints.length >= 2 ? computeControlPoints(validPoints) : [];
  const segments    = segmentByColor(validPoints, cps);

  return (
    <View style={{ height: totalH }}>
      <Svg width={w} height={totalH} viewBox={`0 0 ${w} ${totalH}`}>
        <Defs>
          <LinearGradient id="gGreen" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%"   stopColor="#43A047" stopOpacity={0.48} />
            <Stop offset="45%"  stopColor="#66BB6A" stopOpacity={0.22} />
            <Stop offset="100%" stopColor="#43A047" stopOpacity={0.0}  />
          </LinearGradient>
          <LinearGradient id="gOrange" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%"   stopColor="#FB8C00" stopOpacity={0.45} />
            <Stop offset="45%"  stopColor="#FB8C00" stopOpacity={0.18} />
            <Stop offset="100%" stopColor="#FB8C00" stopOpacity={0.0}  />
          </LinearGradient>
          <ClipPath id="clip">
            <Rect x={0} y={0} width={w} height={CHART_H} />
          </ClipPath>
        </Defs>

        {gridYs.map((gy, i) => (
          <Line
            key={`grid-${i}`}
            x1={PAD_L}
            y1={gy}
            x2={w - PAD_R}
            y2={gy}
            stroke={i === 2 ? "#B8B0A8" : "#E5DED8"}
            strokeWidth={i === 2 ? 1.6 : 1}
            strokeDasharray={i === 2 ? "6,3" : "3,5"}
          />
        ))}

        {segments.map((seg, i) => (
          <Path
            key={`area-${i}`}
            d={buildAreaPath(seg.pts, seg.cps)}
            fill={seg.positive ? "url(#gGreen)" : "url(#gOrange)"}
            clipPath="url(#clip)"
          />
        ))}

        {segments.map((seg, i) => (
          <Path
            key={`line-${i}`}
            d={buildCurvePath(seg.pts, seg.cps)}
            fill="none"
            stroke={seg.positive ? "#43A047" : "#FB8C00"}
            strokeWidth={3.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}

        {validPoints.map((pt) => {
          const c = getDotColor(pt.avg);
          const isSelected = selectedIdx === pt.idx;
          return (
            <G
              key={`dot-${pt.idx}`}
              onPress={() => onDotPress(data[pt.idx], pt.idx)}
            >
              <Circle cx={pt.x} cy={pt.y} r={isSelected ? 22 : 18} fill={c} opacity={isSelected ? 0.18 : 0.10} />
              <Circle cx={pt.x} cy={pt.y} r={isSelected ? 10 : 7} fill={c} stroke="#fff" strokeWidth={isSelected ? 3.5 : 2.8} />
            </G>
          );
        })}

        {xLabels.map((_label, i) => {
          const px = xPos(i, xLabels.length, w);
          return (
            <G key={`xlabel-${i}`}>
              <Line
                x1={px} y1={CHART_H - 2}
                x2={px} y2={CHART_H + 5}
                stroke="#C5BDB5"
                strokeWidth={1.2}
              />
            </G>
          );
        })}
      </Svg>

      {containerWidth > 0 && (
        <View style={[styles.xAxisRow, { width: w }]} pointerEvents="none">
          {xLabels.map((label, i) => {
            const px = xPos(i, xLabels.length, w);
            return (
              <View key={i} style={[styles.xLabelWrap, { left: px }]}>
                <Text style={styles.xLabel}>{label}</Text>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

type SelectedBucket = {
  bucket: BucketData;
  idx: number;
  period: ChartPeriod;
};

function BucketDetailModal({
  selected,
  onDismiss,
}: {
  selected: SelectedBucket | null;
  onDismiss: () => void;
}) {
  if (!selected) return null;
  const { bucket, period } = selected;

  const dateLabel = (() => {
    if (period === "week") {
      return format(bucket.date, "EEEE, MMM d");
    }
    const start = format(bucket.startDate, "MMM d");
    const end   = format(bucket.date, "MMM d");
    return start === end ? start : `${start} – ${end}`;
  })();

  const avgEmoji = getMoodEmoji(bucket.avg);
  const avgLabel = getMoodLabel(bucket.avg);
  const dotColor = getDotColor(bucket.avg);

  return (
    <Modal
      transparent
      visible
      animationType="fade"
      onRequestClose={onDismiss}
      statusBarTranslucent
    >
      <Pressable style={styles.modalOverlay} onPress={onDismiss}>
        <Pressable style={styles.detailCard} onPress={() => {}}>
          <View style={styles.detailHeader}>
            <View style={styles.detailDateRow}>
              <Ionicons name="calendar-outline" size={14} color={Colors.textSecondary} />
              <Text style={styles.detailDate}>{dateLabel}</Text>
            </View>
            <TouchableOpacity onPress={onDismiss} hitSlop={10}>
              <Ionicons name="close" size={20} color={Colors.textLight} />
            </TouchableOpacity>
          </View>

          <View style={styles.detailSummary}>
            <View style={[styles.detailEmojiWrap, { backgroundColor: dotColor + "18" }]}>
              <Text style={styles.detailEmoji}>{avgEmoji}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.detailAvgLabel, { color: dotColor }]}>{avgLabel}</Text>
              <Text style={styles.detailSubtitle}>
                Avg {bucket.avg.toFixed(1)} · {bucket.count} {bucket.count === 1 ? "entry" : "entries"}
              </Text>
            </View>
          </View>

          {bucket.logs.length > 0 && (
            <>
              <View style={styles.detailDivider} />
              <Text style={styles.detailLogsLabel}>Entries</Text>
              {bucket.logs.slice(0, 5).map((log, i) => {
                const moodInfo = MOODS.find((m) => m.key === log.mood);
                return (
                  <View key={i} style={styles.detailLogRow}>
                    <Text style={styles.detailLogEmoji}>{moodInfo?.emoji ?? "😐"}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.detailLogMood, { color: moodInfo?.color ?? Colors.textSecondary }]}>
                        {moodInfo?.label ?? log.mood}
                      </Text>
                      {log.note ? (
                        <Text style={styles.detailLogNote} numberOfLines={2}>{log.note}</Text>
                      ) : null}
                      <Text style={styles.detailLogTime}>
                        {format(new Date(log.createdAt), "h:mm a")}
                      </Text>
                    </View>
                  </View>
                );
              })}
              {bucket.logs.length > 5 && (
                <Text style={styles.detailMore}>+{bucket.logs.length - 5} more entries</Text>
              )}
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function EditMoodModal({
  entry,
  onDismiss,
  onSave,
  isSaving,
}: {
  entry: any;
  onDismiss: () => void;
  onSave: (mood: string, note: string) => void;
  isSaving: boolean;
}) {
  const [selectedMood, setSelectedMood] = useState<string>(entry.mood);
  const [note, setNote] = useState<string>(entry.note ?? "");

  return (
    <Modal
      transparent
      visible
      animationType="slide"
      onRequestClose={onDismiss}
      statusBarTranslucent
    >
      <Pressable style={styles.modalOverlay} onPress={onDismiss}>
        <Pressable style={styles.detailCard} onPress={() => {}}>
          <View style={styles.detailHeader}>
            <Text style={styles.detailDate}>Edit Mood Entry</Text>
            <TouchableOpacity onPress={onDismiss} hitSlop={10}>
              <Ionicons name="close" size={20} color={Colors.textLight} />
            </TouchableOpacity>
          </View>

          <View style={styles.moodRow}>
            {MOODS.map((m) => (
              <TouchableOpacity
                key={m.key}
                style={[
                  styles.moodCard,
                  selectedMood === m.key && { borderColor: m.color, backgroundColor: m.color + "12" },
                ]}
                onPress={() => setSelectedMood(m.key)}
                activeOpacity={0.75}
              >
                <Text style={styles.moodEmoji}>{m.emoji}</Text>
                <Text style={[styles.moodName, selectedMood === m.key && { color: m.color }]}>
                  {m.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <TextInput
            style={[styles.noteInput, { marginTop: 12 }]}
            placeholder="Add a note (optional)"
            placeholderTextColor={Colors.textLight}
            value={note}
            onChangeText={setNote}
            multiline
            numberOfLines={3}
          />

          <TouchableOpacity
            style={[styles.submitBtn, isSaving && styles.submitBtnDisabled]}
            onPress={() => onSave(selectedMood, note.trim())}
            disabled={isSaving}
          >
            <Text style={styles.submitBtnText}>{isSaving ? "Saving…" : "Save Changes"}</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function EditJournalModal({
  entry,
  onDismiss,
  onSave,
  isSaving,
}: {
  entry: any;
  onDismiss: () => void;
  onSave: (content: string, tags: string) => void;
  isSaving: boolean;
}) {
  const [content, setContent] = useState<string>(entry.content ?? "");
  const [tags, setTags] = useState<string>(entry.tags ?? "");

  return (
    <Modal
      transparent
      visible
      animationType="slide"
      onRequestClose={onDismiss}
      statusBarTranslucent
    >
      <Pressable style={styles.modalOverlay} onPress={onDismiss}>
        <Pressable style={[styles.detailCard, { paddingBottom: 28 }]} onPress={() => {}}>
          <View style={styles.detailHeader}>
            <Text style={styles.detailDate}>Edit Journal Entry</Text>
            <TouchableOpacity onPress={onDismiss} hitSlop={10}>
              <Ionicons name="close" size={20} color={Colors.textLight} />
            </TouchableOpacity>
          </View>

          <TextInput
            style={[styles.journalInput, { marginBottom: 12 }]}
            placeholder="What's on your mind?"
            placeholderTextColor={Colors.textLight}
            value={content}
            onChangeText={setContent}
            multiline
            numberOfLines={6}
          />
          <TextInput
            style={[styles.tagsInput, { marginBottom: 14 }]}
            placeholder="Tags (e.g., gratitude, goals)"
            placeholderTextColor={Colors.textLight}
            value={tags}
            onChangeText={setTags}
          />

          <TouchableOpacity
            style={[styles.submitBtn, (!content.trim() || isSaving) && styles.submitBtnDisabled]}
            onPress={() => onSave(content.trim(), tags.trim())}
            disabled={!content.trim() || isSaving}
          >
            <Text style={styles.submitBtnText}>{isSaving ? "Saving…" : "Save Changes"}</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export default function MoodScreen() {
  const { user } = useAuth();
  const [tab,            setTab]            = useState<TabView>("log");
  const [selectedMood,   setSelectedMood]   = useState<string | null>(null);
  const [note,           setNote]           = useState("");
  const [journalContent, setJournalContent] = useState("");
  const [journalTags,    setJournalTags]    = useState("");
  const [chartPeriod,    setChartPeriod]    = useState<ChartPeriod>("week");
  const [chartWidth,     setChartWidth]     = useState(0);
  const [selectedBucket, setSelectedBucket] = useState<SelectedBucket | null>(null);
  const [editingMood,    setEditingMood]    = useState<any | null>(null);
  const [editingJournal, setEditingJournal] = useState<any | null>(null);

  const onChartLayout = useCallback((e: LayoutChangeEvent) => {
    setChartWidth(e.nativeEvent.layout.width);
  }, []);

  const { data: moods    = [] } = useQuery<any[]>({ queryKey: ["/api/mood",    user?.id], enabled: !!user });
  const { data: journals = [] } = useQuery<any[]>({ queryKey: ["/api/journal", user?.id], enabled: !!user });

  const logMood = useMutation({
    mutationFn: async () => {
      if (!selectedMood) return;
      await apiRequestWithTimeout("POST", "/api/mood", { userId: user?.id, mood: selectedMood, note: note.trim() || undefined });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mood", user?.id] });
      setSelectedMood(null);
      setNote("");
    },
    onError: (e: unknown) => {
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Could not save mood. Please try again.");
      Alert.alert("Error", msg);
    },
  });

  const editMood = useMutation({
    mutationFn: async ({ id, mood, note }: { id: number; mood: string; note: string }) => {
      await apiRequestWithTimeout("PUT", `/api/mood/${id}`, { mood, note: note || undefined });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mood", user?.id] });
      setEditingMood(null);
    },
    onError: (e: unknown) => {
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Could not update mood entry. Please try again.");
      Alert.alert("Error", msg);
    },
  });

  const deleteMood = useMutation({
    mutationFn: async (id: number) => {
      await apiRequestWithTimeout("DELETE", `/api/mood/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mood", user?.id] });
    },
    onError: (e: unknown) => {
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Could not delete mood entry. Please try again.");
      Alert.alert("Error", msg);
    },
  });

  const saveJournal = useMutation({
    mutationFn: async () => {
      await apiRequestWithTimeout("POST", "/api/journal", {
        userId:  user?.id,
        content: journalContent.trim(),
        tags:    journalTags.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/journal", user?.id] });
      setJournalContent("");
      setJournalTags("");
    },
    onError: (e: unknown) => {
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Could not save journal entry. Please try again.");
      Alert.alert("Error", msg);
    },
  });

  const editJournal = useMutation({
    mutationFn: async ({ id, content, tags }: { id: number; content: string; tags: string }) => {
      await apiRequestWithTimeout("PUT", `/api/journal/${id}`, { content, tags: tags || undefined });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/journal", user?.id] });
      setEditingJournal(null);
    },
    onError: (e: unknown) => {
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Could not update journal entry. Please try again.");
      Alert.alert("Error", msg);
    },
  });

  const deleteJournal = useMutation({
    mutationFn: async (id: number) => {
      await apiRequestWithTimeout("DELETE", `/api/journal/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/journal", user?.id] });
    },
    onError: (e: unknown) => {
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Could not delete journal entry. Please try again.");
      Alert.alert("Error", msg);
    },
  });

  const confirmDeleteMood = useCallback((id: number) => {
    Alert.alert("Delete Entry", "Remove this mood entry?", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => deleteMood.mutate(id) },
    ]);
  }, [deleteMood]);

  const confirmDeleteJournal = useCallback((id: number) => {
    Alert.alert("Delete Entry", "Remove this journal entry?", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => deleteJournal.mutate(id) },
    ]);
  }, [deleteJournal]);

  const todayCount = moods.filter((m: any) => isToday(new Date(m.createdAt))).length;

  const chartData = useMemo((): BucketData[] => {
    const now = new Date();
    let days: number;
    if      (chartPeriod === "week")   days = 7;
    else if (chartPeriod === "month")  days = 30;
    else                               days = 90;

    const startDate   = chartPeriod === "3months" ? subMonths(now, 3) : subDays(now, days - 1);
    const filtered    = moods.filter((m: any) => isAfter(new Date(m.createdAt), startDate));
    const bucketCount = chartPeriod === "week" ? 7 : chartPeriod === "month" ? 8 : 10;
    const bucketSize  = Math.ceil(days / bucketCount);

    return Array.from({ length: bucketCount }, (_, i) => {
      const bucketStart = subDays(now, days - i * bucketSize);
      const bucketEnd   = subDays(now, Math.max(days - (i + 1) * bucketSize, 0));
      const bucketMoods = filtered.filter((m: any) => {
        const d = new Date(m.createdAt);
        return d >= bucketStart && d <= bucketEnd;
      });
      const avg = bucketMoods.length > 0
        ? bucketMoods.reduce((sum: number, m: any) => sum + (MOOD_VALUE[m.mood] || 3), 0) / bucketMoods.length
        : 0;
      const sortedLogs = [...bucketMoods].sort(
        (a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ) as BucketLog[];
      return {
        date:      bucketEnd,
        startDate: bucketStart,
        avg,
        count:     bucketMoods.length,
        logs:      sortedLogs,
      };
    });
  }, [moods, chartPeriod]);

  const xLabels = useMemo(() =>
    chartData.map((b) =>
      chartPeriod === "week" ? format(b.date, "EEE") : format(b.date, "M/d")
    ),
    [chartData, chartPeriod]
  );

  const handleDotPress = useCallback((bucket: BucketData, idx: number) => {
    setSelectedBucket((prev) =>
      prev?.idx === idx ? null : { bucket, idx, period: chartPeriod }
    );
  }, [chartPeriod]);

  const handleDismissBucket = useCallback(() => {
    setSelectedBucket(null);
  }, []);

  return (
    <View style={styles.container}>
      <TopBar title="Mood & Journal" />

      <View style={styles.header}>
        <Text style={styles.subtitle}>{todayCount} {todayCount === 1 ? "entry" : "entries"} today</Text>
      </View>

      <View style={styles.tabs}>
        {(["log", "history", "journal"] as TabView[]).map((t) => (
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
            {MOODS.map((m) => (
              <TouchableOpacity
                key={m.key}
                style={[
                  styles.moodCard,
                  selectedMood === m.key && { borderColor: m.color, backgroundColor: m.color + "12" },
                ]}
                onPress={() => setSelectedMood(m.key)}
                activeOpacity={0.75}
              >
                <Text style={styles.moodEmoji}>{m.emoji}</Text>
                <Text style={[styles.moodName, selectedMood === m.key && { color: m.color }]}>
                  {m.label}
                </Text>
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
            <Text style={styles.submitBtnText}>{logMood.isPending ? "Saving…" : "Log Mood"}</Text>
          </TouchableOpacity>

          <View style={styles.chartSection}>
            <Text style={styles.chartTitle}>Mood Chart</Text>

            <View style={styles.periodRow}>
              {CHART_PERIODS.map((p) => (
                <TouchableOpacity
                  key={p.key}
                  style={[styles.periodBtn, chartPeriod === p.key && styles.periodBtnActive]}
                  onPress={() => {
                    setChartPeriod(p.key);
                    setSelectedBucket(null);
                  }}
                >
                  <Text style={[styles.periodText, chartPeriod === p.key && styles.periodTextActive]}>
                    {p.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.chartCard}>
              <View style={styles.yAxis}>
                {Y_AXIS_MOODS.map((m) => (
                  <View key={m.key} style={[styles.yAxisRow, { top: yPos(m.value) - 11 }]}>
                    <Text style={styles.yEmoji}>{m.emoji}</Text>
                  </View>
                ))}
              </View>

              <View style={{ flex: 1 }} onLayout={onChartLayout}>
                {chartWidth > 0 && (
                  <MoodLineChart
                    data={chartData}
                    period={chartPeriod}
                    xLabels={xLabels}
                    containerWidth={chartWidth}
                    onDotPress={handleDotPress}
                    selectedIdx={selectedBucket?.idx ?? null}
                  />
                )}
              </View>
            </View>

            <Text style={styles.chartHint}>Tap a dot to see day details</Text>

            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: "#43A047" }]} />
                <Text style={styles.legendText}>Positive mood</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: "#FB8C00" }]} />
                <Text style={styles.legendText}>Low mood</Text>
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
            const moodInfo = MOODS.find((m) => m.key === item.mood);
            return (
              <View style={styles.historyItem}>
                <View style={[styles.historyIcon, { backgroundColor: (moodInfo?.color || Colors.textLight) + "18" }]}>
                  <Text style={{ fontSize: 24 }}>{moodInfo?.emoji || "😐"}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.historyMood}>{moodInfo?.label || item.mood}</Text>
                  {item.note ? <Text style={styles.historyNote} numberOfLines={2}>{item.note}</Text> : null}
                  <Text style={styles.historyDate}>{format(new Date(item.createdAt), "MMM d, yyyy · h:mm a")}</Text>
                </View>
                <View style={styles.historyActions}>
                  <TouchableOpacity
                    onPress={() => setEditingMood(item)}
                    hitSlop={8}
                    style={styles.historyActionBtn}
                    testID={`edit-mood-${item.id}`}
                  >
                    <Ionicons name="pencil-outline" size={16} color={Colors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => confirmDeleteMood(item.id)}
                    hitSlop={8}
                    style={styles.historyActionBtn}
                    testID={`delete-mood-${item.id}`}
                  >
                    <Ionicons name="trash-outline" size={16} color="#E53935" />
                  </TouchableOpacity>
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
            <Text style={styles.submitBtnText}>{saveJournal.isPending ? "Saving…" : "Save Entry"}</Text>
          </TouchableOpacity>

          <FlatList
            data={journals}
            keyExtractor={(item: any) => item.id.toString()}
            style={styles.journalList}
            showsVerticalScrollIndicator={false}
            renderItem={({ item }: { item: any }) => (
              <View style={styles.journalCard}>
                <View style={styles.journalCardHeader}>
                  <Text style={styles.journalDate}>{format(new Date(item.createdAt), "MMM d, yyyy")}</Text>
                  <View style={styles.historyActions}>
                    <TouchableOpacity
                      onPress={() => setEditingJournal(item)}
                      hitSlop={8}
                      style={styles.historyActionBtn}
                      testID={`edit-journal-${item.id}`}
                    >
                      <Ionicons name="pencil-outline" size={16} color={Colors.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => confirmDeleteJournal(item.id)}
                      hitSlop={8}
                      style={styles.historyActionBtn}
                      testID={`delete-journal-${item.id}`}
                    >
                      <Ionicons name="trash-outline" size={16} color="#E53935" />
                    </TouchableOpacity>
                  </View>
                </View>
                <Text style={styles.journalText} numberOfLines={4}>{item.content}</Text>
                {item.tags ? <Text style={styles.journalTags}>{item.tags}</Text> : null}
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

      <BucketDetailModal selected={selectedBucket} onDismiss={handleDismissBucket} />

      {editingMood && (
        <EditMoodModal
          entry={editingMood}
          onDismiss={() => setEditingMood(null)}
          onSave={(mood, note) => editMood.mutate({ id: editingMood.id, mood, note })}
          isSaving={editMood.isPending}
        />
      )}

      {editingJournal && (
        <EditJournalModal
          entry={editingJournal}
          onDismiss={() => setEditingJournal(null)}
          onSave={(content, tags) => editJournal.mutate({ id: editingJournal.id, content, tags })}
          isSaving={editJournal.isPending}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container:          { flex: 1, backgroundColor: "#FBF7F4" },
  header:             { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  subtitle:           { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },

  tabs:               { flexDirection: "row", marginHorizontal: 20, marginTop: 14, marginBottom: 8, backgroundColor: "#fff", borderRadius: 12, padding: 4, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  tab:                { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  tabActive:          { backgroundColor: Colors.primary },
  tabText:            { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  tabTextActive:      { color: "#fff", fontFamily: "Inter_600SemiBold" },

  logContent:         { padding: 20, paddingBottom: 48 },
  sectionLabel:       { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 14 },

  moodRow:            { flexDirection: "row", gap: 6, marginBottom: 16 },
  moodCard:           { flex: 1, alignItems: "center", paddingVertical: 14, paddingHorizontal: 2, backgroundColor: "#F5F0ED", borderRadius: 16, borderWidth: 2, borderColor: "transparent" },
  moodEmoji:          { fontSize: 26 },
  moodName:           { fontSize: 10, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 5, textAlign: "center" },

  noteInput:          { backgroundColor: "#fff", borderWidth: 1.5, borderColor: Colors.border, borderRadius: 14, padding: 14, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, minHeight: 80, textAlignVertical: "top", marginBottom: 14 },
  submitBtn:          { backgroundColor: Colors.primary, borderRadius: 14, padding: 16, alignItems: "center" },
  submitBtnDisabled:  { opacity: 0.4 },
  submitBtnText:      { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },

  chartSection:       { marginTop: 28 },
  chartTitle:         { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },

  periodRow:          { flexDirection: "row", gap: 8, marginBottom: 14 },
  periodBtn:          { paddingVertical: 7, paddingHorizontal: 14, borderRadius: 20, backgroundColor: "#F0EBE8" },
  periodBtnActive:    { backgroundColor: Colors.primary },
  periodText:         { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  periodTextActive:   { color: "#fff", fontFamily: "Inter_600SemiBold" },

  chartCard:          { flexDirection: "row", backgroundColor: "#fff", borderRadius: 22, padding: 16, paddingBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.09, shadowRadius: 14, elevation: 4 },

  chartHint:          { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", marginTop: 10 },

  yAxis:              { width: Y_AXIS_W, height: CHART_H, position: "relative" as const },
  yAxisRow:           { position: "absolute" as const, left: 0, width: Y_AXIS_W, alignItems: "center" as const },
  yEmoji:             { fontSize: 18 },

  chartEmpty:         { height: CHART_H, alignItems: "center", justifyContent: "center", gap: 8 },
  chartEmptyText:     { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight },

  xAxisRow:           { position: "absolute" as const, top: CHART_H + 7, height: X_AXIS_H, left: 0 },
  xLabelWrap:         { position: "absolute" as const, transform: [{ translateX: -20 }] },
  xLabel:             { width: 40, textAlign: "center" as const, fontSize: 10, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  legendRow:          { flexDirection: "row", gap: 20, marginTop: 14, justifyContent: "center" },
  legendItem:         { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot:          { width: 10, height: 10, borderRadius: 5 },
  legendText:         { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },

  historyList:        { padding: 20, paddingBottom: 40 },
  historyItem:        { flexDirection: "row", alignItems: "center", paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: Colors.borderLight, gap: 12 },
  historyIcon:        { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  historyMood:        { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  historyNote:        { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  historyDate:        { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 3 },
  historyActions:     { flexDirection: "row", alignItems: "center", gap: 4 },
  historyActionBtn:   { padding: 6 },

  journalContent:     { flex: 1, padding: 20 },
  journalInput:       { backgroundColor: "#fff", borderWidth: 1.5, borderColor: Colors.border, borderRadius: 14, padding: 14, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, minHeight: 120, textAlignVertical: "top", marginBottom: 12 },
  tagsInput:          { backgroundColor: "#fff", borderWidth: 1.5, borderColor: Colors.border, borderRadius: 14, padding: 13, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 14 },
  journalList:        { marginTop: 20, flex: 1 },
  journalCard:        { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  journalCardHeader:  { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  journalDate:        { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  journalText:        { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 21 },
  journalTags:        { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 8 },

  emptyState:         { alignItems: "center", paddingVertical: 48 },
  emptyText:          { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 12 },

  modalOverlay:       { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "flex-end" },
  detailCard:         { backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 36, shadowColor: "#000", shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.10, shadowRadius: 16, elevation: 10 },
  detailHeader:       { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  detailDateRow:      { flexDirection: "row", alignItems: "center", gap: 5 },
  detailDate:         { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  detailSummary:      { flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 6 },
  detailEmojiWrap:    { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  detailEmoji:        { fontSize: 30 },
  detailAvgLabel:     { fontSize: 18, fontFamily: "Inter_700Bold" },
  detailSubtitle:     { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  detailDivider:      { height: 1, backgroundColor: Colors.borderLight, marginVertical: 14 },
  detailLogsLabel:    { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textLight, letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 10 },
  detailLogRow:       { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  detailLogEmoji:     { fontSize: 22, marginTop: 1 },
  detailLogMood:      { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  detailLogNote:      { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  detailLogTime:      { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 3 },
  detailMore:         { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textLight, textAlign: "center", marginTop: 10 },
});
