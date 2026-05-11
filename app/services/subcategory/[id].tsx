import React, { ComponentProps } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Platform } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";
import { mergeSignals, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";

type Subcategory = {
  id: number;
  categoryId: number;
  name: string;
  description: string | null;
  fee: number;
  durationMins: number;
  consultationMode: string | null;
  isActive: boolean;
};

type Category = {
  id: number;
  name: string;
  icon: string | null;
};

export default function SubcategoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data, isLoading, isError, refetch } = useQuery<{ subcategory: Subcategory; category: Category }>({
    queryKey: ["/api/service-subcategories", id],
    queryFn: async ({ signal }) => {
      const url = new URL(`/api/service-subcategories/${id}`, getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Subcategory not found");
      return res.json();
    },
    enabled: !!id,
  });

  const sub = data?.subcategory;
  const cat = data?.category;

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: "Service",
          headerBackTitle: "Back",
          headerLeft: () => (
            <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace("/services")} style={{ paddingRight: 8 }}>
              <Ionicons name="chevron-back" size={26} color={Colors.primary} />
            </TouchableOpacity>
          ),
        }}
      />

      {isLoading && (
        <View style={styles.centered}><ActivityIndicator color={Colors.primary} size="large" /></View>
      )}

      {isError && (
        <View style={styles.centered}>
          <Ionicons name="cloud-offline-outline" size={42} color={Colors.textLight} />
          <Text style={styles.errorText}>Couldn't load this service</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => refetch()} activeOpacity={0.8}>
            <Ionicons name="refresh-outline" size={14} color={Colors.primary} />
            <Text style={styles.retryBtnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      )}

      {sub && cat && (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.heroCard}>
            <View style={styles.heroIcon}>
              <Ionicons name={(cat.icon as any) || "medkit-outline"} size={32} color={Colors.primary} />
            </View>
            <View style={styles.catChip}>
              <Text style={styles.catChipText}>{cat.name}</Text>
            </View>
            <Text style={styles.subName}>{sub.name}</Text>
            {sub.description ? (
              <Text style={styles.description}>{sub.description}</Text>
            ) : null}
          </View>

          <View style={styles.detailsCard}>
            <Text style={styles.sectionLabel}>Service Details</Text>
            <DetailRow icon="time-outline" label="Duration" value={`${sub.durationMins} minutes`} />
            <DetailRow icon="videocam-outline" label="Mode" value={sub.consultationMode || "Online"} />
            <DetailRow icon="cash-outline" label="Fee" value={`₹${sub.fee}`} />
          </View>

          <View style={styles.assignNote}>
            <Ionicons name="information-circle" size={18} color="#0369A1" />
            <Text style={styles.assignNoteText}>
              Our team will assign the right expert for you after you book.
            </Text>
          </View>

          <TouchableOpacity
            style={styles.bookBtn}
            onPress={() => router.push({ pathname: "/appointments/book", params: { subcategoryId: String(sub.id) } } as any)}
            activeOpacity={0.85}
          >
            <Ionicons name="calendar-outline" size={18} color="#fff" />
            <Text style={styles.bookBtnText}>Book This Service</Text>
          </TouchableOpacity>

          <View style={{ height: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 20) }} />
        </ScrollView>
      )}
    </View>
  );
}

function DetailRow({ icon, label, value }: { icon: ComponentProps<typeof Ionicons>["name"]; label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Ionicons name={icon} size={18} color={Colors.primary} style={styles.detailIcon} />
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  errorText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  retryBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  retryBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  content: { padding: 20 },
  heroCard: {
    backgroundColor: "#fff", borderRadius: 20, padding: 24, alignItems: "center", marginBottom: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10, elevation: 3,
  },
  heroIcon: { width: 72, height: 72, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  catChip: { backgroundColor: "#FFF0E6", paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, marginBottom: 10 },
  catChipText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  subName: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 8 },
  description: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22 },
  detailsCard: {
    backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 16,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2,
  },
  sectionLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 12 },
  detailRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  detailIcon: { marginRight: 10 },
  detailLabel: { flex: 1, fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  detailValue: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  assignNote: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#E0F2FE", borderRadius: 14, padding: 14, marginBottom: 16 },
  assignNoteText: { flex: 1, fontSize: 13, fontFamily: "Inter_500Medium", color: "#0369A1", lineHeight: 18 },
  bookBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 16, paddingVertical: 16, marginTop: 4 },
  bookBtnText: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
});
