import React, { useState, useCallback, useRef } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  FlatList, Image, ScrollView, Platform, ActivityIndicator, SectionList,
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
const SERVICE_CATS = ["All Categories", "Therapy", "Consultation", "Assessment", "Coaching", "Wellness"];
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

type FilterState = {
  expertType: string;
  mode: string;
  category: string;
  feeMin?: number;
  feeMax?: number;
  rating?: number;
  experience?: number;
  city: string;
  language: string;
  speciality: string;
  pinCode: string;
};

const DEFAULT_FILTERS: FilterState = {
  expertType: "All",
  mode: "Any Mode",
  category: "All Categories",
  feeMin: undefined,
  feeMax: undefined,
  rating: undefined,
  experience: undefined,
  city: "",
  language: "",
  speciality: "",
  pinCode: "",
};

function buildSearchUrl(q: string, f: FilterState): string {
  const base = new URL("/api/search", getApiUrl());
  if (q.trim()) base.searchParams.set("q", q.trim());
  if (f.expertType && f.expertType !== "All") base.searchParams.set("expertType", f.expertType);
  if (f.mode && f.mode !== "Any Mode") base.searchParams.set("mode", f.mode);
  if (f.category && f.category !== "All Categories") base.searchParams.set("category", f.category);
  if (f.feeMin !== undefined) base.searchParams.set("feeMin", String(f.feeMin));
  if (f.feeMax !== undefined) base.searchParams.set("feeMax", String(f.feeMax));
  if (f.rating !== undefined) base.searchParams.set("rating", String(f.rating));
  if (f.experience !== undefined) base.searchParams.set("experience", String(f.experience));
  if (f.city.trim()) base.searchParams.set("city", f.city.trim());
  if (f.language.trim()) base.searchParams.set("language", f.language.trim());
  if (f.speciality.trim()) base.searchParams.set("speciality", f.speciality.trim());
  if (f.pinCode.trim()) base.searchParams.set("pinCode", f.pinCode.trim());
  return base.toString();
}

function isFilterActive(f: FilterState): boolean {
  return f.expertType !== "All" || f.mode !== "Any Mode" || f.category !== "All Categories" ||
    f.city !== "" || f.language !== "" || f.speciality !== "" || f.pinCode !== "" ||
    f.feeMin !== undefined || f.feeMax !== undefined || f.rating !== undefined || f.experience !== undefined;
}

function countActiveFilters(f: FilterState): number {
  return [
    f.expertType !== "All",
    f.mode !== "Any Mode",
    f.category !== "All Categories",
    f.city !== "",
    f.language !== "",
    f.speciality !== "",
    f.pinCode !== "",
    f.feeMin !== undefined || f.feeMax !== undefined,
    f.rating !== undefined,
    f.experience !== undefined,
  ].filter(Boolean).length;
}

export default function SearchScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [searchText, setSearchText] = useState("");
  const [committed, setCommitted] = useState("");
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [activeFilters, setActiveFilters] = useState<FilterState>(DEFAULT_FILTERS);

  const hasQuery = committed.trim() !== "" || isFilterActive(activeFilters);
  const searchUrl = hasQuery ? buildSearchUrl(committed, activeFilters) : null;

  const { data, isLoading } = useQuery<{ experts: any[]; services: any[]; packages: any[] }>({
    queryKey: ["search", searchUrl],
    queryFn: async () => {
      if (!searchUrl) return { experts: [], services: [], packages: [] };
      const res = await fetch(searchUrl);
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
    enabled: !!searchUrl,
  });

  const experts = data?.experts ?? [];
  const services = data?.services ?? [];
  const packages = data?.packages ?? [];
  const totalResults = experts.length + services.length + packages.length;

  const applyFilters = useCallback(() => {
    setActiveFilters({ ...filters });
    setShowFilters(false);
  }, [filters]);

  const resetFilters = useCallback(() => {
    setFilters({ ...DEFAULT_FILTERS });
    setActiveFilters({ ...DEFAULT_FILTERS });
  }, []);

  const filterCount = countActiveFilters(activeFilters);
  const webTop = Platform.OS === "web" ? 67 : 0;

  function ExpertCard({ item }: { item: any }) {
    const rating = parseFloat(item.rating) || 0;
    const modes = Array.isArray(item.consultationModes) ? item.consultationModes : [];
    const specialties = Array.isArray(item.specialties) ? item.specialties : [];
    return (
      <TouchableOpacity style={styles.expertCard} onPress={() => router.push(`/doctors/${item.id}`)} activeOpacity={0.75}>
        <View style={styles.expertTop}>
          {item.photoUrl ? (
            <Image source={{ uri: resolveUrl(item.photoUrl) ?? "" }} style={styles.photo} />
          ) : (
            <View style={[styles.photo, styles.photoPlaceholder]}>
              <Ionicons name="person" size={22} color={Colors.textLight} />
            </View>
          )}
          <View style={styles.expertInfo}>
            <Text style={styles.expertName}>{item.name}</Text>
            <Text style={styles.expertType}>{item.expertType}</Text>
            {item.city ? (
              <View style={styles.locationRow}>
                <Ionicons name="location-outline" size={11} color={Colors.textSecondary} />
                <Text style={styles.locationText}>{item.area ? `${item.area}, ` : ""}{item.city}</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.cardRight}>
            {rating > 0 ? (
              <View style={styles.ratingBadge}>
                <Ionicons name="star" size={10} color="#F59E0B" />
                <Text style={styles.ratingText}>{rating.toFixed(1)}</Text>
              </View>
            ) : null}
            <Text style={styles.feeText}>₹{item.consultationFee || 0}</Text>
            <Text style={styles.feeLabel}>/ session</Text>
          </View>
        </View>
        <View style={styles.cardMeta}>
          <Text style={styles.metaItem}>{item.experienceYears || 0} yrs exp</Text>
          {modes.slice(0, 2).map((m: string, i: number) => (
            <View key={i} style={styles.modeChip}><Text style={styles.modeText}>{m}</Text></View>
          ))}
          {specialties.slice(0, 2).map((s: string, i: number) => (
            <View key={i} style={styles.tag}><Text style={styles.tagText}>{s}</Text></View>
          ))}
        </View>
      </TouchableOpacity>
    );
  }

  function ServiceCard({ item }: { item: any }) {
    return (
      <TouchableOpacity style={styles.serviceCard} onPress={() => router.push(`/doctors/${item.doctor.id}`)} activeOpacity={0.75}>
        <View style={styles.serviceIcon}>
          <Ionicons name="medical-outline" size={20} color={Colors.primary} />
        </View>
        <View style={styles.serviceInfo}>
          <Text style={styles.serviceName}>{item.service.name}</Text>
          <Text style={styles.serviceDr}>by {item.doctor.name}</Text>
          <View style={styles.serviceMeta}>
            {item.service.category ? <View style={styles.catChip}><Text style={styles.catText}>{item.service.category}</Text></View> : null}
            <Text style={styles.serviceDuration}>{item.service.durationMins} min</Text>
            {item.service.consultationMode ? <View style={styles.modeChip}><Text style={styles.modeText}>{item.service.consultationMode}</Text></View> : null}
          </View>
        </View>
        <Text style={styles.serviceFee}>₹{item.service.fee}</Text>
      </TouchableOpacity>
    );
  }

  function PackageCard({ item }: { item: any }) {
    const savings = item.pkg.originalFee ? item.pkg.originalFee - item.pkg.fee : 0;
    return (
      <TouchableOpacity style={styles.packageCard} onPress={() => router.push(`/doctors/${item.doctor.id}`)} activeOpacity={0.75}>
        <View style={styles.packageLeft}>
          <View style={styles.packageIcon}><Ionicons name="gift-outline" size={20} color="#8B5CF6" /></View>
          <View>
            <Text style={styles.packageName}>{item.pkg.name}</Text>
            <Text style={styles.packageDr}>by {item.doctor.name}</Text>
            <Text style={styles.packageSessions}>{item.pkg.sessions} sessions · {item.pkg.validityDays} days validity</Text>
          </View>
        </View>
        <View style={styles.packageRight}>
          <Text style={styles.packageFee}>₹{item.pkg.fee}</Text>
          {savings > 0 ? <Text style={styles.packageSavings}>Save ₹{savings}</Text> : null}
        </View>
      </TouchableOpacity>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.headerWrap, { paddingTop: (Platform.OS === "web" ? webTop : insets.top) + 12 }]}>
        <Text style={styles.heading}>Find Experts</Text>
        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={18} color={Colors.textLight} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search experts, services, packages..."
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
            style={[styles.filterBtn, filterCount > 0 && styles.filterBtnActive]}
            onPress={() => setShowFilters(!showFilters)}
          >
            <Ionicons name="options-outline" size={20} color={filterCount > 0 ? "#fff" : Colors.primary} />
            {filterCount > 0 && (
              <View style={styles.filterBadge}><Text style={styles.filterBadgeText}>{filterCount}</Text></View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {showFilters && (
        <ScrollView style={styles.filterPanel} showsVerticalScrollIndicator={false}>
          <View style={styles.filterPanelInner}>
            <FilterGroup label="Expert Type">
              {EXPERT_TYPES.map(t => (
                <Chip key={t} label={t} active={filters.expertType === t} onPress={() => setFilters(f => ({ ...f, expertType: t }))} />
              ))}
            </FilterGroup>
            <FilterGroup label="Consultation Mode">
              {MODES.map(m => (
                <Chip key={m} label={m} active={filters.mode === m} onPress={() => setFilters(f => ({ ...f, mode: m }))} />
              ))}
            </FilterGroup>
            <FilterGroup label="Service Category">
              {SERVICE_CATS.map(c => (
                <Chip key={c} label={c} active={filters.category === c} onPress={() => setFilters(f => ({ ...f, category: c }))} />
              ))}
            </FilterGroup>
            <FilterGroup label="Fee Range">
              {FEE_RANGES.map((fr, i) => {
                const isActive = filters.feeMin === fr.min && filters.feeMax === fr.max;
                return (
                  <Chip key={i} label={fr.label} active={isActive} onPress={() => setFilters(f => ({ ...f, feeMin: fr.min, feeMax: fr.max }))} />
                );
              })}
            </FilterGroup>
            <FilterGroup label="Minimum Rating">
              {[undefined, 3, 3.5, 4, 4.5].map((r, i) => (
                <Chip key={i} label={r === undefined ? "Any" : `${r}+ ★`} active={filters.rating === r}
                  onPress={() => setFilters(f => ({ ...f, rating: r }))} />
              ))}
            </FilterGroup>
            <FilterGroup label="Experience">
              {EXP_OPTIONS.map((e, i) => (
                <Chip key={i} label={e.label} active={filters.experience === e.value}
                  onPress={() => setFilters(f => ({ ...f, experience: e.value }))} />
              ))}
            </FilterGroup>

            <View style={styles.filterRow2}>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>City</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. Mumbai" placeholderTextColor={Colors.textLight}
                  value={filters.city} onChangeText={v => setFilters(f => ({ ...f, city: v }))} />
              </View>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>Pin Code</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. 400001" placeholderTextColor={Colors.textLight}
                  value={filters.pinCode} onChangeText={v => setFilters(f => ({ ...f, pinCode: v }))} keyboardType="number-pad" />
              </View>
            </View>
            <View style={styles.filterRow2}>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>Language</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. Hindi" placeholderTextColor={Colors.textLight}
                  value={filters.language} onChangeText={v => setFilters(f => ({ ...f, language: v }))} />
              </View>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>Speciality</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. Anxiety" placeholderTextColor={Colors.textLight}
                  value={filters.speciality} onChangeText={v => setFilters(f => ({ ...f, speciality: v }))} />
              </View>
            </View>

            <View style={styles.filterActions}>
              <TouchableOpacity style={styles.resetBtn} onPress={resetFilters}>
                <Text style={styles.resetBtnText}>Reset All</Text>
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
          {isLoading && hasQuery && (
            <View style={styles.loadingWrap}><ActivityIndicator color={Colors.primary} /></View>
          )}

          {!hasQuery && (
            <View style={styles.emptyState}>
              <Ionicons name="search-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>Find the right expert</Text>
              <Text style={styles.emptySubtitle}>Search experts, services, and packages — or use filters to narrow down your options</Text>
            </View>
          )}

          {hasQuery && !isLoading && totalResults === 0 && (
            <View style={styles.emptyState}>
              <Ionicons name="people-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No results found</Text>
              <Text style={styles.emptySubtitle}>Try a different search term or adjust your filters</Text>
            </View>
          )}

          {hasQuery && !isLoading && totalResults > 0 && (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.listContent}>
              <Text style={styles.resultsLabel}>
                {totalResults} result{totalResults !== 1 ? "s" : ""} found
              </Text>

              {experts.length > 0 && (
                <View>
                  <View style={styles.sectionHeader}>
                    <Ionicons name="people-outline" size={16} color={Colors.primary} />
                    <Text style={styles.sectionTitle}>Experts ({experts.length})</Text>
                  </View>
                  {experts.map((item: any) => <ExpertCard key={`exp-${item.id}`} item={item} />)}
                </View>
              )}

              {services.length > 0 && (
                <View style={{ marginTop: experts.length > 0 ? 16 : 0 }}>
                  <View style={styles.sectionHeader}>
                    <Ionicons name="medical-outline" size={16} color="#0EA5E9" />
                    <Text style={[styles.sectionTitle, { color: "#0EA5E9" }]}>Services ({services.length})</Text>
                  </View>
                  {services.map((item: any, i: number) => <ServiceCard key={`svc-${i}`} item={item} />)}
                </View>
              )}

              {packages.length > 0 && (
                <View style={{ marginTop: (experts.length > 0 || services.length > 0) ? 16 : 0 }}>
                  <View style={styles.sectionHeader}>
                    <Ionicons name="gift-outline" size={16} color="#8B5CF6" />
                    <Text style={[styles.sectionTitle, { color: "#8B5CF6" }]}>Packages ({packages.length})</Text>
                  </View>
                  {packages.map((item: any, i: number) => <PackageCard key={`pkg-${i}`} item={item} />)}
                </View>
              )}
            </ScrollView>
          )}
        </>
      )}
    </View>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.filterGroup}>
      <Text style={styles.filterLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {children}
      </ScrollView>
    </View>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  headerWrap: { backgroundColor: "#fff", paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: Colors.borderLight ?? "#F5EFE6" },
  heading: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },
  searchRow: { flexDirection: "row", gap: 10, alignItems: "center" },
  searchBox: { flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: "#F5F0ED", borderRadius: 14, paddingHorizontal: 14, height: 46, gap: 8 },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, height: 46 },
  filterBtn: { width: 46, height: 46, borderRadius: 14, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: Colors.primary + "30" },
  filterBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  filterBadge: { position: "absolute", top: -4, right: -4, width: 18, height: 18, borderRadius: 9, backgroundColor: "#E53935", alignItems: "center", justifyContent: "center" },
  filterBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  filterPanel: { backgroundColor: "#fff", maxHeight: 500, borderBottomWidth: 1, borderBottomColor: Colors.borderLight ?? "#F5EFE6" },
  filterPanelInner: { padding: 16 },
  filterGroup: { marginBottom: 14 },
  filterLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: "#F5F0ED", borderWidth: 1.5, borderColor: "transparent" },
  chipActive: { backgroundColor: Colors.primary + "12", borderColor: Colors.primary },
  chipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  filterRow2: { flexDirection: "row", gap: 12, marginBottom: 12 },
  filterHalf: { flex: 1 },
  filterInput: { backgroundColor: "#F5F0ED", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, borderWidth: 1, borderColor: "#E8E2DD" },
  filterActions: { flexDirection: "row", gap: 12, marginTop: 4 },
  resetBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1.5, borderColor: "#E8E2DD", alignItems: "center" },
  resetBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  applyBtn: { flex: 2, paddingVertical: 13, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center" },
  applyBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 40 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 16 },
  emptySubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 21 },
  listContent: { padding: 20, paddingBottom: 40 },
  resultsLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 14 },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 10 },
  sectionTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  expertCard: { backgroundColor: "#fff", borderRadius: 16, padding: 14, marginBottom: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10, elevation: 3 },
  expertTop: { flexDirection: "row", alignItems: "flex-start" },
  photo: { width: 50, height: 50, borderRadius: 25, marginRight: 12 },
  photoPlaceholder: { backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  expertInfo: { flex: 1 },
  expertName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  expertType: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 4 },
  locationText: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  cardRight: { alignItems: "flex-end" },
  ratingBadge: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#FFF8E1", paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8, marginBottom: 4 },
  ratingText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  feeText: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  feeLabel: { fontSize: 10, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  cardMeta: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" },
  metaItem: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  modeChip: { backgroundColor: "#FFF0E6", paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8 },
  modeText: { fontSize: 10, fontFamily: "Inter_500Medium", color: Colors.primary },
  tag: { backgroundColor: "#F0EBFF", paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8 },
  tagText: { fontSize: 10, fontFamily: "Inter_500Medium", color: "#6A1B9A" },

  serviceCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 10, flexDirection: "row", alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  serviceIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: "#E0F2FE", alignItems: "center", justifyContent: "center", marginRight: 12 },
  serviceInfo: { flex: 1 },
  serviceName: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  serviceDr: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  serviceMeta: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 },
  catChip: { backgroundColor: "#E0F2FE", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  catText: { fontSize: 10, fontFamily: "Inter_500Medium", color: "#0EA5E9" },
  serviceDuration: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight },
  serviceFee: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },

  packageCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  packageLeft: { flexDirection: "row", alignItems: "flex-start", gap: 12, flex: 1 },
  packageIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: "#F3E8FF", alignItems: "center", justifyContent: "center" },
  packageName: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  packageDr: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  packageSessions: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 3 },
  packageRight: { alignItems: "flex-end" },
  packageFee: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  packageSavings: { fontSize: 11, fontFamily: "Inter_500Medium", color: "#16A34A", marginTop: 2 },
});
