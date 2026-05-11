import React, { useState, useMemo } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  TextInput, ActivityIndicator, Platform,
} from "react-native";
import { Stack, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";
import { mergeSignals, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";

type Subcategory = {
  id: number;
  fee: number;
  isActive: boolean;
};

type Category = {
  id: number;
  name: string;
  description: string | null;
  icon: string | null;
  isActive: boolean;
  subcategories: Subcategory[];
};

export default function ServicesCategoryListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");

  const { data, isLoading, isError } = useQuery<Category[]>({
    queryKey: ["/api/service-categories"],
    queryFn: async ({ signal }) => {
      const url = new URL("/api/service-categories", getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const categories = useMemo(() => {
    const list = (data ?? []).filter(c => c.isActive);
    if (!search.trim()) return list;
    const q = search.toLowerCase();
    return list.filter(c =>
      c.name.toLowerCase().includes(q) ||
      (c.description ?? "").toLowerCase().includes(q)
    );
  }, [data, search]);

  return (
    <View style={[styles.root, { paddingTop: Platform.OS === "web" ? Math.max(insets.top, 16) : insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* ---- Custom Header ---- */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.canGoBack() ? router.back() : router.replace("/" as any)}
          style={styles.headerBack}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Services</Text>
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

      {/* ---- Intro ---- */}
      <View style={styles.intro}>
        <Text style={styles.introTitle}>Browse Services</Text>
        <Text style={styles.introSub}>Pick a category, choose a service, and we'll assign the right expert.</Text>
      </View>

      {/* ---- Search ---- */}
      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={17} color={Colors.textLight} style={styles.searchIcon} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search categories..."
          placeholderTextColor={Colors.textLight}
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>

      {/* ---- List ---- */}
      {isLoading ? (
        <View style={styles.centered}><ActivityIndicator color={Colors.primary} size="large" /></View>
      ) : isError ? (
        <View style={styles.centered}>
          <Ionicons name="alert-circle-outline" size={42} color={Colors.error} />
          <Text style={styles.errorText}>Could not load services. Please try again.</Text>
        </View>
      ) : (
        <FlatList
          data={categories}
          keyExtractor={item => `cat-${item.id}`}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 24) },
          ]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Ionicons name="search-outline" size={38} color={Colors.textLight} />
              <Text style={styles.emptyText}>No categories found</Text>
            </View>
          }
          renderItem={({ item }) => {
            const activeSubs = (item.subcategories ?? []).filter(s => s.isActive);
            const startingFee = activeSubs.length > 0 ? Math.min(...activeSubs.map(s => s.fee)) : 0;
            return (
              <TouchableOpacity
                style={styles.catCard}
                activeOpacity={0.85}
                onPress={() => router.push({ pathname: "/services/category/[id]", params: { id: String(item.id) } } as any)}
              >
                <View style={styles.catIcon}>
                  <Ionicons name={(item.icon as any) || "apps-outline"} size={26} color={Colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.catName} numberOfLines={1}>{item.name}</Text>
                  {item.description ? (
                    <Text style={styles.catDesc} numberOfLines={2}>{item.description}</Text>
                  ) : null}
                  <View style={styles.catMetaRow}>
                    <Text style={styles.catMeta}>
                      {activeSubs.length} {activeSubs.length === 1 ? "service" : "services"}
                    </Text>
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
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#F5F0EB" },

  header: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: "#F5F0EB",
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

  intro: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 14 },
  introTitle: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  introSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4, lineHeight: 18 },

  searchWrap: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: "#fff", borderRadius: 14,
    marginHorizontal: 16, marginBottom: 16,
    paddingHorizontal: 12, paddingVertical: 11,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 4, elevation: 2,
  },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary },

  listContent: { paddingHorizontal: 16, paddingTop: 2 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 60, gap: 12 },
  emptyText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  errorText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.error, textAlign: "center" },

  catCard: {
    flexDirection: "row", alignItems: "center", gap: 14,
    backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 5, elevation: 2,
  },
  catIcon: {
    width: 52, height: 52, borderRadius: 16,
    backgroundColor: "#FFF0E6",
    alignItems: "center", justifyContent: "center",
  },
  catName: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  catDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 3, lineHeight: 17 },
  catMetaRow: { flexDirection: "row", alignItems: "center", marginTop: 7, gap: 8 },
  catMeta: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  dot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: Colors.textLight },
});
