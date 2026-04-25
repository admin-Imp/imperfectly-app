import React from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Platform } from "react-native";
import { Stack, useRouter } from "expo-router";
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
  sortOrder: number;
  isActive: boolean;
  subcategories: Subcategory[];
};

export default function ServicesCatalogueScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data, isLoading, isError } = useQuery<Category[]>({
    queryKey: ["/api/service-catalogue"],
    queryFn: async () => {
      const url = new URL("/api/service-catalogue", getApiUrl());
      const res = await fetch(url.toString());
      if (!res.ok) throw new Error("Failed to load catalogue");
      return res.json();
    },
  });

  const categories = (data ?? []).filter(c => c.isActive);

  return (
    <View style={[styles.container, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
      <Stack.Screen
        options={{
          title: "Services",
          headerBackTitle: "Home",
          headerLeft: () => (
            <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace("/(tabs)/")} style={{ paddingRight: 8 }}>
              <Ionicons name="chevron-back" size={26} color={Colors.primary} />
            </TouchableOpacity>
          ),
        }}
      />

      <View style={styles.header}>
        <Text style={styles.headerTitle}>Browse Services</Text>
        <Text style={styles.headerSub}>Pick a category, choose what you need, and we will assign the right expert.</Text>
      </View>

      {isLoading && (
        <View style={styles.centered}><ActivityIndicator color={Colors.primary} size="large" /></View>
      )}

      {isError && (
        <View style={styles.centered}>
          <Ionicons name="alert-circle-outline" size={42} color={Colors.error} />
          <Text style={styles.errorText}>Could not load services. Please try again.</Text>
        </View>
      )}

      {!isLoading && !isError && (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 24) }]}
          showsVerticalScrollIndicator={false}
        >
          {categories.length === 0 ? (
            <View style={styles.centered}>
              <Ionicons name="grid-outline" size={42} color={Colors.textLight} />
              <Text style={styles.emptyText}>No services available yet</Text>
            </View>
          ) : (
            categories.map(cat => {
              const startingFee = cat.subcategories.length > 0
                ? Math.min(...cat.subcategories.map(s => s.fee))
                : 0;
              return (
                <TouchableOpacity
                  key={cat.id}
                  style={styles.catCard}
                  activeOpacity={0.85}
                  onPress={() => router.push({ pathname: "/services/category/[id]", params: { id: String(cat.id) } } as any)}
                >
                  <View style={styles.catIcon}>
                    <Ionicons name={(cat.icon as any) || "apps-outline"} size={26} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.catName}>{cat.name}</Text>
                    {cat.description ? (
                      <Text style={styles.catDesc} numberOfLines={2}>{cat.description}</Text>
                    ) : null}
                    <View style={styles.catMetaRow}>
                      <Text style={styles.catMeta}>{cat.subcategories.length} option{cat.subcategories.length === 1 ? "" : "s"}</Text>
                      {startingFee > 0 ? (
                        <>
                          <View style={styles.dot} />
                          <Text style={styles.catMeta}>From ₹{startingFee}</Text>
                        </>
                      ) : null}
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={Colors.textLight} />
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
  headerTitle: { fontSize: 26, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  headerSub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 6, lineHeight: 20 },
  content: { paddingHorizontal: 20 },
  centered: { alignItems: "center", justifyContent: "center", paddingVertical: 80, gap: 12 },
  errorText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.error },
  emptyText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  catCard: {
    flexDirection: "row", alignItems: "center", gap: 14,
    backgroundColor: "#fff", borderRadius: 18, padding: 16, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2,
  },
  catIcon: { width: 56, height: 56, borderRadius: 16, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  catName: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  catDesc: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4, lineHeight: 18 },
  catMetaRow: { flexDirection: "row", alignItems: "center", marginTop: 8, gap: 8 },
  catMeta: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  dot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: Colors.textLight },
});
