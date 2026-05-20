import React, { useState, useCallback } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  ActivityIndicator, Alert, Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useMutation } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { queryClient } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

const LIKERT_OPTIONS = [
  { label: "Never", value: 1, color: "#43A047" },
  { label: "Rarely", value: 2, color: "#66BB6A" },
  { label: "Sometimes", value: 3, color: "#FB8C00" },
  { label: "Often", value: 4, color: "#E65100" },
  { label: "Always", value: 5, color: "#E53935" },
];

interface CategoryDef {
  id: string;
  name: string;
  emoji: string;
  accentColor: string;
  maxScore: number;
  questions: string[];
  bands: { max: number; label: string; color: string }[];
  isPositive: boolean;
}

const CATEGORIES: CategoryDef[] = [
  {
    id: "stress",
    name: "Stress / Anxiety / Depression",
    emoji: "🧠",
    accentColor: "#E53935",
    maxScore: 75,
    isPositive: false,
    questions: [
      "I feel overwhelmed by my workload",
      "I find it difficult to relax after work",
      "I experience frequent worry or overthinking",
      "I feel low or unmotivated without clear reason",
      "I have trouble sleeping due to stress",
      "I feel emotionally exhausted",
      "I struggle to focus due to mental pressure",
      "I feel anxious about work performance",
      "I avoid tasks due to stress",
      "I feel irritable or easily frustrated",
      "I experience physical symptoms (headache, fatigue) due to stress",
      "I feel disconnected or withdrawn",
      "I feel a lack of control over work demands",
      "I feel mentally drained even before the day starts",
      "I struggle to maintain work-life balance",
    ],
    bands: [
      { max: 30, label: "Low", color: "#43A047" },
      { max: 50, label: "Moderate", color: "#FB8C00" },
      { max: 75, label: "High", color: "#E53935" },
    ],
  },
  {
    id: "burnout",
    name: "Burnout & Work Fatigue",
    emoji: "🔥",
    accentColor: "#E65100",
    maxScore: 50,
    isPositive: false,
    questions: [
      "I feel exhausted at the end of the workday",
      "I feel disengaged from my work",
      "I feel my work lacks meaning",
      "I feel drained even after rest",
      "I struggle to maintain productivity",
      "I feel cynical about my job",
      "I feel physically tired most of the time",
      "I feel emotionally detached from colleagues",
      "I feel I am working beyond my capacity",
      "I feel a constant lack of energy",
    ],
    bands: [
      { max: 20, label: "Low Burnout", color: "#43A047" },
      { max: 35, label: "Moderate Burnout", color: "#FB8C00" },
      { max: 50, label: "High Burnout", color: "#E53935" },
    ],
  },
  {
    id: "ei",
    name: "Emotional Intelligence",
    emoji: "💡",
    accentColor: "#1565C0",
    maxScore: 50,
    isPositive: true,
    questions: [
      "I understand my emotions clearly",
      "I manage my emotions effectively",
      "I stay calm under pressure",
      "I empathize with colleagues",
      "I handle conflicts constructively",
      "I adapt to changes easily",
      "I communicate my feelings clearly",
      "I am aware of others' emotions",
      "I maintain positive relationships at work",
      "I take feedback without defensiveness",
    ],
    bands: [
      { max: 25, label: "Low EI", color: "#E53935" },
      { max: 40, label: "Moderate EI", color: "#FB8C00" },
      { max: 50, label: "High EI", color: "#43A047" },
    ],
  },
  {
    id: "personality",
    name: "Personality & Behaviour",
    emoji: "⭐",
    accentColor: "#6A1B9A",
    maxScore: 50,
    isPositive: true,
    questions: [
      "I am proactive in my work",
      "I take responsibility for my actions",
      "I am open to feedback and learning",
      "I collaborate well with others",
      "I handle criticism professionally",
      "I maintain discipline and consistency",
      "I manage time effectively",
      "I show initiative in problem-solving",
      "I maintain a positive attitude",
      "I adapt to workplace challenges",
    ],
    bands: [
      { max: 25, label: "Needs Development", color: "#E53935" },
      { max: 40, label: "Functional", color: "#FB8C00" },
      { max: 50, label: "Strong", color: "#43A047" },
    ],
  },
];

const TOTAL_QUESTIONS = CATEGORIES.reduce((s, c) => s + c.questions.length, 0);

interface CategoryResult {
  categoryId: string;
  name: string;
  emoji: string;
  score: number;
  maxScore: number;
  percentage: number;
  band: string;
  bandColor: string;
  wellnessPct: number;
}

interface WellnessResults {
  categoryResults: CategoryResult[];
  overallPct: number;
  overallLabel: string;
  overallColor: string;
  overallEmoji: string;
  advice: string[];
}

function getCategoryBand(score: number, bands: CategoryDef["bands"]): { label: string; color: string } {
  for (const b of bands) {
    if (score <= b.max) return { label: b.label, color: b.color };
  }
  return { label: bands[bands.length - 1].label, color: bands[bands.length - 1].color };
}

function computeResults(answers: number[][]): WellnessResults {
  const categoryResults: CategoryResult[] = CATEGORIES.map((cat, i) => {
    const catAnswers = answers[i] ?? [];
    const score = catAnswers.reduce((s, v) => s + v, 0);
    const percentage = Math.round((score / cat.maxScore) * 100);
    const { label, color } = getCategoryBand(score, cat.bands);
    const wellnessPct = cat.isPositive ? percentage : 100 - percentage;
    return { categoryId: cat.id, name: cat.name, emoji: cat.emoji, score, maxScore: cat.maxScore, percentage, band: label, bandColor: color, wellnessPct };
  });

  const overallPct = Math.round(categoryResults.reduce((s, r) => s + r.wellnessPct, 0) / categoryResults.length);

  let overallLabel: string;
  let overallColor: string;
  let overallEmoji: string;
  let advice: string[];

  if (overallPct >= 80) {
    overallLabel = "Thriving";
    overallColor = "#43A047";
    overallEmoji = "🌟";
    advice = [
      "Continue current habits and routines",
      "Consider leadership or mentoring roles",
      "Focus on growth, creativity, and innovation",
    ];
  } else if (overallPct >= 60) {
    overallLabel = "Stable";
    overallColor = "#66BB6A";
    overallEmoji = "👍";
    advice = [
      "Improve stress management (breaks, boundaries)",
      "Work on emotional awareness and communication",
      "Introduce structured self-care routines",
    ];
  } else if (overallPct >= 40) {
    overallLabel = "At Risk";
    overallColor = "#FB8C00";
    overallEmoji = "⚠️";
    advice = [
      "Recommend guided counseling sessions",
      "Introduce workload restructuring or support",
      "Practice emotional regulation techniques",
      "Encourage regular check-ins with HR/wellness teams",
    ];
  } else {
    overallLabel = "Critical";
    overallColor = "#E53935";
    overallEmoji = "🚨";
    advice = [
      "Strong recommendation for professional psychological support",
      "Immediate workload reassessment",
      "Introduce burnout recovery plan",
      "Frequent monitoring (weekly check-ins)",
    ];
  }

  return { categoryResults, overallPct, overallLabel, overallColor, overallEmoji, advice };
}

type Phase = "category-start" | "answering" | "results";

export default function WellnessAssessmentScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ companyId?: string; companyName?: string }>();
  const companyId = params.companyId ? parseInt(params.companyId, 10) : null;
  const companyName = params.companyName ?? null;

  const [phase, setPhase] = useState<Phase>("category-start");
  const [catIdx, setCatIdx] = useState(0);
  const [qIdx, setQIdx] = useState(0);
  const [answers, setAnswers] = useState<number[][]>(CATEGORIES.map(() => []));
  const [selected, setSelected] = useState<number | null>(null);
  const [results, setResults] = useState<WellnessResults | null>(null);
  const [emailSent, setEmailSent] = useState(false);

  const currentCat = CATEGORIES[catIdx];

  const totalAnswered = answers.reduce((s, a) => s + a.length, 0);
  const overallProgress = (totalAnswered + (phase === "answering" ? 0 : 0)) / TOTAL_QUESTIONS;

  const emailMutation = useMutation({
    mutationFn: async (r: WellnessResults) => {
      const userEmail = (user as any)?.email;
      if (!userEmail) throw new Error("No email on file");
      await apiRequestWithTimeout("POST", "/api/assessment/wellness-email", {
        to: userEmail,
        name: (user as any)?.fullName || (user as any)?.name || "User",
        overallPct: r.overallPct,
        overallLabel: r.overallLabel,
        overallEmoji: r.overallEmoji,
        advice: r.advice,
        categoryResults: r.categoryResults,
      });
    },
    onSuccess: () => {
      setEmailSent(true);
    },
    onError: (e: unknown) => {
      setEmailSent(false);
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Failed to send report. Please try again.");
      Alert.alert("Email Error", msg);
    },
  });

  const submitMutation = useMutation({
    mutationFn: async (r: WellnessResults) => {
      await apiRequestWithTimeout("POST", "/api/assessment", {
        userId: user?.id,
        assessmentType: "corporate-wellness",
        answers: JSON.stringify(answers),
        score: Math.round(r.overallPct),
        result: r.overallLabel,
      });
      if (companyId) {
        await apiRequestWithTimeout("POST", "/api/corporate/wellness-result", {
          companyId,
          userName: user?.fullName || (user as any)?.name || "Anonymous",
          userEmail: (user as any)?.email || null,
          overallPct: Math.round(r.overallPct),
          overallLabel: r.overallLabel,
          categoryResults: JSON.stringify(r.categoryResults),
        });
      }
      return r;
    },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["/api/assessment", user?.id] });
      if (companyId) {
        // Server auto-sends email for corporate flow — just mark as sent
        setEmailSent(true);
      } else {
        // Non-corporate flow: auto-send from client
        emailMutation.mutate(r);
      }
    },
    onError: (e: unknown, variables) => {
      const err = e as { message?: string } | null;
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (err?.message || "Could not save your results. Please try again.");
      Alert.alert("Error", msg, [
        { text: "Dismiss", style: "cancel" },
        { text: "Retry", onPress: () => submitMutation.mutate(variables) },
      ]);
    },
  });

  const handleBeginCategory = useCallback(() => {
    setQIdx(0);
    setSelected(null);
    setPhase("answering");
  }, []);

  const handleAnswer = useCallback((value: number) => {
    setSelected(value);
  }, []);

  const handleNext = useCallback(() => {
    if (selected === null) return;
    const newAnswers = answers.map((a, i) => (i === catIdx ? [...a] : a));
    newAnswers[catIdx][qIdx] = selected;
    setAnswers(newAnswers);

    const isLastQInCat = qIdx === currentCat.questions.length - 1;

    if (!isLastQInCat) {
      const nextQ = qIdx + 1;
      setQIdx(nextQ);
      setSelected(newAnswers[catIdx][nextQ] !== undefined ? newAnswers[catIdx][nextQ] : null);
    } else {
      const isLastCat = catIdx === CATEGORIES.length - 1;
      if (isLastCat) {
        const r = computeResults(newAnswers);
        setResults(r);
        submitMutation.mutate(r);
        setPhase("results");
      } else {
        setCatIdx(catIdx + 1);
        setPhase("category-start");
        setSelected(null);
      }
    }
  }, [selected, answers, catIdx, qIdx, currentCat]);

  const handlePrev = useCallback(() => {
    if (qIdx > 0) {
      const prevQ = qIdx - 1;
      setQIdx(prevQ);
      setSelected(answers[catIdx][prevQ] !== undefined ? answers[catIdx][prevQ] : null);
    } else if (catIdx > 0) {
      const prevCatIdx = catIdx - 1;
      const prevCat = CATEGORIES[prevCatIdx];
      const prevQ = prevCat.questions.length - 1;
      setCatIdx(prevCatIdx);
      setQIdx(prevQ);
      setSelected(answers[prevCatIdx][prevQ] !== undefined ? answers[prevCatIdx][prevQ] : null);
      setPhase("answering");
    }
  }, [qIdx, catIdx, answers]);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }, [router]);

  const topPad = Platform.OS === "web" ? 67 : insets.top;
  const botPad = Platform.OS === "web" ? 34 : insets.bottom;

  if (phase === "results" && results) {
    return (
      <View style={[styles.container, Platform.OS === "web" && { paddingTop: topPad }]}>
        <TopBar title="Wellness Report" showBack onBack={handleBack} />
        {companyName ? (
          <View style={styles.companyBanner}>
            <Ionicons name="business" size={14} color="#0D7377" />
            <Text style={styles.companyBannerText}>{companyName}</Text>
          </View>
        ) : null}
        <ScrollView contentContainerStyle={[styles.resultScroll, { paddingBottom: botPad + 32 }]} showsVerticalScrollIndicator={false}>
          <View style={[styles.overallCard, { borderColor: results.overallColor }]}>
            <Text style={styles.overallEmoji}>{results.overallEmoji}</Text>
            <Text style={[styles.overallPct, { color: results.overallColor }]}>{results.overallPct}%</Text>
            <Text style={[styles.overallLabel, { color: results.overallColor }]}>{results.overallLabel}</Text>
            <Text style={styles.overallSub}>Overall Wellness Score</Text>
          </View>

          <Text style={styles.sectionTitle}>Category Breakdown</Text>

          {results.categoryResults.map((cr) => (
            <View key={cr.categoryId} style={styles.catResultCard}>
              <View style={styles.catResultHeader}>
                <Text style={styles.catResultEmoji}>{cr.emoji}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.catResultName}>{cr.name}</Text>
                  <Text style={[styles.catResultBand, { color: cr.bandColor }]}>{cr.band}</Text>
                </View>
                <Text style={[styles.catResultScore, { color: cr.bandColor }]}>
                  {cr.score}<Text style={styles.catResultMax}>/{cr.maxScore}</Text>
                </Text>
              </View>
              <View style={styles.catProgressBg}>
                <View style={[styles.catProgressFill, { width: `${cr.percentage}%` as any, backgroundColor: cr.bandColor }]} />
              </View>
              <View style={styles.catBandsRow}>
                {CATEGORIES.find(c => c.id === cr.categoryId)!.bands.map((b, i) => (
                  <Text key={i} style={[styles.catBandLabel, { color: b.color, flex: 1 }]} numberOfLines={1}>{b.label}</Text>
                ))}
              </View>
            </View>
          ))}

          <View style={[styles.adviceCard, { borderLeftColor: results.overallColor }]}>
            <Text style={styles.adviceTitle}>Recommended Actions</Text>
            {results.advice.map((a, i) => (
              <View key={i} style={styles.adviceRow}>
                <View style={[styles.adviceDot, { backgroundColor: results.overallColor }]} />
                <Text style={styles.adviceText}>{a}</Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            style={[styles.emailBtn, emailSent && styles.emailBtnSent]}
            onPress={() => !emailSent && emailMutation.mutate(results)}
            disabled={emailMutation.isPending || emailSent}
          >
            {emailMutation.isPending || submitMutation.isPending ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <>
                <Ionicons name={emailSent ? "checkmark-circle" : "mail"} size={20} color="#fff" style={{ marginRight: 8 }} />
                <Text style={styles.emailBtnText}>{emailSent ? "Report Emailed ✓" : "Email My Report"}</Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.doneBtn} onPress={handleBack}>
            <Text style={styles.doneBtnText}>Done</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }

  if (phase === "category-start") {
    const completedCats = catIdx;
    return (
      <View style={[styles.container, Platform.OS === "web" && { paddingTop: topPad }]}>
        <TopBar title="Wellness Assessment" showBack onBack={handleBack} />
        {companyName ? (
          <View style={styles.companyBanner}>
            <Ionicons name="business" size={14} color="#0D7377" />
            <Text style={styles.companyBannerText}>{companyName}</Text>
          </View>
        ) : null}
        <View style={styles.overallProgressBg}>
          <View style={[styles.overallProgressFill, { width: `${(totalAnswered / TOTAL_QUESTIONS) * 100}%` as any }]} />
        </View>
        <ScrollView contentContainerStyle={[styles.catStartScroll, { paddingBottom: botPad + 24 }]}>
          {catIdx > 0 && (
            <View style={styles.completedBadge}>
              <Ionicons name="checkmark-circle" size={16} color={Colors.success} />
              <Text style={styles.completedBadgeText}>{completedCats} of {CATEGORIES.length} sections completed</Text>
            </View>
          )}

          <View style={[styles.catStartCard, { borderTopColor: currentCat.accentColor }]}>
            <Text style={styles.catStartEmoji}>{currentCat.emoji}</Text>
            <Text style={styles.catStartSection}>Section {catIdx + 1} of {CATEGORIES.length}</Text>
            <Text style={styles.catStartName}>{currentCat.name}</Text>
            <Text style={styles.catStartDesc}>
              Answer {currentCat.questions.length} questions using the scale below.
            </Text>
            <View style={styles.scalePreview}>
              {LIKERT_OPTIONS.map((o) => (
                <View key={o.value} style={styles.scaleItem}>
                  <View style={[styles.scaleCircle, { backgroundColor: o.color }]}>
                    <Text style={styles.scaleNum}>{o.value}</Text>
                  </View>
                  <Text style={styles.scaleLabel}>{o.label}</Text>
                </View>
              ))}
            </View>
          </View>

          <TouchableOpacity
            style={[styles.beginBtn, { backgroundColor: currentCat.accentColor }]}
            onPress={handleBeginCategory}
          >
            <Text style={styles.beginBtnText}>{catIdx === 0 ? "Begin Assessment" : "Continue"}</Text>
            <Ionicons name="arrow-forward" size={20} color="#fff" style={{ marginLeft: 8 }} />
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }

  const globalQNum = CATEGORIES.slice(0, catIdx).reduce((s, c) => s + c.questions.length, 0) + qIdx + 1;
  const catProgress = (qIdx + 1) / currentCat.questions.length;
  const canGoPrev = globalQNum > 1;
  const isLastQ = catIdx === CATEGORIES.length - 1 && qIdx === currentCat.questions.length - 1;

  return (
    <View style={[styles.container, Platform.OS === "web" && { paddingTop: topPad }]}>
      <TopBar title={currentCat.name} showBack onBack={handlePrev} />

      <View style={styles.progressSection}>
        <View style={styles.progressLabels}>
          <Text style={styles.progressCatLabel}>{currentCat.emoji} Section {catIdx + 1}/{CATEGORIES.length}</Text>
          <Text style={styles.progressQLabel}>{globalQNum} of {TOTAL_QUESTIONS}</Text>
        </View>
        <View style={styles.overallProgressBg}>
          <View style={[styles.overallProgressFill, { width: `${(globalQNum / TOTAL_QUESTIONS) * 100}%` as any }]} />
        </View>
        <View style={styles.catProgressBg}>
          <View style={[styles.catQProgressFill, { width: `${catProgress * 100}%` as any, backgroundColor: currentCat.accentColor }]} />
        </View>
      </View>

      <View style={[styles.questionArea, { paddingBottom: botPad + 16 }]}>
        <View>
          <Text style={styles.qNum}>Q{qIdx + 1} · {currentCat.name}</Text>
          <Text style={styles.qText}>{currentCat.questions[qIdx]}</Text>
        </View>

        <View style={styles.optionsList}>
          {LIKERT_OPTIONS.map((opt) => {
            const isSel = selected === opt.value;
            return (
              <TouchableOpacity
                key={opt.value}
                style={[styles.optionBtn, isSel && { borderColor: opt.color, backgroundColor: opt.color + "12" }]}
                onPress={() => handleAnswer(opt.value)}
                testID={`wellness-opt-${opt.value}`}
              >
                <View style={[styles.optionCircle, isSel && { backgroundColor: opt.color }]}>
                  <Text style={[styles.optionVal, isSel && { color: "#fff" }]}>{opt.value}</Text>
                </View>
                <Text style={[styles.optionLbl, isSel && { color: opt.color, fontFamily: "Inter_600SemiBold" }]}>{opt.label}</Text>
                {isSel && <Ionicons name="checkmark-circle" size={20} color={opt.color} style={{ marginLeft: "auto" }} />}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.navRow}>
          <TouchableOpacity
            style={[styles.navBack, !canGoPrev && styles.navDisabled]}
            onPress={handlePrev}
            disabled={!canGoPrev}
          >
            <Ionicons name="chevron-back" size={18} color={canGoPrev ? Colors.primary : Colors.textLight} />
            <Text style={[styles.navBackText, !canGoPrev && { color: Colors.textLight }]}>Back</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.navNext, { backgroundColor: currentCat.accentColor }, selected === null && styles.navNextDisabled]}
            onPress={handleNext}
            disabled={selected === null}
          >
            <Text style={styles.navNextText}>{isLastQ ? "View Results" : "Next"}</Text>
            <Ionicons name="chevron-forward" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },

  overallProgressBg: { height: 4, backgroundColor: Colors.border, marginHorizontal: 20 },
  overallProgressFill: { height: 4, backgroundColor: Colors.primary, borderRadius: 2 },

  catStartScroll: { padding: 20 },
  completedBadge: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 16, backgroundColor: "#E8F5E9", borderRadius: 20, paddingVertical: 6, paddingHorizontal: 12, alignSelf: "flex-start" },
  completedBadgeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.success },
  catStartCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, marginBottom: 24, borderTopWidth: 4, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10, elevation: 3 },
  catStartEmoji: { fontSize: 48, marginBottom: 12, textAlign: "center" },
  catStartSection: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, textAlign: "center", marginBottom: 4 },
  catStartName: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 12, lineHeight: 28 },
  catStartDesc: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginBottom: 20, lineHeight: 20 },
  scalePreview: { flexDirection: "row", justifyContent: "space-between", gap: 4 },
  scaleItem: { alignItems: "center", flex: 1, gap: 4 },
  scaleCircle: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  scaleNum: { fontSize: 14, fontFamily: "Inter_700Bold", color: "#fff" },
  scaleLabel: { fontSize: 9, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  beginBtn: { borderRadius: 16, paddingVertical: 16, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  beginBtnText: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: "#fff" },

  companyBanner: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#E8F8F7", paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#C8EDEA" },
  companyBannerText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#0D7377" },

  progressSection: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4, gap: 6 },
  progressLabels: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  progressCatLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  progressQLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  catProgressBg: { height: 3, backgroundColor: Colors.border, borderRadius: 2 },
  catQProgressFill: { height: 3, borderRadius: 2 },

  questionArea: { flex: 1, paddingHorizontal: 20, paddingTop: 12, justifyContent: "space-between" },
  qNum: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 6 },
  qText: { fontSize: 17, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, lineHeight: 24 },
  optionsList: { gap: 8 },
  optionBtn: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 12, padding: 12, borderWidth: 2, borderColor: Colors.border },
  optionCircle: { width: 28, height: 28, borderRadius: 14, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginRight: 12 },
  optionVal: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary },
  optionLbl: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, flex: 1 },
  navRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  navBack: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12, borderWidth: 2, borderColor: Colors.primary, backgroundColor: "#fff" },
  navDisabled: { borderColor: Colors.border },
  navBackText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  navNext: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12 },
  navNextDisabled: { opacity: 0.4 },
  navNextText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },

  resultScroll: { padding: 20, alignItems: "center" },
  overallCard: { width: "100%", backgroundColor: "#fff", borderRadius: 24, padding: 28, alignItems: "center", borderWidth: 3, marginBottom: 24, shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 16, elevation: 4 },
  overallEmoji: { fontSize: 48, marginBottom: 8 },
  overallPct: { fontSize: 56, fontFamily: "Inter_700Bold", lineHeight: 60 },
  overallLabel: { fontSize: 24, fontFamily: "Inter_700Bold", marginTop: 4 },
  overallSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 6 },

  sectionTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary, alignSelf: "flex-start", marginBottom: 12 },
  catResultCard: { width: "100%", backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  catResultHeader: { flexDirection: "row", alignItems: "center", marginBottom: 10, gap: 10 },
  catResultEmoji: { fontSize: 24 },
  catResultName: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, lineHeight: 18 },
  catResultBand: { fontSize: 12, fontFamily: "Inter_500Medium", marginTop: 2 },
  catResultScore: { fontSize: 20, fontFamily: "Inter_700Bold" },
  catResultMax: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  catProgressFill: { height: 6, borderRadius: 3 },
  catBandsRow: { flexDirection: "row", marginTop: 4 },
  catBandLabel: { fontSize: 9, fontFamily: "Inter_500Medium", textAlign: "center" },

  adviceCard: { width: "100%", backgroundColor: "#fff", borderRadius: 16, padding: 18, marginBottom: 20, borderLeftWidth: 4, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  adviceTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },
  adviceRow: { flexDirection: "row", alignItems: "flex-start", marginBottom: 8, gap: 10 },
  adviceDot: { width: 6, height: 6, borderRadius: 3, marginTop: 7, flexShrink: 0 },
  adviceText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 20, flex: 1 },

  emailBtn: { width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#1565C0", borderRadius: 14, paddingVertical: 15, marginBottom: 12 },
  emailBtnSent: { backgroundColor: Colors.success },
  emailBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  doneBtn: { paddingVertical: 12 },
  doneBtnText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
});
