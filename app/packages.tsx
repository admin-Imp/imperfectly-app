import React, { useState } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";

const GRADIENTS: string[][] = [
  ["#FF8A4C", "#FF6B2C"],
  ["#7C3AED", "#6D28D9"],
  ["#0D7377", "#14A085"],
  ["#F59E0B", "#D97706"],
  ["#3B82F6", "#2563EB"],
  ["#EC4899", "#DB2777"],
];

function totalPrice(phases: any[]): number {
  if (!phases?.length) return 0;
  return phases.filter((p: any) => p.isActive !== false).reduce((s: number, p: any) => s + (p.price ?? 0), 0);
}

function PhaseRow({ phase, idx }: { phase: any; idx: number }) {
  const sessions: any[] = phase.sessions ?? [];
  return (
    <View style={styles.phaseRow}>
      <View style={styles.phaseDot} />
      <View style={{ flex: 1 }}>
        <Text style={styles.phaseName}>{phase.name}</Text>
        {phase.description ? <Text style={styles.phaseDesc} numberOfLines={2}>{phase.description}</Text> : null}
        {sessions.length > 0 && (
          <Text style={styles.phaseSessions}>
            {sessions.map((s: any) => `${s.sessionCount}× ${s.sessionType}`).join("  ·  ")}
          </Text>
        )}
      </View>
      {phase.price > 0 && <Text style={styles.phasePrice}>₹{phase.price}</Text>}
    </View>
  );
}

function PackageCard({ item, index }: { item: any; index: number }) {
  const [expanded, setExpanded] = useState(false);
  const phases: any[] = item.phases ?? [];
  const activePhases = phases.filter((p: any) => p.isActive !== false);
  const price = totalPrice(phases);
  const experts: any[] = item.assignedExperts ?? [];

  return (
    <View style={styles.card}>
      <LinearGradient
        colors={GRADIENTS[index % GRADIENTS.length] as any}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.cardHeader}
      >
        <View style={styles.iconCircle}>
          <Ionicons name="cube-outline" size={22} color="#fff" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>{item.name}</Text>
          {activePhases.length > 0 && (
            <Text style={styles.phaseCount}>{activePhases.length} phase{activePhases.length !== 1 ? "s" : ""}</Text>
          )}
        </View>
        {price > 0 && (
          <View style={styles.pricePill}>
            <Text style={styles.priceText}>₹{price}</Text>
          </View>
        )}
      </LinearGradient>

      <View style={styles.cardBody}>
        {item.description ? <Text style={styles.cardDesc}>{item.description}</Text> : null}

        {experts.length > 0 && (
          <View style={styles.expertsRow}>
            <Ionicons name="people-outline" size={13} color={Colors.textSecondary} />
            <Text style={styles.expertsText} numberOfLines={1}>
              {experts.map((e: any) => e.name).join(", ")}
            </Text>
          </View>
        )}

        {activePhases.length > 0 && (
          <>
            <TouchableOpacity style={styles.expandBtn} onPress={() => setExpanded(v => !v)} activeOpacity={0.7}>
              <Text style={styles.expandBtnText}>{expanded ? "Hide Phases" : "View Phases"}</Text>
              <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={Colors.primary} />
            </TouchableOpacity>
            {expanded && (
              <View style={styles.phaseList}>
                {activePhases.map((phase: any, i: number) => (
                  <PhaseRow key={phase.id} phase={phase} idx={i} />
                ))}
              </View>
            )}
          </>
        )}
      </View>
    </View>
  );
}

export default function PackagesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data: packages = [], isLoading, refetch } = useQuery<any[]>({
    queryKey: ["/api/admin-packages"],
  });

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()} activeOpacity={0.75}>
          <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Our Packages</Text>
        <View style={{ width: 40 }} />
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={Colors.primary} size="large" />
        </View>
      ) : packages.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="cube-outline" size={56} color={Colors.textLight} />
          <Text style={styles.emptyTitle}>No packages available</Text>
          <Text style={styles.emptySub}>Check back soon for bundled care plans.</Text>
        </View>
      ) : (
        <FlatList
          data={packages}
          keyExtractor={(item: any) => String(item.id)}
          renderItem={({ item, index }) => <PackageCard item={item} index={index} />}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          onRefresh={refetch}
          refreshing={isLoading}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 20, paddingBottom: 14, backgroundColor: "#FBF7F4",
    borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  headerTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  list: { padding: 16, paddingBottom: 40, gap: 14 },
  card: {
    backgroundColor: "#fff", borderRadius: 20, overflow: "hidden",
    shadowColor: "#000", shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08, shadowRadius: 10, elevation: 3,
  },
  cardHeader: {
    flexDirection: "row", alignItems: "center", gap: 12,
    paddingHorizontal: 16, paddingVertical: 16,
  },
  iconCircle: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center",
  },
  cardTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: "#fff" },
  phaseCount: { fontSize: 12, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.8)", marginTop: 2 },
  pricePill: { backgroundColor: "rgba(255,255,255,0.95)", paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14 },
  priceText: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  cardBody: { padding: 16 },
  cardDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 19, marginBottom: 10 },
  expertsRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 10 },
  expertsText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary, flex: 1 },
  expandBtn: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start" },
  expandBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  phaseList: { marginTop: 10, gap: 10 },
  phaseRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  phaseDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.primary, marginTop: 5 },
  phaseName: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  phaseDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  phaseSessions: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 3 },
  phasePrice: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 12 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  emptySub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
});
