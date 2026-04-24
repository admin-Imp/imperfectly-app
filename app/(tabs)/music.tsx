import React, { useState, ComponentProps } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  TextInput, Image, ActivityIndicator, ScrollView,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";
import { expertDisplayLabel } from "@/lib/expert";
import TopBar from "@/components/TopBar";

type IoniconsName = ComponentProps<typeof Ionicons>["name"];

const SERVICE_CATS = ["All", "Therapy", "Consultation", "Assessment", "Coaching", "Wellness"];

const CAT_ICONS: Record<string, IoniconsName> = {
  All: "grid-outline",
  Therapy: "heart-outline",
  Consultation: "chatbubble-outline",
  Assessment: "clipboard-outline",
  Coaching: "trophy-outline",
  Wellness: "leaf-outline",
};

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http") || url.startsWith("data:")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

export default function ServicesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [tab, setTab] = useState<"services" | "packages">("services");

  const searchPath = (() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (category !== "All") params.set("category", category);
    const qs = params.toString();
    return `/api/search${qs ? "?" + qs : ""}`;
  })();

  const { data, isLoading } = useQuery<{ experts: any[]; services: any[]; packages: any[] }>({
    queryKey: [searchPath],
    staleTime: 0,
  });

  const services = data?.services ?? [];
  const packages = data?.packages ?? [];

  return (
    <View style={styles.container}>
      <TopBar title="Services" />

      <View style={[styles.searchRow, { paddingTop: 12 }]}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={16} color={Colors.textLight} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search services or packages…"
            placeholderTextColor={Colors.textLight}
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery("")}>
              <Ionicons name="close-circle" size={16} color={Colors.textLight} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <View style={styles.catScrollWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.catRow}
        >
          {SERVICE_CATS.map(c => (
          <TouchableOpacity
            key={c}
            style={[styles.catChip, category === c && styles.catChipActive]}
            onPress={() => setCategory(c)}
          >
            <Ionicons
              name={CAT_ICONS[c]}
              size={13}
              color={category === c ? "#fff" : Colors.textSecondary}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.catChipText, category === c && styles.catChipTextActive]}>{c}</Text>
          </TouchableOpacity>
        ))}
        </ScrollView>
      </View>

      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === "services" && styles.tabBtnActive]}
          onPress={() => setTab("services")}
        >
          <Text style={[styles.tabBtnText, tab === "services" && styles.tabBtnTextActive]}>
            Services {services.length > 0 ? `(${services.length})` : ""}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, tab === "packages" && styles.tabBtnActive]}
          onPress={() => setTab("packages")}
        >
          <Text style={[styles.tabBtnText, tab === "packages" && styles.tabBtnTextActive]}>
            Packages {packages.length > 0 ? `(${packages.length})` : ""}
          </Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Colors.primary} />
        </View>
      ) : tab === "services" ? (
        <FlatList
          data={services}
          keyExtractor={(_, i) => `svc-${i}`}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.card}
              activeOpacity={0.8}
              onPress={() => router.push({ pathname: "/services/[id]", params: { id: item.service.id } })}
            >
              <View style={styles.cardIconWrap}>
                <Ionicons name="medical-outline" size={22} color="#0EA5E9" />
              </View>
              <View style={styles.cardBody}>
                <Text style={styles.cardName}>{item.service.name}</Text>
                <Text style={styles.cardSub} numberOfLines={1}>
                  by {expertDisplayLabel(item.doctor)}
                  {item.service.durationMins ? ` · ${item.service.durationMins} min` : ""}
                </Text>
                {item.service.category ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{item.service.category}</Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.cardRight}>
                <Text style={styles.fee}>₹{item.service.fee}</Text>
                <View style={styles.bookBtn}>
                  <Text style={styles.bookBtnText}>View</Text>
                </View>
              </View>
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="medical-outline" size={40} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No services found</Text>
              <Text style={styles.emptySub}>Try a different category or search term</Text>
            </View>
          }
        />
      ) : (
        <FlatList
          data={packages}
          keyExtractor={(_, i) => `pkg-${i}`}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => {
            const savings = item.pkg.originalFee ? item.pkg.originalFee - item.pkg.fee : 0;
            return (
              <TouchableOpacity
                style={styles.card}
                activeOpacity={0.8}
                onPress={() => router.push({ pathname: "/packages/[id]", params: { id: item.pkg.id } })}
              >
                <View style={[styles.cardIconWrap, { backgroundColor: "#F3E8FF" }]}>
                  <Ionicons name="gift-outline" size={22} color="#8B5CF6" />
                </View>
                <View style={styles.cardBody}>
                  <Text style={styles.cardName}>{item.pkg.name}</Text>
                  <Text style={styles.cardSub} numberOfLines={1}>
                    by {expertDisplayLabel(item.doctor)} · {item.pkg.sessions} sessions
                  </Text>
                  {savings > 0 && (
                    <View style={[styles.badge, { backgroundColor: "#DCFCE7" }]}>
                      <Text style={[styles.badgeText, { color: "#16A34A" }]}>Save ₹{savings}</Text>
                    </View>
                  )}
                </View>
                <View style={styles.cardRight}>
                  <Text style={styles.fee}>₹{item.pkg.fee}</Text>
                  {item.pkg.originalFee ? (
                    <Text style={styles.originalFee}>₹{item.pkg.originalFee}</Text>
                  ) : null}
                  <View style={[styles.bookBtn, { backgroundColor: "#8B5CF6" }]}>
                    <Text style={styles.bookBtnText}>View</Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="gift-outline" size={40} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No packages found</Text>
              <Text style={styles.emptySub}>Try a different search term</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  searchRow: { paddingHorizontal: 20, paddingBottom: 10 },
  searchBox: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: "#fff", borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10,
    borderWidth: 1.5, borderColor: Colors.border,
  },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  catScrollWrap: { height: 48, marginBottom: 14 },
  catRow: { paddingHorizontal: 20, gap: 8, alignItems: "center" },
  catChip: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 14, height: 36, borderRadius: 18,
    backgroundColor: "#F0EBE8", borderWidth: 1.5, borderColor: "transparent",
  },
  catChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  catChipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  catChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  tabRow: {
    flexDirection: "row", marginHorizontal: 20, marginBottom: 12,
    backgroundColor: "#fff", borderRadius: 12, padding: 4,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1,
  },
  tabBtn: { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  tabBtnActive: { backgroundColor: Colors.primary },
  tabBtnText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  tabBtnTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  list: { paddingHorizontal: 20, paddingBottom: 40 },
  card: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: "#fff", borderRadius: 16, padding: 14, marginBottom: 12,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
  },
  cardIconWrap: {
    width: 48, height: 48, borderRadius: 14,
    backgroundColor: "#E0F2FE", alignItems: "center", justifyContent: "center", marginRight: 12,
  },
  cardBody: { flex: 1 },
  cardName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 3 },
  cardSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 6 },
  badge: {
    alignSelf: "flex-start", backgroundColor: "#EFF6FF",
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8,
  },
  badgeText: { fontSize: 11, fontFamily: "Inter_500Medium", color: "#2563EB" },
  cardRight: { alignItems: "flex-end", gap: 6, marginLeft: 8 },
  fee: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  originalFee: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, textDecorationLine: "line-through" },
  bookBtn: {
    backgroundColor: Colors.primary, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 6,
  },
  bookBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", paddingTop: 60, paddingHorizontal: 40 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 16 },
  emptySub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginTop: 8 },
});
