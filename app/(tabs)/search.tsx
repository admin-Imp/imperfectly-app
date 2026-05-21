import React, { useState, useCallback, useMemo, ComponentProps } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ScrollView, Platform, ActivityIndicator, Modal, Pressable,
} from "react-native";
import Slider from "@react-native-community/slider";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { getApiUrl } from "@/lib/query-client";
import { mergeSignals, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";
import { expertDisplayLabel } from "@/lib/expert";
import { MediaImage } from "@/components/MediaImage";
import { resolveMediaUrl } from "@/lib/media";

const EXPERT_TYPES = ["All", "Psychiatrist", "Psychologist", "Therapist", "Counselor", "Life Coach", "Neurologist", "Nutritionist", "Child Specialist"];
const MODES = ["All Modes", "Online", "Offline", "Both"];
const QUALIFICATIONS = [
  "All", "MBBS", "MD (Psychiatry)", "MD (Neurology)", "MD (Pediatrics)",
  "MA Psychology", "MSc Psychology", "PhD Psychology",
  "MA Counseling", "Diploma in Counseling", "Diploma in Therapy",
  "Certified Life Coach", "MSc Nutrition",
];
const EXP_OPTIONS: { label: string; value?: number }[] = [
  { label: "Any", value: undefined },
  { label: "2+ years", value: 2 },
  { label: "5+ years", value: 5 },
  { label: "10+ years", value: 10 },
  { label: "15+ years", value: 15 },
];

const FEE_MAX_BOUND = 5000;
const FEE_STEP = 100;

type FilterState = {
  expertType: string;
  mode: string;
  city: string;
  language: string;
  qualification: string;
  cityInput: string;
  experience?: number;
  feeMax?: number;
};

const DEFAULT_FILTERS: FilterState = {
  expertType: "All",
  mode: "All Modes",
  city: "All",
  language: "All",
  qualification: "All",
  cityInput: "",
  experience: undefined,
  feeMax: undefined,
};

function buildSearchUrl(q: string, f: FilterState): string {
  const base = new URL("/api/search", getApiUrl());
  if (q.trim()) base.searchParams.set("q", q.trim());
  if (f.expertType !== "All") base.searchParams.set("expertType", f.expertType);
  if (f.mode !== "All Modes") base.searchParams.set("mode", f.mode);
  if (f.qualification !== "All") base.searchParams.set("qualification", f.qualification);
  if (f.feeMax !== undefined) base.searchParams.set("feeMax", String(f.feeMax));
  if (f.experience !== undefined) base.searchParams.set("experience", String(f.experience));
  if (f.language !== "All") base.searchParams.set("language", f.language);

  // City: prefer explicit text input (could be city or zip), fall back to dropdown
  const cityInput = f.cityInput.trim();
  if (cityInput) {
    if (/^\d+$/.test(cityInput)) base.searchParams.set("pinCode", cityInput);
    else base.searchParams.set("city", cityInput);
  } else if (f.city !== "All") {
    base.searchParams.set("city", f.city);
  }
  return base.toString();
}

function isFilterActive(f: FilterState): boolean {
  return f.expertType !== "All" || f.mode !== "All Modes" || f.city !== "All" ||
    f.language !== "All" || f.qualification !== "All" ||
    f.cityInput.trim() !== "" || f.experience !== undefined || f.feeMax !== undefined;
}

function countActive(f: FilterState): number {
  return [
    f.expertType !== "All", f.mode !== "All Modes", f.city !== "All",
    f.language !== "All", f.qualification !== "All",
    f.cityInput.trim() !== "", f.experience !== undefined, f.feeMax !== undefined,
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

  const { data, isLoading, isError, refetch } = useQuery<{ experts: any[]; services: any[]; packages: any[] }>({
    queryKey: ["search", searchUrl],
    queryFn: async ({ signal }) => {
      if (!searchUrl) return { experts: [], services: [], packages: [] };
      const res = await fetch(searchUrl, { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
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
    queryFn: async ({ signal }) => {
      const url = new URL("/api/service-categories", getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) return [];
      return res.json();
    },
  });
  // Source of cities + languages for filter dropdowns.
  // Doctors change rarely — cache for 5 min and don't poll.
  const { data: allDoctors = [] } = useQuery<any[]>({
    queryKey: ["/api/doctors"],
    queryFn: async ({ signal }) => {
      const url = new URL("/api/doctors", getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: false,
  });

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDoctors) if (d?.city) set.add(String(d.city).trim());
    return ["All", ...Array.from(set).sort()];
  }, [allDoctors]);

  const languageOptions = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDoctors) {
      if (Array.isArray(d?.languages)) for (const l of d.languages) if (l) set.add(String(l).trim());
    }
    const arr = Array.from(set).sort();
    return ["All", ...(arr.length > 0 ? arr : ["English", "Hindi", "Marathi", "Tamil", "Telugu", "Kannada", "Bengali", "Gujarati"])];
  }, [allDoctors]);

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
            <MediaImage
              source={{ uri: resolveMediaUrl(item.photoUrl) ?? "" }}
              style={styles.photo}
              fallbackElement={
                <View style={[styles.photo, styles.photoPlaceholder]}>
                  <Ionicons name="person" size={22} color={Colors.textLight} />
                </View>
              }
            />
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
            <Dropdown icon="person-outline" label="Expert Type" value={draft.expertType}
              options={EXPERT_TYPES}
              onChange={v => setDraft(f => ({ ...f, expertType: v }))} />

            <Dropdown icon="phone-portrait-outline" label="Consultation Mode" value={draft.mode}
              options={MODES}
              onChange={v => setDraft(f => ({ ...f, mode: v }))} />

            <Dropdown label="City" value={draft.city}
              options={cityOptions}
              onChange={v => setDraft(f => ({ ...f, city: v }))} />

            <Dropdown label="Language" value={draft.language}
              options={languageOptions}
              onChange={v => setDraft(f => ({ ...f, language: v }))} />

            <Dropdown label="Qualification" value={draft.qualification}
              options={QUALIFICATIONS}
              onChange={v => setDraft(f => ({ ...f, qualification: v }))} />

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>City / Zip Code</Text>
              <TextInput style={styles.fieldInput} placeholder="Enter city name"
                placeholderTextColor={Colors.textLight}
                value={draft.cityInput}
                onChangeText={v => setDraft(f => ({ ...f, cityInput: v }))} />
            </View>

            <Dropdown label="Experience (years)"
              value={EXP_OPTIONS.find(e => e.value === draft.experience)?.label ?? "Any"}
              options={EXP_OPTIONS.map(e => e.label)}
              onChange={(label) => {
                const opt = EXP_OPTIONS.find(e => e.label === label);
                setDraft(f => ({ ...f, experience: opt?.value }));
              }} />

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Max Fee (₹)</Text>
              <Slider
                style={{ width: "100%", height: 36 }}
                minimumValue={0}
                maximumValue={FEE_MAX_BOUND}
                step={FEE_STEP}
                value={draft.feeMax ?? FEE_MAX_BOUND}
                minimumTrackTintColor={Colors.primary}
                maximumTrackTintColor="#F1E7DF"
                thumbTintColor={Colors.primary}
                onValueChange={v => setDraft(f => ({ ...f, feeMax: v === FEE_MAX_BOUND ? undefined : v }))}
              />
              <View style={styles.feePill}>
                <Text style={styles.feePillText}>
                  ₹{draft.feeMax !== undefined ? draft.feeMax : FEE_MAX_BOUND}
                </Text>
              </View>
            </View>

            <View style={styles.filterActions}>
              <TouchableOpacity style={styles.applyBtn} onPress={applyFilters}>
                <Text style={styles.applyText}>Apply Filters</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.resetBtn} onPress={resetFilters}>
                <Text style={styles.resetText}>Reset All</Text>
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
          {isError && hasQuery && !isLoading && (
            <View style={styles.emptyState}>
              <Ionicons name="cloud-offline-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>Search failed</Text>
              <Text style={styles.emptySub}>Couldn't complete the search. Check your connection and try again.</Text>
              <TouchableOpacity style={styles.retryBtn} onPress={() => refetch()} activeOpacity={0.8}>
                <Ionicons name="refresh-outline" size={14} color={Colors.primary} />
                <Text style={styles.retryBtnText}>Try Again</Text>
              </TouchableOpacity>
            </View>
          )}
          {!hasQuery && (
            <View style={styles.emptyState}>
              <Ionicons name="search-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>Find the right expert</Text>
              <Text style={styles.emptySub}>Search experts, services, and packages or use filters to narrow results</Text>
            </View>
          )}
          {hasQuery && !isLoading && !isError && total === 0 && (
            <View style={styles.emptyState}>
              <Ionicons name="people-outline" size={48} color={Colors.textLight} />
              <Text style={styles.emptyTitle}>No results found</Text>
              <Text style={styles.emptySub}>Try a different search or adjust your filters</Text>
            </View>
          )}
          {hasQuery && !isLoading && !isError && total > 0 && (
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

function Dropdown({ icon, label, value, options, onChange }: {
  icon?: IoniconsName;
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.fieldGroup}>
      <View style={styles.fieldLabelRow}>
        {icon ? <Ionicons name={icon} size={14} color={Colors.primary} /> : null}
        <Text style={styles.fieldLabel}>{label}</Text>
      </View>
      <TouchableOpacity style={styles.dropdownBtn} activeOpacity={0.75} onPress={() => setOpen(true)}>
        <Text style={styles.dropdownValue} numberOfLines={1}>{value}</Text>
        <Ionicons name="chevron-down" size={18} color={Colors.primary} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.modalSheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.modalTitle}>{label}</Text>
            <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
              {options.map((opt) => {
                const active = value === opt;
                return (
                  <TouchableOpacity key={opt} style={[styles.optionRow, active && styles.optionRowActive]}
                    onPress={() => { onChange(opt); setOpen(false); }}>
                    <Text style={[styles.optionText, active && styles.optionTextActive]}>{opt}</Text>
                    {active ? <Ionicons name="checkmark" size={18} color={Colors.primary} /> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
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
  filterPanel: { backgroundColor: "#fff", maxHeight: 600, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  filterInner: { padding: 18 },

  fieldGroup: { marginBottom: 16 },
  fieldLabelRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  fieldLabel: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  fieldInput: {
    backgroundColor: "#fff", borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary,
    borderWidth: 1, borderColor: "#E8E2DD",
  },
  dropdownBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    backgroundColor: "#fff", borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 13,
    borderWidth: 1, borderColor: "#E8E2DD",
  },
  dropdownValue: { flex: 1, fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, marginRight: 8 },

  modalBackdrop: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center", justifyContent: "center", padding: 24,
  },
  modalSheet: {
    width: "100%", maxWidth: 380, backgroundColor: "#fff", borderRadius: 18,
    padding: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18, shadowRadius: 18, elevation: 8,
  },
  modalTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10, paddingHorizontal: 4 },
  optionRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 12, paddingVertical: 12, borderRadius: 10,
  },
  optionRowActive: { backgroundColor: "#FFF0E6" },
  optionText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  optionTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },

  feePill: {
    alignSelf: "flex-start", marginTop: 4,
    backgroundColor: "#FFE3CC", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
  },
  feePillText: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.primaryDark },

  filterActions: { flexDirection: "row", gap: 12, marginTop: 8 },
  resetBtn: { flex: 1, paddingVertical: 14, borderRadius: 14, borderWidth: 1.5, borderColor: "#F1E7DF", alignItems: "center", backgroundColor: "#FFFBF8" },
  resetText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  applyBtn: { flex: 1, paddingVertical: 14, borderRadius: 14, backgroundColor: Colors.primary, alignItems: "center" },
  applyText: { fontSize: 14, fontFamily: "Inter_700Bold", color: "#fff" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 40, gap: 4 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 12 },
  emptySub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", marginTop: 8, lineHeight: 21 },
  retryBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 14, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" },
  retryBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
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
