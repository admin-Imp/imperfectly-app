import React, { useState, useMemo } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  TextInput, ActivityIndicator, Platform,
} from "react-native";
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
  const [search, setSearch] = useState("");

  const { data, isLoading, isError, refetch } = useQuery<{ category: Category; subcategories: Subcategory[] }>({
    queryKey: ["/api/service-categories", id],
    queryFn: async ({ signal }) => {
      const url = new URL(`/api/service-categories/${id}`, getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Category not found");
      return res.json();
    },
    enabled: !!id,
  });

  const subcategories = useMemo(() => {
    const list = (data?.subcategories ?? []).filter(s => s.isActive);
    if (!search.trim()) return list;
    const q = search.toLowerCase();
    return list.filter(s =>
      s.name.toLowerCase().includes(q) ||
      (s.description ?? "").toLowerCase().includes(q)
    );
  }, [data, search]);

  return (
    <View style={[styles.root, { paddingTop: Platform.OS === "web" ? 20 : Math.max(insets.top - 10, 4) }]}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* ---- Header ---- */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.canGoBack() ? router.back() : router.replace("/services")}
          style={styles.headerBack}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {data?.category?.name || "Category"}
        </Text>
        <View style={styles.headerRight}>
          <TouchableOpacity style={styles.iconBtn}>
            <Ionicons name="notifications-outline" size={22} color={Colors.textPrimary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.avatarBtn}
            onPress={() => router.push("/(tabs)/profile" as any)}
          >
            <Ionicons name="person" size={16} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      {isLoading && (
        <View style={styles.centered}><ActivityIndicator color={Colors.primary} size="large" /></View>
      )}

      {isError && (
        <View style={styles.centered}>
          <Ionicons name="cloud-offline-outline" size={42} color={Colors.textLight} />
          <Text style={styles.errorText}>Couldn't load this category</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => refetch()} activeOpacity={0.8}>
            <Ionicons name="refresh-outline" size={14} color={Colors.primary} />
            <Text style={styles.retryBtnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      )}

      {data && (
        <>
          {/* Hero */}
          <View style={styles.heroCard}>
            <View style={styles.heroIcon}>
              <Ionicons name={(data.category.icon as any) || "apps-outline"} size={26} color={Colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>{data.category.name}</Text>
              {data.category.description ? (
                <Text style={styles.heroDesc} numberOfLines={2}>{data.category.description}</Text>
              ) : null}
            </View>
          </View>

          {/* Search */}
          <View style={styles.searchWrap}>
            <Ionicons name="search-outline" size={17} color={Colors.textLight} style={styles.searchIcon} />
            <TextInput
              style={styles.searchInput}
              placeholder={`Search in ${data.category.name}...`}
              placeholderTextColor={Colors.textLight}
              value={search}
              onChangeText={setSearch}
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
          </View>

          <Text style={styles.sectionLabel}>
            Choose a service · {subcategories.length} {subcategories.length === 1 ? "option" : "options"}
          </Text>

          <FlatList
            data={subcategories}
            keyExtractor={item => `sub-${item.id}`}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 24) },
            ]}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <View style={styles.centered}>
                <Ionicons name="search-outline" size={38} color={Colors.textLight} />
                <Text style={styles.emptyText}>No services available</Text>
              </View>
            }
            renderItem={({ item }) => (
              <View style={styles.subCard}>
                <View style={styles.subTop}>
                  <View style={styles.subIcon}>
                    <Ionicons name={(data.category.icon as any) || "medkit-outline"} size={20} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.subName} numberOfLines={1}>{item.name}</Text>
                    <View style={styles.metaRow}>
                      <Ionicons name="time-outline" size={11} color={Colors.textSecondary} />
                      <Text style={styles.metaText}>{item.durationMins} min session</Text>
                    </View>
                  </View>
                  <View style={styles.feeBox}>
                    <Text style={styles.feeAmount}>₹{item.fee}</Text>
                  </View>
                </View>

                {item.description ? (
                  <Text style={styles.subDesc} numberOfLines={2}>{item.description}</Text>
                ) : null}

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.detailsBtn}
                    activeOpacity={0.85}
                    onPress={() => router.push({ pathname: "/services/subcategory/[id]", params: { id: String(item.id) } } as any)}
                  >
                    <Text style={styles.detailsBtnText}>Details</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.bookBtn}
                    activeOpacity={0.85}
                    onPress={() => router.push({ pathname: "/appointments/book", params: { subcategoryId: String(item.id) } } as any)}
                  >
                    <Text style={styles.bookBtnText}>Book Now</Text>
                    <Ionicons name="arrow-forward" size={15} color="#fff" />
                  </TouchableOpacity>
                </View>
              </View>
            )}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#F5F0EB" },

  header: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12,
  },
  headerBack: { padding: 4, marginRight: 8 },
  headerTitle: { flex: 1, fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  iconBtn: { padding: 4 },
  avatarBtn: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: Colors.primary,
    alignItems: "center", justifyContent: "center",
  },

  centered: { alignItems: "center", justifyContent: "center", paddingVertical: 60, gap: 12 },
  errorText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  retryBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  retryBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  emptyText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  heroCard: {
    flexDirection: "row", alignItems: "center", gap: 14,
    backgroundColor: "#fff", borderRadius: 16, padding: 16,
    marginHorizontal: 16, marginBottom: 14,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 5, elevation: 2,
  },
  heroIcon: {
    width: 50, height: 50, borderRadius: 14,
    backgroundColor: "#FFF0E6",
    alignItems: "center", justifyContent: "center",
  },
  heroTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  heroDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 3, lineHeight: 17 },

  searchWrap: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: "#fff", borderRadius: 14,
    marginHorizontal: 16, marginBottom: 14,
    paddingHorizontal: 12, paddingVertical: 11,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 4, elevation: 2,
  },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary },

  sectionLabel: {
    fontSize: 11, fontFamily: "Inter_600SemiBold",
    color: Colors.textSecondary, textTransform: "uppercase",
    letterSpacing: 0.5, marginHorizontal: 20, marginBottom: 8,
  },

  listContent: { paddingHorizontal: 16, paddingTop: 2 },
  subCard: {
    backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 5, elevation: 2,
  },
  subTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  subIcon: {
    width: 40, height: 40, borderRadius: 12,
    backgroundColor: "#FFF0E6",
    alignItems: "center", justifyContent: "center",
  },
  subName: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 },
  metaText: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  feeBox: { alignItems: "flex-end" },
  feeAmount: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.primary },
  subDesc: {
    fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary,
    marginTop: 10, lineHeight: 17,
  },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  detailsBtn: {
    flex: 1, alignItems: "center", justifyContent: "center",
    backgroundColor: "#FFF0E6", borderRadius: 12, paddingVertical: 11,
  },
  detailsBtnText: { color: Colors.primary, fontSize: 14, fontFamily: "Inter_600SemiBold" },
  bookBtn: {
    flex: 1.4, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    backgroundColor: Colors.primary, borderRadius: 12, paddingVertical: 11,
  },
  bookBtnText: { color: "#fff", fontSize: 14, fontFamily: "Inter_600SemiBold" },
});
