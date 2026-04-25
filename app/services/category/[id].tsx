import React from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Platform } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";

type Subcategory = {
  id: number;
  categoryId: number;
  name: string;
  description: string | null;
  fee: number;
  durationMins: number;
  isActive: boolean;
};

type Category = {
  id: number;
  name: string;
  description: string | null;
  icon: string | null;
};

export default function CategoryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data, isLoading, isError } = useQuery<{ category: Category; subcategories: Subcategory[] }>({
    queryKey: ["/api/service-categories", id],
    queryFn: async () => {
      const url = new URL(`/api/service-categories/${id}`, getApiUrl());
      const res = await fetch(url.toString());
      if (!res.ok) throw new Error("Category not found");
      return res.json();
    },
    enabled: !!id,
  });

  const subcategories = (data?.subcategories ?? []).filter(s => s.isActive);

  return (
    <View style={[styles.container, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
      <Stack.Screen
        options={{
          title: data?.category?.name || "Category",
          headerBackTitle: "Services",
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
          <Ionicons name="alert-circle-outline" size={42} color={Colors.error} />
          <Text style={styles.errorText}>Category not found</Text>
        </View>
      )}

      {data && (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 24) }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.heroCard}>
            <View style={styles.heroIcon}>
              <Ionicons name={(data.category.icon as any) || "apps-outline"} size={32} color={Colors.primary} />
            </View>
            <Text style={styles.heroTitle}>{data.category.name}</Text>
            {data.category.description ? (
              <Text style={styles.heroDesc}>{data.category.description}</Text>
            ) : null}
          </View>

          <Text style={styles.sectionLabel}>Choose a service</Text>

          {subcategories.length === 0 ? (
            <View style={styles.centered}>
              <Text style={styles.emptyText}>No services available in this category yet.</Text>
            </View>
          ) : (
            subcategories.map(sub => (
              <TouchableOpacity
                key={sub.id}
                style={styles.subCard}
                activeOpacity={0.85}
                onPress={() => router.push({ pathname: "/services/subcategory/[id]", params: { id: String(sub.id) } } as any)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.subName}>{sub.name}</Text>
                  {sub.description ? (
                    <Text style={styles.subDesc} numberOfLines={2}>{sub.description}</Text>
                  ) : null}
                  <View style={styles.subMetaRow}>
                    <View style={styles.metaChip}>
                      <Ionicons name="time-outline" size={11} color={Colors.textSecondary} />
                      <Text style={styles.metaText}>{sub.durationMins} min</Text>
                    </View>
                  </View>
                </View>
                <View style={styles.feeBox}>
                  <Text style={styles.feeAmount}>₹{sub.fee}</Text>
                  <Text style={styles.feeLabel}>per session</Text>
                </View>
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  content: { padding: 20 },
  centered: { alignItems: "center", justifyContent: "center", paddingVertical: 60, gap: 12 },
  errorText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.error },
  emptyText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  heroCard: {
    backgroundColor: "#fff", borderRadius: 20, padding: 22, alignItems: "center", marginBottom: 18,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
  },
  heroIcon: { width: 72, height: 72, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  heroTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center" },
  heroDesc: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 20 },
  sectionLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 },
  subCard: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 10,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  subName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  subDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4, lineHeight: 16 },
  subMetaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 },
  metaChip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#F5F0ED", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  metaText: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  feeBox: { alignItems: "flex-end", minWidth: 80 },
  feeAmount: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.primary },
  feeLabel: { fontSize: 10, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
});
