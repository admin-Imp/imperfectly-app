import React from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";

const WORKSHEETS = [
  { id: 1, title: "Mood Tracker",         icon: "heart-outline",         color: "#E53935", bg: "#FFEBEE", desc: "Daily mood logging & pattern awareness" },
  { id: 2, title: "Thought Record",       icon: "document-text-outline", color: "#1E88E5", bg: "#E3F2FD", desc: "Identify & challenge cognitive distortions" },
  { id: 3, title: "Anxiety Log",          icon: "pulse-outline",         color: "#8E24AA", bg: "#F3E5F5", desc: "Track triggers, symptoms & coping strategies" },
  { id: 4, title: "Gratitude Journal",    icon: "sunny-outline",         color: "#FB8C00", bg: "#FFF3E0", desc: "Build positive thinking habits daily" },
  { id: 5, title: "Sleep Diary",          icon: "moon-outline",          color: "#3949AB", bg: "#E8EAF6", desc: "Monitor sleep patterns & quality" },
  { id: 6, title: "Behaviour Activation", icon: "walk-outline",          color: "#43A047", bg: "#E8F5E9", desc: "Schedule rewarding activities step by step" },
];

export default function ToolsScreen() {
  const insets = useSafeAreaInsets();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Page header */}
      <View style={[styles.pageHeader, { paddingTop: insets.top + 16 }]}>
        <Text style={styles.pageTitle}>Tools</Text>
      </View>

      {/* Worksheets section */}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitleRow}>
          <View style={styles.sectionIconWrap}>
            <Ionicons name="layers-outline" size={16} color={Colors.primary} />
          </View>
          <Text style={styles.sectionTitle}>Worksheets</Text>
        </View>
        <Text style={styles.sectionDesc}>
          Therapeutic worksheets to assign or use during sessions
        </Text>
      </View>

      <View style={styles.grid}>
        {WORKSHEETS.map((ws) => (
          <TouchableOpacity key={ws.id} style={styles.card} activeOpacity={0.85}>
            <View style={[styles.iconWrap, { backgroundColor: ws.bg }]}>
              <Ionicons name={ws.icon as any} size={22} color={ws.color} />
            </View>
            <Text style={styles.cardTitle}>{ws.title}</Text>
            <Text style={styles.cardDesc}>{ws.desc}</Text>
            <View style={styles.cardFooter}>
              <Text style={[styles.viewBtn, { color: ws.color }]}>View</Text>
              <Ionicons name="arrow-forward" size={13} color={ws.color} />
            </View>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F7F3F0" },
  content: { paddingHorizontal: 16 },

  pageHeader: { marginBottom: 24 },
  pageTitle: { fontSize: 26, fontFamily: "Inter_700Bold", color: Colors.textPrimary },

  sectionHeader: { marginBottom: 16 },
  sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  sectionIconWrap: {
    width: 28, height: 28, borderRadius: 8,
    backgroundColor: Colors.primary + "15",
    alignItems: "center", justifyContent: "center",
  },
  sectionTitle: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  sectionDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 19 },

  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },

  card: {
    width: "47.5%",
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
  },
  iconWrap: {
    width: 44, height: 44, borderRadius: 12,
    alignItems: "center", justifyContent: "center",
    marginBottom: 12,
  },
  cardTitle: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 4 },
  cardDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 17, marginBottom: 14 },
  cardFooter: { flexDirection: "row", alignItems: "center", gap: 3 },
  viewBtn: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
});
