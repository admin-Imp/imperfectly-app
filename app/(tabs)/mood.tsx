import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, TextInput, FlatList, ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, isToday, subDays } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

const MOODS = [
  { key: "happy", icon: "sunny-outline" as const, label: "Happy", color: "#43A047" },
  { key: "calm", icon: "leaf-outline" as const, label: "Calm", color: "#1565C0" },
  { key: "sad", icon: "rainy-outline" as const, label: "Sad", color: "#FB8C00" },
  { key: "anxious", icon: "flash-outline" as const, label: "Anxious", color: "#6A1B9A" },
  { key: "angry", icon: "flame-outline" as const, label: "Angry", color: "#E53935" },
];

type TabView = "log" | "history" | "journal";

export default function MoodScreen() {
  const { user } = useAuth();
  const [tab, setTab] = useState<TabView>("log");
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [journalContent, setJournalContent] = useState("");
  const [journalTags, setJournalTags] = useState("");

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

  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const date = subDays(new Date(), 6 - i);
    const dayMoods = moods.filter((m: any) => {
      const d = new Date(m.createdAt);
      return d.toDateString() === date.toDateString();
    });
    return { date, count: dayMoods.length, moods: dayMoods };
  });

  const maxCount = Math.max(...last7Days.map(d => d.count), 1);

  return (
    <View style={styles.container}>
      <TopBar />

      <View style={styles.header}>
        <Text style={styles.title}>Mood & Journal</Text>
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
          <View style={styles.moodGrid}>
            {MOODS.map(m => (
              <TouchableOpacity
                key={m.key}
                style={[styles.moodCard, selectedMood === m.key && { borderColor: m.color, backgroundColor: m.color + "10" }]}
                onPress={() => setSelectedMood(m.key)}
              >
                <Ionicons name={m.icon} size={32} color={selectedMood === m.key ? m.color : Colors.textSecondary} />
                <Text style={[styles.moodName, selectedMood === m.key && { color: m.color }]}>{m.label}</Text>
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
            <Text style={styles.chartTitle}>Last 7 Days</Text>
            <View style={styles.chart}>
              {last7Days.map((day, i) => (
                <View key={i} style={styles.chartBar}>
                  <View style={[styles.bar, { height: Math.max((day.count / maxCount) * 80, 4), backgroundColor: day.count > 0 ? Colors.primary : Colors.border }]} />
                  <Text style={styles.chartDay}>{format(day.date, "EEE").charAt(0)}</Text>
                </View>
              ))}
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
                  <Ionicons name={moodInfo?.icon || "ellipse"} size={22} color={moodInfo?.color || Colors.textLight} />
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
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4 },
  tabs: { flexDirection: "row", marginHorizontal: 20, marginTop: 16, marginBottom: 8, backgroundColor: "#fff", borderRadius: 12, padding: 4 },
  tab: { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  tabActive: { backgroundColor: Colors.primary },
  tabText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  tabTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  logContent: { padding: 20 },
  sectionLabel: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 16 },
  moodGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
  moodCard: { width: "30%", flexGrow: 1, alignItems: "center", padding: 16, backgroundColor: "#fff", borderRadius: 16, borderWidth: 2, borderColor: Colors.border, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  moodName: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 8 },
  noteInput: { backgroundColor: "#fff", borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 16, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, minHeight: 80, textAlignVertical: "top", marginBottom: 16 },
  submitBtn: { backgroundColor: Colors.primary, borderRadius: 14, padding: 16, alignItems: "center" },
  submitBtnDisabled: { opacity: 0.4 },
  submitText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  chartSection: { marginTop: 24 },
  chartTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 12 },
  chart: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", height: 100, backgroundColor: "#fff", borderRadius: 16, padding: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  chartBar: { alignItems: "center", flex: 1 },
  bar: { width: 20, borderRadius: 10, marginBottom: 8 },
  chartDay: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight },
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
