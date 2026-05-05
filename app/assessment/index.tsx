import React, { useState, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform, ActivityIndicator, Linking } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

interface ScoringBand {
  maxScore: number;
  result: string;
  color: string;
}

interface AnswerOption {
  label: string;
  value: number;
  color?: string;
}

interface ResultDetail {
  meaning: string[];
  notes: string[];
  nextSteps: string[];
}

interface AssessmentDef {
  id: number | string;
  title: string;
  description: string;
  questions: string[];
  options: AnswerOption[];
  scoringRules: ScoringBand[];
  resultDetails?: Record<string, ResultDetail>;
  isCustom: boolean;
}

const BUILTIN_ASSESSMENTS: AssessmentDef[] = [
  {
    id: "partner-compatibility",
    title: "Spouse / Partner Deep Connection & Compatibility Assessment",
    description: "Rate how often each statement describes your relationship over the past month.",
    questions: [
      "I feel emotionally safe sharing my deepest thoughts with my partner",
      "My partner understands my feelings without needing long explanations",
      "I feel valued and emotionally supported in difficult times",
      "We express affection and care regularly",
      "I feel seen and understood by my partner",
      "We communicate openly without fear of judgment",
      "We listen to each other without interrupting",
      "We resolve disagreements respectfully",
      "We can discuss difficult topics calmly",
      "Misunderstandings are addressed quickly",
      "I trust my partner completely",
      "My partner respects my boundaries",
      "There is honesty in our relationship",
      "I feel secure about our future together",
      "We respect each other's individuality",
      "We share physical affection regularly (hugging, touching, etc.)",
      "I feel desired and appreciated by my partner",
      "Our intimate life is satisfying for both of us",
      "We make time for closeness despite busy schedules",
      "Emotional and physical intimacy feel balanced",
      "We share similar long-term goals",
      "Our core values (family, money, lifestyle) align",
      "We support each other's personal growth",
      "We work as a team in decision-making",
      "We have a shared vision of our future",
    ],
    options: [
      { label: "Never", value: 0, color: "#E53935" },
      { label: "Rarely", value: 1, color: "#E65100" },
      { label: "Sometimes", value: 2, color: "#FB8C00" },
      { label: "Often", value: 3, color: "#66BB6A" },
      { label: "Almost Always", value: 4, color: "#43A047" },
    ],
    scoringRules: [
      { maxScore: 39, result: "High Distress / Disconnected", color: "#E53935" },
      { maxScore: 59, result: "Vulnerable / At-Risk", color: "#E65100" },
      { maxScore: 79, result: "Moderately Strong", color: "#FB8C00" },
      { maxScore: 100, result: "Strong & Deeply Connected", color: "#43A047" },
    ],
    resultDetails: {
      "Strong & Deeply Connected": {
        meaning: [
          "High emotional intimacy, trust, and alignment",
          "Healthy communication and mutual respect",
        ],
        notes: [
          "You have a resilient and fulfilling partnership",
          "Minor improvements may enhance already strong bonding",
        ],
        nextSteps: [
          "Continue intentional quality time together",
          "Practice appreciation rituals (daily gratitude sharing)",
          "Periodic relationship check-ins (monthly emotional review)",
        ],
      },
      "Moderately Strong": {
        meaning: [
          "Good foundation but some gaps in communication, intimacy, or alignment",
        ],
        notes: [
          "Relationship is stable but may feel inconsistent at times",
          "Unresolved issues may build over time if not addressed",
        ],
        nextSteps: [
          "Identify lowest scoring category and make it your focus area",
          "Introduce weekly connection conversations",
          "Use structured communication tools (active listening, no-blame dialogue)",
          "Consider couple enrichment sessions or guided exercises",
        ],
      },
      "Vulnerable / At-Risk": {
        meaning: [
          "Noticeable emotional or relational disconnect",
          "Possible recurring conflicts or unmet needs",
        ],
        notes: [
          "Relationship requires conscious effort and repair",
          "Emotional needs may not be fully met",
        ],
        nextSteps: [
          "Start with rebuilding emotional safety",
          "Set clear communication rules (no criticism or defensiveness)",
          "Address unresolved conflicts systematically",
          "Begin couple counselling or structured therapy",
        ],
      },
      "High Distress / Disconnected": {
        meaning: [
          "Significant breakdown in trust, communication, or intimacy",
        ],
        notes: [
          "Emotional disconnection or dissatisfaction is likely high",
          "Risk of long-term damage if left unaddressed",
        ],
        nextSteps: [
          "Immediate intervention recommended",
          "Seek professional couple therapy",
          "Focus on rebuilding trust and emotional expression",
          "Work on conflict de-escalation techniques",
          "Evaluate relationship expectations and compatibility honestly",
        ],
      },
    },
    isCustom: false,
  },
  {
    id: "ocd-severity",
    title: "OCD Severity Self-Assessment",
    description: "Answer based on your experience over the last 7 days. Choose the option that best fits each statement.",
    questions: [
      "How much time do obsessive thoughts take up in your day?",
      "How much do these thoughts interfere with your work, relationships, or routine?",
      "How much anxiety or distress do these thoughts cause?",
      "How difficult is it for you to resist these thoughts?",
      "How much control do you have over stopping or dismissing these thoughts?",
      "How much do you avoid situations because of these thoughts?",
      "How aware are you that these thoughts may be unreasonable or excessive?",
      "How much time do you spend performing compulsive behaviors daily?",
      "How much do these behaviors interfere with your daily life?",
      "How anxious would you feel if you could not perform these behaviors?",
      "How difficult is it to resist performing compulsions?",
      "How much control do you have over stopping these behaviors?",
      "How often do you feel urges to perform compulsions?",
      "How often do you engage in mental rituals (counting, praying, reviewing)?",
      "Overall, how much has OCD affected your quality of life?",
    ],
    options: [
      { label: "Not at all", value: 0, color: "#43A047" },
      { label: "Mild", value: 1, color: "#66BB6A" },
      { label: "Moderate", value: 2, color: "#FB8C00" },
      { label: "Severe", value: 3, color: "#E65100" },
      { label: "Extreme", value: 4, color: "#B71C1C" },
    ],
    scoringRules: [
      { maxScore: 7, result: "Minimal", color: "#43A047" },
      { maxScore: 15, result: "Mild", color: "#FDD835" },
      { maxScore: 23, result: "Moderate", color: "#FB8C00" },
      { maxScore: 31, result: "Moderately Severe", color: "#E65100" },
      { maxScore: 40, result: "Severe", color: "#E53935" },
      { maxScore: 60, result: "Extreme", color: "#4A148C" },
    ],
    resultDetails: {
      "Minimal": {
        meaning: ["You're in a healthy range with minimal OCD symptoms", "Occasional intrusive thoughts within normal range"],
        notes: ["Keep a balanced routine", "Don't overthink occasional intrusive thoughts"],
        nextSteps: [
          "Practice basic mindfulness",
          "Maintain a balanced daily routine",
          "Monitor any changes in thought patterns",
        ],
      },
      "Mild": {
        meaning: ["Early signs of OCD are present but manageable", "Intrusive thoughts occur but don't dominate daily life"],
        notes: ["Symptoms are noticeable but you still have good control", "Addressing early can prevent escalation"],
        nextSteps: [
          "Start journaling your triggers",
          "Reduce reassurance-seeking behaviours",
          "Try breathing & grounding exercises",
          "Limit overthinking loops",
        ],
      },
      "Moderate": {
        meaning: ["OCD is affecting your daily life noticeably", "Compulsions or obsessions are taking meaningful time"],
        notes: ["Daily functioning is impacted", "Self-help strategies may provide relief"],
        nextSteps: [
          "Start structured self-help using CBT-based techniques",
          "Learn thought-labelling: 'this is OCD, not reality'",
          "Consider talking to a therapist",
        ],
      },
      "Moderately Severe": {
        meaning: ["Clear impact on daily functioning and relationships", "Compulsions and obsessions are frequent and distressing"],
        notes: ["Avoidance behaviours may be reinforcing symptoms", "Professional support is strongly recommended"],
        nextSteps: [
          "Strongly consider therapy — ERP is the most effective",
          "Avoid avoidance: face fears gradually with support",
          "Build exposure to feared situations gradually",
        ],
      },
      "Severe": {
        meaning: ["Daily life is significantly affected by OCD", "Significant distress and time lost to rituals"],
        notes: ["Managing alone is very difficult at this level", "Combined treatment is most effective"],
        nextSteps: [
          "Seek professional help soon",
          "Combine therapy with possible medication",
          "Follow a structured treatment plan with a specialist",
        ],
      },
      "Extreme": {
        meaning: ["High distress and major life disruption from OCD", "Obsessions and compulsions are overwhelming daily life"],
        notes: ["This level requires urgent professional attention", "Do not try to manage alone"],
        nextSteps: [
          "Seek professional help urgently",
          "Guided ERP therapy combined with medication is highly recommended",
          "Reach out to a mental health crisis line if needed",
        ],
      },
    },
    isCustom: false,
  },
];

function getResult(score: number, scoringRules: ScoringBand[]): { level: string; color: string } {
  const sorted = [...scoringRules].sort((a, b) => a.maxScore - b.maxScore);
  for (const band of sorted) {
    if (score <= band.maxScore) return { level: band.result, color: band.color };
  }
  return { level: sorted[sorted.length - 1].result, color: sorted[sorted.length - 1].color };
}

export default function AssessmentScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const [selectedAssessment, setSelectedAssessment] = useState<AssessmentDef | null>(null);
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState<(number | undefined)[]>([]);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [result, setResult] = useState<{ score: number; level: string; color: string } | null>(null);

  const { data: customAssessments, isLoading } = useQuery<any[]>({
    queryKey: ["/api/assessments"],
  });

  const { data: settings } = useQuery<{ bookingWhatsApp: string }>({
    queryKey: ["/api/settings"],
  });

  const { data: builtinData } = useQuery<{ title: string | null; questions: string[] | null; description: string | null; scoringRules: any[] | null }>({
    queryKey: ["/api/builtin-assessment"],
  });

  const { data: ocdData } = useQuery<{ title: string | null; questions: string[] | null; description: string | null; scoringRules: any[] | null }>({
    queryKey: ["/api/builtin-assessment/ocd-severity"],
  });

  const allAssessments = useMemo<AssessmentDef[]>(() => {
    const overrides: Record<string, any> = {
      "partner-compatibility": builtinData,
      "ocd-severity": ocdData,
    };
    const builtins: AssessmentDef[] = BUILTIN_ASSESSMENTS.map(a => {
      const override = overrides[String(a.id)];
      if (override) {
        return {
          ...a,
          title: override.title ?? a.title,
          description: override.description ?? a.description,
          questions: override.questions ?? a.questions,
          scoringRules: override.scoringRules ?? a.scoringRules,
        };
      }
      return a;
    });
    const customs: AssessmentDef[] = (customAssessments || []).map((a: any) => {
      const bands: ScoringBand[] = Array.isArray(a.scoringRules) ? a.scoringRules : [];
      const opts: AnswerOption[] = bands
        .slice()
        .sort((x: ScoringBand, y: ScoringBand) => x.maxScore - y.maxScore)
        .map((b: ScoringBand) => ({ label: b.result, value: b.maxScore, color: b.color }));
      return {
        id: a.id,
        title: a.name,
        description: a.description,
        questions: a.questions,
        options: opts,
        scoringRules: bands,
        isCustom: true,
      };
    });
    return [...builtins, ...customs];
  }, [customAssessments, builtinData]);

  const submitAssessment = useMutation({
    mutationFn: async (data: { score: number; result: string }) => {
      const body: any = {
        userId: user?.id,
        assessmentType: selectedAssessment?.isCustom ? selectedAssessment.title : String(selectedAssessment?.id),
        answers: JSON.stringify(answers),
        score: data.score,
        result: data.result,
      };
      if (selectedAssessment?.isCustom) {
        body.assessmentId = selectedAssessment.id;
      }
      await apiRequest("POST", "/api/assessment", body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/assessment", user?.id] });
    },
  });

  const handleSelectAnswer = (value: number) => {
    setSelectedAnswer(value);
  };

  const handleNext = () => {
    if (!selectedAssessment || selectedAnswer === null) return;
    const newAnswers = [...answers];
    newAnswers[currentQ] = selectedAnswer;
    setAnswers(newAnswers);

    if (currentQ < selectedAssessment.questions.length - 1) {
      const nextQ = currentQ + 1;
      setCurrentQ(nextQ);
      setSelectedAnswer(newAnswers[nextQ] !== undefined ? (newAnswers[nextQ] as number) : null);
    } else {
      const definedAnswers = newAnswers.map(a => a ?? 0);
      const score = definedAnswers.reduce((a, b) => a + b, 0);
      let res: { level: string; color: string };
      if (selectedAssessment.isCustom) {
        const maxOptionValue = Math.max(...selectedAssessment.options.map(o => o.value), 0);
        const maxPossible = maxOptionValue * selectedAssessment.questions.length;
        const pct = maxPossible > 0 ? score / maxPossible : 0;
        if (pct <= 0.25) res = { level: "Low", color: "#43A047" };
        else if (pct <= 0.5) res = { level: "Moderate", color: "#FB8C00" };
        else if (pct <= 0.75) res = { level: "High", color: "#E65100" };
        else res = { level: "Very High", color: "#C62828" };
      } else {
        res = getResult(score, selectedAssessment.scoringRules);
      }
      setResult({ score, ...res });
      submitAssessment.mutate({ score, result: res.level });
    }
  };

  const handlePrev = () => {
    if (currentQ === 0) return;
    const newAnswers = [...answers];
    if (selectedAnswer !== null) newAnswers[currentQ] = selectedAnswer;
    setAnswers(newAnswers);
    const prevQ = currentQ - 1;
    setCurrentQ(prevQ);
    setSelectedAnswer(newAnswers[prevQ] !== undefined ? (newAnswers[prevQ] as number) : null);
  };

  const resetAssessment = () => {
    setSelectedAssessment(null);
    setCurrentQ(0);
    setAnswers([]);
    setSelectedAnswer(null);
    setResult(null);
  };

  if (result && selectedAssessment) {
    const maxOption = Math.max(...selectedAssessment.options.map(o => o.value), 0);
    const maxScore = maxOption * selectedAssessment.questions.length;
    const detail = selectedAssessment.resultDetails?.[result.level];
    const sortedBands = [...selectedAssessment.scoringRules].sort((a, b) => a.maxScore - b.maxScore);
    const scorePct = maxScore > 0 ? Math.min(result.score / maxScore, 1) : 0;
    const userName = (user as any)?.fullName || (user as any)?.name || (user as any)?.email || "User";
    const userAge = (user as any)?.age || "N/A";
    const userPhone = (user as any)?.phone || "N/A";
    const bookingNumber = settings?.bookingWhatsApp || "918448073838";

    const openWhatsApp = () => {
      const msg =
        `Hello, I recently completed the *${selectedAssessment.title}* on Imperfectly.\n\n` +
        `*Name:* ${userName}\n` +
        `*Age:* ${userAge}\n` +
        `*Contact:* ${userPhone}\n` +
        `*Score:* ${result.score} / ${maxScore}\n` +
        `*Result:* ${result.level}\n\n` +
        `I would like to book an appointment to discuss my results. Please let me know your available slots.\n\nThank you.`;
      Linking.openURL(`https://wa.me/${bookingNumber}?text=${encodeURIComponent(msg)}`);
    };

    return (
      <View style={styles.container}>
        <TopBar title="Results" showBack onBack={resetAssessment} />
        <ScrollView contentContainerStyle={styles.resultScrollContent} showsVerticalScrollIndicator={false}>
          <View style={[styles.resultCircle, { borderColor: result.color }]}>
            <Text style={[styles.resultScore, { color: result.color }]}>{result.score}</Text>
            <Text style={styles.resultMax}>/ {maxScore}</Text>
          </View>
          <Text style={[styles.resultLevel, { color: result.color }]}>{result.level}</Text>

          {/* Severity gradient bar */}
          <View style={styles.severityBarContainer}>
            <View style={styles.severityBarTrack}>
              {sortedBands.map((band, i) => {
                const prevMax = i === 0 ? 0 : sortedBands[i - 1].maxScore;
                const rangeSize = band.maxScore - prevMax;
                const isFirst = i === 0;
                const isLast = i === sortedBands.length - 1;
                return (
                  <View
                    key={i}
                    style={[
                      { flex: rangeSize, height: 10, backgroundColor: band.color },
                      isFirst && { borderTopLeftRadius: 6, borderBottomLeftRadius: 6 },
                      isLast && { borderTopRightRadius: 6, borderBottomRightRadius: 6 },
                    ]}
                  />
                );
              })}
              {/* Indicator */}
              <View
                style={[
                  styles.severityIndicator,
                  { left: `${scorePct * 100}%` as any },
                ]}
              >
                <View style={[styles.severityThumb, { borderColor: result.color }]} />
              </View>
            </View>
            <View style={styles.severityLabelsRow}>
              {sortedBands.map((band, i) => {
                const prevMax = i === 0 ? 0 : sortedBands[i - 1].maxScore;
                const rangeSize = band.maxScore - prevMax;
                return (
                  <Text key={i} style={[styles.severityLabel, { flex: rangeSize, color: band.color }]} numberOfLines={2}>
                    {band.result}
                  </Text>
                );
              })}
            </View>
          </View>

          {detail ? (
            <View style={styles.detailCard}>
              <View style={styles.detailSection}>
                <Text style={styles.detailSectionTitle}>What This Means</Text>
                {detail.meaning.map((m, i) => (
                  <View key={i} style={styles.detailRow}>
                    <View style={[styles.detailDot, { backgroundColor: result.color }]} />
                    <Text style={styles.detailText}>{m}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.detailDivider} />

              <View style={styles.detailSection}>
                <Text style={styles.detailSectionTitle}>Notes</Text>
                {detail.notes.map((n, i) => (
                  <View key={i} style={styles.detailRow}>
                    <View style={[styles.detailDot, { backgroundColor: result.color }]} />
                    <Text style={styles.detailText}>{n}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.detailDivider} />

              <View style={styles.detailSection}>
                <Text style={styles.detailSectionTitle}>Next Steps</Text>
                {detail.nextSteps.map((s, i) => (
                  <View key={i} style={styles.detailRow}>
                    <Text style={[styles.detailStepNum, { color: result.color }]}>{i + 1}.</Text>
                    <Text style={styles.detailText}>{s}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : (
            <Text style={styles.resultNote}>
              This is a screening tool, not a diagnosis. Please consult with a healthcare professional for proper evaluation.
            </Text>
          )}

          {/* Book Appointment */}
          <View style={styles.bookCard}>
            <View style={styles.bookHeader}>
              <View style={styles.bookIconWrap}>
                <Ionicons name="logo-whatsapp" size={22} color="#25D366" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.bookTitle}>Need Professional Support?</Text>
                <Text style={styles.bookDesc}>Book an appointment with a mental health professional to discuss your results.</Text>
              </View>
            </View>
            <TouchableOpacity style={styles.bookBtn} onPress={openWhatsApp}>
              <Ionicons name="logo-whatsapp" size={18} color="#fff" style={{ marginRight: 8 }} />
              <Text style={styles.bookBtnText}>Book Appointment</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity style={[styles.primaryBtn, { borderColor: result.color, backgroundColor: result.color }]} onPress={resetAssessment}>
            <Text style={styles.primaryBtnText}>Take Another</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => router.canGoBack() ? router.back() : router.replace("/(tabs)")}>
            <Text style={styles.secondaryBtnText}>Go Back</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }

  if (selectedAssessment) {
    const progress = (currentQ + 1) / selectedAssessment.questions.length;
    const canGoNext = selectedAnswer !== null;
    const canGoPrev = currentQ > 0;
    const isLast = currentQ === selectedAssessment.questions.length - 1;

    return (
      <View style={styles.container}>
        <TopBar title="Assessment" showBack onBack={resetAssessment} />
        <View style={styles.questionTopBar}>
          <Text style={styles.progressText}>{currentQ + 1} of {selectedAssessment.questions.length}</Text>
        </View>
        <View style={styles.progressBarBg}>
          <View style={[styles.progressBarFill, { width: `${progress * 100}%` as any }]} />
        </View>
        <View style={styles.questionContent}>
          <View>
            <Text style={styles.questionLabel}>{selectedAssessment.description}</Text>
            <Text style={styles.questionText}>{selectedAssessment.questions[currentQ]}</Text>
          </View>
          <View style={styles.optionsList}>
            {selectedAssessment.options.map((opt, i) => {
              const isSelected = selectedAnswer === opt.value;
              return (
                <TouchableOpacity
                  key={i}
                  style={[
                    styles.optionBtn,
                    isSelected && { borderColor: opt.color || Colors.primary, backgroundColor: (opt.color || Colors.primary) + "10" },
                  ]}
                  onPress={() => handleSelectAnswer(opt.value)}
                  testID={`option-${i}`}
                >
                  <View style={[
                    styles.optionCircle,
                    isSelected && { backgroundColor: opt.color || Colors.primary },
                  ]}>
                    <Text style={[styles.optionValue, isSelected && { color: "#fff" }]}>{opt.value}</Text>
                  </View>
                  <Text style={[styles.optionLabel, isSelected && { color: opt.color || Colors.primary, fontFamily: "Inter_600SemiBold" }]}>
                    {opt.label}
                  </Text>
                  {isSelected && (
                    <Ionicons name="checkmark-circle" size={20} color={opt.color || Colors.primary} style={{ marginLeft: "auto" }} />
                  )}
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.navRow}>
            <TouchableOpacity
              style={[styles.navBtn, !canGoPrev && styles.navBtnDisabled]}
              onPress={handlePrev}
              disabled={!canGoPrev}
            >
              <Ionicons name="chevron-back" size={18} color={canGoPrev ? Colors.primary : Colors.textLight} />
              <Text style={[styles.navBtnText, !canGoPrev && styles.navBtnTextDisabled]}>Previous</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.navBtnPrimary, !canGoNext && styles.navBtnPrimaryDisabled]}
              onPress={handleNext}
              disabled={!canGoNext}
            >
              <Text style={styles.navBtnPrimaryText}>{isLast ? "Submit" : "Next"}</Text>
              {!isLast && <Ionicons name="chevron-forward" size={18} color="#fff" />}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <TopBar title="Self Assessment" showBack />
      <ScrollView contentContainerStyle={styles.selectContent}>
        <Text style={styles.selectSubtitle}>Choose an assessment to evaluate your mental well-being</Text>

        {/* Corporate Wellness Assessment — featured card */}
        <TouchableOpacity
          style={styles.wellnessCard}
          onPress={() => router.push("/assessment/wellness")}
          testID="assessment-corporate-wellness"
        >
          <View style={styles.wellnessBadge}>
            <Text style={styles.wellnessBadgeText}>CORPORATE</Text>
          </View>
          <View style={styles.wellnessCardBody}>
            <Text style={styles.wellnessEmoji}>🧘</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.wellnessTitle}>Employee Wellness Assessment</Text>
              <Text style={styles.wellnessDesc}>Stress, burnout, emotional intelligence & personality — all in one comprehensive report</Text>
              <Text style={styles.wellnessMeta}>45 questions · 4 categories · ~15 min</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#FF6B2C" />
          </View>
        </TouchableOpacity>

        {isLoading && (
          <ActivityIndicator size="small" color={Colors.primary} style={{ marginBottom: 16 }} />
        )}
        {allAssessments.map((a) => (
          <TouchableOpacity
            key={`${a.isCustom ? 'custom' : 'builtin'}-${a.id}`}
            style={styles.assessmentCard}
            onPress={() => {
              setSelectedAssessment(a);
              setCurrentQ(0);
              setAnswers([]);
              setSelectedAnswer(null);
              setResult(null);
            }}
            testID={`assessment-${a.id}`}
          >
            <Ionicons name="clipboard-outline" size={28} color={Colors.primary} />
            <View style={{ flex: 1, marginLeft: 16 }}>
              <Text style={styles.assessmentTitle}>{a.title}</Text>
              <Text style={styles.assessmentDesc}>{a.description}</Text>
              <Text style={styles.assessmentMeta}>{a.questions.length} questions · ~{Math.max(2, Math.ceil(a.questions.length * 0.3))} min</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={Colors.textLight} />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  questionTopBar: { alignItems: "center", paddingVertical: 8 },
  progressText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  progressBarBg: { height: 4, backgroundColor: Colors.border, marginHorizontal: 20 },
  progressBarFill: { height: 4, backgroundColor: Colors.primary, borderRadius: 2 },
  selectContent: { padding: 20, paddingBottom: 40 },
  selectSubtitle: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 24, lineHeight: 22 },
  assessmentCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 16, padding: 20, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  assessmentTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  assessmentDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4, lineHeight: 18 },
  assessmentMeta: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 8 },
  questionContent: { flex: 1, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, justifyContent: "space-between" },
  questionLabel: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 17, marginBottom: 6 },
  questionText: { fontSize: 17, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, lineHeight: 24 },
  optionsList: { gap: 8 },
  optionBtn: { flexDirection: "row", alignItems: "center", backgroundColor: Colors.card, borderRadius: 12, padding: 12, borderWidth: 2, borderColor: Colors.border },
  optionCircle: { width: 28, height: 28, borderRadius: 14, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginRight: 12 },
  optionValue: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  optionLabel: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, flex: 1 },
  navRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  navBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12, borderWidth: 2, borderColor: Colors.primary, backgroundColor: "#fff" },
  navBtnDisabled: { borderColor: Colors.border },
  navBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  navBtnTextDisabled: { color: Colors.textLight },
  navBtnPrimary: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12, backgroundColor: Colors.primary },
  navBtnPrimaryDisabled: { backgroundColor: Colors.border },
  navBtnPrimaryText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  resultScrollContent: { padding: 24, paddingBottom: 40, alignItems: "center" },
  resultCircle: { width: 140, height: 140, borderRadius: 70, borderWidth: 6, alignItems: "center", justifyContent: "center", marginBottom: 20, marginTop: 8 },
  resultScore: { fontSize: 40, fontFamily: "Inter_700Bold" },
  resultMax: { fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  resultLevel: { fontSize: 22, fontFamily: "Inter_700Bold", marginBottom: 20, textAlign: "center" },
  resultNote: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 20, marginBottom: 28, maxWidth: 300 },
  detailCard: { width: "100%", backgroundColor: "#fff", borderRadius: 20, padding: 20, marginBottom: 24, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  detailSection: { paddingVertical: 4 },
  detailSectionTitle: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 10 },
  detailRow: { flexDirection: "row", alignItems: "flex-start", marginBottom: 8 },
  detailDot: { width: 6, height: 6, borderRadius: 3, marginTop: 7, marginRight: 10, flexShrink: 0 },
  detailStepNum: { fontSize: 14, fontFamily: "Inter_700Bold", marginRight: 8, minWidth: 18, marginTop: 1 },
  detailText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 20, flex: 1 },
  detailDivider: { height: 1, backgroundColor: Colors.border, marginVertical: 14 },
  primaryBtn: { borderRadius: 14, paddingVertical: 16, paddingHorizontal: 40, marginBottom: 12, alignItems: "center", width: "100%" },
  primaryBtnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  secondaryBtn: { paddingVertical: 12 },
  secondaryBtnText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  severityBarContainer: { width: "100%", marginBottom: 24 },
  severityBarTrack: { flexDirection: "row", height: 10, borderRadius: 6, overflow: "visible", position: "relative", marginBottom: 10 },
  severityIndicator: { position: "absolute", top: -6, transform: [{ translateX: -11 }], alignItems: "center" },
  severityThumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: "#fff", borderWidth: 3, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.2, shadowRadius: 4, elevation: 4 },
  severityLabelsRow: { flexDirection: "row" },
  severityLabel: { fontSize: 9, fontFamily: "Inter_500Medium", textAlign: "center", lineHeight: 13 },
  bookCard: { width: "100%", backgroundColor: "#fff", borderRadius: 20, padding: 18, marginBottom: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  bookHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 14 },
  bookIconWrap: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#E8FAF0", alignItems: "center", justifyContent: "center" },
  bookTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 4 },
  bookDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 18 },
  bookBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#25D366", borderRadius: 12, paddingVertical: 13, paddingHorizontal: 20 },
  bookBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  wellnessCard: { backgroundColor: "#fff", borderRadius: 16, marginBottom: 16, overflow: "hidden", shadowColor: "#000", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.1, shadowRadius: 12, elevation: 4, borderWidth: 1.5, borderColor: "#FF6B2C30" },
  wellnessBadge: { backgroundColor: "#FF6B2C", paddingVertical: 5, paddingHorizontal: 14, alignSelf: "flex-start" },
  wellnessBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff", letterSpacing: 1.2 },
  wellnessCardBody: { flexDirection: "row", alignItems: "center", padding: 16, gap: 12 },
  wellnessEmoji: { fontSize: 36 },
  wellnessTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary, lineHeight: 20 },
  wellnessDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4, lineHeight: 17 },
  wellnessMeta: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#FF6B2C", marginTop: 6 },
});
