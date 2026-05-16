import React, { useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, FlatList, ActivityIndicator,
  TouchableOpacity, Platform,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";

type Tab = "overview" | "moods" | "journal" | "assessments";

const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "moods", label: "Moods" },
  { key: "journal", label: "Journal" },
  { key: "assessments", label: "Assessments" },
];

const MOOD_COLORS: Record<string, string> = {
  happy: "#4CAF50", sad: "#64B5F6", anxious: "#FFB74D",
  calm: "#80CBC4", angry: "#EF9A9A", neutral: "#B0BEC5",
};

function fmtDate(dt?: string | null) {
  if (!dt) return "—";
  try { return format(new Date(dt), "d MMM yyyy"); } catch { return "—"; }
}

function fmtTime(dt?: string | null) {
  if (!dt) return "—";
  try { return format(new Date(dt), "d MMM yyyy · h:mm a"); } catch { return "—"; }
}

function initials(name: string) {
  return name.split(" ").filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase();
}

function Center({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8 }}>{children}</View>;
}

export default function ReferredPatientDetail() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    userId: string;
    name?: string;
    email?: string;
    phone?: string;
    age?: string;
    city?: string;
  }>();
  const { userId, name = "Patient", email, phone, age, city } = params;
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const [tab, setTab] = useState<Tab>("overview");

  const { data: moods = [], isLoading: moodsLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/mood`],
    enabled: !!userId,
  });

  const { data: journals = [], isLoading: journalsLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/journal`],
    enabled: !!userId,
  });

  const { data: assessments = [], isLoading: assessmentsLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/assessments`],
    enabled: !!userId,
  });

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{name}</Text>
        <View style={styles.referredBadge}>
          <Text style={styles.referredBadgeText}>Referred</Text>
        </View>
      </View>

      {/* Profile card */}
      <View style={styles.profileCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(name)}</Text>
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={styles.patientName}>{name}</Text>
          {email ? (
            <View style={styles.metaRow}>
              <Ionicons name="mail-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText} numberOfLines={1}>{email}</Text>
            </View>
          ) : null}
          {phone ? (
            <View style={styles.metaRow}>
              <Ionicons name="call-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{phone}</Text>
            </View>
          ) : null}
          {age || city ? (
            <View style={styles.metaRow}>
              <Ionicons name="person-outline" size={12} color={Colors.textSecondary} />
              <Text style={styles.metaText}>{[age ? `Age ${age}` : null, city].filter(Boolean).join(" · ")}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Stats row */}
      <View style={styles.statsRow}>
        <View style={styles.statBox}>
          <Text style={styles.statNum}>{moods.length}</Text>
          <Text style={styles.statLbl}>Mood Logs</Text>
        </View>
        <View style={[styles.statBox, styles.statDivider]}>
          <Text style={styles.statNum}>{journals.length}</Text>
          <Text style={styles.statLbl}>Journal</Text>
        </View>
        <View style={[styles.statBox, styles.statDivider]}>
          <Text style={styles.statNum}>{assessments.length}</Text>
          <Text style={styles.statLbl}>Assessments</Text>
        </View>
      </View>

      {/* Tab bar */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabBar} contentContainerStyle={styles.tabBarContent}>
        {TABS.map(t => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tabBtn, tab === t.key && styles.tabBtnActive]}
            onPress={() => setTab(t.key)}
          >
            <Text style={[styles.tabBtnText, tab === t.key && styles.tabBtnTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Content */}
      {tab === "overview" && (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {moods.length === 0 && journals.length === 0 && assessments.length === 0 ? (
            <Center>
              <Ionicons name="person-outline" size={40} color={Colors.textLight} />
              <Text style={styles.emptyText}>No activity recorded yet</Text>
            </Center>
          ) : null}
          {moods.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Recent Moods</Text>
              {moods.slice(0, 3).map(m => (
                <View key={m.id} style={styles.entryCard}>
                  <View style={styles.entryMeta}>
                    <View style={[styles.moodDot, { backgroundColor: MOOD_COLORS[m.mood] || "#B0BEC5" }]} />
                    <Text style={styles.moodLabel}>{m.mood}</Text>
                    <Text style={styles.entryDate}>{fmtDate(m.createdAt)}</Text>
                  </View>
                  {m.note ? <Text style={styles.entryText} numberOfLines={2}>{m.note}</Text> : null}
                </View>
              ))}
            </View>
          )}
          {journals.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Recent Journal</Text>
              {journals.slice(0, 2).map(j => (
                <View key={j.id} style={styles.entryCard}>
                  <Text style={styles.entryDate}>{fmtDate(j.createdAt)}</Text>
                  <Text style={styles.entryText} numberOfLines={3}>{j.content}</Text>
                </View>
              ))}
            </View>
          )}
          {assessments.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Recent Assessments</Text>
              {assessments.slice(0, 3).map(a => (
                <View key={a.id} style={[styles.entryCard, { flexDirection: "row", alignItems: "center" }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.assessmentType}>{a.assessmentType || "Assessment"}</Text>
                    <Text style={styles.entryDate}>{fmtDate(a.createdAt)}</Text>
                  </View>
                  {a.score != null ? <View style={styles.scorePill}><Text style={styles.scoreText}>Score: {a.score}</Text></View> : null}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}

      {tab === "moods" && (
        moodsLoading ? (
          <Center><ActivityIndicator color={Colors.primary} /></Center>
        ) : moods.length === 0 ? (
          <Center>
            <Ionicons name="happy-outline" size={40} color={Colors.textLight} />
            <Text style={styles.emptyText}>No mood entries yet</Text>
          </Center>
        ) : (
          <FlatList
            data={moods}
            keyExtractor={m => String(m.id)}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            renderItem={({ item: m }) => (
              <View style={styles.entryCard}>
                <View style={styles.entryMeta}>
                  <View style={[styles.moodDot, { backgroundColor: MOOD_COLORS[m.mood] || "#B0BEC5" }]} />
                  <Text style={styles.moodLabel}>{m.mood}</Text>
                  <Text style={styles.entryDate}>{fmtTime(m.createdAt)}</Text>
                </View>
                {m.note ? <Text style={styles.entryText}>{m.note}</Text> : null}
              </View>
            )}
          />
        )
      )}

      {tab === "journal" && (
        journalsLoading ? (
          <Center><ActivityIndicator color={Colors.primary} /></Center>
        ) : journals.length === 0 ? (
          <Center>
            <Ionicons name="journal-outline" size={40} color={Colors.textLight} />
            <Text style={styles.emptyText}>No journal entries yet</Text>
          </Center>
        ) : (
          <FlatList
            data={journals}
            keyExtractor={j => String(j.id)}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            renderItem={({ item: j }) => (
              <View style={styles.entryCard}>
                <Text style={styles.entryDate}>{fmtTime(j.createdAt)}</Text>
                {j.tags ? <Text style={styles.tagText}>{j.tags}</Text> : null}
                <Text style={styles.entryText} numberOfLines={10}>{j.content}</Text>
              </View>
            )}
          />
        )
      )}

      {tab === "assessments" && (
        assessmentsLoading ? (
          <Center><ActivityIndicator color={Colors.primary} /></Center>
        ) : assessments.length === 0 ? (
          <Center>
            <Ionicons name="clipboard-outline" size={40} color={Colors.textLight} />
            <Text style={styles.emptyText}>No assessments completed yet</Text>
          </Center>
        ) : (
          <FlatList
            data={assessments}
            keyExtractor={a => String(a.id)}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            renderItem={({ item: a }) => (
              <View style={styles.entryCard}>
                <Text style={styles.assessmentType}>{a.assessmentType || "Assessment"}</Text>
                <Text style={styles.entryDate}>{fmtTime(a.createdAt)}</Text>
                <View style={styles.scoreRow}>
                  {a.score != null ? <View style={styles.scorePill}><Text style={styles.scoreText}>Score: {a.score}</Text></View> : null}
                  {a.result ? <View style={styles.resultPill}><Text style={styles.resultText}>{a.result}</Text></View> : null}
                </View>
              </View>
            )}
          />
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingVertical: 12, gap: 12 },
  headerTitle: { flex: 1, fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  referredBadge: { backgroundColor: "#EDE7F6", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  referredBadgeText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#7B1FA2" },
  profileCard: { flexDirection: "row", alignItems: "center", gap: 14, marginHorizontal: 20, marginBottom: 12, backgroundColor: "#fff", borderRadius: 16, padding: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: "#7B1FA2", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  avatarText: { fontSize: 18, fontFamily: "Inter_700Bold", color: "#fff" },
  patientName: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  metaText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  statsRow: { flexDirection: "row", marginHorizontal: 20, marginBottom: 14, backgroundColor: "#fff", borderRadius: 14, padding: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1 },
  statBox: { flex: 1, alignItems: "center", gap: 2 },
  statDivider: { borderLeftWidth: 1, borderLeftColor: "#F0F0F0" },
  statNum: { fontSize: 20, fontFamily: "Inter_700Bold", color: "#7B1FA2" },
  statLbl: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  tabBar: { flexGrow: 0, marginBottom: 8 },
  tabBarContent: { paddingHorizontal: 20, gap: 8 },
  tabBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, backgroundColor: "#fff", borderWidth: 1.5, borderColor: Colors.borderLight },
  tabBtnActive: { backgroundColor: "#7B1FA2", borderColor: "#7B1FA2" },
  tabBtnText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  tabBtnTextActive: { color: "#fff" },
  content: { padding: 20, gap: 10, paddingBottom: 40 },
  section: { gap: 8 },
  sectionTitle: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 2 },
  entryCard: { backgroundColor: "#fff", borderRadius: 12, padding: 14, gap: 6, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1 },
  entryMeta: { flexDirection: "row", alignItems: "center", gap: 8 },
  moodDot: { width: 10, height: 10, borderRadius: 5 },
  moodLabel: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textTransform: "capitalize" },
  entryDate: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1, textAlign: "right" },
  entryText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 20 },
  tagText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.primary },
  assessmentType: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  scoreRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  scorePill: { backgroundColor: "#EDE7F6", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  scoreText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#7B1FA2" },
  resultPill: { backgroundColor: "#E8F5E9", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  resultText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#2E7D32" },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
});
