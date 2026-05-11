import React, { ComponentProps } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Platform } from "react-native";
import { useLocalSearchParams, useRouter, Stack } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";
import { mergeSignals, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";

export default function PackageDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data, isLoading, isError, refetch } = useQuery<any>({
    queryKey: ["/api/packages", id],
    queryFn: async ({ signal }) => {
      const url = new URL(`/api/packages/${id}`, getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Package not found");
      return res.json();
    },
    enabled: !!id,
  });

  const pkg = data?.pkg;
  const doctor = data?.doctor;
  const savings = pkg && pkg.originalFee ? pkg.originalFee - pkg.fee : 0;

  return (
    <View style={[styles.container, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
      <Stack.Screen options={{ title: "Package Details", headerBackTitle: "Search" }} />

      {isLoading && (
        <View style={styles.centered}>
          <ActivityIndicator color={Colors.primary} size="large" />
        </View>
      )}

      {isError && (
        <View style={styles.centered}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textLight} />
          <Text style={styles.errorText}>Couldn't load this package</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => refetch()} activeOpacity={0.8}>
            <Ionicons name="refresh-outline" size={14} color={Colors.primary} />
            <Text style={styles.retryBtnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      )}

      {pkg && (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.heroCard}>
            <View style={styles.heroIcon}>
              <Ionicons name="gift-outline" size={32} color="#8B5CF6" />
            </View>
            <Text style={styles.pkgName}>{pkg.name}</Text>
            {savings > 0 && (
              <View style={styles.savingsBadge}>
                <Ionicons name="pricetag-outline" size={12} color="#16A34A" />
                <Text style={styles.savingsText}>Save ₹{savings}</Text>
              </View>
            )}
            {pkg.description && (
              <Text style={styles.description}>{pkg.description}</Text>
            )}
          </View>

          <View style={styles.detailsCard}>
            <Text style={styles.sectionLabel}>Package Details</Text>
            <DetailRow icon="layers-outline" label="Sessions" value={`${pkg.sessions} sessions`} />
            <DetailRow icon="cash-outline" label="Package Fee" value={`₹${pkg.fee}`} />
            {pkg.originalFee && (
              <DetailRow icon="pricetag-outline" label="Original Fee" value={`₹${pkg.originalFee}`} />
            )}
            <DetailRow icon="calendar-outline" label="Valid For" value={`${pkg.validityDays} days`} />
            {pkg.description && (
              <DetailRow icon="information-circle-outline" label="Includes" value={pkg.description} />
            )}
          </View>

          <View style={styles.assignNote}>
            <Ionicons name="information-circle" size={18} color="#0369A1" />
            <Text style={styles.assignNoteText}>
              Our team will assign the right expert for you after you book.
            </Text>
          </View>

          <View style={styles.priceBar}>
            <View>
              <Text style={styles.priceLabel}>Package Price</Text>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                <Text style={styles.price}>₹{pkg.fee}</Text>
                {savings > 0 && <Text style={styles.originalPrice}>₹{pkg.originalFee}</Text>}
              </View>
            </View>
            <TouchableOpacity
              style={styles.bookBtn}
              onPress={() => router.push({ pathname: "/appointments/book", params: { packageId: String(pkg.id) } })}
            >
              <Ionicons name="gift-outline" size={16} color="#fff" />
              <Text style={styles.bookBtnText}>Book Package</Text>
            </TouchableOpacity>
          </View>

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
      <Text style={styles.detailValue} numberOfLines={2}>{value}</Text>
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
  heroCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, alignItems: "center", marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10, elevation: 3 },
  heroIcon: { width: 72, height: 72, borderRadius: 20, backgroundColor: "#F3E8FF", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  pkgName: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center", marginBottom: 8 },
  savingsBadge: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#DCFCE7", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, marginBottom: 12 },
  savingsText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#16A34A" },
  description: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22 },
  detailsCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2 },
  sectionLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 12 },
  detailRow: { flexDirection: "row", alignItems: "flex-start", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  detailIcon: { marginRight: 10, marginTop: 2 },
  detailLabel: { flex: 1, fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  detailValue: { flex: 1.2, fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "right" },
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
  priceBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2 },
  priceLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  price: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.primary },
  originalPrice: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight, textDecorationLine: "line-through" },
  bookBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 20 },
  bookBtnText: { fontSize: 15, fontFamily: "Inter_700Bold", color: "#fff" },
});
