import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform, Alert } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { apiRequest, getApiUrl } from "@/lib/query-client";
import { expertDisplayLabel } from "@/lib/expert";
import { useAuth } from "@/contexts/AuthContext";
import { MediaImage } from "@/components/MediaImage";
import { resolveMediaUrl } from "@/lib/media";

export default function DoctorDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const { data: doctor, isLoading } = useQuery<any>({
    queryKey: ["/api/doctors", id],
    staleTime: 0,
    refetchOnMount: "always",
  });

  const startChatMutation = useMutation({
    mutationFn: async (doctorId: number) => {
      const res = await apiRequest("POST", "/api/dm/conversations/start", { doctorId });
      return res.json();
    },
    onSuccess: (conv: any) => {
      router.push({ pathname: "/dm/[id]", params: { id: String(conv.id), name: doctor?.name ?? "Expert" } });
    },
    onError: (e: any) => {
      Alert.alert("Error", e.message || "Could not open chat");
    },
  });

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const goBack = () => router.canGoBack() ? router.back() : router.replace("/doctors");

  if (isLoading || !doctor) {
    return (
      <View style={styles.container}>
        <View style={[styles.topBar, { paddingTop: (Platform.OS === "web" ? webTopInset : insets.top) + 12 }]}>
          <TouchableOpacity onPress={goBack} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>
        </View>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>{isLoading ? "Loading..." : "Doctor not found"}</Text>
        </View>
      </View>
    );
  }

  const modes = Array.isArray(doctor.consultationModes) ? doctor.consultationModes : [];
  const specialties = Array.isArray(doctor.specialties) ? doctor.specialties : [];
  const skills = Array.isArray(doctor.skills) ? doctor.skills : [];
  const languages = Array.isArray(doctor.languages) ? doctor.languages : [];
  const qualifications = Array.isArray(doctor.qualifications) ? doctor.qualifications : [];
  const availability = (doctor.availability && typeof doctor.availability === "object" && !Array.isArray(doctor.availability)) ? doctor.availability : {};
  const availDays = Object.keys(availability).filter(day => availability[day]?.length > 0);
  const rating = parseFloat(doctor.rating) || 0;

  const handleBookAppointment = () => {
    router.push({ pathname: "/appointments/book", params: { doctorId: doctor.id.toString() } });
  };

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: (Platform.OS === "web" ? webTopInset : insets.top) + 12 }]}>
        <TouchableOpacity onPress={goBack} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Doctor Profile</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <View style={styles.profileHeader}>
          {doctor.photoUrl ? (
            <MediaImage
              source={{ uri: resolveMediaUrl(doctor.photoUrl) ?? "" }}
              style={styles.photo}
              fallbackElement={
                <View style={[styles.photo, styles.photoPlaceholder]}>
                  <Ionicons name="person" size={48} color={Colors.textLight} />
                </View>
              }
            />
          ) : (
            <View style={[styles.photo, styles.photoPlaceholder]}>
              <Ionicons name="person" size={48} color={Colors.textLight} />
            </View>
          )}
          <Text style={styles.name}>{expertDisplayLabel(doctor)}</Text>
          <Text style={styles.expertType}>{doctor.expertType}</Text>
          {rating > 0 && (
            <View style={styles.ratingRow}>
              <Ionicons name="star" size={16} color="#F59E0B" />
              <Text style={styles.ratingText}>{rating.toFixed(1)}</Text>
            </View>
          )}
          {doctor.city && (
            <View style={styles.locationRow}>
              <Ionicons name="location-outline" size={14} color={Colors.textSecondary} />
              <Text style={styles.locationText}>{doctor.area ? `${doctor.area}, ` : ""}{doctor.city}{doctor.pincode ? ` - ${doctor.pincode}` : ""}</Text>
            </View>
          )}
        </View>

        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{doctor.experienceYears || 0}</Text>
            <Text style={styles.statLabel}>Years Exp.</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statBox}>
            <Text style={styles.statValue}>₹{doctor.consultationFee || 0}</Text>
            <Text style={styles.statLabel}>Consult Fee</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{modes.length}</Text>
            <Text style={styles.statLabel}>Modes</Text>
          </View>
        </View>

        {qualifications.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Qualifications</Text>
            <View style={styles.chipsRow}>
              {qualifications.map((q: string, i: number) => (
                <View key={i} style={styles.qualChip}>
                  <Ionicons name="school-outline" size={13} color="#4A148C" />
                  <Text style={styles.qualText}>{q}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {modes.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Consultation Modes</Text>
            <View style={styles.chipsRow}>
              {modes.map((m: string, i: number) => (
                <View key={i} style={styles.modeChip}>
                  <Ionicons
                    name={m === "Video Call" ? "videocam" : m === "Audio Call" ? "call" : m === "Chat" ? "chatbubble" : "location"}
                    size={14}
                    color={Colors.primary}
                  />
                  <Text style={styles.modeText}>{m}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {specialties.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Specialties</Text>
            <View style={styles.chipsRow}>
              {specialties.map((s: string, i: number) => (
                <View key={i} style={styles.specChip}>
                  <Text style={styles.specText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {skills.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Skills</Text>
            <View style={styles.chipsRow}>
              {skills.map((s: string, i: number) => (
                <View key={i} style={styles.skillChip}>
                  <Text style={styles.skillText}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {languages.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Languages</Text>
            <View style={styles.chipsRow}>
              {languages.map((l: string, i: number) => (
                <View key={i} style={styles.langChip}>
                  <Ionicons name="globe-outline" size={13} color="#1565C0" />
                  <Text style={styles.langText}>{l}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {availDays.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Availability</Text>
            <View style={styles.availCard}>
              {availDays.map((day: string) => (
                <View key={day} style={styles.availRow}>
                  <Text style={styles.availDay}>{day}</Text>
                  <View style={styles.availSlots}>
                    {availability[day].map((slot: { start: string; end: string }, i: number) => (
                      <View key={i} style={styles.slotChip}>
                        <Ionicons name="time-outline" size={12} color="#43A047" />
                        <Text style={styles.slotText}>{slot.start} - {slot.end}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        <View style={{ height: 100 }} />
      </ScrollView>

      <View style={[styles.bottomBar, { paddingBottom: (Platform.OS === "web" ? 34 : insets.bottom) + 12 }]}>
        {user && (
          <TouchableOpacity
            style={styles.msgBtn}
            onPress={() => startChatMutation.mutate(doctor.id)}
            activeOpacity={0.8}
            disabled={startChatMutation.isPending}
          >
            <Ionicons name="chatbubble-outline" size={20} color={Colors.primary} />
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.bookBtn} onPress={handleBookAppointment} activeOpacity={0.8}>
          <Ionicons name="calendar-outline" size={20} color="#fff" />
          <Text style={styles.bookBtnText}>Book Appointment</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  topBar: { backgroundColor: "#fff", paddingHorizontal: 20, paddingBottom: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: Colors.borderLight },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  topBarTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  loadingContainer: { flex: 1, alignItems: "center", justifyContent: "center" },
  loadingText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight },
  scrollContent: { padding: 20 },
  profileHeader: { alignItems: "center", marginBottom: 20 },
  photo: { width: 100, height: 100, borderRadius: 50, marginBottom: 14 },
  photoPlaceholder: { backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  name: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  expertType: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 },
  locationText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  statsRow: { flexDirection: "row", backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  statBox: { flex: 1, alignItems: "center" },
  statValue: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statLabel: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4 },
  statDivider: { width: 1, backgroundColor: Colors.borderLight },
  section: { marginBottom: 20 },
  sectionTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 10 },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  modeChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFF0E6", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  modeText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary },
  specChip: { backgroundColor: "#F0EBFF", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  specText: { fontSize: 13, fontFamily: "Inter_500Medium", color: "#6A1B9A" },
  skillChip: { backgroundColor: "#E8F5E9", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  skillText: { fontSize: 13, fontFamily: "Inter_500Medium", color: "#2E7D32" },
  langChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#E3F2FD", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  langText: { fontSize: 13, fontFamily: "Inter_500Medium", color: "#1565C0" },
  qualChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#F3E5F5", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  qualText: { fontSize: 13, fontFamily: "Inter_500Medium", color: "#4A148C" },
  ratingRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 },
  ratingText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  availCard: { backgroundColor: "#fff", borderRadius: 14, padding: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1 },
  availRow: { flexDirection: "row", alignItems: "flex-start", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  availDay: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, width: 90 },
  availSlots: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 },
  slotChip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#E8F5E9", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  slotText: { fontSize: 12, fontFamily: "Inter_500Medium", color: "#2E7D32" },
  bottomBar: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "#fff", paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderTopColor: Colors.borderLight, flexDirection: "row", gap: 10 },
  bookBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: Colors.primary, borderRadius: 14, padding: 16 },
  bookBtnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  msgBtn: { width: 52, height: 52, borderRadius: 14, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", alignSelf: "center" },
});
