import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform, ActivityIndicator, Alert } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TIME_SLOTS = [
  "8:00 AM", "8:30 AM", "9:00 AM", "9:30 AM", "10:00 AM", "10:30 AM",
  "11:00 AM", "11:30 AM", "12:00 PM", "12:30 PM", "1:00 PM", "1:30 PM",
  "2:00 PM", "2:30 PM", "3:00 PM", "3:30 PM", "4:00 PM", "4:30 PM",
  "5:00 PM", "5:30 PM", "6:00 PM", "6:30 PM", "7:00 PM", "7:30 PM",
];

export default function ExpertAvailability() {
  const { expert, updateExpert } = useAuth();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const qc = useQueryClient();

  const initial = useMemo(() => {
    const av = (expert?.availability as Record<string, string[]> | undefined) ?? {};
    const out: Record<string, Set<string>> = {};
    for (const d of DAYS) out[d] = new Set(av[d] ?? []);
    return out;
  }, [expert?.availability]);

  const [schedule, setSchedule] = useState<Record<string, Set<string>>>(initial);
  const [activeDay, setActiveDay] = useState<string>(DAYS[0]);

  useEffect(() => { setSchedule(initial); }, [initial]);

  const isDirty = useMemo(() => {
    for (const d of DAYS) {
      const a = Array.from(schedule[d] ?? []).sort();
      const b = Array.from(initial[d] ?? []).sort();
      if (a.length !== b.length) return true;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
    }
    return false;
  }, [schedule, initial]);

  const toggle = (day: string, slot: string) => {
    setSchedule(prev => {
      const next = { ...prev };
      const set = new Set(next[day]);
      if (set.has(slot)) set.delete(slot);
      else set.add(slot);
      next[day] = set;
      return next;
    });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const availability: Record<string, string[]> = {};
      for (const d of DAYS) {
        const list = Array.from(schedule[d] ?? []);
        if (list.length > 0) {
          // Sort by time order using TIME_SLOTS index
          list.sort((a, b) => TIME_SLOTS.indexOf(a) - TIME_SLOTS.indexOf(b));
          availability[d] = list;
        }
      }
      const res = await apiRequestWithTimeout("PUT", "/api/expert/availability", { availability });
      return res.json();
    },
    onSuccess: (data: any) => {
      updateExpert({ availability: data.availability });
      qc.invalidateQueries({ queryKey: ["/api/expert/me"] });
      if (Platform.OS === "web") window.alert("Schedule saved");
      else Alert.alert("Saved", "Your schedule has been updated.");
    },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Failed to save schedule");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const reset = () => setSchedule(initial);

  const dayCount = (d: string) => schedule[d]?.size ?? 0;

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Schedule</Text>
        <Text style={styles.subtitle}>Set the time slots you're available each day</Text>
      </View>

      <View style={styles.dayRowWrap}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow}>
          {DAYS.map(d => {
            const active = activeDay === d;
            const count = dayCount(d);
            return (
              <TouchableOpacity
                key={d}
                onPress={() => setActiveDay(d)}
                style={[styles.dayChip, active && styles.dayChipActive]}
                activeOpacity={0.85}
              >
                <Text style={[styles.dayChipText, active && styles.dayChipTextActive]}>
                  {d.slice(0, 3)}
                </Text>
                {count > 0 && (
                  <View style={[styles.countBadge, active && styles.countBadgeActive]}>
                    <Text style={[styles.countBadgeText, active && styles.countBadgeTextActive]}>{count}</Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Text style={styles.sectionLabel}>{activeDay} — tap to toggle slots</Text>
        <View style={styles.slotGrid}>
          {TIME_SLOTS.map(slot => {
            const selected = schedule[activeDay]?.has(slot);
            return (
              <TouchableOpacity
                key={slot}
                onPress={() => toggle(activeDay, slot)}
                style={[styles.slot, selected && styles.slotSelected]}
                activeOpacity={0.85}
              >
                <Text style={[styles.slotText, selected && styles.slotTextSelected]}>{slot}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity
            onPress={reset}
            style={styles.resetBtn}
            disabled={!isDirty}
            activeOpacity={0.85}
          >
            <Text style={[styles.resetText, !isDirty && { opacity: 0.5 }]}>Reset</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => saveMutation.mutate()}
            style={[styles.saveBtn, (!isDirty || saveMutation.isPending) && styles.saveBtnDisabled]}
            disabled={!isDirty || saveMutation.isPending}
            activeOpacity={0.85}
          >
            {saveMutation.isPending ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <Ionicons name="save-outline" size={16} color="#fff" />
                <Text style={styles.saveText}>Save Changes</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  title: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  dayRowWrap: { height: 56, marginBottom: 4 },
  dayRow: { paddingHorizontal: 20, gap: 8, alignItems: "center" },
  dayChip: { flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  dayChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dayChipText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  dayChipTextActive: { color: "#fff" },
  countBadge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  countBadgeActive: { backgroundColor: "#fff" },
  countBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  countBadgeTextActive: { color: Colors.primary },
  body: { padding: 20 },
  sectionLabel: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 12 },
  slotGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  slot: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#fff" },
  slotSelected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  slotText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  slotTextSelected: { color: "#fff" },
  actionsRow: { flexDirection: "row", gap: 12, marginTop: 24, alignItems: "center", justifyContent: "flex-end" },
  resetBtn: { paddingVertical: 12, paddingHorizontal: 18 },
  resetText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, paddingVertical: 14, paddingHorizontal: 22, borderRadius: 14 },
  saveBtnDisabled: { opacity: 0.5 },
  saveText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
