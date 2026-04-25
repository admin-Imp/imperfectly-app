import React, { useState, useMemo } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  TextInput, ScrollView, ActivityIndicator, Platform,
} from "react-native";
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
  consultationMode: string | null;
  isActive: boolean;
  categoryName?: string;
  categoryIcon?: string | null;
};

type Category = {
  id: number;
  name: string;
  icon: string | null;
  isActive: boolean;
  subcategories: Subcategory[];
};

const CHIP_ICON_MAP: Record<string, string> = {
  Counselling: "chatbubbles-outline",
  Therapy: "heart-outline",
  Consultation: "clipboard-outline",
  Assessment: "analytics-outline",
  Coaching: "trending-up-outline",
  Support: "hand-left-outline",
};

export default function ServicesCatalogueScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const [activeChip, setActiveChip] = useState("All");
  const [tab, setTab] = useState<"services" | "packages">("services");

  const { data: catData, isLoading: catLoading } = useQuery<Category[]>({
    queryKey: ["/api/service-categories"],
    queryFn: async () => {
      const url = new URL("/api/service-categories", getApiUrl());
      const res = await fetch(url.toString());
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const { data: searchData, isLoading: searchLoading } = useQuery<any>({
    queryKey: ["/api/search"],
    queryFn: async () => {
      const url = new URL("/api/search", getApiUrl());
      const res = await fetch(url.toString());
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const categories = useMemo(() => (catData ?? []).filter(c => c.isActive), [catData]);

  const allSubcategories: Subcategory[] = useMemo(() => {
    const flat: Subcategory[] = [];
    for (const cat of categories) {
      for (const sub of cat.subcategories ?? []) {
        if (sub.isActive) flat.push({ ...sub, categoryName: cat.name, categoryIcon: cat.icon });
      }
    }
    return flat;
  }, [categories]);

  const chips = useMemo(() => ["All", ...categories.map(c => c.name)], [categories]);

  const filteredServices = useMemo(() => {
    let list = allSubcategories;
    if (activeChip !== "All") list = list.filter(s => s.categoryName === activeChip);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(s =>
        s.name.toLowerCase().includes(q) ||
        (s.categoryName ?? "").toLowerCase().includes(q) ||
        (s.description ?? "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [allSubcategories, activeChip, search]);

  const allPackages: any[] = useMemo(() => {
    const pkgs = searchData?.packages ?? [];
    if (!search.trim() && activeChip === "All") return pkgs;
    return pkgs.filter((p: any) => {
      const pkg = p.pkg ?? p;
      const q = search.toLowerCase();
      return pkg.name?.toLowerCase().includes(q) || pkg.description?.toLowerCase().includes(q);
    });
  }, [searchData, search, activeChip]);

  const isLoading = catLoading || searchLoading;

  return (
    <View style={[styles.root, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* ---- Custom Header ---- */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.canGoBack() ? router.back() : router.replace("/(tabs)/")}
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

      {/* ---- Search ---- */}
      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={17} color={Colors.textLight} style={styles.searchIcon} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search services or packages..."
          placeholderTextColor={Colors.textLight}
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>

      {/* ---- Category chips ---- */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {chips.map(chip => {
          const active = activeChip === chip;
          const iconName = chip === "All" ? "apps" : (CHIP_ICON_MAP[chip] ?? "grid-outline");
          return (
            <TouchableOpacity
              key={chip}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => setActiveChip(chip)}
              activeOpacity={0.75}
            >
              <Ionicons name={iconName as any} size={14} color={active ? "#fff" : Colors.textSecondary} />
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{chip}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* ---- Tab toggle ---- */}
      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === "services" && styles.tabBtnActive]}
          onPress={() => setTab("services")}
          activeOpacity={0.85}
        >
          <Text style={[styles.tabBtnText, tab === "services" && styles.tabBtnTextActive]}>
            Services ({allSubcategories.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, tab === "packages" && styles.tabBtnActive]}
          onPress={() => setTab("packages")}
          activeOpacity={0.85}
        >
          <Text style={[styles.tabBtnText, tab === "packages" && styles.tabBtnTextActive]}>
            Packages ({(searchData?.packages ?? []).length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* ---- List ---- */}
      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Colors.primary} size="large" />
        </View>
      ) : tab === "services" ? (
        <FlatList
          data={filteredServices}
          keyExtractor={item => `sub-${item.id}`}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 20) },
          ]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Ionicons name="search-outline" size={38} color={Colors.textLight} />
              <Text style={styles.emptyText}>No services found</Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.card}
              activeOpacity={0.85}
              onPress={() => router.push({ pathname: "/services/subcategory/[id]", params: { id: String(item.id) } } as any)}
            >
              <View style={styles.cardIcon}>
                <Ionicons name="medical" size={20} color="#0EA5E9" />
              </View>
              <View style={styles.cardBody}>
                <Text style={styles.cardName} numberOfLines={2}>{item.name}</Text>
                <Text style={styles.cardSub}>{item.categoryName} · {item.durationMins} min</Text>
                <View style={styles.cardChipRow}>
                  <View style={styles.cardChip}>
                    <Text style={styles.cardChipText}>{item.categoryName}</Text>
                  </View>
                </View>
              </View>
              <View style={styles.cardRight}>
                <Text style={styles.cardPrice}>₹{item.fee}</Text>
                <TouchableOpacity
                  style={styles.viewBtn}
                  onPress={() => router.push({ pathname: "/services/subcategory/[id]", params: { id: String(item.id) } } as any)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.viewBtnText}>View</Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          )}
        />
      ) : (
        <FlatList
          data={allPackages}
          keyExtractor={(item, i) => `pkg-${item?.pkg?.id ?? i}`}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 20) },
          ]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Ionicons name="gift-outline" size={38} color={Colors.textLight} />
              <Text style={styles.emptyText}>No packages found</Text>
            </View>
          }
          renderItem={({ item }) => {
            const pkg = item.pkg ?? item;
            return (
              <TouchableOpacity
                style={styles.card}
                activeOpacity={0.85}
                onPress={() => router.push({ pathname: "/packages/[id]", params: { id: String(pkg.id) } } as any)}
              >
                <View style={[styles.cardIcon, { backgroundColor: "#F3E8FF" }]}>
                  <Ionicons name="gift" size={20} color="#8B5CF6" />
                </View>
                <View style={styles.cardBody}>
                  <Text style={styles.cardName} numberOfLines={2}>{pkg.name}</Text>
                  <Text style={styles.cardSub}>{pkg.sessionCount} sessions · {pkg.durationMins ?? 60} min each</Text>
                  {pkg.originalFee && pkg.originalFee > pkg.fee ? (
                    <View style={styles.cardChipRow}>
                      <View style={[styles.cardChip, { backgroundColor: "#DCFCE7" }]}>
                        <Text style={[styles.cardChipText, { color: "#16A34A" }]}>
                          Save ₹{pkg.originalFee - pkg.fee}
                        </Text>
                      </View>
                    </View>
                  ) : null}
                </View>
                <View style={styles.cardRight}>
                  <Text style={styles.cardPrice}>₹{pkg.fee}</Text>
                  <TouchableOpacity
                    style={[styles.viewBtn, { backgroundColor: "#8B5CF6" }]}
                    onPress={() => router.push({ pathname: "/packages/[id]", params: { id: String(pkg.id) } } as any)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.viewBtnText}>View</Text>
                  </TouchableOpacity>
                </View>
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

  chipRow: { paddingHorizontal: 16, paddingBottom: 14, gap: 8 },
  chip: {
    flexDirection: "row", alignItems: "center", gap: 5,
    paddingVertical: 8, paddingHorizontal: 14,
    borderRadius: 20, backgroundColor: "#fff",
    borderWidth: 1.5, borderColor: "#E8E0D8",
  },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: "#fff" },

  tabRow: {
    flexDirection: "row", marginHorizontal: 16, marginBottom: 14,
    backgroundColor: "#fff", borderRadius: 12, padding: 4,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04, shadowRadius: 4, elevation: 1,
  },
  tabBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: "center" },
  tabBtnActive: { backgroundColor: Colors.primary },
  tabBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  tabBtnTextActive: { color: "#fff" },

  listContent: { paddingHorizontal: 16, paddingTop: 2 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 60, gap: 12 },
  emptyText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  card: {
    flexDirection: "row", alignItems: "flex-start",
    backgroundColor: "#fff", borderRadius: 16, padding: 14, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 5, elevation: 2,
  },
  cardIcon: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: "#DBEAFE",
    alignItems: "center", justifyContent: "center",
    marginRight: 12, flexShrink: 0,
  },
  cardBody: { flex: 1, marginRight: 10 },
  cardName: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary, lineHeight: 21 },
  cardSub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 3 },
  cardChipRow: { flexDirection: "row", marginTop: 6 },
  cardChip: { backgroundColor: "#E0F2FE", paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8 },
  cardChipText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#0284C7" },

  cardRight: { alignItems: "flex-end", justifyContent: "space-between", minHeight: 56 },
  cardPrice: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  viewBtn: {
    backgroundColor: Colors.primary, borderRadius: 8,
    paddingVertical: 6, paddingHorizontal: 14, marginTop: 6,
  },
  viewBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
