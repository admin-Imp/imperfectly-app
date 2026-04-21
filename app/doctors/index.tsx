import React, { useState, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity, FlatList, Image, TextInput, Platform } from "react-native";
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
const MODE_FILTERS = ["All Modes", "In Clinic", "At Home", "Video Call", "Audio Call", "Chat"];

export default function DoctorsListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const [selectedType, setSelectedType] = useState("All");
  const [selectedMode, setSelectedMode] = useState("All Modes");
  const [selectedSpecialty, setSelectedSpecialty] = useState("All Specialties");

  const { data: doctors = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/doctors"],
  });

  const allSpecialties = useMemo(() => {
    const set = new Set<string>();
    doctors.forEach(d => {
      if (Array.isArray(d.specialties)) d.specialties.forEach((s: string) => set.add(s));
    });
    return ["All Specialties", ...Array.from(set)];
  }, [doctors]);

  const filtered = useMemo(() => {
    let list = doctors;
    if (selectedType !== "All") {
      list = list.filter(d => d.expertType === selectedType);
    }
    if (selectedMode !== "All Modes") {
      list = list.filter(d => Array.isArray(d.consultationModes) && d.consultationModes.includes(selectedMode));
    }
    if (selectedSpecialty !== "All Specialties") {
      list = list.filter(d => Array.isArray(d.specialties) && d.specialties.includes(selectedSpecialty));
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(d =>
        d.name.toLowerCase().includes(q) ||
        (d.city && d.city.toLowerCase().includes(q)) ||
        (Array.isArray(d.specialties) && d.specialties.some((s: string) => s.toLowerCase().includes(q)))
      );
    }
    return list;
  }, [doctors, selectedType, selectedMode, selectedSpecialty, search]);

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: (Platform.OS === "web" ? webTopInset : insets.top) + 12 }]}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace("/(tabs)/search")} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Find a Doctor</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.searchContainer}>
          <Ionicons name="search" size={18} color={Colors.textLight} style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search by name, city, specialty..."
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
      </View>

      <View>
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
        <FlatList
          data={MODE_FILTERS}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyExtractor={item => item}
          contentContainerStyle={styles.filterRowSub}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.filterChipSm, selectedMode === item && styles.filterChipSmActive]}
              onPress={() => setSelectedMode(item)}
            >
              <Text style={[styles.filterTextSm, selectedMode === item && styles.filterTextSmActive]}>{item}</Text>
            </TouchableOpacity>
          )}
        />
        {allSpecialties.length > 1 && (
          <FlatList
            data={allSpecialties}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyExtractor={item => item}
            contentContainerStyle={styles.filterRowSub}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[styles.filterChipSm, selectedSpecialty === item && styles.filterChipSpec]}
                onPress={() => setSelectedSpecialty(item)}
              >
                <Text style={[styles.filterTextSm, selectedSpecialty === item && styles.filterTextSmActive]}>{item}</Text>
              </TouchableOpacity>
            )}
          />
        )}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item: any) => item.id.toString()}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }: { item: any }) => (
          <TouchableOpacity
            style={styles.doctorCard}
            onPress={() => router.push(`/doctors/${item.id}`)}
            activeOpacity={0.7}
          >
            <View style={styles.doctorRow}>
              {item.photoUrl ? (
                <Image source={{ uri: resolveUrl(item.photoUrl) ?? "" }} style={styles.doctorPhoto} />
              ) : (
                <View style={[styles.doctorPhoto, styles.doctorPhotoPlaceholder]}>
                  <Ionicons name="person" size={28} color={Colors.textLight} />
                </View>
              )}
              <View style={styles.doctorInfo}>
                <Text style={styles.doctorName}>{item.doctorId}</Text>
                <Text style={styles.doctorType}>{item.expertType}</Text>
                {item.city && (
                  <View style={styles.locationRow}>
                    <Ionicons name="location-outline" size={13} color={Colors.textSecondary} />
                    <Text style={styles.locationText}>{item.area ? `${item.area}, ` : ""}{item.city}</Text>
                  </View>
                )}
                <View style={styles.doctorMeta}>
                  <Text style={styles.metaText}>{item.experienceYears || 0} yrs exp</Text>
                  <View style={styles.metaDot} />
                  <Text style={styles.feeText}>₹{item.consultationFee || 0}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={20} color={Colors.textLight} />
            </View>
            {item.specialties && item.specialties.length > 0 && (
              <View style={styles.tagsRow}>
                {item.specialties.slice(0, 3).map((s: string, i: number) => (
                  <View key={i} style={styles.tag}>
                    <Text style={styles.tagText}>{s}</Text>
                  </View>
                ))}
                {item.specialties.length > 3 && (
                  <Text style={styles.moreTag}>+{item.specialties.length - 3}</Text>
                )}
              </View>
            )}
          </TouchableOpacity>
        )}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Ionicons name="medical-outline" size={40} color={Colors.textLight} />
            <Text style={styles.emptyText}>{isLoading ? "Loading doctors..." : "No doctors found"}</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { backgroundColor: "#fff", paddingHorizontal: 20, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  searchContainer: { flexDirection: "row", alignItems: "center", backgroundColor: "#F5F0ED", borderRadius: 12, paddingHorizontal: 14, height: 44 },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, height: 44 },
  filterRow: { paddingHorizontal: 20, paddingVertical: 10, gap: 8 },
  filterChip: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, backgroundColor: "#F5F0ED" },
  filterChipActive: { backgroundColor: Colors.primary },
  filterText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  filterTextActive: { color: "#fff" },
  filterRowSub: { paddingHorizontal: 20, paddingBottom: 8, gap: 6 },
  filterChipSm: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: "#F5F0ED" },
  filterChipSmActive: { backgroundColor: "#E3F2FD" },
  filterChipSpec: { backgroundColor: "#F0EBFF" },
  filterTextSm: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  filterTextSmActive: { color: Colors.primary },
  listContent: { padding: 20, paddingBottom: 40 },
  doctorCard: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  doctorRow: { flexDirection: "row", alignItems: "center" },
  doctorPhoto: { width: 56, height: 56, borderRadius: 28, marginRight: 14 },
  doctorPhotoPlaceholder: { backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  doctorInfo: { flex: 1 },
  doctorName: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  doctorType: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
  locationText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  doctorMeta: { flexDirection: "row", alignItems: "center", marginTop: 4 },
  metaText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  metaDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: Colors.textLight, marginHorizontal: 8 },
  feeText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#43A047" },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  tag: { backgroundColor: "#F0EBFF", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  tagText: { fontSize: 11, fontFamily: "Inter_500Medium", color: "#6A1B9A" },
  moreTag: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight, paddingVertical: 4 },
  emptyState: { alignItems: "center", justifyContent: "center", paddingVertical: 60 },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 12 },
});
