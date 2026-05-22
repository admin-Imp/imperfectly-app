import React, { useState, useRef, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Platform, ActivityIndicator, Alert, TextInput, Modal, KeyboardAvoidingView,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format, subDays, parseISO, isToday, isTomorrow } from "date-fns";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import Colors from "@/constants/colors";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { getApiUrl, apiRequest } from "@/lib/query-client";
import { generateAndSharePrescriptionPdf } from "@/lib/prescription-pdf";
import type { RxItem, ExpertProfile } from "@/lib/prescription-pdf";
import { PrescriptionFormModal } from "@/components/PrescriptionFormModal";
import { rxStyles } from "@/components/PrescriptionFormModal";

// ── Constants ─────────────────────────────────────────────────────────────────

const CHART_BAR_H = 80;

const MOOD_VAL: Record<string, number> = {
  happy: 5, calm: 4, neutral: 3, sad: 2, anxious: 2, angry: 1,
};
const MOOD_META: Record<string, { emoji: string; label: string; color: string }> = {
  happy:   { emoji: "😊", label: "Happy",   color: "#4CAF50" },
  calm:    { emoji: "😌", label: "Calm",    color: "#26C6DA" },
  neutral: { emoji: "😐", label: "Neutral", color: "#9E9E9E" },
  anxious: { emoji: "😰", label: "Anxious", color: "#FF9800" },
  sad:     { emoji: "😢", label: "Sad",     color: "#5C6BC0" },
  angry:   { emoji: "😡", label: "Angry",   color: "#EF5350" },
};
const MOOD_KEYS = ["happy", "calm", "neutral", "anxious", "sad", "angry"];

function moodBarColor(avg: number) {
  if (avg >= 4.5) return "#4CAF50";
  if (avg >= 3.5) return "#8BC34A";
  if (avg >= 2.5) return "#FFC107";
  if (avg >= 1.5) return "#FF9800";
  return "#F44336";
}

const AVATAR_COLORS = ["#E57373","#64B5F6","#81C784","#FFB74D","#BA68C8","#4DB6AC","#F06292","#7986CB"];
function avatarColor(key: string) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = key.charCodeAt(i) + ((h << 5) - h);
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}
function initials(name: string) {
  return name.split(" ").filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase();
}

// ── Tabs (same order as patient-detail) ──────────────────────────────────────

const TABS = [
  "Personal Details", "Appointments", "MH History", "Medical History", "Assessment",
  "Home Work", "Moods/Journal", "eRx", "Documents", "Package",
] as const;
type Tab = typeof TABS[number];

// ── Shared helpers ────────────────────────────────────────────────────────────

function DetailRow({ icon, label, value }: { icon: any; label: string; value: string }) {
  return (
    <View style={s.detailRow}>
      <View style={s.detailIcon}>
        <Ionicons name={icon} size={17} color={Colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.detailLabel}>{label}</Text>
        <Text style={s.detailValue}>{value}</Text>
      </View>
    </View>
  );
}

function maskPhone(phone: string): string {
  if (!phone || phone === "—") return phone;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 5) return "•".repeat(phone.length);
  return digits.slice(0, 4) + "••••" + digits.slice(-2);
}

function maskEmail(email: string): string {
  if (!email || email === "—" || !email.includes("@")) return email;
  const [local, domain] = email.split("@");
  const maskedLocal = local.length <= 2 ? local[0] + "••" : local.slice(0, 2) + "•".repeat(Math.min(local.length - 2, 4));
  const dotIdx = domain.lastIndexOf(".");
  const domainMain = dotIdx > 0 ? domain.slice(0, dotIdx) : domain;
  const tld = dotIdx > 0 ? domain.slice(dotIdx) : "";
  const maskedDomain = domainMain.length <= 2 ? domainMain[0] + "••" : domainMain.slice(0, 2) + "•".repeat(Math.min(domainMain.length - 2, 4));
  return `${maskedLocal}@${maskedDomain}${tld}`;
}

function MaskedDetailRow({ icon, label, value }: { icon: any; label: string; value: string }) {
  const [revealed, setRevealed] = useState(false);
  const isEmpty = !value || value === "—";
  const isMasked = !isEmpty;
  const display = revealed || isEmpty ? value : (label === "Phone" ? maskPhone(value) : maskEmail(value));

  return (
    <View style={s.detailRow}>
      <View style={s.detailIcon}>
        <Ionicons name={icon} size={17} color={Colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={s.detailLabel}>{label}</Text>
          {isMasked && (
            <View style={s.privacyBadge}>
              <Ionicons name="shield-checkmark" size={9} color="#4CAF50" />
              <Text style={s.privacyBadgeText}>Private</Text>
            </View>
          )}
        </View>
        <Text style={[s.detailValue, revealed && { color: Colors.textPrimary }]}>{display}</Text>
      </View>
      {isMasked && (
        <TouchableOpacity
          onPress={() => setRevealed(r => !r)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={s.revealBtn}
          activeOpacity={0.7}
        >
          <Ionicons name={revealed ? "eye-off-outline" : "eye-outline"} size={18} color={Colors.textLight} />
        </TouchableOpacity>
      )}
    </View>
  );
}

function EmptyCard({ icon, title, desc }: { icon: any; title: string; desc: string }) {
  return (
    <View style={s.emptyCard}>
      <View style={s.emptyIconWrap}>
        <Ionicons name={icon} size={24} color={Colors.primary} />
      </View>
      <Text style={s.emptyTitle}>{title}</Text>
      <Text style={s.emptyDesc}>{desc}</Text>
    </View>
  );
}

// ── Appointments Tab ──────────────────────────────────────────────────────────

function ReferredAppointmentsTab({ userId, patientName }: { userId: string; patientName: string }) {
  const { data: allAppts = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/expert/appointments"],
  });

  const appts = allAppts
    .filter((a: any) => a.userId === userId || (a.userName ?? a.patientName ?? "").toLowerCase() === patientName.toLowerCase())
    .sort((a: any, b: any) => b.appointmentDate.localeCompare(a.appointmentDate));

  const statusStyle = (st: string) => {
    switch (st) {
      case "Confirmed": return { bg: "#E3F2FD", text: "#1565C0" };
      case "Completed": return { bg: "#E8F5E9", text: "#2E7D32" };
      case "Cancelled": return { bg: "#FFEBEE", text: "#C62828" };
      default:          return { bg: "#FFF8E1", text: "#F57F17" };
    }
  };
  const fmtDate = (iso: string) => {
    try {
      const d = parseISO(iso);
      if (isToday(d))    return "Today";
      if (isTomorrow(d)) return "Tomorrow";
      return format(d, "EEE, MMM d");
    } catch { return iso; }
  };
  const modeIcon = (mode: string): any => {
    if (mode?.includes("Video")) return "videocam-outline";
    if (mode?.includes("Audio")) return "call-outline";
    if (mode?.includes("Chat"))  return "chatbubble-outline";
    if (mode?.includes("Home"))  return "home-outline";
    return "medical-outline";
  };

  if (isLoading) return <ActivityIndicator color={Colors.primary} style={{ marginTop: 24 }} />;
  if (appts.length === 0) {
    return (
      <EmptyCard
        icon="calendar-outline"
        title="No appointments"
        desc="This patient has no appointments with you yet."
      />
    );
  }

  return (
    <View style={{ gap: 10 }}>
      {appts.map((a: any) => {
        const st = statusStyle(a.status);
        const notes = (a.notes ?? "").replace(/^\[For:\s*.+?\]\s*/, "").trim();
        return (
          <View key={a.id} style={s.apptCard}>
            <View style={s.apptCardHeader}>
              <View style={{ flex: 1 }}>
                <Text style={s.apptCardName} numberOfLines={1}>{patientName}</Text>
              </View>
              <View style={[s.apptStatusPill, { backgroundColor: st.bg }]}>
                <Text style={[s.apptStatusText, { color: st.text }]}>{a.status}</Text>
              </View>
            </View>
            <View style={s.apptCardRow}>
              <Ionicons name="calendar-outline" size={14} color={Colors.textSecondary} />
              <Text style={s.apptCardRowText}>{fmtDate(a.appointmentDate)} · {a.appointmentTime}</Text>
              <Text style={s.apptCardDivider}>·</Text>
              <Ionicons name={modeIcon(a.mode)} size={14} color={Colors.textSecondary} />
              <Text style={s.apptCardRowText}>{a.mode}</Text>
            </View>
            {notes ? (
              <View style={s.apptNotesBox}>
                <Text style={s.apptNotesText}>{notes}</Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

// ── Moods / Journal Tab ───────────────────────────────────────────────────────

function ReferredMoodsJournalTab({ userId }: { userId: string }) {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [expandedJournal, setExpandedJournal] = useState<number | null>(null);

  const { data: moodData = [], isLoading: moodLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/mood`],
    enabled: !!userId,
    refetchInterval: 30000,
  });
  const { data: journalData = [], isLoading: journalLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/journal`],
    enabled: !!userId,
    refetchInterval: 30000,
  });

  const days = period === "week" ? 7 : 30;
  const labelStep = period === "week" ? 1 : 5;

  const buckets = useMemo(() => {
    const now = new Date();
    return Array.from({ length: days }, (_, i) => {
      const d = subDays(now, days - 1 - i);
      const dateStr = format(d, "yyyy-MM-dd");
      const dayMoods = moodData.filter((m: any) => format(new Date(m.createdAt), "yyyy-MM-dd") === dateStr);
      const avg = dayMoods.length > 0
        ? dayMoods.reduce((sum: number, m: any) => sum + (MOOD_VAL[m.mood] ?? 3), 0) / dayMoods.length
        : 0;
      return { label: period === "week" ? format(d, "EEE") : format(d, "d"), avg, count: dayMoods.length };
    });
  }, [moodData, period, days]);

  const breakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    moodData.forEach((m: any) => { counts[m.mood] = (counts[m.mood] || 0) + 1; });
    return counts;
  }, [moodData]);

  const notConnected = moodData.length === 0 && journalData.length === 0 && !moodLoading && !journalLoading;

  return (
    <>
      <View style={s.card}>
        <View style={{ padding: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="heart-outline" size={15} color={Colors.primary} />
              </View>
              <Text style={{ fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary }}>Mood Trends</Text>
            </View>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {(["week", "month"] as const).map(p => (
                <TouchableOpacity key={p} onPress={() => setPeriod(p)}
                  style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 20, backgroundColor: period === p ? Colors.primary : "#F0F0F0" }}>
                  <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: period === p ? "#fff" : Colors.textSecondary }}>
                    {p === "week" ? "Week" : "Month"}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {moodLoading ? (
            <ActivityIndicator color={Colors.primary} style={{ marginVertical: 28 }} />
          ) : notConnected ? (
            <View style={{ alignItems: "center", paddingVertical: 24 }}>
              <Text style={{ fontSize: 28, marginBottom: 10 }}>📱</Text>
              <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 4 }}>No data yet</Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 20 }}>
                Mood data will appear once the patient starts logging.
              </Text>
            </View>
          ) : moodData.length === 0 ? (
            <View style={{ alignItems: "center", paddingVertical: 24 }}>
              <Text style={{ fontSize: 28, marginBottom: 10 }}>📊</Text>
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" }}>
                No mood entries logged in this period.
              </Text>
            </View>
          ) : (
            <>
              <View style={{ flexDirection: "row", alignItems: "flex-end", height: CHART_BAR_H + 22, gap: period === "week" ? 5 : 2 }}>
                {buckets.map((b, i) => {
                  const barH = b.count > 0 ? Math.max(10, (b.avg / 5) * CHART_BAR_H) : 4;
                  const color = b.count > 0 ? moodBarColor(b.avg) : "#EBEBEB";
                  const showLabel = i % labelStep === 0 || i === buckets.length - 1;
                  return (
                    <View key={i} style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", height: CHART_BAR_H + 22 }}>
                      <View style={{ width: "80%", height: barH, borderRadius: 4, backgroundColor: color }} />
                      {showLabel
                        ? <Text style={{ fontSize: 9, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 4, textAlign: "center" }}>{b.label}</Text>
                        : <View style={{ height: 16 }} />}
                    </View>
                  );
                })}
              </View>
              <View style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: 8, gap: 6, flexWrap: "wrap" }}>
                {[
                  { emoji: "😄", label: "Very Happy" }, { emoji: "🙂", label: "Happy" },
                  { emoji: "😐", label: "Neutral" },    { emoji: "😟", label: "Sad" },
                  { emoji: "😡", label: "Very Sad" },
                ].map(y => (
                  <Text key={y.label} style={{ fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight }}>{y.emoji} {y.label}</Text>
                ))}
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
                {MOOD_KEYS.filter(k => breakdown[k] > 0).map(k => {
                  const meta = MOOD_META[k];
                  return (
                    <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: meta.color + "18", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 }}>
                      <Text style={{ fontSize: 14 }}>{meta.emoji}</Text>
                      <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: meta.color }}>{meta.label}</Text>
                      <View style={{ backgroundColor: meta.color, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 }}>
                        <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: "#fff" }}>{breakdown[k]}</Text>
                      </View>
                    </View>
                  );
                })}
              </View>
              <Text style={{ fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 10 }}>
                {moodData.length} mood {moodData.length === 1 ? "entry" : "entries"} total
              </Text>
            </>
          )}
        </View>
      </View>

      <Text style={s.sectionLabel}>Journal Entries</Text>
      {journalLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 16 }} />
      ) : journalData.length === 0 ? (
        <EmptyCard icon="journal-outline" title="No journal entries"
          desc="This patient hasn't written any journal entries yet." />
      ) : (
        journalData.map((entry: any) => {
          const isExpanded = expandedJournal === entry.id;
          const preview = entry.content.length > 120 ? entry.content.slice(0, 120) + "…" : entry.content;
          const tags: string[] = entry.tags
            ? entry.tags.split(",").map((t: string) => t.trim()).filter(Boolean) : [];
          return (
            <TouchableOpacity key={entry.id} activeOpacity={0.85}
              onPress={() => setExpandedJournal(isExpanded ? null : entry.id)}
              style={[s.card, { marginBottom: 10 }]}>
              <View style={{ padding: 14 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                  <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight }}>
                    {(() => {
                      try {
                        const d = parseISO(entry.createdAt);
                        if (isToday(d))    return "Today · "    + format(d, "h:mm a");
                        if (isTomorrow(d)) return "Tomorrow · " + format(d, "h:mm a");
                        return format(d, "EEE, d MMM · h:mm a");
                      } catch { return entry.createdAt; }
                    })()}
                  </Text>
                  <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={14} color={Colors.textLight} />
                </View>
                {tags.length > 0 && (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5, marginBottom: 8 }}>
                    {tags.map((tag: string) => (
                      <View key={tag} style={{ backgroundColor: Colors.primary + "15", borderRadius: 12, paddingHorizontal: 9, paddingVertical: 3 }}>
                        <Text style={{ fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.primary }}>{tag}</Text>
                      </View>
                    ))}
                  </View>
                )}
                <Text style={{ fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 21 }}>
                  {isExpanded ? entry.content : preview}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })
      )}
    </>
  );
}

// ── Assessments Tab ───────────────────────────────────────────────────────────

function ReferredAssessmentsTab({ userId }: { userId: string }) {
  const { data: assessments = [], isLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/assessments`],
    enabled: !!userId,
  });

  if (isLoading) return <ActivityIndicator color={Colors.primary} style={{ marginTop: 24 }} />;
  if (assessments.length === 0) {
    return <EmptyCard icon="clipboard-outline" title="No assessments yet"
      desc="This patient hasn't completed any assessments yet." />;
  }

  return (
    <View style={{ gap: 10 }}>
      {assessments.map((a: any) => {
        const scoreColor = a.score != null
          ? (a.score <= 5 ? "#2E7D32" : a.score <= 10 ? "#F57F17" : "#C62828")
          : Colors.textSecondary;
        return (
          <View key={a.id} style={[s.card, { paddingHorizontal: 0 }]}>
            <View style={{ padding: 14 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 }} numberOfLines={2}>
                  {a.assessmentType || "Assessment"}
                </Text>
                {a.score != null && (
                  <View style={{ backgroundColor: scoreColor + "18", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4, marginLeft: 8 }}>
                    <Text style={{ fontSize: 12, fontFamily: "Inter_700Bold", color: scoreColor }}>Score: {a.score}</Text>
                  </View>
                )}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Ionicons name="calendar-outline" size={12} color={Colors.textLight} />
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight }}>
                  {(() => { try { return format(parseISO(a.createdAt), "d MMM yyyy, h:mm a"); } catch { return "—"; } })()}
                </Text>
              </View>
              {a.result ? (
                <View style={{ marginTop: 8, backgroundColor: "#E8F5E9", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, alignSelf: "flex-start" }}>
                  <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#2E7D32" }}>{a.result}</Text>
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

// ── MH History + Medical History Tab ─────────────────────────────────────────

function InfoField({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: Colors.textLight, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>{label}</Text>
      <Text style={{ fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 21 }}>{value}</Text>
    </View>
  );
}

function ReferredProfileTab({ userId, section }: { userId: string; section: "mh" | "medical" }) {
  const { data, isLoading } = useQuery<any>({
    queryKey: [`/api/expert/referred-patients/${userId}/profile`],
    enabled: !!userId,
  });

  if (isLoading) return <ActivityIndicator color={Colors.primary} style={{ marginTop: 24 }} />;

  if (!data) {
    return (
      <EmptyCard
        icon={section === "mh" ? "document-text-outline" : "clipboard-outline"}
        title="No data recorded"
        desc="The patient's primary expert has not recorded any information here yet."
      />
    );
  }

  if (section === "mh") {
    const fields = [
      { label: "Chief Complaint", value: data.chiefComplaint },
      { label: "Previous Diagnoses", value: data.historyOfIllness },
      { label: "Previous Therapy / Treatment Plan", value: data.treatmentPlan },
      { label: "Current Diagnosis", value: data.currentDiagnosis },
      { label: "Previous Hospitalisations", value: data.previousHospitalizations },
      { label: "Trauma History", value: data.traumaHistory },
      { label: "Sleep Patterns", value: data.sleepPatterns },
      { label: "Appetite / Weight Changes", value: data.appetiteChanges },
      { label: "Substance Abuse History", value: data.substanceAbuseHistory },
      { label: "Coping Mechanisms", value: data.copingMechanisms },
      { label: "Support System", value: data.supportSystem },
      { label: "Current Stressors", value: data.currentStressors },
      { label: "Treatment Goals", value: data.treatmentGoals },
    ];
    const filled = fields.filter(f => f.value);
    const suicidal = data.suicidalIdeation;
    const selfHarm = data.selfHarmHistory;

    if (!filled.length && !suicidal && !selfHarm) {
      return (
        <EmptyCard icon="document-text-outline" title="No MH history recorded"
          desc="The patient's primary expert has not filled in any MH history yet." />
      );
    }

    return (
      <View style={s.card}>
        <View style={{ padding: 16 }}>
          {filled.map(f => <InfoField key={f.label} label={f.label} value={f.value} />)}
          {(suicidal || selfHarm) && (
            <View style={{ flexDirection: "row", gap: 10, marginTop: 4, flexWrap: "wrap" }}>
              {suicidal ? (
                <View style={{ backgroundColor: "#FFEBEE", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 }}>
                  <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#C62828" }}>Suicidal Ideation: {suicidal}</Text>
                </View>
              ) : null}
              {selfHarm ? (
                <View style={{ backgroundColor: "#FFF8E1", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 }}>
                  <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#E65100" }}>Self-Harm History: {selfHarm}</Text>
                </View>
              ) : null}
            </View>
          )}
        </View>
      </View>
    );
  }

  // Medical History section
  const medFields = [
    { label: "Past Psychiatric History", value: data.pastPsychiatricHistory },
    { label: "Medical Conditions", value: data.medicalConditions },
    { label: "Allergies", value: data.allergies },
    { label: "Current Medications", value: data.currentMedications },
    { label: "Family History", value: data.familyHistory },
    { label: "Substance Use History", value: data.substanceUseHistory },
  ];
  const filledMed = medFields.filter(f => f.value);

  if (!filledMed.length) {
    return (
      <EmptyCard icon="clipboard-outline" title="No medical history recorded"
        desc="The patient's primary expert has not filled in any medical history yet." />
    );
  }

  return (
    <View style={s.card}>
      <View style={{ padding: 16 }}>
        {filledMed.map(f => <InfoField key={f.label} label={f.label} value={f.value} />)}
      </View>
    </View>
  );
}

// ── Home Work Tab ─────────────────────────────────────────────────────────────

function ReferredHomeworkTab({ userId }: { userId: string }) {
  const { data: items = [], isLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/homework`],
    enabled: !!userId,
  });

  if (isLoading) return <ActivityIndicator color={Colors.primary} style={{ marginTop: 24 }} />;
  if (!items.length) {
    return <EmptyCard icon="school-outline" title="No homework assigned"
      desc="No homework has been assigned to this patient yet." />;
  }

  const statusColor = (st: string) => {
    if (st === "reviewed")  return { bg: "#E8F5E9", text: "#2E7D32" };
    if (st === "submitted") return { bg: "#E3F2FD", text: "#1565C0" };
    return { bg: "#FFF8E1", text: "#F57F17" };
  };

  return (
    <View style={{ gap: 10 }}>
      {items.map((hw: any) => {
        const sc = statusColor(hw.status);
        return (
          <View key={hw.id} style={s.card}>
            <View style={{ padding: 14 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 6, gap: 8 }}>
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 }}>{hw.title || "Homework"}</Text>
                <View style={{ backgroundColor: sc.bg, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 3 }}>
                  <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: sc.text, textTransform: "capitalize" }}>{hw.status}</Text>
                </View>
              </View>
              {hw.description ? (
                <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 19, marginBottom: 8 }}>{hw.description}</Text>
              ) : null}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ backgroundColor: Colors.primary + "15", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
                  <Text style={{ fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.primary, textTransform: "capitalize" }}>{hw.type}</Text>
                </View>
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight }}>
                  {(() => { try { return format(parseISO(hw.createdAt), "d MMM yyyy"); } catch { return ""; } })()}
                </Text>
              </View>
              {hw.patientResponse ? (
                <View style={{ marginTop: 10, backgroundColor: "#F8F9FA", borderRadius: 10, padding: 10, borderLeftWidth: 3, borderLeftColor: Colors.primary }}>
                  <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: Colors.textLight, marginBottom: 4, textTransform: "uppercase" }}>Patient Response</Text>
                  <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 19 }}>{hw.patientResponse}</Text>
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

// ── eRx (Prescriptions) Tab ───────────────────────────────────────────────────

function parseMeds(raw: any): any[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try { return JSON.parse(raw) ?? []; } catch { return []; }
}

function RxField({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ fontSize: 10, fontFamily: "Inter_700Bold", color: Colors.textLight, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 3 }}>{label}</Text>
      <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 19 }}>{value}</Text>
    </View>
  );
}

function ReferredPrescriptionsTab({ userId, patientName, patientAge }: {
  userId: string; patientName?: string; patientAge?: string;
}) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<number | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editRx, setEditRx] = useState<RxItem | null>(null);
  const [viewingPdfId, setViewingPdfId] = useState<number | null>(null);
  const [generatingPdfId, setGeneratingPdfId] = useState<number | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);

  const queryKey = [`/api/expert/referred-patients/${userId}/prescriptions`];
  const createUrl = new URL(`/api/expert/referred-patients/${userId}/prescriptions`, getApiUrl()).toString();

  const { data: rxList = [], isLoading } = useQuery<RxItem[]>({
    queryKey,
    enabled: !!userId,
  });

  const { data: expertProfile } = useQuery<ExpertProfile>({ queryKey: ["/api/expert/me"] });

  const patientInfo = { name: patientName, age: patientAge };

  const handleViewPdf = async (item: RxItem) => {
    if (viewingPdfId) return;
    setViewingPdfId(item.id);
    try {
      if (Platform.OS === "web") {
        await generateAndSharePrescriptionPdf(item, patientInfo, expertProfile, "view", (html) => {
          const viewerHtml = html
            .replace('<meta charset="utf-8"/>', '<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/>')
            .replace("</head>", `<style>html,body{margin:0!important;padding:0!important;background:#525659!important;}.page{width:794px!important;max-width:794px!important;background:#fff!important;box-shadow:0 6px 32px rgba(0,0,0,.5)!important;border-radius:2px!important;}</style><script>(function(){function fit(){var p=document.querySelector('.page');if(!p)return;var vw=window.innerWidth;var s=Math.min(1,(vw-16)/794);p.style.transform='scale('+s+')';p.style.transformOrigin='top left';p.style.marginLeft=Math.round((vw-794*s)/2)+'px';p.style.marginTop='20px';}window.addEventListener('DOMContentLoaded',fit);window.addEventListener('load',fit);window.addEventListener('resize',fit);})();</script></head>`);
          const blob = new Blob([viewerHtml], { type: "text/html" });
          const url = URL.createObjectURL(blob);
          setPdfPreviewUrl(url);
        });
      } else {
        await generateAndSharePrescriptionPdf(item, patientInfo, expertProfile, "view");
      }
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not generate PDF. Please try again.");
    } finally { setViewingPdfId(null); }
  };

  const handleDownloadPdf = async (item: RxItem) => {
    if (generatingPdfId) return;
    setGeneratingPdfId(item.id);
    try {
      await generateAndSharePrescriptionPdf(item, patientInfo, expertProfile, "download");
    } catch (e: any) {
      if (!String(e?.message).toLowerCase().includes("cancel")) Alert.alert("Error", "Could not download PDF. Please try again.");
    } finally { setGeneratingPdfId(null); }
  };

  const closePdfPreview = () => {
    if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    setPdfPreviewUrl(null);
  };

  return (
    <>
      {/* Header row */}
      <View style={rxStyles.tabHeader}>
        <Text style={rxStyles.tabTitle}>Prescriptions</Text>
        <TouchableOpacity style={rxStyles.addBtn} onPress={() => { setEditRx(null); setModalVisible(true); }} activeOpacity={0.8}>
          <Ionicons name="add" size={16} color="#fff" />
          <Text style={rxStyles.addBtnText}>Add New</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 32 }} />
      ) : rxList.length === 0 ? (
        <EmptyCard icon="medical-outline" title="No prescriptions yet"
          desc="Tap 'Add New' to create a prescription for this patient." />
      ) : (
        rxList.map((rx: RxItem) => {
          const meds = parseMeds(rx.medications);
          const isOpen = expanded === rx.id;
          const statusBadge = rx.status === "approved" ? rxStyles.rxBadgeApproved
            : rx.status === "submitted" ? rxStyles.rxBadgeSubmitted : rxStyles.rxBadgeDraft;
          const statusText = rx.status === "approved" ? rxStyles.rxBadgeTextApproved
            : rx.status === "submitted" ? rxStyles.rxBadgeTextSubmitted : rxStyles.rxBadgeTextDraft;

          return (
            <View key={rx.id} style={s.card}>
              {/* ── Tappable header — always visible ── */}
              <TouchableOpacity activeOpacity={0.8} onPress={() => setExpanded(isOpen ? null : rx.id)} style={{ padding: 14, paddingBottom: 10 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                  <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 }}>
                    {rx.consultationType || "Prescription"}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={[rxStyles.rxBadge, statusBadge]}>
                      <Text style={[rxStyles.rxBadgeText, statusText, { textTransform: "capitalize" }]}>{rx.status}</Text>
                    </View>
                    <Ionicons name={isOpen ? "chevron-up" : "chevron-down"} size={16} color={Colors.textLight} />
                  </View>
                </View>
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight }}>
                  {(() => { try { return format(parseISO(rx.createdAt), "d MMM yyyy, h:mm a"); } catch { return ""; } })()}
                </Text>
                {rx.expiryDate ? (() => {
                  const isExpired = new Date() > new Date(rx.expiryDate!);
                  return (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 }}>
                      <Ionicons name="time-outline" size={12} color={isExpired ? "#C62828" : Colors.textSecondary} />
                      <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: isExpired ? "#C62828" : Colors.textSecondary }}>
                        {isExpired ? "Expired" : "Expires"}: {format(new Date(rx.expiryDate!), "dd MMM yyyy")}
                      </Text>
                      {isExpired && (
                        <View style={{ backgroundColor: "#FFEBEE", borderWidth: 1, borderColor: "#EF9A9A", borderRadius: 20, paddingHorizontal: 8, paddingVertical: 2 }}>
                          <Text style={{ fontSize: 10, fontFamily: "Inter_600SemiBold", color: "#C62828" }}>Expired</Text>
                        </View>
                      )}
                    </View>
                  );
                })() : null}
                {rx.chiefComplaint ? (
                  <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 3 }} numberOfLines={1}>
                    {rx.chiefComplaint}
                  </Text>
                ) : null}
              </TouchableOpacity>

              {/* ── Action buttons — always visible for submitted/approved/draft ── */}
              {(rx.status === "submitted" || rx.status === "approved") && (
                <View style={[rxStyles.rxCardFooter, { marginHorizontal: 14, marginBottom: 12 }]}>
                  <TouchableOpacity
                    style={rxStyles.rxFooterBtn}
                    onPress={() => handleViewPdf(rx)}
                    disabled={!!viewingPdfId}
                    activeOpacity={0.75}
                  >
                    {viewingPdfId === rx.id
                      ? <ActivityIndicator size={13} color={Colors.primary} />
                      : <Ionicons name="eye-outline" size={13} color={Colors.primary} />}
                    <Text style={rxStyles.rxFooterBtnText}>{viewingPdfId === rx.id ? "Loading…" : "View"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={rxStyles.rxFooterBtn}
                    onPress={() => handleDownloadPdf(rx)}
                    disabled={!!generatingPdfId}
                    activeOpacity={0.75}
                  >
                    {generatingPdfId === rx.id
                      ? <ActivityIndicator size={13} color={Colors.primary} />
                      : <Ionicons name="download-outline" size={13} color={Colors.primary} />}
                    <Text style={rxStyles.rxFooterBtnText}>{generatingPdfId === rx.id ? "Generating…" : "Download"}</Text>
                  </TouchableOpacity>
                </View>
              )}

              {rx.status === "draft" && (
                <View style={[rxStyles.rxCardFooter, { marginHorizontal: 14, marginBottom: 12 }]}>
                  <TouchableOpacity
                    style={rxStyles.rxFooterBtn}
                    onPress={() => { setEditRx(rx); setExpanded(null); setModalVisible(true); }}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="create-outline" size={13} color={Colors.primary} />
                    <Text style={rxStyles.rxFooterBtnText}>Edit Draft</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* ── Expanded detail section ── */}
              {isOpen && (
                <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>
                  <View style={{ height: 1, backgroundColor: "#F0F0F0", marginBottom: 12 }} />

                  <RxField label="Chief Complaint" value={rx.chiefComplaint} />
                  <RxField label="Vitals" value={rx.vitals} />
                  <RxField label="Comorbidities" value={rx.comorbidities} />
                  <RxField label="Past Treatment History" value={rx.pastTreatmentHistory} />
                  <RxField label="Provisional Diagnosis" value={rx.provisionalDiagnosis} />

                  {meds.length > 0 && (
                    <View style={{ marginBottom: 10 }}>
                      <Text style={{ fontSize: 10, fontFamily: "Inter_700Bold", color: Colors.textLight, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 8 }}>Medications</Text>
                      {meds.map((m: any, i: number) => (
                        <View key={i} style={{ backgroundColor: "#F8F9FA", borderRadius: 10, padding: 10, marginBottom: 6 }}>
                          <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 2 }}>{m.name || "—"}</Text>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                            {m.dose        ? <Text style={{ fontSize: 12, color: Colors.textSecondary, fontFamily: "Inter_400Regular" }}>Dose: {m.dose}</Text> : null}
                            {m.frequency   ? <Text style={{ fontSize: 12, color: Colors.textSecondary, fontFamily: "Inter_400Regular" }}>Freq: {m.frequency}</Text> : null}
                            {m.duration    ? <Text style={{ fontSize: 12, color: Colors.textSecondary, fontFamily: "Inter_400Regular" }}>Duration: {m.duration}</Text> : null}
                            {m.instructions ? <Text style={{ fontSize: 12, color: Colors.textSecondary, fontFamily: "Inter_400Regular" }}>{m.instructions}</Text> : null}
                          </View>
                        </View>
                      ))}
                    </View>
                  )}

                  <RxField label="Investigations Advised" value={rx.investigationsAdvised} />
                  <RxField label="Therapy Advised" value={rx.therapyAdvised} />
                  {rx.nextFollowUp ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
                      <Ionicons name="calendar-outline" size={13} color={Colors.primary} />
                      <Text style={{ fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary }}>Follow-up: {rx.nextFollowUp}</Text>
                    </View>
                  ) : null}
                </View>
              )}
            </View>
          );
        })
      )}

      <PrescriptionFormModal
        visible={modalVisible}
        patientInfo={patientInfo}
        editRx={editRx}
        createUrl={createUrl}
        onClose={() => { setModalVisible(false); setEditRx(null); }}
        onSaved={() => {
          setModalVisible(false); setEditRx(null);
          qc.invalidateQueries({ queryKey });
        }}
      />

      <Modal visible={!!pdfPreviewUrl} animationType="slide" transparent={false} onRequestClose={closePdfPreview} statusBarTranslucent>
        <View style={rxStyles.pdfPreviewContainer}>
          <View style={rxStyles.pdfPreviewHeader}>
            <Text style={rxStyles.pdfPreviewTitle}>Prescription Preview</Text>
            <TouchableOpacity style={rxStyles.pdfPreviewClose} onPress={closePdfPreview} activeOpacity={0.75}>
              <Ionicons name="close" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
          {pdfPreviewUrl && Platform.OS === "web" ? (
            // @ts-ignore
            <iframe src={pdfPreviewUrl} style={{ flex: 1, border: "none", width: "100%", height: "100%" }} title="Prescription Preview" />
          ) : null}
        </View>
      </Modal>
    </>
  );
}

// ── Case Report Tab ───────────────────────────────────────────────────────────

function ReferredCaseReportsTab({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const today = format(new Date(), "yyyy-MM-dd");

  const [expanded, setExpanded] = useState<number | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editReport, setEditReport] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // Form fields
  const [title, setTitle] = useState("");
  const [reportDate, setReportDate] = useState(today);
  const [chiefComplaint, setChiefComplaint] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [treatmentPlan, setTreatmentPlan] = useState("");
  const [observations, setObservations] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");

  const queryKey = [`/api/expert/referred-patients/${userId}/case-reports`];

  const { data: reports = [], isLoading } = useQuery<any[]>({
    queryKey,
    enabled: !!userId,
  });

  const resetForm = () => {
    setTitle(""); setReportDate(today); setChiefComplaint("");
    setDiagnosis(""); setTreatmentPlan(""); setObservations("");
    setFollowUpDate(""); setFormError(""); setEditReport(null);
  };

  const openNew = () => { resetForm(); setModalVisible(true); };
  const openEdit = (r: any) => {
    setEditReport(r);
    setTitle(r.title || "");
    setReportDate(r.reportDate || today);
    setChiefComplaint(r.chiefComplaint || "");
    setDiagnosis(r.diagnosis || "");
    setTreatmentPlan(r.treatmentPlan || "");
    setObservations(r.observations || "");
    setFollowUpDate(r.followUpDate || "");
    setFormError("");
    setModalVisible(true);
  };

  const handleSave = async (status: "draft" | "submitted") => {
    if (!reportDate.trim()) { setFormError("Report date is required."); return; }
    setSaving(true); setFormError("");
    const payload = {
      title: title.trim() || reportDate,
      reportDate: reportDate.trim(), status,
      chiefComplaint: chiefComplaint.trim() || null,
      diagnosis: diagnosis.trim() || null,
      treatmentPlan: treatmentPlan.trim() || null,
      observations: observations.trim() || null,
      followUpDate: followUpDate.trim() || null,
    };
    try {
      if (editReport) {
        await apiRequestWithTimeout("PATCH",
          `/api/expert/referred-patients/${userId}/case-reports/${editReport.id}`, payload);
      } else {
        await apiRequestWithTimeout("POST",
          `/api/expert/referred-patients/${userId}/case-reports`, payload);
      }
      resetForm(); setModalVisible(false);
      qc.invalidateQueries({ queryKey });
    } catch (e: any) {
      setFormError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message?.replace(/^\d+:\s*/, "") || "Could not save report."));
    } finally { setSaving(false); }
  };

  const statusStyle = (st: string) => {
    if (st === "approved")  return { bg: "#E8F5E9", text: "#2E7D32" };
    if (st === "submitted") return { bg: "#E3F2FD", text: "#1565C0" };
    return { bg: "#F5F5F5", text: "#757575" };
  };

  return (
    <>
      {/* Header */}
      <View style={rxStyles.tabHeader}>
        <Text style={rxStyles.tabTitle}>Case Reports</Text>
        <TouchableOpacity style={rxStyles.addBtn} onPress={openNew} activeOpacity={0.8}>
          <Ionicons name="add" size={16} color="#fff" />
          <Text style={rxStyles.addBtnText}>Add New</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 32 }} />
      ) : reports.length === 0 ? (
        <EmptyCard icon="document-text-outline" title="No case reports yet"
          desc="Tap 'Add New' to create a case report for this patient." />
      ) : (
        reports.map((r: any) => {
          const isOpen = expanded === r.id;
          const sc = statusStyle(r.status);
          const isOwn = !r.doctorName || r.status !== "approved" || true;
          return (
            <View key={r.id} style={s.card}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => setExpanded(isOpen ? null : r.id)}
                style={{ padding: 14, paddingBottom: 10 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                  <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 }}>
                    {r.title && r.title !== r.reportDate ? r.title : "Case Report"}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={{ backgroundColor: sc.bg, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 3 }}>
                      <Text style={{ fontSize: 11, fontFamily: "Inter_600SemiBold", color: sc.text, textTransform: "capitalize" }}>{r.status}</Text>
                    </View>
                    <Ionicons name={isOpen ? "chevron-up" : "chevron-down"} size={16} color={Colors.textLight} />
                  </View>
                </View>
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight }}>
                  {r.reportDate}{r.doctorName ? `  ·  Dr. ${r.doctorName}` : ""}
                </Text>
              </TouchableOpacity>

              {/* Edit Draft — always visible for own drafts */}
              {r.status === "draft" && (
                <View style={[rxStyles.rxCardFooter, { marginHorizontal: 14, marginBottom: 12 }]}>
                  <TouchableOpacity style={rxStyles.rxFooterBtn} onPress={() => openEdit(r)} activeOpacity={0.75}>
                    <Ionicons name="create-outline" size={13} color={Colors.primary} />
                    <Text style={rxStyles.rxFooterBtnText}>Edit Draft</Text>
                  </TouchableOpacity>
                </View>
              )}

              {isOpen && (
                <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>
                  <View style={{ height: 1, backgroundColor: "#F0F0F0", marginBottom: 12 }} />
                  <InfoField label="Chief Complaint" value={r.chiefComplaint} />
                  <InfoField label="Diagnosis" value={r.diagnosis} />
                  <InfoField label="Treatment Plan" value={r.treatmentPlan} />
                  <InfoField label="Observations" value={r.observations} />
                  <InfoField label="Clinical Impression" value={r.clinicalImpression} />
                  <InfoField label="Behavioural Observations" value={r.behavioralObservations} />
                  <InfoField label="Risk Screening" value={r.riskScreening} />
                  <InfoField label="Psychotherapy Plan" value={r.psychotherapyPlan} />
                  {r.followUpDate ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
                      <Ionicons name="calendar-outline" size={13} color={Colors.primary} />
                      <Text style={{ fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary }}>Follow-up: {r.followUpDate}</Text>
                    </View>
                  ) : null}
                </View>
              )}
            </View>
          );
        })
      )}

      {/* ── Add / Edit Case Report Modal ── */}
      <Modal visible={modalVisible} animationType="slide" presentationStyle="fullScreen"
        onRequestClose={() => { resetForm(); setModalVisible(false); }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={[rxStyles.modalContainer, { paddingTop: insets.top }]}>
            {/* Header */}
            <View style={rxStyles.modalHeader}>
              <TouchableOpacity onPress={() => { resetForm(); setModalVisible(false); }} activeOpacity={0.7}>
                <Ionicons name="close" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
              <Text style={rxStyles.modalTitle}>{editReport ? "Edit Case Report" : "New Case Report"}</Text>
              <View style={{ width: 24 }} />
            </View>

            <ScrollView style={{ flex: 1 }} contentContainerStyle={rxStyles.modalBody} keyboardShouldPersistTaps="handled">

              {/* Title */}
              <View style={rxStyles.sectionCard}>
                <Text style={rxStyles.sectionCardTitle}>Report Title</Text>
                <TextInput style={rxStyles.textInput} value={title} onChangeText={setTitle}
                  placeholder="e.g. Initial Assessment" placeholderTextColor={Colors.textLight} />
              </View>

              {/* Date */}
              <View style={rxStyles.sectionCard}>
                <Text style={rxStyles.sectionCardTitle}>Report Date *</Text>
                <TextInput style={rxStyles.textInput} value={reportDate} onChangeText={setReportDate}
                  placeholder="YYYY-MM-DD" placeholderTextColor={Colors.textLight} />
              </View>

              {/* Chief Complaint */}
              <View style={rxStyles.sectionCard}>
                <Text style={rxStyles.sectionCardTitle}>Chief Complaint</Text>
                <TextInput style={rxStyles.textArea} value={chiefComplaint} onChangeText={setChiefComplaint}
                  placeholder="Patient's presenting concerns…" placeholderTextColor={Colors.textLight}
                  multiline numberOfLines={3} textAlignVertical="top" />
              </View>

              {/* Diagnosis */}
              <View style={rxStyles.sectionCard}>
                <Text style={rxStyles.sectionCardTitle}>Diagnosis</Text>
                <TextInput style={rxStyles.textArea} value={diagnosis} onChangeText={setDiagnosis}
                  placeholder="Clinical diagnosis…" placeholderTextColor={Colors.textLight}
                  multiline numberOfLines={3} textAlignVertical="top" />
              </View>

              {/* Treatment Plan */}
              <View style={rxStyles.sectionCard}>
                <Text style={rxStyles.sectionCardTitle}>Treatment Plan</Text>
                <TextInput style={rxStyles.textArea} value={treatmentPlan} onChangeText={setTreatmentPlan}
                  placeholder="Proposed treatment plan…" placeholderTextColor={Colors.textLight}
                  multiline numberOfLines={3} textAlignVertical="top" />
              </View>

              {/* Observations */}
              <View style={rxStyles.sectionCard}>
                <Text style={rxStyles.sectionCardTitle}>Observations</Text>
                <TextInput style={rxStyles.textArea} value={observations} onChangeText={setObservations}
                  placeholder="Clinical observations…" placeholderTextColor={Colors.textLight}
                  multiline numberOfLines={3} textAlignVertical="top" />
              </View>

              {/* Follow-up Date */}
              <View style={rxStyles.sectionCard}>
                <Text style={rxStyles.sectionCardTitle}>Follow-up Date</Text>
                <TextInput style={rxStyles.textInput} value={followUpDate} onChangeText={setFollowUpDate}
                  placeholder="YYYY-MM-DD (optional)" placeholderTextColor={Colors.textLight} />
              </View>

              {formError ? (
                <View style={rxStyles.errorBox}>
                  <Ionicons name="alert-circle-outline" size={16} color="#C62828" />
                  <Text style={rxStyles.errorText}>{formError}</Text>
                </View>
              ) : null}

              <View style={{ height: 100 }} />
            </ScrollView>

            {/* Action bar */}
            <View style={[rxStyles.actionBar, { paddingBottom: insets.bottom + 8 }]}>
              <TouchableOpacity style={rxStyles.draftBtn} onPress={() => handleSave("draft")}
                disabled={saving} activeOpacity={0.8}>
                <Text style={rxStyles.draftBtnText}>{saving ? "Saving…" : "Save as Draft"}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={rxStyles.submitBtn} onPress={() => handleSave("submitted")}
                disabled={saving} activeOpacity={0.8}>
                <Text style={rxStyles.submitBtnText}>Submit</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

// ── Documents Tab ─────────────────────────────────────────────────────────────

function docFileIcon(fileType: string): any {
  if (fileType === "application/pdf") return "document-text-outline";
  if (fileType?.startsWith("image/")) return "image-outline";
  return "document-outline";
}
function docFileLabel(fileType: string): string {
  if (fileType === "application/pdf") return "PDF";
  if (fileType === "image/png") return "PNG";
  if (fileType?.includes("jpeg") || fileType?.includes("jpg")) return "JPEG";
  return (fileType?.split("/")[1] ?? "FILE").toUpperCase();
}

function ReferredDocumentsTab({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const [uploadVisible, setUploadVisible] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [pickedFile, setPickedFile] = useState<{ name: string; type: string; base64: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  const queryKey = [`/api/expert/referred-patients/${userId}/documents`];

  const { data: docs = [], isLoading } = useQuery<any[]>({
    queryKey,
    enabled: !!userId,
  });

  async function pickFile() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/png", "image/jpeg", "image/jpg"],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      let base64 = "";
      if (Platform.OS !== "web") {
        base64 = await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
      } else {
        const resp = await fetch(asset.uri);
        const blob = await resp.blob();
        base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve((reader.result as string).split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
      setPickedFile({ name: asset.name, type: asset.mimeType ?? "application/octet-stream", base64 });
      if (!docTitle) setDocTitle(asset.name.replace(/\.[^.]+$/, ""));
    } catch (e: any) {
      Alert.alert("Error", e.message);
    }
  }

  async function uploadDoc() {
    if (!pickedFile || !docTitle.trim()) return;
    setUploading(true);
    try {
      await apiRequestWithTimeout(
        "POST",
        new URL(`/api/expert/referred-patients/${userId}/documents`, getApiUrl()).toString(),
        { title: docTitle.trim(), fileName: pickedFile.name, fileType: pickedFile.type, fileData: pickedFile.base64 }
      );
      qc.invalidateQueries({ queryKey });
      setUploadVisible(false);
      setDocTitle("");
      setPickedFile(null);
    } catch (e: any) {
      Alert.alert("Upload failed", isTimeoutError(e) ? TIMEOUT_MESSAGE : e.message);
    } finally {
      setUploading(false);
    }
  }

  async function openDocument(doc: any) {
    if (downloadingId !== null) return;
    if (Platform.OS === "web") {
      setDownloadingId(doc.id);
      try {
        const { getAuthToken } = await import("@/lib/auth-token");
        const token = getAuthToken();
        const url = new URL(`/api/expert/private-patients/${doc.privatePatientId}/documents/${doc.id}/download`, getApiUrl()).toString();
        const resp = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: "include" });
        if (!resp.ok) throw new Error(`${resp.status}`);
        const blob = await resp.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl; a.download = doc.fileName;
        document.body.appendChild(a); a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(blobUrl);
      } catch (e: any) {
        Alert.alert("Error", e.message ?? "Could not open document.");
      } finally {
        setDownloadingId(null);
      }
      return;
    }
    setDownloadingId(doc.id);
    try {
      const { getAuthToken } = await import("@/lib/auth-token");
      const token = getAuthToken();
      const url = new URL(`/api/expert/private-patients/${doc.privatePatientId}/documents/${doc.id}/download`, getApiUrl()).toString();
      const ext = doc.fileName.split(".").pop() ?? "bin";
      const localPath = `${FileSystem.cacheDirectory}doc_${doc.id}.${ext}`;
      const { uri } = await FileSystem.downloadAsync(url, localPath, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const Sharing = await import("expo-sharing");
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: doc.fileType, UTI: doc.fileType });
      } else {
        Alert.alert("Saved", uri);
      }
    } catch (e: any) {
      Alert.alert("Error", e.message ?? "Could not open document.");
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <>
      {/* Header row with Upload button */}
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <Text style={{ fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary }}>Documents</Text>
        <TouchableOpacity
          onPress={() => { setUploadVisible(true); setDocTitle(""); setPickedFile(null); }}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 }}
        >
          <Ionicons name="cloud-upload-outline" size={16} color="#fff" />
          <Text style={{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" }}>Upload</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <ActivityIndicator color={Colors.primary} style={{ marginTop: 40 }} />
      ) : docs.length === 0 ? (
        <EmptyCard icon="folder-outline" title="No documents yet"
          desc="Upload a document to share with this patient's care team." />
      ) : (
        docs.map((doc: any) => (
          <View key={doc.id} style={[s.card, { marginBottom: 10 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", padding: 14, gap: 12 }}>
              <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={docFileIcon(doc.fileType)} size={22} color={Colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary }} numberOfLines={1}>{doc.title}</Text>
                <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 }}>
                  {docFileLabel(doc.fileType)}  ·  {(() => { try { return format(parseISO(doc.createdAt), "d MMM yyyy"); } catch { return ""; } })()}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => openDocument(doc)}
                hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                disabled={downloadingId === doc.id}
              >
                {downloadingId === doc.id
                  ? <ActivityIndicator size="small" color={Colors.primary} />
                  : <Ionicons name="download-outline" size={22} color={Colors.primary} />}
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}

      {/* Upload modal */}
      <Modal visible={uploadVisible} transparent animationType="slide" onRequestClose={() => setUploadVisible(false)}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" }}>
          <View style={{ backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 36 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
              <Text style={{ fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary }}>Upload Document</Text>
              <TouchableOpacity onPress={() => setUploadVisible(false)}>
                <Ionicons name="close" size={22} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textLight, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>Document Title</Text>
            <TextInput
              value={docTitle}
              onChangeText={setDocTitle}
              placeholder="Enter a title…"
              placeholderTextColor={Colors.textLight}
              style={{ borderWidth: 1, borderColor: "#E5E7EB", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 16 }}
            />

            <TouchableOpacity
              onPress={pickFile}
              style={{ borderWidth: 1.5, borderColor: pickedFile ? Colors.primary : "#D1D5DB", borderStyle: "dashed", borderRadius: 14, padding: 18, alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 20 }}
            >
              <Ionicons name={pickedFile ? "checkmark-circle-outline" : "attach-outline"} size={26} color={pickedFile ? Colors.primary : Colors.textLight} />
              <Text style={{ fontSize: 13, fontFamily: "Inter_500Medium", color: pickedFile ? Colors.primary : Colors.textLight, textAlign: "center" }}>
                {pickedFile ? pickedFile.name : "Tap to choose a file (PDF, PNG, JPEG)"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={uploadDoc}
              disabled={!pickedFile || !docTitle.trim() || uploading}
              style={{ backgroundColor: (!pickedFile || !docTitle.trim()) ? "#D1D5DB" : Colors.primary, borderRadius: 14, paddingVertical: 14, alignItems: "center", flexDirection: "row", justifyContent: "center", gap: 8 }}
            >
              {uploading ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="cloud-upload-outline" size={18} color="#fff" />}
              <Text style={{ fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" }}>{uploading ? "Uploading…" : "Upload Document"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

// ── Packages Tab ──────────────────────────────────────────────────────────────

function ReferredPackagesTab({ userId }: { userId: string }) {
  const { data: pkgs = [], isLoading } = useQuery<any[]>({
    queryKey: [`/api/expert/referred-patients/${userId}/packages`],
    enabled: !!userId,
    refetchInterval: 15000,
  });

  if (isLoading) return <ActivityIndicator color={Colors.primary} style={{ marginTop: 24 }} />;
  if (!pkgs.length) {
    return <EmptyCard icon="cube-outline" title="No packages assigned"
      desc="No packages have been assigned to this patient yet." />;
  }

  return (
    <View style={{ gap: 12 }}>
      {pkgs.map((pkg: any) => (
        <View key={pkg.id} style={{ backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#F0F0F0", overflow: "hidden", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 }}>
          {/* Package header */}
          <View style={{ padding: 16, backgroundColor: Colors.primary + "0D" }}>
            <Text style={{ fontSize: 16, fontFamily: "Inter_700Bold", color: "#1A1A1A" }}>{pkg.packageName}</Text>
            {!!pkg.packageDescription && (
              <Text style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: "#666", marginTop: 4, lineHeight: 20 }}>{pkg.packageDescription}</Text>
            )}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }}>
              <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20, backgroundColor: pkg.packageIsActive ? "#E8F5E9" : "#FFEBEE" }}>
                <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: pkg.packageIsActive ? "#2E7D32" : "#C62828" }}>
                  {pkg.packageIsActive ? "Active" : "Inactive"}
                </Text>
              </View>
              <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: "#888" }}>
                {(pkg.phases || []).length} Phase{(pkg.phases || []).length !== 1 ? "s" : ""}
              </Text>
            </View>
          </View>

          {/* Phases */}
          {(pkg.phases || []).length > 0 && (
            <View style={{ padding: 12, paddingTop: 10 }}>
              {(pkg.phases || []).map((ph: any, pi: number) => {
                const isActive = ph.is_active !== false && ph.patient_is_active !== false;
                const sessions: any[] = Array.isArray(ph.sessions) ? ph.sessions : [];
                const totalSessions = sessions.reduce((s: number, x: any) => s + (x.session_count || x.sessionCount || 0), 0);
                const totalCompleted = sessions.reduce((s: number, x: any) => s + (x.completed_count || x.completedCount || 0), 0);
                const isPhaseComplete = sessions.length > 0 && sessions.every((s: any) => {
                  const cnt = s.session_count || s.sessionCount || 0;
                  const done = s.completed_count || s.completedCount || 0;
                  return cnt > 0 && done >= cnt;
                });
                return (
                  <View key={ph.id ?? pi} style={{
                    borderRadius: 10,
                    backgroundColor: isPhaseComplete ? "#F0FDF4" : isActive ? "#F0FDF4" : "#FAFAFA",
                    borderWidth: isPhaseComplete ? 1.5 : 1,
                    borderColor: isPhaseComplete ? "#16A34A" : isActive ? "#BBF7D0" : "#EFEFEF",
                    marginBottom: 8,
                    overflow: "hidden",
                  }}>
                    {/* Phase header row */}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 10, paddingHorizontal: 12 }}>
                      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: isPhaseComplete ? "#16A34A" : isActive ? "#22C55E" : "#E5E7EB", alignItems: "center", justifyContent: "center" }}>
                        {isPhaseComplete
                          ? <Ionicons name="checkmark" size={15} color="#fff" />
                          : <Text style={{ fontSize: 11, fontFamily: "Inter_700Bold", color: isActive ? "#fff" : "#9CA3AF" }}>{pi + 1}</Text>
                        }
                      </View>
                      <Text style={{ flex: 1, fontSize: 13, fontFamily: "Inter_700Bold", color: "#1A1A1A" }} numberOfLines={1}>{ph.name || `Phase ${pi + 1}`}</Text>
                      <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20, backgroundColor: isPhaseComplete ? "#DCFCE7" : isActive ? "#E8F5E9" : "#FEE2E2" }}>
                        <Text style={{ fontSize: 10, fontFamily: "Inter_700Bold", color: isPhaseComplete ? "#15803D" : isActive ? "#16A34A" : "#DC2626" }}>
                          {isPhaseComplete ? "Complete ✓" : isActive ? "Active" : "Inactive"}
                        </Text>
                      </View>
                    </View>
                    {/* Phase description — active phases only */}
                    {isActive && !!ph.description && (
                      <Text style={{ fontSize: 12, fontFamily: "Inter_400Regular", color: "#6B7280", paddingHorizontal: 12, paddingBottom: 8, marginTop: -4 }}>
                        {ph.description}
                      </Text>
                    )}

                    {/* Session rows — only for active phases */}
                    {isActive && sessions.length > 0 && (
                      <View style={{ marginHorizontal: 12, marginLeft: 48, marginBottom: isPhaseComplete ? 0 : 10, backgroundColor: "#fff", borderRadius: 8, borderWidth: 1, borderColor: "#E5E7EB", overflow: "hidden" }}>
                        {sessions.map((s: any, si: number) => {
                          const cnt = s.session_count || s.sessionCount || 0;
                          const done = s.completed_count || s.completedCount || 0;
                          const type = s.session_type || s.sessionType || "Session";
                          const sessionDone = cnt > 0 && done >= cnt;
                          const countColor = sessionDone ? "#16A34A" : done > 0 ? "#F59E0B" : Colors.primary;
                          return (
                            <View key={si} style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: si < sessions.length - 1 ? 1 : 0, borderBottomColor: "#F3F4F6" }}>
                              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: sessionDone ? "#16A34A" : Colors.primary, marginRight: 8 }} />
                              <Text style={{ flex: 1, fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#374151" }} numberOfLines={1}>{type}</Text>
                              <Text style={{ fontSize: 13, fontFamily: "Inter_700Bold", color: countColor }}>{done}/{cnt}</Text>
                              {sessionDone && <Ionicons name="checkmark-circle" size={14} color="#16A34A" style={{ marginLeft: 4 }} />}
                            </View>
                          );
                        })}
                        {totalSessions > 0 && (
                          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 7, backgroundColor: isPhaseComplete ? "#DCFCE7" : "#F9FAFB", borderTopWidth: 1.5, borderTopColor: isPhaseComplete ? "#BBF7D0" : "#E5E7EB" }}>
                            <Text style={{ flex: 1, fontSize: 11, fontFamily: "Inter_700Bold", color: "#6B7280", textTransform: "uppercase", letterSpacing: 0.5 }}>Total Sessions</Text>
                            <Text style={{ fontSize: 14, fontFamily: "Inter_700Bold", color: isPhaseComplete ? "#16A34A" : totalCompleted > 0 ? "#F59E0B" : "#374151" }}>{totalCompleted}/{totalSessions}</Text>
                          </View>
                        )}
                      </View>
                    )}

                    {/* Phase Complete banner */}
                    {isPhaseComplete && (
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "#16A34A", paddingVertical: 7, marginTop: 8 }}>
                        <Ionicons name="ribbon" size={14} color="#fff" />
                        <Text style={{ fontSize: 12, fontFamily: "Inter_700Bold", color: "#fff", letterSpacing: 0.5 }}>PHASE COMPLETE</Text>
                        <Ionicons name="ribbon" size={14} color="#fff" />
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          <Text style={{ fontSize: 11, fontFamily: "Inter_400Regular", color: "#AAA", paddingHorizontal: 16, paddingBottom: 12 }}>
            Assigned {(() => { try { return format(parseISO(pkg.createdAt), "d MMM yyyy"); } catch { return ""; } })()}
          </Text>
        </View>
      ))}
    </View>
  );
}

// ── Main Screen ───────────────────────────────────────────────────────────────

export default function ReferredPatientDetail() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabScrollRef = useRef<ScrollView>(null);

  const params = useLocalSearchParams<{
    userId: string; name?: string; email?: string;
    phone?: string; age?: string; city?: string;
  }>();
  const { userId, name = "Patient", email, phone, age, city } = params;

  const topPad = Platform.OS === "web" ? 67 : insets.top;
  const [activeTab, setActiveTab] = useState<Tab>("Personal Details");

  const color = avatarColor(userId ?? "ref");

  return (
    <View style={[s.container, { paddingTop: topPad }]}>

      {/* ── Hero Header ── */}
      <View style={s.hero}>
        <View style={s.topBar}>
          <TouchableOpacity onPress={() => router.back()} style={s.iconBtn}
            hitSlop={{ top:10, bottom:10, left:10, right:10 }}>
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </TouchableOpacity>
          <Text style={s.heroTitle}>Patient Profile</Text>
          <View style={[s.iconBtn, { alignItems: "flex-end" }]}>
            <View style={s.referredBadge}>
              <Text style={s.referredBadgeText}>Referred</Text>
            </View>
          </View>
        </View>

        <View style={s.heroBody}>
          <View style={[s.avatar, { backgroundColor: color }]}>
            <Text style={s.avatarText}>{initials(name)}</Text>
          </View>
          <View style={s.heroInfo}>
            <Text style={s.heroName} numberOfLines={2}>{name}</Text>
            {age ? <Text style={s.heroSub}>{age} yrs</Text> : null}
            {city ? <Text style={s.heroDuration}>{city}</Text> : null}
          </View>
          {userId ? (
            <TouchableOpacity
              style={s.heroMsgBtn}
              hitSlop={{ top:10, bottom:10, left:10, right:10 }}
              onPress={async () => {
                try {
                  const res = await apiRequest("POST", "/api/dm/conversations/start", { patientUserId: userId });
                  if (!res.ok) { const b = await res.json().catch(() => ({})); Alert.alert("Error", (b as any).error || "Cannot open chat"); return; }
                  const conv = await res.json();
                  router.push({ pathname: "/dm/[id]", params: { id: String(conv.id), name } });
                } catch (e: any) { Alert.alert("Error", e.message); }
              }}
            >
              <Ionicons name="chatbubble-ellipses" size={20} color={Colors.primary} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* ── Underline Tab Bar ── */}
      <View style={s.tabBarWrap}>
        <ScrollView
          ref={tabScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.tabBarContent}
        >
          {TABS.map(tab => (
            <TouchableOpacity key={tab} style={s.tabItem} onPress={() => setActiveTab(tab)} activeOpacity={0.7}>
              <Text style={[s.tabLabel, activeTab === tab && s.tabLabelActive]}>{tab}</Text>
              {activeTab === tab && <View style={s.tabUnderline} />}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* ── Tab Content ── */}
      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>

        {/* Personal Details */}
        {activeTab === "Personal Details" && (
          <>
            <Text style={s.sectionLabel}>Basic Info</Text>
            <View style={s.card}>
              <MaskedDetailRow icon="call-outline" label="Phone" value={phone || "—"} />
              <View style={s.divider} />
              <MaskedDetailRow icon="mail-outline" label="Email" value={email || "—"} />
              <View style={s.divider} />
              <DetailRow icon="person-outline"   label="Age"    value={age ? `${age} years` : "—"} />
              <View style={s.divider} />
              <DetailRow icon="location-outline" label="City"   value={city || "—"} />
            </View>
          </>
        )}

        {/* Appointments */}
        {activeTab === "Appointments" && userId && (
          <ReferredAppointmentsTab userId={userId} patientName={name} />
        )}

        {/* MH History */}
        {activeTab === "MH History" && userId && (
          <ReferredProfileTab userId={userId} section="mh" />
        )}

        {/* Medical History */}
        {activeTab === "Medical History" && userId && (
          <ReferredProfileTab userId={userId} section="medical" />
        )}

        {/* Assessments */}

        {/* Home Work */}
        {activeTab === "Home Work" && userId && (
          <ReferredHomeworkTab userId={userId} />
        )}

        {/* Moods/Journal */}
        {activeTab === "Moods/Journal" && userId && (
          <ReferredMoodsJournalTab userId={userId} />
        )}

        {/* eRx */}
        {activeTab === "eRx" && userId && (
          <ReferredPrescriptionsTab userId={userId} patientName={name} patientAge={age} />
        )}

        {/* Documents */}
        {activeTab === "Documents" && userId && (
          <ReferredDocumentsTab userId={userId} />
        )}

        {/* Package */}
        {activeTab === "Package" && userId && (
          <ReferredPackagesTab userId={userId} />
        )}

        {/* Assessment (Case Report) */}
        {activeTab === "Assessment" && userId && (
          <ReferredCaseReportsTab userId={userId} />
        )}

        <View style={{ height: 48 }} />
      </ScrollView>
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F4F6F9" },

  // Hero
  hero: { backgroundColor: Colors.primary, paddingBottom: 24 },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  iconBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  heroTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: "#fff" },
  heroBody: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12, gap: 16 },
  heroMsgBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  avatar: { width: 80, height: 80, borderRadius: 40, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: "rgba(255,255,255,0.4)" },
  avatarText: { fontSize: 28, fontFamily: "Inter_700Bold", color: "#fff" },
  heroInfo: { flex: 1 },
  heroName: { fontSize: 20, fontFamily: "Inter_700Bold", color: "#fff" },
  heroSub: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", marginTop: 4 },
  heroDuration: { fontSize: 12, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.65)", marginTop: 4 },
  referredBadge: { backgroundColor: "rgba(255,255,255,0.25)", borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 },
  referredBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#fff" },

  // Tab bar — underline style
  tabBarWrap: { backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#EBEBEB" },
  tabBarContent: { paddingHorizontal: 8 },
  tabItem: { paddingHorizontal: 14, paddingVertical: 16, alignItems: "center", position: "relative" },
  tabLabel: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textLight },
  tabLabelActive: { color: Colors.primary },
  tabUnderline: { position: "absolute", bottom: 0, left: 14, right: 14, height: 2.5, borderRadius: 2, backgroundColor: Colors.primary },

  // Content
  scroll: { padding: 16 },
  sectionLabel: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textSecondary, marginBottom: 8, marginTop: 4, textTransform: "uppercase", letterSpacing: 0.6 },

  // Card
  card: { backgroundColor: "#fff", borderRadius: 16, paddingHorizontal: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1 },
  divider: { height: 1, backgroundColor: "#F0F0F0" },

  // Detail row
  detailRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, gap: 14 },
  detailIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  detailLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textLight, marginBottom: 3, textTransform: "uppercase", letterSpacing: 0.5 },
  detailValue: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  privacyBadge: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#E8F5E9", borderRadius: 8, paddingHorizontal: 5, paddingVertical: 2, marginBottom: 2 },
  privacyBadgeText: { fontSize: 9, fontFamily: "Inter_600SemiBold", color: "#2E7D32", letterSpacing: 0.3 },
  revealBtn: { paddingLeft: 6 },

  // Appointment card
  apptCard: { backgroundColor: "#fff", borderRadius: 14, padding: 12, marginBottom: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  apptCardHeader: { flexDirection: "row", alignItems: "center", marginBottom: 6 },
  apptCardName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  apptStatusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  apptStatusText: { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  apptCardRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "nowrap" as const },
  apptCardDivider: { fontSize: 12, color: Colors.textSecondary, marginHorizontal: 2 },
  apptCardRowText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  apptNotesBox: { backgroundColor: "#FBF7F4", borderRadius: 8, padding: 8, marginTop: 8 },
  apptNotesText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },

  // Empty card
  emptyCard: { backgroundColor: "#fff", borderRadius: 16, padding: 36, alignItems: "center", marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 1 },
  emptyIconWrap: { width: 56, height: 56, borderRadius: 28, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 14 },
  emptyTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 6, textAlign: "center" },
  emptyDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", lineHeight: 20, maxWidth: 240 },

});
