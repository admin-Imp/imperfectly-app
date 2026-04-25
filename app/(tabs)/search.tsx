import React, { useState, useCallback, useMemo, ComponentProps } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ScrollView, Platform, ActivityIndicator, Image,
} from "react-native";
import Slider from "@react-native-community/slider";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";
import { expertDisplayLabel } from "@/lib/expert";

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:") || url.startsWith("blob:")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

const EXPERT_TYPES = ["All", "Psychiatrist", "Psychologist", "Therapist", "Counselor", "Life Coach", "Neurologist"];
const MODES = ["Any Mode", "Online", "Offline", "Both"];
const FALLBACK_SERVICE_CATS = ["All", "Therapy", "Consultation", "Assessment", "Coaching", "Wellness"];
const EXP_OPTIONS: { label: string; value?: number }[] = [
  { label: "Any", value: undefined }, { label: "2+", value: 2 }, { label: "5+", value: 5 }, { label: "10+", value: 10 },
];

const FEE_MAX_BOUND = 5000;
const FEE_STEP = 100;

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
  date: string;
};

const DEFAULT_FILTERS: FilterState = {
  expertType: "All", mode: "Any Mode", category: "All",
  feeMin: undefined, feeMax: undefined, rating: undefined, experience: undefined,
  city: "", language: "", speciality: "", pinCode: "", date: "",
};

function buildSearchUrl(q: string, f: FilterState): string {
  const base = new URL("/api/search", getApiUrl());
  if (q.trim()) base.searchParams.set("q", q.trim());
  if (f.expertType !== "All") base.searchParams.set("expertType", f.expertType);
  if (f.mode !== "Any Mode") base.searchParams.set("mode", f.mode);
  if (f.category !== "All") base.searchParams.set("category", f.category);
  if (f.feeMin !== undefined) base.searchParams.set("feeMin", String(f.feeMin));
  if (f.feeMax !== undefined) base.searchParams.set("feeMax", String(f.feeMax));
  if (f.rating !== undefined) base.searchParams.set("rating", String(f.rating));
  if (f.experience !== undefined) base.searchParams.set("experience", String(f.experience));
  if (f.city.trim()) base.searchParams.set("city", f.city.trim());
  if (f.language.trim()) base.searchParams.set("language", f.language.trim());
  if (f.speciality.trim()) base.searchParams.set("speciality", f.speciality.trim());
  if (f.pinCode.trim()) base.searchParams.set("pinCode", f.pinCode.trim());
  if (f.date.trim()) base.searchParams.set("date", f.date.trim());
  return base.toString();
}

function isFilterActive(f: FilterState): boolean {
  return f.expertType !== "All" || f.mode !== "Any Mode" || f.category !== "All" ||
    f.city !== "" || f.language !== "" || f.speciality !== "" || f.pinCode !== "" ||
    f.feeMin !== undefined || f.feeMax !== undefined || f.date !== "" ||
    f.rating !== undefined || f.experience !== undefined;
}

function countActive(f: FilterState): number {
  return [
    f.expertType !== "All", f.mode !== "Any Mode", f.category !== "All",
    f.city !== "", f.language !== "", f.speciality !== "", f.pinCode !== "",
    f.date !== "", f.feeMin !== undefined || f.feeMax !== undefined,
    f.rating !== undefined, f.experience !== undefined,
  ].filter(Boolean).length;
}

export default function SearchScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [searchText, setSearchText] = useState("");
  const [committed, setCommitted] = useState("");
  const [draft, setDraft] = useState<FilterState>(DEFAULT_FILTERS);
  const [applied, setApplied] = useState<FilterState>(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);

  const hasQuery = committed.trim() !== "" || isFilterActive(applied);
  const searchUrl = hasQuery ? buildSearchUrl(committed, applied) : null;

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
  const total = experts.length + services.length + packages.length;

  const { data: liveCategories } = useQuery<any[]>({
    queryKey: ["/api/service-categories"],
    queryFn: async () => {
      const url = new URL("/api/service-categories", getApiUrl());
      const res = await fetch(url.toString());
      if (!res.ok) return [];
      return res.json();
    },
  });
  const SERVICE_CATS = liveCategories && liveCategories.length > 0
    ? ["All", ...liveCategories.map((c: any) => c.name)]
    : FALLBACK_SERVICE_CATS;

  const subcategoryByName = useMemo(() => {
    const map = new Map<string, number>();
    for (const cat of liveCategories ?? []) {
      for (const sub of (cat.subcategories ?? [])) {
        if (sub?.name) map.set(String(sub.name).toLowerCase().trim(), sub.id);
      }
    }
    return map;
  }, [liveCategories]);

  const applyFilters = useCallback(() => { setApplied({ ...draft }); setShowFilters(false); }, [draft]);
  const resetFilters = useCallback(() => { setDraft({ ...DEFAULT_FILTERS }); setApplied({ ...DEFAULT_FILTERS }); }, []);
  const filterCount = countActive(applied);
  const webTop = Platform.OS === "web" ? 67 : 0;

  function ExpertCard({ item }: { item: any }) {
    const rating = parseFloat(item.rating) || 0;
    const modes = Array.isArray(item.consultationModes) ? item.consultationModes : [];
    const specialties = Array.isArray(item.specialties) ? item.specialties : [];
    return (
      <TouchableOpacity style={styles.expertCard} onPress={() => router.push(`/doctors/${item.id}`)} activeOpacity={0.75}>
        <View style={styles.cardTop}>
          {item.photoUrl ? (
            <Image source={{ uri: resolveUrl(item.photoUrl) ?? "" }} style={styles.photo} />
          ) : (
            <View style={[styles.photo, styles.photoPlaceholder]}>
              <Ionicons name="person" size={22} color={Colors.textLight} />
            </View>
          )}
          <View style={styles.cardInfo}>
            <Text style={styles.cardName}>{expertDisplayLabel(item)}</Text>
            <Text style={styles.cardSub}>{item.expertType}</Text>
            {item.city ? (
              <View style={styles.locRow}>
                <Ionicons name="location-outline" size={11} color={Colors.textSecondary} />
                <Text style={styles.locText}>{item.area ? `${item.area}, ` : ""}{item.city}{item.pincode ? ` - ${item.pincode}` : ""}</Text>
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
            <View key={i} style={styles.tagChip}><Text style={styles.tagText}>{s}</Text></View>
          ))}
        </View>
        <TouchableOpacity style={styles.bookBtn} onPress={() => router.push(`/doctors/${item.id}`)}>
          <Text style={styles.bookBtnText}>Book Appointment</Text>
        </TouchableOpacity>
      </TouchableOpacity>
    );
  }

  function ServiceCard({ item }: { item: any }) {
    const subId = subcategoryByName.get(String(item.service.name || "").toLowerCase().trim());
    const onPress = () => {
      if (subId) {
        router.push({ pathname: "/services/subcategory/[id]", params: { id: String(subId) } } as any);
      } else if (item.doctor?.id) {
        router.push(`/doctors/${item.doctor.id}` as any);
      } else {
        router.push("/services" as any);
      }
    };
    return (
      <TouchableOpacity style={styles.rowCard} activeOpacity={0.75} onPress={onPress}>
        <View style={styles.rowCardIcon}>
          <Ionicons name="medical-outline" size={18} color="#0EA5E9" />
        </View>
        <View style={styles.rowCardInfo}>
          <Text style={styles.cardName}>{item.service.name}</Text>
          <Text style={styles.cardSub}>by {expertDisplayLabel(item.doctor)}</Text>
          <View style={styles.cardMeta}>
            {item.service.category ? <View style={styles.catChip}><Text style={styles.catText}>{item.service.category}</Text></View> : null}
            <Text style={styles.metaItem}>{item.service.durationMins} min</Text>
          </View>
        </View>
        <View style={styles.rowCardRight}>
          <Text style={styles.feeText}>₹{item.service.fee}</Text>
          <View style={styles.bookBtnSm}>
            <Text style={styles.bookBtnSmText}>View</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  }

  function PackageCard({ item }: { item: any }) {
    const savings = item.pkg.originalFee ? item.pkg.originalFee - item.pkg.fee : 0;
    return (
      <TouchableOpacity style={styles.rowCard} activeOpacity={0.75} onPress={() => router.push({ pathname: "/packages/[id]", params: { id: item.pkg.id } })}>
        <View style={[styles.rowCardIcon, { backgroundColor: "#F3E8FF" }]}>
          <Ionicons name="gift-outline" size={18} color="#8B5CF6" />
        </View>
        <View style={styles.rowCardInfo}>
          <Text style={styles.cardName}>{item.pkg.name}</Text>
          <Text style={styles.cardSub}>by {expertDisplayLabel(item.doctor)}</Text>
          <Text style={styles.metaItem}>{item.pkg.sessions} sessions · {item.pkg.validityDays}d validity</Text>
        </View>
        <View style={styles.rowCardRight}>
          <Text style={styles.feeText}>₹{item.pkg.fee}</Text>
          {savings > 0 ? <Text style={styles.savingsText}>Save ₹{savings}</Text> : null}
          <View style={styles.bookBtnSm}>
            <Text style={styles.bookBtnSmText}>View</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: (Platform.OS === "web" ? webTop : insets.top) + 12 }]}>
        <Text style={styles.heading}>Find Experts</Text>
        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={18} color={Colors.textLight} />
            <TextInput
              style={styles.searchInput}
              placeholder="Experts, services, packages..."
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
          <TouchableOpacity style={[styles.filterBtn, filterCount > 0 && styles.filterBtnActive]} onPress={() => setShowFilters(!showFilters)}>
            <Ionicons name="options-outline" size={20} color={filterCount > 0 ? "#fff" : Colors.primary} />
            {filterCount > 0 && (
              <View style={styles.filterBadge}><Text style={styles.filterBadgeText}>{filterCount}</Text></View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {showFilters && (
        <ScrollView style={styles.filterPanel} showsVerticalScrollIndicator={false}>
          <View style={styles.filterInner}>
            <ChipGroup label="Expert Type" options={EXPERT_TYPES} value={draft.expertType} onChange={v => setDraft(f => ({ ...f, expertType: v }))} />
            <ChipGroup label="Consultation Mode" options={MODES} value={draft.mode} onChange={v => setDraft(f => ({ ...f, mode: v }))} />
            <ChipGroup label="Service Category" options={SERVICE_CATS} value={draft.category} onChange={v => setDraft(f => ({ ...f, category: v }))} />

            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Minimum Rating</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {[undefined, 3, 3.5, 4, 4.5].map((r, i) => (
                  <TouchableOpacity key={i} style={[styles.chip, draft.rating === r && styles.chipActive]} onPress={() => setDraft(f => ({ ...f, rating: r }))}>
                    <Text style={[styles.chipText, draft.rating === r && styles.chipTextActive]}>{r === undefined ? "Any" : `${r}+ ★`}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Experience (years)</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {EXP_OPTIONS.map((e, i) => (
                  <TouchableOpacity key={i} style={[styles.chip, draft.experience === e.value && styles.chipActive]} onPress={() => setDraft(f => ({ ...f, experience: e.value }))}>
                    <Text style={[styles.chipText, draft.experience === e.value && styles.chipTextActive]}>{e.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            <View style={styles.filterGroup}>
              <View style={styles.feeHeaderRow}>
                <Text style={styles.filterLabel}>Fee Range (₹)</Text>
                <Text style={styles.feeRangeValue}>
                  {draft.feeMin !== undefined || draft.feeMax !== undefined
                    ? `₹${draft.feeMin ?? 0} – ₹${draft.feeMax ?? FEE_MAX_BOUND}`
                    : "Any"}
                </Text>
              </View>
              <Text style={styles.feeSubLabel}>Min: ₹{draft.feeMin ?? 0}</Text>
              <Slider
                style={{ width: "100%", height: 36 }}
                minimumValue={0}
                maximumValue={FEE_MAX_BOUND}
                step={FEE_STEP}
                value={draft.feeMin ?? 0}
                minimumTrackTintColor={Colors.textLight}
                maximumTrackTintColor={Colors.primary}
                thumbTintColor={Colors.primary}
                onValueChange={v => setDraft(f => ({ ...f, feeMin: v === 0 ? undefined : v }))}
              />
              <Text style={styles.feeSubLabel}>Max: {draft.feeMax !== undefined ? `₹${draft.feeMax}` : "Any"}</Text>
              <Slider
                style={{ width: "100%", height: 36 }}
                minimumValue={0}
                maximumValue={FEE_MAX_BOUND}
                step={FEE_STEP}
                value={draft.feeMax ?? FEE_MAX_BOUND}
                minimumTrackTintColor={Colors.primary}
                maximumTrackTintColor={Colors.textLight}
                thumbTintColor={Colors.primary}
                onValueChange={v => setDraft(f => ({ ...f, feeMax: v === FEE_MAX_BOUND ? undefined : v }))}
              />
            </View>

            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>Availability Date</Text>
              <TextInput
                style={styles.filterInput}
                placeholder="YYYY-MM-DD (e.g. 2026-05-01)"
                placeholderTextColor={Colors.textLight}
                value={draft.date}
                onChangeText={v => setDraft(f => ({ ...f, date: v }))}
                keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "default"}
              />
            </View>

            <View style={styles.filterRow2}>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>City</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. Mumbai" placeholderTextColor={Colors.textLight}
                  value={draft.city} onChangeText={v => setDraft(f => ({ ...f, city: v }))} />
              </View>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>Pin Code</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. 400001" placeholderTextColor={Colors.textLight}
                  value={draft.pinCode} onChangeText={v => setDraft(f => ({ ...f, pinCode: v }))} keyboardType="number-pad" />
              </View>
            </View>
            <View style={styles.filterRow2}>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>Language</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. Hindi" placeholderTextColor={Colors.textLight}
                  value={draft.language} onChangeText={v => setDraft(f => ({ ...f, language: v }))} />
              </View>
              <View style={styles.filterHalf}>
                <Text style={styles.filterLabel}>Speciality</Text>
                <TextInput style={styles.filterInput} placeholder="e.g. Anxiety" placeholderTextColor={Colors.textLight}
                  value={draft.speciality} onChangeText={v => setDraft(f => ({ ...f, speciality: v }))} />
              </View>
            </View>

            <View style={styles.filterActions}>
              <TouchableOpacity style={styles.resetBtn} onPress={resetFilters}>
                <Text style={styles.resetText}>Reset All</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.applyBtn} onPress={applyFilters}>
                <Text style={styles.applyText}>Apply Filters</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      )}

      {!showFilters && (
        <>
          {isLoading && hasQuery && (
            <View style={styles.centered}><ActivityIndicator color={Colors.primary} /></View>
          )}
          {!hasQuery && (
            <View style={styles.emptyState}>
              <Ionicons name="search-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>Find the right expert</Text>
              <Text style={styles.emptySub}>Search experts, services, and packages or use filters to narrow results</Text>
            </View>
          )}
          {hasQuery && !isLoading && total === 0 && (
            <View style={styles.emptyState}>
              <Ionicons name="people-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No results found</Text>
              <Text style={styles.emptySub}>Try a different search or adjust your filters</Text>
            </View>
          )}
          {hasQuery && !isLoading && total > 0 && (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.results}>
              <Text style={styles.resultsLabel}>{total} result{total !== 1 ? "s" : ""} found</Text>

              {experts.length > 0 && (
                <View>
                  <SectionHeading icon="people-outline" color={Colors.primary} label={`Experts (${experts.length})`} />
                  {experts.map((item: any) => <ExpertCard key={`exp-${item.id}`} item={item} />)}
                </View>
              )}

              {services.length > 0 && (
                <View style={experts.length > 0 ? { marginTop: 18 } : undefined}>
                  <SectionHeading icon="medical-outline" color="#0EA5E9" label={`Services (${services.length})`} />
                  {services.map((item: any, i: number) => <ServiceCard key={`svc-${i}`} item={item} />)}
                </View>
              )}

              {packages.length > 0 && (
                <View style={(experts.length > 0 || services.length > 0) ? { marginTop: 18 } : undefined}>
                  <SectionHeading icon="gift-outline" color="#8B5CF6" label={`Packages (${packages.length})`} />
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

type IoniconsName = ComponentProps<typeof Ionicons>["name"];

function SectionHeading({ icon, color, label }: { icon: IoniconsName; color: string; label: string }) {
  return (
    <View style={styles.sectionHead}>
      <Ionicons name={icon} size={16} color={color} />
      <Text style={[styles.sectionTitle, { color }]}>{label}</Text>
    </View>
  );
}

function ChipGroup({ label, options, value, onChange }: { label: string; options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={styles.filterGroup}>
      <Text style={styles.filterLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {options.map(o => (
          <TouchableOpacity key={o} style={[styles.chip, value === o && styles.chipActive]} onPress={() => onChange(o)}>
            <Text style={[styles.chipText, value === o && styles.chipTextActive]}>{o}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { backgroundColor: "#fff", paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  heading: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },
  searchRow: { flexDirection: "row", gap: 10, alignItems: "center" },
  searchBox: { flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: "#F5F0ED", borderRadius: 14, paddingHorizontal: 14, height: 46, gap: 8 },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, height: 46 },
  filterBtn: { width: 46, height: 46, borderRadius: 14, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: Colors.primary + "30" },
  filterBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  filterBadge: { position: "absolute", top: -4, right: -4, width: 18, height: 18, borderRadius: 9, backgroundColor: "#E53935", alignItems: "center", justifyContent: "center" },
  filterBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  filterPanel: { backgroundColor: "#fff", maxHeight: 520, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  filterInner: { padding: 16 },
  filterGroup: { marginBottom: 14 },
  filterLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: "#F5F0ED", borderWidth: 1.5, borderColor: "transparent" },
  chipActive: { backgroundColor: Colors.primary + "12", borderColor: Colors.primary },
  chipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  feeHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  feeRangeValue: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary },
  feeSubLabel: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 2 },
  filterRow2: { flexDirection: "row", gap: 12, marginBottom: 12 },
  filterHalf: { flex: 1 },
  filterInput: { backgroundColor: "#F5F0ED", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, borderWidth: 1, borderColor: "#E8E2DD" },
  filterActions: { flexDirection: "row", gap: 12, marginTop: 4 },
  resetBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1.5, borderColor: "#E8E2DD", alignItems: "center" },
  resetText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  applyBtn: { flex: 2, paddingVertical: 13, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center" },
  applyText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 40 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 16 },
  emptySub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 21 },
  results: { padding: 20, paddingBottom: 40 },
  resultsLabel: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 14 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 10 },
  sectionTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold" },

  expertCard: { backgroundColor: "#fff", borderRadius: 18, padding: 14, marginBottom: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 10, elevation: 3 },
  cardTop: { flexDirection: "row", alignItems: "flex-start" },
  photo: { width: 50, height: 50, borderRadius: 25, marginRight: 12 },
  photoPlaceholder: { backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  cardInfo: { flex: 1 },
  cardName: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  cardSub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  locRow: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 4 },
  locText: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  cardRight: { alignItems: "flex-end" },
  ratingBadge: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#FFF8E1", paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8, marginBottom: 4 },
  ratingText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  feeText: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  feeLabel: { fontSize: 10, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  cardMeta: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8, flexWrap: "wrap" },
  metaItem: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  modeChip: { backgroundColor: "#FFF0E6", paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8 },
  modeText: { fontSize: 10, fontFamily: "Inter_500Medium", color: Colors.primary },
  tagChip: { backgroundColor: "#F0EBFF", paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8 },
  tagText: { fontSize: 10, fontFamily: "Inter_500Medium", color: "#6A1B9A" },
  bookBtn: { marginTop: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center" },
  bookBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },

  rowCard: { backgroundColor: "#fff", borderRadius: 14, padding: 12, marginBottom: 8, flexDirection: "row", alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 2 },
  rowCardIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: "#E0F2FE", alignItems: "center", justifyContent: "center", marginRight: 12 },
  rowCardInfo: { flex: 1 },
  rowCardRight: { alignItems: "flex-end", gap: 4 },
  catChip: { backgroundColor: "#E0F2FE", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  catText: { fontSize: 10, fontFamily: "Inter_500Medium", color: "#0EA5E9" },
  bookBtnSm: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: Colors.primary },
  bookBtnSmText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
  savingsText: { fontSize: 10, fontFamily: "Inter_500Medium", color: "#16A34A" },
});
