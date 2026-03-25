import React, { useState, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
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

interface AssessmentDef {
  id: number | string;
  title: string;
  description: string;
  questions: string[];
  options: AnswerOption[];
  scoringRules: ScoringBand[];
  isCustom: boolean;
}

const BUILTIN_ASSESSMENTS: AssessmentDef[] = [
  {
    id: "adult-depression",
    title: "Adult Depression Screening Questionnaire",
    description: "Over the last 2 weeks, how often have you experienced the following?",
    questions: [
      "Little interest or pleasure in doing things",
      "Feeling down, depressed, or hopeless",
      "Trouble falling or staying asleep, or sleeping too much",
      "Feeling tired or having little energy",
      "Poor appetite or overeating",
      "Feeling bad about yourself — or that you are a failure",
      "Trouble concentrating on things, such as reading or watching television",
      "Moving or speaking so slowly that other people could have noticed",
      "Thoughts that you would be better off dead or of hurting yourself",
      "Feeling worthless or excessively guilty",
      "Difficulty making decisions",
      "Loss of interest in activities you used to enjoy",
      "Feeling socially withdrawn or isolated",
      "Physical symptoms such as headaches or stomach aches without clear cause",
      "Difficulty experiencing positive emotions or feeling emotionally numb",
    ],
    options: [
      { label: "Not at all", value: 0, color: "#43A047" },
      { label: "Several days", value: 1, color: "#FB8C00" },
      { label: "More than half", value: 2, color: "#E65100" },
      { label: "Nearly every day", value: 3, color: "#C62828" },
    ],
    scoringRules: [
      { maxScore: 9, result: "Minimal", color: "#43A047" },
      { maxScore: 18, result: "Mild", color: "#FB8C00" },
      { maxScore: 27, result: "Moderate", color: "#E65100" },
      { maxScore: 36, result: "Moderately Severe", color: "#C62828" },
      { maxScore: 100, result: "Severe", color: "#B71C1C" },
    ],
    isCustom: false,
  },
  {
    id: "stress-screening",
    title: "Stress Screening Questionnaire",
    description: "Please indicate how often you experienced the following during the past 2 weeks.",
    questions: [
      "Been upset because of something that happened unexpectedly",
      "Felt that you were unable to control the important things in your life",
      "Felt nervous and stressed",
      "Felt difficulties were piling up so high that you could not overcome them",
      "Been unable to control irritations in your life",
      "Felt that things were going your way (reverse scored)",
      "Been able to control irritations in your life (reverse scored)",
      "Felt on top of things (reverse scored)",
      "Been angered because of things that were outside of your control",
      "Felt overwhelmed by your responsibilities",
      "Had difficulty relaxing or winding down",
      "Felt your energy was drained by day-to-day demands",
      "Had trouble sleeping due to worries or racing thoughts",
      "Felt irritable or short-tempered with others",
      "Felt that your stress was affecting your physical health",
    ],
    options: [
      { label: "Never", value: 0, color: "#43A047" },
      { label: "Rarely", value: 1, color: "#FB8C00" },
      { label: "Sometimes", value: 2, color: "#E65100" },
      { label: "Often", value: 3, color: "#C62828" },
      { label: "Almost Always", value: 4, color: "#B71C1C" },
    ],
    scoringRules: [
      { maxScore: 15, result: "Low Stress", color: "#43A047" },
      { maxScore: 30, result: "Moderate Stress", color: "#FB8C00" },
      { maxScore: 45, result: "High Stress", color: "#E65100" },
      { maxScore: 100, result: "Very High Stress", color: "#C62828" },
    ],
    isCustom: false,
  },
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
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<{ score: number; level: string; color: string } | null>(null);

  const { data: customAssessments, isLoading } = useQuery<any[]>({
    queryKey: ["/api/assessments"],
  });

  const allAssessments = useMemo<AssessmentDef[]>(() => {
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
    return [...BUILTIN_ASSESSMENTS, ...customs];
  }, [customAssessments]);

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

  const handleAnswer = (value: number) => {
    const newAnswers = [...answers, value];
    setAnswers(newAnswers);

    if (!selectedAssessment) return;
    if (currentQ < selectedAssessment.questions.length - 1) {
      setCurrentQ(currentQ + 1);
    } else {
      const score = newAnswers.reduce((a, b) => a + b, 0);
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

  const resetAssessment = () => {
    setSelectedAssessment(null);
    setCurrentQ(0);
    setAnswers([]);
    setResult(null);
  };

  if (result && selectedAssessment) {
    return (
      <View style={styles.container}>
        <TopBar title="Results" showBack onBack={resetAssessment} />
        <View style={styles.resultContent}>
          <View style={[styles.resultCircle, { borderColor: result.color }]}>
            <Text style={[styles.resultScore, { color: result.color }]}>{result.score}</Text>
            <Text style={styles.resultMax}>/ {Math.max(...selectedAssessment.options.map(o => o.value), 0) * selectedAssessment.questions.length}</Text>
          </View>
          <Text style={[styles.resultLevel, { color: result.color }]}>{result.level}</Text>
          <Text style={styles.resultNote}>
            This is a screening tool, not a diagnosis. Please consult with a healthcare professional for proper evaluation.
          </Text>
          <TouchableOpacity style={styles.primaryBtn} onPress={resetAssessment}>
            <Text style={styles.primaryBtnText}>Take Another</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => router.back()}>
            <Text style={styles.secondaryBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (selectedAssessment) {
    const progress = (currentQ + 1) / selectedAssessment.questions.length;
    return (
      <View style={styles.container}>
        <TopBar title="Assessment" showBack onBack={resetAssessment} />
        <View style={styles.questionTopBar}>
          <Text style={styles.progressText}>{currentQ + 1} of {selectedAssessment.questions.length}</Text>
        </View>
        <View style={styles.progressBarBg}>
          <View style={[styles.progressBarFill, { width: `${progress * 100}%` }]} />
        </View>
        <View style={styles.questionContent}>
          <Text style={styles.questionLabel}>Over the last 2 weeks, how often have you been bothered by:</Text>
          <Text style={styles.questionText}>{selectedAssessment.questions[currentQ]}</Text>
          <View style={styles.optionsList}>
            {selectedAssessment.options.map((opt, i) => (
              <TouchableOpacity
                key={i}
                style={styles.optionBtn}
                onPress={() => handleAnswer(opt.value)}
                testID={`option-${i}`}
              >
                <View style={styles.optionCircle}>
                  <Text style={styles.optionValue}>{opt.value}</Text>
                </View>
                <Text style={styles.optionLabel}>{opt.label}</Text>
              </TouchableOpacity>
            ))}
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
        {isLoading && (
          <ActivityIndicator size="small" color={Colors.primary} style={{ marginBottom: 16 }} />
        )}
        {allAssessments.map((a) => (
          <TouchableOpacity
            key={`${a.isCustom ? 'custom' : 'builtin'}-${a.id}`}
            style={styles.assessmentCard}
            onPress={() => setSelectedAssessment(a)}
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
  questionContent: { flex: 1, padding: 24, justifyContent: "center" },
  questionLabel: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 16, lineHeight: 20 },
  questionText: { fontSize: 22, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 32, lineHeight: 30 },
  optionsList: { gap: 12 },
  optionBtn: { flexDirection: "row", alignItems: "center", backgroundColor: Colors.card, borderRadius: 14, padding: 18, borderWidth: 2, borderColor: Colors.border, ...Colors.cardShadow },
  optionCircle: { width: 32, height: 32, borderRadius: 16, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginRight: 14 },
  optionValue: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  optionLabel: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  resultContent: { flex: 1, justifyContent: "center", alignItems: "center", padding: 32 },
  resultCircle: { width: 140, height: 140, borderRadius: 70, borderWidth: 6, alignItems: "center", justifyContent: "center", marginBottom: 24 },
  resultScore: { fontSize: 40, fontFamily: "Inter_700Bold" },
  resultMax: { fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  resultLevel: { fontSize: 24, fontFamily: "Inter_700Bold", marginBottom: 16 },
  resultNote: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 20, marginBottom: 32, maxWidth: 300 },
  primaryBtn: { backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, paddingHorizontal: 40, marginBottom: 12 },
  primaryBtnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  secondaryBtn: { paddingVertical: 12 },
  secondaryBtnText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
});
