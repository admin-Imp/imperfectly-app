import React, { ComponentProps, useEffect, useMemo } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Platform } from "react-native";
import { useLocalSearchParams, useRouter, Stack } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";
import { mergeSignals, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";

export default function ServiceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data, isLoading, isError, refetch } = useQuery<any>({
    queryKey: ["/api/services", id],
    queryFn: async ({ signal }) => {
      const url = new URL(`/api/services/${id}`, getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Service not found");
      return res.json();
    },
    enabled: !!id,
  });

  const service = data?.service;
  const doctor = data?.doctor;

  const { data: liveCategories = [] } = useQuery<any[]>({
    queryKey: ["/api/service-categories"],
    queryFn: async ({ signal }) => {
      const url = new URL("/api/service-categories", getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) return [];
      return res.json();
    },
  });

  const matchedSubId = useMemo(() => {
    if (!service?.name) return null;
    const target = String(service.name).toLowerCase().trim();
    for (const cat of liveCategories) {
      for (const sub of (cat.subcategories ?? [])) {
        if (String(sub?.name || "").toLowerCase().trim() === target) return sub.id;
      }
    }
    return null;
  }, [service?.name, liveCategories]);

  useEffect(() => {
    if (matchedSubId) {
      router.replace({ pathname: "/services/subcategory/[id]", params: { id: String(matchedSubId) } } as any);
    }
  }, [matchedSubId, router]);

  return (
    <View style={[styles.container, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
      <Stack.Screen options={{ title: "Service Details", headerBackTitle: "Search" }} />

      {isLoading && (
        <View style={styles.centered}>
          <ActivityIndicator color={Colors.primary} size="large" />
        </View>
      )}

      {isError && (
        <View style={styles.centered}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textLight} />
          <Text style={styles.errorText}>Couldn't load service details</Text>
          <Text style={styles.errorHint}>Check your connection or browse our catalogue.</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => refetch()} activeOpacity={0.85}>
            <Ionicons name="refresh-outline" size={14} color={Colors.primary} />
            <Text style={styles.retryBtnText}>Try Again</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.browseBtn, { marginTop: 10 }]}
            onPress={() => router.replace("/services")}
            activeOpacity={0.85}
          >
            <Ionicons name="grid-outline" size={18} color="#fff" />
            <Text style={styles.bookBtnText}>Browse Services</Text>
          </TouchableOpacity>
        </View>
      )}

      {service && (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.heroCard}>
            <View style={styles.heroIcon}>
              <Ionicons name="medical-outline" size={32} color="#0EA5E9" />
            </View>
            <Text style={styles.serviceName}>{service.name}</Text>
            {service.category && (
              <View style={styles.categoryChip}>
                <Text style={styles.categoryText}>{service.category}</Text>
              </View>
            )}
            {service.description && (
              <Text style={styles.description}>{service.description}</Text>
            )}
          </View>

          <View style={styles.detailsCard}>
            <Text style={styles.sectionLabel}>Service Details</Text>
            <DetailRow icon="time-outline" label="Duration" value={`${service.durationMins} minutes`} />
            <DetailRow icon="cash-outline" label="Fee" value={`₹${service.fee}`} />
            {service.consultationMode && (
              <DetailRow icon="videocam-outline" label="Mode" value={service.consultationMode} />
            )}
          </View>

          <View style={styles.assignNote}>
            <Ionicons name="information-circle" size={18} color="#0369A1" />
            <Text style={styles.assignNoteText}>
              Our team will assign the right expert for you after you book.
            </Text>
          </View>

          <TouchableOpacity
            style={styles.bookBtn}
            onPress={() => router.push({ pathname: "/appointments/book", params: { serviceId: String(service.id) } })}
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
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 32 },
  errorText: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  errorHint: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  retryBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  retryBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  browseBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 20 },
  content: { padding: 20 },
  heroCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, alignItems: "center", marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10, elevation: 3 },
  heroIcon: { width: 72, height: 72, borderRadius: 20, backgroundColor: "#E0F2FE", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  serviceName: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 8 },
  categoryChip: { backgroundColor: "#E0F2FE", paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, marginBottom: 12 },
  categoryText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#0EA5E9" },
  description: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22 },
  detailsCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2 },
  sectionLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 12 },
  detailRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  detailIcon: { marginRight: 10 },
  detailLabel: { flex: 1, fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  detailValue: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  doctorRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 },
  doctorAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" },
  doctorInfo: { flex: 1 },
  doctorName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  doctorType: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary },
  doctorCity: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  ratingBadge: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#FFF8E1", paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8, marginRight: 4 },
  ratingText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  assignNote: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#E0F2FE", borderRadius: 14, padding: 14, marginBottom: 16 },
  assignNoteText: { flex: 1, fontSize: 13, fontFamily: "Inter_500Medium", color: "#0369A1", lineHeight: 18 },
  bookBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 16, paddingVertical: 16, marginTop: 4 },
  bookBtnText: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#fff" },
});
