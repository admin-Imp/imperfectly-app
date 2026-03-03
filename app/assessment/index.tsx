import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useMutation } from "@tanstack/react-query";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";

const ASSESSMENTS = {
  phq9: {
    title: "Depression Screening (PHQ-9)",
    description: "A brief questionnaire to assess the severity of depression symptoms",
    questions: [
      "Little interest or pleasure in doing things",
      "Feeling down, depressed, or hopeless",
      "Trouble falling or staying asleep, or sleeping too much",
      "Feeling tired or having little energy",
      "Poor appetite or overeating",
      "Feeling bad about yourself",
      "Trouble concentrating on things",
      "Moving or speaking slowly, or being fidgety/restless",
      "Thoughts that you would be better off dead or hurting yourself",
    ],
    options: [
      { label: "Not at all", value: 0 },
      { label: "Several days", value: 1 },
      { label: "More than half", value: 2 },
      { label: "Nearly every day", value: 3 },
    ],
    getResult: (score: number) => {
      if (score <= 4) return { level: "Minimal", color: "#43A047" };
      if (score <= 9) return { level: "Mild", color: "#FB8C00" };
      if (score <= 14) return { level: "Moderate", color: "#E65100" };
      if (score <= 19) return { level: "Moderately Severe", color: "#C62828" };
      return { level: "Severe", color: "#B71C1C" };
    },
  },
  gad7: {
    title: "Anxiety Screening (GAD-7)",
    description: "A brief questionnaire to assess generalized anxiety disorder",
    questions: [
      "Feeling nervous, anxious, or on edge",
      "Not being able to stop or control worrying",
      "Worrying too much about different things",
      "Trouble relaxing",
      "Being so restless that it's hard to sit still",
      "Becoming easily annoyed or irritable",
      "Feeling afraid as if something awful might happen",
    ],
    options: [
      { label: "Not at all", value: 0 },
      { label: "Several days", value: 1 },
      { label: "More than half", value: 2 },
      { label: "Nearly every day", value: 3 },
    ],
    getResult: (score: number) => {
      if (score <= 4) return { level: "Minimal", color: "#43A047" };
      if (score <= 9) return { level: "Mild", color: "#FB8C00" };
      if (score <= 14) return { level: "Moderate", color: "#E65100" };
      return { level: "Severe", color: "#C62828" };
    },
  },
};

type AssessmentType = keyof typeof ASSESSMENTS;

export default function AssessmentScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [selectedType, setSelectedType] = useState<AssessmentType | null>(null);
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<{ score: number; level: string; color: string } | null>(null);
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  const submitAssessment = useMutation({
    mutationFn: async (data: { score: number; result: string }) => {
      await apiRequest("POST", "/api/assessment", {
        userId: user?.id,
        assessmentType: selectedType,
        answers: JSON.stringify(answers),
        score: data.score,
        result: data.result,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/assessment", user?.id] });
    },
  });

  const handleAnswer = (value: number) => {
    const newAnswers = [...answers, value];
    setAnswers(newAnswers);

    const assessment = ASSESSMENTS[selectedType!];
    if (currentQ < assessment.questions.length - 1) {
      setCurrentQ(currentQ + 1);
    } else {
      const score = newAnswers.reduce((a, b) => a + b, 0);
      const res = assessment.getResult(score);
      setResult({ score, ...res });
      submitAssessment.mutate({ score, result: res.level });
    }
  };

  const resetAssessment = () => {
    setSelectedType(null);
    setCurrentQ(0);
    setAnswers([]);
    setResult(null);
  };

  if (result && selectedType) {
    const assessment = ASSESSMENTS[selectedType];
    return (
      <View style={[styles.container, { paddingTop: topInset }]}>
        <View style={styles.resultContent}>
          <View style={[styles.resultCircle, { borderColor: result.color }]}>
            <Text style={[styles.resultScore, { color: result.color }]}>{result.score}</Text>
            <Text style={styles.resultMax}>/ {assessment.questions.length * 3}</Text>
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

  if (selectedType) {
    const assessment = ASSESSMENTS[selectedType];
    const progress = (currentQ + 1) / assessment.questions.length;
    return (
      <View style={[styles.container, { paddingTop: topInset }]}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={resetAssessment}>
            <Ionicons name="close" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.progressText}>{currentQ + 1} of {assessment.questions.length}</Text>
          <View style={{ width: 24 }} />
        </View>
        <View style={styles.progressBarBg}>
          <View style={[styles.progressBarFill, { width: `${progress * 100}%` }]} />
        </View>
        <View style={styles.questionContent}>
          <Text style={styles.questionLabel}>Over the last 2 weeks, how often have you been bothered by:</Text>
          <Text style={styles.questionText}>{assessment.questions[currentQ]}</Text>
          <View style={styles.optionsList}>
            {assessment.options.map((opt, i) => (
              <TouchableOpacity
                key={i}
                style={styles.optionBtn}
                onPress={() => handleAnswer(opt.value)}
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
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.screenTitle}>Self Assessment</Text>
        <View style={{ width: 24 }} />
      </View>
      <ScrollView contentContainerStyle={styles.selectContent}>
        <Text style={styles.selectSubtitle}>Choose an assessment to evaluate your mental well-being</Text>
        {(Object.keys(ASSESSMENTS) as AssessmentType[]).map(key => {
          const a = ASSESSMENTS[key];
          return (
            <TouchableOpacity
              key={key}
              style={styles.assessmentCard}
              onPress={() => setSelectedType(key)}
            >
              <Ionicons name="clipboard-outline" size={28} color={Colors.primary} />
              <View style={{ flex: 1, marginLeft: 16 }}>
                <Text style={styles.assessmentTitle}>{a.title}</Text>
                <Text style={styles.assessmentDesc}>{a.description}</Text>
                <Text style={styles.assessmentMeta}>{a.questions.length} questions · ~3 min</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={Colors.textLight} />
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 20 },
  screenTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  progressText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  progressBarBg: { height: 4, backgroundColor: Colors.border, marginHorizontal: 20 },
  progressBarFill: { height: 4, backgroundColor: Colors.primary, borderRadius: 2 },
  selectContent: { padding: 20, paddingBottom: 40 },
  selectSubtitle: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 24, lineHeight: 22 },
  assessmentCard: { flexDirection: "row", alignItems: "center", backgroundColor: Colors.card, borderRadius: 16, padding: 20, marginBottom: 12, ...Colors.cardShadow },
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
