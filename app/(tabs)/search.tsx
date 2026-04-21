import React, { useState, useCallback } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  FlatList, Image, ScrollView, Platform, ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

const EXPERT_TYPES = ["All", "Psychiatrist", "Psychologist", "Therapist", "Counselor", "Life Coach", "Neurologist"];
const MODES = ["Any Mode", "In Clinic", "At Home", "Video Call", "Audio Call", "Chat"];
const FEE_RANGES = [
  { label: "Any Fee", min: undefined, max: undefined },
  { label: "Under ₹500", min: undefined, max: 500 },
  { label: "₹500–₹1000", min: 500, max: 1000 },
  { label: "₹1000–₹2000", min: 1000, max: 2000 },
  { label: "₹2000+", min: 2000, max: undefined },
];
const EXP_OPTIONS = [
  { label: "Any Exp.", value: undefined },
  { label: "2+ yrs", value: 2 },
  { label: "5+ yrs", value: 5 },
  { label: "10+ yrs", value: 10 },
];

function buildSearchUrl(q: string, filters: FilterState): string {
  const base = new URL("/api/search", getApiUrl());
  if (q.trim()) base.searchParams.set("q", q.trim());
  if (filters.expertType && filters.expertType !== "All") base.searchParams.set("expertType", filters.expertType);
  if (filters.mode && filters.mode !== "Any Mode") base.searchParams.set("mode", filters.mode);
  if (filters.feeMin !== undefined) base.searchParams.set("feeMin", String(filters.feeMin));
  if (filters.feeMax !== undefined) base.searchParams.set("feeMax", String(filters.feeMax));
  if (filters.rating !== undefined) base.searchParams.set("rating", String(filters.rating));
  if (filters.experience !== undefined) base.searchParams.set("experience", String(filters.experience));
  if (filters.city.trim()) base.searchParams.set("city", filters.city.trim());
  if (filters.language.trim()) base.searchParams.set("language", filters.language.trim());
  return base.toString();
}

type FilterState = {
  expertType: string;
  mode: string;
  feeMin?: number;
  feeMax?: number;
  rating?: number;
  experience?: number;
  city: string;
  language: string;
};

const DEFAULT_FILTERS: FilterState = {
  expertType: "All",
  mode: "Any Mode",
  feeMin: undefined,
  feeMax: undefined,
  rating: undefined,
  experience: undefined,
  city: "",
  language: "",
};

export default function SearchScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [searchText, setSearchText] = useState("");
  const [committed, setCommitted] = useState("");
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [activeFilters, setActiveFilters] = useState<FilterState>(DEFAULT_FILTERS);

  const hasQuery = committed.trim() !== "" || Object.entries(activeFilters).some(([k, v]) => {
    if (k === "expertType") return v !== "All";
    if (k === "mode") return v !== "Any Mode";
    if (k === "city" || k === "language") return v !== "";
    return v !== undefined;
  });

  const searchUrl = hasQuery ? buildSearchUrl(committed, activeFilters) : null;

  const { data, isLoading, isFetching } = useQuery<{ experts: any[] }>({
    queryKey: ["search", searchUrl],
    queryFn: async () => {
      if (!searchUrl) return { experts: [] };
      const res = await fetch(searchUrl);
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
    enabled: !!searchUrl,
  });

  const experts = data?.experts ?? [];

  const applyFilters = useCallback(() => {
    setActiveFilters({ ...filters });
    setShowFilters(false);
  }, [filters]);

  const resetFilters = useCallback(() => {
    setFilters({ ...DEFAULT_FILTERS });
    setActiveFilters({ ...DEFAULT_FILTERS });
  }, []);

  const activeFilterCount = [
    activeFilters.expertType !== "All",
    activeFilters.mode !== "Any Mode",
    activeFilters.city !== "",
    activeFilters.language !== "",
    activeFilters.feeMin !== undefined || activeFilters.feeMax !== undefined,
    activeFilters.rating !== undefined,
    activeFilters.experience !== undefined,
  ].filter(Boolean).length;

  const webTop = Platform.OS === "web" ? 67 : 0;

  return (
    <View style={styles.container}>
      <View style={[styles.headerWrap, { paddingTop: (Platform.OS === "web" ? webTop : insets.top) + 12 }]}>
        <Text style={styles.heading}>Find Experts</Text>
        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={18} color={Colors.textLight} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search by name, specialty, city..."
              placeholderTextColor={Colors.textLight}
              value={searchText}
              onChangeText={setSearchText}
              onSubmitEditing={() => setCommitted(searchText)}
              returnKeyType="search"
            />
            {searchText.length > 0 && (
              <TouchableOpacity onPress={() => { setSearchText(""); setCommitted(""); }}>
                <Ionicons name="close-circle" size={18} color={Colors.textLight} />
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity
            style={[styles.filterBtn, activeFilterCount > 0 && styles.filterBtnActive]}
            onPress={() => setShowFilters(!showFilters)}
          >
            <Ionicons name="options-outline" size={20} color={activeFilterCount > 0 ? "#fff" : Colors.primary} />
            {activeFilterCount > 0 && (
              <View style={styles.filterBadge}>
                <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {showFilters && (
        <ScrollView style={styles.filterPanel} showsVerticalScrollIndicator={false}>
          <View style={styles.filterPanelInner}>
            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Expert Type</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {EXPERT_TYPES.map(t => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.chip, filters.expertType === t && styles.chipActive]}
                    onPress={() => setFilters(f => ({ ...f, expertType: t }))}
                  >
                    <Text style={[styles.chipText, filters.expertType === t && styles.chipTextActive]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Consultation Mode</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {MODES.map(m => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.chip, filters.mode === m && styles.chipActive]}
                    onPress={() => setFilters(f => ({ ...f, mode: m }))}
                  >
                    <Text style={[styles.chipText, filters.mode === m && styles.chipTextActive]}>{m}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Fee Range</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {FEE_RANGES.map((fr, i) => {
                  const isActive = filters.feeMin === fr.min && filters.feeMax === fr.max;
                  return (
                    <TouchableOpacity
                      key={i}
                      style={[styles.chip, isActive && styles.chipActive]}
                      onPress={() => setFilters(f => ({ ...f, feeMin: fr.min, feeMax: fr.max }))}
                    >
                      <Text style={[styles.chipText, isActive && styles.chipTextActive]}>{fr.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Minimum Rating</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {[undefined, 3, 3.5, 4, 4.5].map((r, i) => {
                  const label = r === undefined ? "Any" : `${r}+ ★`;
                  return (
                    <TouchableOpacity
                      key={i}
                      style={[styles.chip, filters.rating === r && styles.chipActive]}
                      onPress={() => setFilters(f => ({ ...f, rating: r }))}
                    >
                      <Text style={[styles.chipText, filters.rating === r && styles.chipTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Experience</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {EXP_OPTIONS.map((e, i) => (
                  <TouchableOpacity
                    key={i}
                    style={[styles.chip, filters.experience === e.value && styles.chipActive]}
                    onPress={() => setFilters(f => ({ ...f, experience: e.value }))}
                  >
                    <Text style={[styles.chipText, filters.experience === e.value && styles.chipTextActive]}>{e.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <View style={styles.filterRow2}>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>City</Text>
                <TextInput
                  style={styles.filterInput}
                  placeholder="e.g. Mumbai"
                  placeholderTextColor={Colors.textLight}
                  value={filters.city}
                  onChangeText={v => setFilters(f => ({ ...f, city: v }))}
                />
              </View>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>Language</Text>
                <TextInput
                  style={styles.filterInput}
                  placeholder="e.g. Hindi"
                  placeholderTextColor={Colors.textLight}
                  value={filters.language}
                  onChangeText={v => setFilters(f => ({ ...f, language: v }))}
                />
              </View>
            </View>

            <View style={styles.filterActions}>
              <TouchableOpacity style={styles.resetBtn} onPress={resetFilters}>
                <Text style={styles.resetBtnText}>Reset</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.applyBtn} onPress={applyFilters}>
                <Text style={styles.applyBtnText}>Apply Filters</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      )}

      {!showFilters && (
        <>
          {(isLoading || isFetching) && hasQuery && (
            <View style={styles.loadingWrap}>
              <ActivityIndicator color={Colors.primary} />
            </View>
          )}

          {!hasQuery && (
            <View style={styles.emptyState}>
              <Ionicons name="search-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>Find the right expert</Text>
              <Text style={styles.emptySubtitle}>Search by name, specialty, city, or use filters to narrow down your options</Text>
            </View>
          )}

          {hasQuery && !isLoading && experts.length === 0 && (
            <View style={styles.emptyState}>
              <Ionicons name="people-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No results found</Text>
              <Text style={styles.emptySubtitle}>Try a different search term or adjust your filters</Text>
            </View>
          )}

          {experts.length > 0 && (
            <FlatList
              data={experts}
              keyExtractor={(item: any) => `expert-${item.id}`}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
              ListHeaderComponent={
                <Text style={styles.resultsLabel}>
                  {experts.length} expert{experts.length !== 1 ? "s" : ""} found
                </Text>
              }
              renderItem={({ item }: { item: any }) => {
                const rating = parseFloat(item.rating) || 0;
                const modes = Array.isArray(item.consultationModes) ? item.consultationModes : [];
                const specialties = Array.isArray(item.specialties) ? item.specialties : [];
                return (
                  <TouchableOpacity
                    style={styles.expertCard}
                    onPress={() => router.push(`/doctors/${item.id}`)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.expertTop}>
                      {item.photoUrl ? (
                        <Image source={{ uri: resolveUrl(item.photoUrl) ?? "" }} style={styles.photo} />
                      ) : (
                        <View style={[styles.photo, styles.photoPlaceholder]}>
                          <Ionicons name="person" size={26} color={Colors.textLight} />
                        </View>
                      )}
                      <View style={styles.expertInfo}>
                        <Text style={styles.expertName}>{item.name}</Text>
                        <Text style={styles.expertType}>{item.expertType}</Text>
                        {item.city && (
                          <View style={styles.locationRow}>
                            <Ionicons name="location-outline" size={12} color={Colors.textSecondary} />
                            <Text style={styles.locationText}>{item.area ? `${item.area}, ` : ""}{item.city}</Text>
                          </View>
                        )}
                      </View>
                      <View style={styles.expertRight}>
                        {rating > 0 && (
                          <View style={styles.ratingBadge}>
                            <Ionicons name="star" size={11} color="#F59E0B" />
                            <Text style={styles.ratingText}>{rating.toFixed(1)}</Text>
                          </View>
                        )}
                        <Text style={styles.feeText}>₹{item.consultationFee || 0}</Text>
                        <Text style={styles.feeLabel}>per session</Text>
                      </View>
                    </View>
                    <View style={styles.expertMeta}>
                      <Text style={styles.metaItem}>{item.experienceYears || 0} yrs exp</Text>
                      {modes.slice(0, 2).map((m: string, i: number) => (
                        <View key={i} style={styles.modeChip}>
                          <Text style={styles.modeText}>{m}</Text>
                        </View>
                      ))}
                    </View>
                    {specialties.length > 0 && (
                      <View style={styles.tagsRow}>
                        {specialties.slice(0, 3).map((s: string, i: number) => (
                          <View key={i} style={styles.tag}>
                            <Text style={styles.tagText}>{s}</Text>
                          </View>
                        ))}
                        {specialties.length > 3 && (
                          <Text style={styles.moreTag}>+{specialties.length - 3}</Text>
                        )}
                      </View>
                    )}
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  headerWrap: { backgroundColor: "#fff", paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  heading: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },
  searchRow: { flexDirection: "row", gap: 10, alignItems: "center" },
  searchBox: { flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: "#F5F0ED", borderRadius: 14, paddingHorizontal: 14, height: 46, gap: 8 },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, height: 46 },
  filterBtn: { width: 46, height: 46, borderRadius: 14, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: Colors.primary + "30" },
  filterBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  filterBadge: { position: "absolute", top: -4, right: -4, width: 18, height: 18, borderRadius: 9, backgroundColor: "#E53935", alignItems: "center", justifyContent: "center" },
  filterBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  filterPanel: { backgroundColor: "#fff", maxHeight: 480, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  filterPanelInner: { padding: 16 },
  filterGroup: { marginBottom: 16 },
  filterLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: "#F5F0ED", borderWidth: 1.5, borderColor: "transparent" },
  chipActive: { backgroundColor: Colors.primary + "12", borderColor: Colors.primary },
  chipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  filterRow2: { flexDirection: "row", gap: 12, marginBottom: 12 },
  filterHalf: { flex: 1 },
  filterInput: { backgroundColor: "#F5F0ED", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.border },
  filterActions: { flexDirection: "row", gap: 12, marginTop: 4 },
  resetBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.border, alignItems: "center" },
  resetBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  applyBtn: { flex: 2, paddingVertical: 13, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center" },
  applyBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 40 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 16 },
  emptySubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 21 },
  listContent: { padding: 20, paddingBottom: 40 },
  resultsLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 14 },
  expertCard: { backgroundColor: "#fff", borderRadius: 18, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10, elevation: 3 },
  expertTop: { flexDirection: "row", alignItems: "flex-start" },
  photo: { width: 56, height: 56, borderRadius: 28, marginRight: 12 },
  photoPlaceholder: { backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  expertInfo: { flex: 1 },
  expertName: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  expertType: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 4 },
  locationText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  expertRight: { alignItems: "flex-end" },
  ratingBadge: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#FFF8E1", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, marginBottom: 4 },
  ratingText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  feeText: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  feeLabel: { fontSize: 10, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  expertMeta: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" },
  metaItem: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  modeChip: { backgroundColor: "#FFF0E6", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  modeText: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.primary },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  tag: { backgroundColor: "#F0EBFF", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  tagText: { fontSize: 11, fontFamily: "Inter_500Medium", color: "#6A1B9A" },
  moreTag: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight, paddingVertical: 4 },
});
