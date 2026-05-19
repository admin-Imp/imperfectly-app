import React, { useState, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity, FlatList, TextInput, Platform, Modal, ScrollView, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Slider from "@react-native-community/slider";
import Colors from "@/constants/colors";
import ExpertCard from "@/components/ExpertCard";

type IoniconsName = React.ComponentProps<typeof Ionicons>["name"];

const EXPERT_TYPES = ["All", "Psychiatrist", "Psychologist", "Counselor", "Physician"];
const MODE_OPTIONS = ["All Modes", "In Clinic", "At Home", "Video Call", "Audio Call", "Chat"];
const EXPERIENCE_OPTIONS = ["Any", "2+ years", "5+ years", "10+ years", "15+ years"];
const QUALIFICATION_OPTIONS = [
  "All",
  "MBBS",
  "MD (Psychiatry)",
  "DPM",
  "MA Psychology",
  "MSc Psychology",
  "MPhil Clinical Psychology",
  "PhD Psychology",
  "Diploma in Counselling",
  "Certified Life Coach",
  "DM (Neurology)",
];
const FEE_MIN = 0;
const FEE_MAX = 5000;
const FEE_STEP = 100;

function expYears(label: string): number {
  if (label === "Any") return 0;
  const n = parseInt(label, 10);
  return isNaN(n) ? 0 : n;
}

export default function DoctorsListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const [selectedType, setSelectedType] = useState("All");
  const [filterOpen, setFilterOpen] = useState(false);

  // Applied filter state
  const [mode, setMode] = useState("All Modes");
  const [city, setCity] = useState("All");
  const [language, setLanguage] = useState("All");
  const [qualification, setQualification] = useState("All");
  const [cityInput, setCityInput] = useState("");
  const [experience, setExperience] = useState("Any");
  const [maxFee, setMaxFee] = useState(FEE_MAX);

  // Draft (in-modal) state — only committed on Apply
  const [draft, setDraft] = useState({
    type: "All",
    mode: "All Modes",
    city: "All",
    language: "All",
    qualification: "All",
    cityInput: "",
    experience: "Any",
    maxFee: FEE_MAX,
  });

  const openFilters = () => {
    setDraft({
      type: selectedType,
      mode,
      city,
      language,
      qualification,
      cityInput,
      experience,
      maxFee,
    });
    setFilterOpen(true);
  };

  const applyFilters = () => {
    setSelectedType(draft.type);
    setMode(draft.mode);
    setCity(draft.city);
    setLanguage(draft.language);
    setQualification(draft.qualification);
    setCityInput(draft.cityInput);
    setExperience(draft.experience);
    setMaxFee(draft.maxFee);
    setFilterOpen(false);
  };

  const resetAll = () => {
    setDraft({
      type: "All",
      mode: "All Modes",
      city: "All",
      language: "All",
      qualification: "All",
      cityInput: "",
      experience: "Any",
      maxFee: FEE_MAX,
    });
  };

  const { data: doctors = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/doctors"],
    staleTime: 5 * 60 * 1000,   // doctors change rarely — reuse cache for 5 min
    refetchInterval: false,      // no background polling; user can pull-to-refresh
    refetchOnWindowFocus: false, // navigating back doesn't force a refetch
  });

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    doctors.forEach(d => { if (d.city) set.add(d.city); });
    return ["All", ...Array.from(set).sort()];
  }, [doctors]);

  const languageOptions = useMemo(() => {
    const set = new Set<string>();
    doctors.forEach(d => {
      if (Array.isArray(d.languages)) d.languages.forEach((l: string) => l && set.add(l));
    });
    return ["All", ...Array.from(set).sort()];
  }, [doctors]);

  const filtered = useMemo(() => {
    let list = doctors;
    if (selectedType !== "All") {
      list = list.filter(d => d.expertType === selectedType);
    }
    if (mode !== "All Modes") {
      list = list.filter(d => Array.isArray(d.consultationModes) && d.consultationModes.includes(mode));
    }
    if (city !== "All") {
      list = list.filter(d => (d.city || "").toLowerCase() === city.toLowerCase());
    }
    if (language !== "All") {
      list = list.filter(d => Array.isArray(d.languages) && d.languages.includes(language));
    }
    if (qualification !== "All") {
      list = list.filter(d => Array.isArray(d.qualifications) && d.qualifications.includes(qualification));
    }
    if (cityInput.trim()) {
      const q = cityInput.trim().toLowerCase();
      list = list.filter(d =>
        (d.city && d.city.toLowerCase().includes(q)) ||
        (d.pinCode && String(d.pinCode).includes(q))
      );
    }
    const minExp = expYears(experience);
    if (minExp > 0) {
      list = list.filter(d => Number(d.experienceYears || 0) >= minExp);
    }
    if (maxFee < FEE_MAX) {
      list = list.filter(d => Number(d.consultationFee || 0) <= maxFee);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(d =>
        (d.name && d.name.toLowerCase().includes(q)) ||
        (d.displayCode && d.displayCode.toLowerCase().includes(q)) ||
        (d.city && d.city.toLowerCase().includes(q)) ||
        (Array.isArray(d.specialties) && d.specialties.some((s: string) => s.toLowerCase().includes(q)))
      );
    }
    return list;
  }, [doctors, selectedType, mode, city, language, qualification, cityInput, experience, maxFee, search]);

  const activeFilterCount =
    (mode !== "All Modes" ? 1 : 0) +
    (city !== "All" ? 1 : 0) +
    (language !== "All" ? 1 : 0) +
    (qualification !== "All" ? 1 : 0) +
    (cityInput.trim() ? 1 : 0) +
    (experience !== "Any" ? 1 : 0) +
    (maxFee < FEE_MAX ? 1 : 0);

  const headerTopInset = Platform.OS === "web"
    ? Math.max(insets.top, 16)
    : Math.max(insets.top, 8);

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: Platform.OS === "web" ? 20 : insets.top + 4 }]}>
        <View style={styles.headerRow}>
          {router.canGoBack() ? (
            <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
          ) : (
            <View style={{ width: 40 }} />
          )}
          <Text style={styles.headerTitle}>Find a Doctor</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.searchRow}>
          <View style={styles.searchContainer}>
            <Ionicons name="search" size={18} color={Colors.textLight} style={styles.searchIcon} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search by name, ID, city, specialty..."
              placeholderTextColor={Colors.textLight}
              value={search}
              onChangeText={setSearch}
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch("")}>
                <Ionicons name="close-circle" size={18} color={Colors.textLight} />
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity
            style={[styles.filterBtn, activeFilterCount > 0 && styles.filterBtnActive]}
            onPress={openFilters}
            activeOpacity={0.7}
          >
            <Ionicons
              name="options-outline"
              size={22}
              color={activeFilterCount > 0 ? "#fff" : Colors.textPrimary}
            />
            {activeFilterCount > 0 && (
              <View style={styles.filterBadge}>
                <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.catWrap}>
        <FlatList
          data={EXPERT_TYPES}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyExtractor={item => item}
          contentContainerStyle={styles.filterRow}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.filterChip, selectedType === item && styles.filterChipActive]}
              onPress={() => setSelectedType(item)}
            >
              <Text style={[styles.filterText, selectedType === item && styles.filterTextActive]}>{item}</Text>
            </TouchableOpacity>
          )}
        />
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item: any) => item.id.toString()}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }: { item: any }) => <ExpertCard expert={item} />}
        removeClippedSubviews={true}
        maxToRenderPerBatch={6}
        windowSize={5}
        initialNumToRender={4}
        updateCellsBatchingPeriod={50}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Ionicons name="medical-outline" size={40} color={Colors.textLight} />
            <Text style={styles.emptyText}>{isLoading ? "Loading doctors..." : "No doctors found"}</Text>
          </View>
        }
      />

      <Modal
        visible={filterOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setFilterOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setFilterOpen(false)}>
          <Pressable style={styles.modalSheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalHandle} />

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 12 }}>
              <Dropdown
                label="Expert Type"
                value={draft.type}
                options={EXPERT_TYPES}
                onChange={(v) => setDraft(d => ({ ...d, type: v }))}
              />
              <Dropdown
                icon="phone-portrait-outline"
                label="Consultation Mode"
                value={draft.mode}
                options={MODE_OPTIONS}
                onChange={(v) => setDraft(d => ({ ...d, mode: v }))}
              />
              <Dropdown
                label="City"
                value={draft.city}
                options={cityOptions}
                onChange={(v) => setDraft(d => ({ ...d, city: v }))}
              />
              <Dropdown
                label="Language"
                value={draft.language}
                options={languageOptions}
                onChange={(v) => setDraft(d => ({ ...d, language: v }))}
              />
              <Dropdown
                label="Qualification"
                value={draft.qualification}
                options={QUALIFICATION_OPTIONS}
                onChange={(v) => setDraft(d => ({ ...d, qualification: v }))}
              />

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>City / Zip Code</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Enter city name"
                  placeholderTextColor={Colors.textLight}
                  value={draft.cityInput}
                  onChangeText={(v) => setDraft(d => ({ ...d, cityInput: v }))}
                />
              </View>

              <Dropdown
                label="Experience (years)"
                value={draft.experience}
                options={EXPERIENCE_OPTIONS}
                onChange={(v) => setDraft(d => ({ ...d, experience: v }))}
              />

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Max Fee (₹)</Text>
                <Slider
                  style={{ width: "100%", height: 36 }}
                  minimumValue={FEE_MIN}
                  maximumValue={FEE_MAX}
                  step={FEE_STEP}
                  value={draft.maxFee}
                  onValueChange={(v) => setDraft(d => ({ ...d, maxFee: Math.round(v) }))}
                  minimumTrackTintColor={Colors.primary}
                  maximumTrackTintColor="#F1E1D4"
                  thumbTintColor={Colors.primary}
                />
                <View style={styles.feePill}>
                  <Text style={styles.feePillText}>₹{draft.maxFee}</Text>
                </View>
              </View>
            </ScrollView>

            <View style={[styles.actionsRow, { marginBottom: insets.bottom + 8 }]}>
              <TouchableOpacity style={styles.applyBtn} onPress={applyFilters} activeOpacity={0.85}>
                <Text style={styles.applyBtnText}>Apply Filters</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.resetBtn} onPress={resetAll} activeOpacity={0.85}>
                <Text style={styles.resetBtnText}>Reset All</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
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
        <Pressable style={styles.optionBackdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.optionSheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.optionTitle}>{label}</Text>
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
  header: { backgroundColor: "#fff", paddingHorizontal: 20, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  searchContainer: { flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: "#F5F0ED", borderRadius: 12, paddingHorizontal: 14, height: 44 },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, height: 44 },
  filterBtn: {
    width: 44, height: 44, borderRadius: 12,
    backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center",
    borderWidth: 1.5, borderColor: "transparent",
  },
  filterBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  filterBadge: {
    position: "absolute", top: -4, right: -4,
    minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
    backgroundColor: "#EF4444", alignItems: "center", justifyContent: "center",
    borderWidth: 1.5, borderColor: "#fff",
  },
  filterBadgeText: { color: "#fff", fontSize: 10, fontFamily: "Inter_700Bold" },
  catWrap: { paddingTop: 4, paddingBottom: 4 },
  filterRow: { paddingHorizontal: 20, paddingVertical: 8, gap: 8 },
  filterChip: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, backgroundColor: "#F5F0ED" },
  filterChipActive: { backgroundColor: Colors.primary },
  filterText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  filterTextActive: { color: "#fff" },
  listContent: { padding: 20, paddingBottom: 40 },
  emptyState: { alignItems: "center", justifyContent: "center", paddingVertical: 60 },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 12 },

  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  modalSheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16,
    maxHeight: "92%",
  },
  modalHandle: {
    width: 40, height: 4, borderRadius: 2,
    backgroundColor: Colors.borderLight,
    alignSelf: "center", marginBottom: 12,
  },

  fieldGroup: { marginBottom: 16 },
  fieldLabelRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  fieldLabel: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8 },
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

  optionBackdrop: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center", justifyContent: "center", padding: 24,
  },
  optionSheet: {
    width: "100%", maxWidth: 380, backgroundColor: "#fff", borderRadius: 18,
    padding: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18, shadowRadius: 18, elevation: 8,
  },
  optionTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10, paddingHorizontal: 4 },
  optionRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 12, paddingVertical: 12, borderRadius: 10,
  },
  optionRowActive: { backgroundColor: "#FFF0E6" },
  optionText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  optionTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },

  feePill: {
    alignSelf: "flex-start", marginTop: 6,
    backgroundColor: "#FFE3CC", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
  },
  feePillText: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.primaryDark },

  actionsRow: { flexDirection: "row", gap: 12, marginTop: 4 },
  applyBtn: {
    flex: 1, backgroundColor: Colors.primary,
    borderRadius: 14, paddingVertical: 14,
    alignItems: "center", justifyContent: "center",
  },
  applyBtnText: { color: "#fff", fontSize: 15, fontFamily: "Inter_700Bold" },
  resetBtn: {
    flex: 1, backgroundColor: "#FFFBF8",
    borderRadius: 14, paddingVertical: 14,
    alignItems: "center", justifyContent: "center",
    borderWidth: 1.5, borderColor: "#F1E7DF",
  },
  resetBtnText: { color: Colors.primary, fontSize: 15, fontFamily: "Inter_600SemiBold" },
});
