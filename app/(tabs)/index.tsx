import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform, Alert, Linking, FlatList, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import TopBar from "@/components/TopBar";

const MUSIC_COLORS = ["#7B61FF", "#3B82F6", "#06B6D4", "#8B5CF6", "#EC4899", "#F59E0B"];
const DOC_COLORS = ["#E3F2FD", "#FFF0E6", "#F0EBFF", "#E8F5E9", "#FCE4EC", "#FFF3E0"];

export default function HomeScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const firstName = user?.fullName?.split(" ")[0] || "there";

  const { data: tracks = [] } = useQuery<any[]>({
    queryKey: ["/api/music"],
  });

  const { data: doctors = [] } = useQuery<any[]>({
    queryKey: ["/api/doctors"],
  });

  const openPortal = () => {
    const url = "https://portal.imperfectly.co";
    if (Platform.OS === "web") {
      const confirmed = window.confirm("You are about to leave the app and visit the Imperfectly Patient Portal. Continue?");
      if (confirmed) window.open(url, "_blank");
    } else {
      Alert.alert("Open Patient Portal", "You are about to leave the app and visit the Imperfectly Patient Portal.", [
        { text: "Cancel", style: "cancel" },
        { text: "Continue", onPress: () => Linking.openURL(url) },
      ]);
    }
  };

  const openServices = () => {
    const url = "https://services.imperfectly.co/";
    if (Platform.OS === "web") {
      const confirmed = window.confirm("You are about to leave the app and visit Imperfectly Services. Continue?");
      if (confirmed) window.open(url, "_blank");
    } else {
      Alert.alert("Our Services", "You are about to leave the app and visit Imperfectly Services.", [
        { text: "Cancel", style: "cancel" },
        { text: "Continue", onPress: () => Linking.openURL(url) },
      ]);
    }
  };

  const previewTracks = tracks.slice(0, 6);

  return (
    <View style={styles.container}>
      <TopBar />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <View style={styles.greetingSection}>
          <Text style={styles.greetingText}>Hello, {firstName}</Text>
        </View>

        <View style={styles.quoteCard}>
          <Ionicons name="chatbubble-ellipses-outline" size={28} color={Colors.primary} style={styles.quoteIcon} />
          <Text style={styles.quoteText}>"Progress is not linear, and that's okay."</Text>
          <Text style={styles.quoteSub}>Stay kind to yourself today.</Text>
        </View>

        <LinearGradient
          colors={["#FF8A50", "#FF6B2C", "#F5833A"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.feelingCard}
        >
          <View style={styles.feelingCardOverlay}>
            <View style={styles.feelingCircle1} />
            <View style={styles.feelingCircle2} />
          </View>
          <Text style={styles.feelingTitle}>How are you feeling?</Text>
          <Text style={styles.feelingSubtitle}>Track your mood and get AI insights.</Text>
          <View style={styles.feelingButtons}>
            <TouchableOpacity style={styles.feelingBtn} onPress={() => router.push("/(tabs)/mood")}>
              <Ionicons name="pencil" size={16} color={Colors.primary} />
              <Text style={styles.feelingBtnText}>Write Journal</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.feelingBtn} onPress={() => router.push("/(tabs)/mood")}>
              <Ionicons name="happy-outline" size={16} color={Colors.primary} />
              <Text style={styles.feelingBtnText}>Mood</Text>
            </TouchableOpacity>
          </View>
        </LinearGradient>

        <LinearGradient
          colors={["#8B7BDB", "#7B6BC4", "#6A5ACD"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.portalCard}
        >
          <Text style={styles.portalTitle}>Portal Access</Text>
          <Text style={styles.portalSubtitle}>Access your health records, messages, and appointment history.</Text>
          <TouchableOpacity style={styles.portalBtn} onPress={openPortal}>
            <Text style={styles.portalBtnText}>Login</Text>
            <Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} />
          </TouchableOpacity>
        </LinearGradient>

        <LinearGradient
          colors={["#2AA876", "#1D9467", "#0F7A52"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.portalCard}
        >
          <Text style={styles.portalTitle}>Our Services</Text>
          <Text style={styles.portalSubtitle}>Explore our full range of wellness and mental health services.</Text>
          <TouchableOpacity style={styles.portalBtn} onPress={openServices}>
            <Text style={styles.portalBtnText}>Explore</Text>
            <Ionicons name="arrow-forward" size={16} color={Colors.textPrimary} />
          </TouchableOpacity>
        </LinearGradient>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Calm Music</Text>
          <TouchableOpacity onPress={() => router.push("/(tabs)/music")}>
            <Text style={styles.seeAll}>See All  <Ionicons name="chevron-forward" size={13} color={Colors.primary} /></Text>
          </TouchableOpacity>
        </View>

        <FlatList
          data={previewTracks}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyExtractor={(item: any) => item.id.toString()}
          contentContainerStyle={styles.musicList}
          scrollEnabled={true}
          renderItem={({ item, index }: { item: any; index: number }) => (
            <TouchableOpacity
              style={styles.musicCard}
              onPress={() => router.push("/(tabs)/music")}
              activeOpacity={0.8}
            >
              {item.coverUrl ? (
                <Image source={{ uri: item.coverUrl }} style={styles.musicCover} />
              ) : (
                <LinearGradient
                  colors={[MUSIC_COLORS[index % MUSIC_COLORS.length], MUSIC_COLORS[(index + 2) % MUSIC_COLORS.length]]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.musicCover}
                >
                  <Ionicons name="musical-notes" size={28} color="rgba(255,255,255,0.6)" />
                </LinearGradient>
              )}
              <Text style={styles.musicTitle} numberOfLines={1}>{item.title}</Text>
              <Text style={styles.musicArtist} numberOfLines={1}>{item.artist}</Text>
            </TouchableOpacity>
          )}
        />

        {doctors.length > 0 && (
          <>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Find a Doctor</Text>
              <TouchableOpacity onPress={() => router.push("/doctors")}>
                <Text style={styles.seeAll}>See All  <Ionicons name="chevron-forward" size={13} color={Colors.primary} /></Text>
              </TouchableOpacity>
            </View>
            <FlatList
              data={doctors.slice(0, 6)}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item: any) => item.id.toString()}
              contentContainerStyle={styles.doctorList}
              scrollEnabled={true}
              renderItem={({ item, index }: { item: any; index: number }) => (
                <TouchableOpacity
                  style={styles.docCard}
                  onPress={() => router.push(`/doctors/${item.id}`)}
                  activeOpacity={0.8}
                >
                  {item.photoUrl ? (
                    <Image source={{ uri: item.photoUrl }} style={styles.docPhoto} />
                  ) : (
                    <View style={[styles.docPhoto, { backgroundColor: DOC_COLORS[index % DOC_COLORS.length], alignItems: "center" as const, justifyContent: "center" as const }]}>
                      <Ionicons name="person" size={24} color={Colors.textLight} />
                    </View>
                  )}
                  <Text style={styles.docName} numberOfLines={1}>{item.doctorId}</Text>
                  <Text style={styles.docType} numberOfLines={1}>{item.expertType}</Text>
                  <View style={styles.docRatingRow}>
                    <Ionicons name="star" size={12} color="#F59E0B" />
                    <Text style={styles.docRating}>{parseFloat(item.rating) > 0 ? parseFloat(item.rating).toFixed(1) : "New"}</Text>
                  </View>
                  <Text style={styles.docFee}>₹{item.consultationFee || 0}</Text>
                </TouchableOpacity>
              )}
            />
          </>
        )}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Quick Actions</Text>
        </View>
        <View style={styles.quickActions}>
          <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/assessment")}>
            <View style={[styles.quickIcon, { backgroundColor: "#FFF0E6" }]}>
              <Ionicons name="clipboard-outline" size={22} color={Colors.primary} />
            </View>
            <Text style={styles.quickText}>Self Assessment</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/(tabs)/mood")}>
            <View style={[styles.quickIcon, { backgroundColor: "#EDE7F6" }]}>
              <Ionicons name="journal-outline" size={22} color="#6A1B9A" />
            </View>
            <Text style={styles.quickText}>Journal</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/(tabs)/music")}>
            <View style={[styles.quickIcon, { backgroundColor: "#E3F2FD" }]}>
              <Ionicons name="musical-notes-outline" size={22} color="#1565C0" />
            </View>
            <Text style={styles.quickText}>Music</Text>
          </TouchableOpacity>
        </View>

        <View style={{ height: 32 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scrollContent: { padding: 20, paddingBottom: 40 },
  greetingSection: { marginBottom: 16, marginTop: 8 },
  greetingText: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  quoteCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  quoteIcon: { marginBottom: 10 },
  quoteText: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, lineHeight: 28, marginBottom: 8 },
  quoteSub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  feelingCard: { borderRadius: 20, padding: 24, marginBottom: 16, overflow: "hidden" },
  feelingCardOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  feelingCircle1: { position: "absolute", top: -30, right: -20, width: 120, height: 120, borderRadius: 60, backgroundColor: "rgba(255,255,255,0.12)" },
  feelingCircle2: { position: "absolute", bottom: -40, right: 40, width: 100, height: 100, borderRadius: 50, backgroundColor: "rgba(255,255,255,0.08)" },
  feelingTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 6 },
  feelingSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", marginBottom: 20 },
  feelingButtons: { flexDirection: "row", gap: 12 },
  feelingBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 12, paddingHorizontal: 20, borderRadius: 24 },
  feelingBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  portalCard: { borderRadius: 20, padding: 24, marginBottom: 24, overflow: "hidden" },
  portalTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 6 },
  portalSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", lineHeight: 20, marginBottom: 20 },
  portalBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 12, paddingHorizontal: 24, borderRadius: 24, alignSelf: "flex-start" },
  portalBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  sectionTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  seeAll: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  musicList: { gap: 12, paddingRight: 4, marginBottom: 24 },
  musicCard: { width: 140 },
  musicCover: { width: 140, height: 140, borderRadius: 16, alignItems: "center", justifyContent: "center", marginBottom: 8 },
  musicTitle: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  musicArtist: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  quickActions: { flexDirection: "row", gap: 12 },
  quickCard: { flex: 1, backgroundColor: "#fff", borderRadius: 16, padding: 16, alignItems: "center", gap: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  quickIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  quickText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  doctorList: { gap: 12, paddingRight: 4, marginBottom: 24 },
  docCard: { width: 130, backgroundColor: "#fff", borderRadius: 16, padding: 12, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  docPhoto: { width: 60, height: 60, borderRadius: 30, marginBottom: 8 },
  docName: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  docType: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2, textAlign: "center" },
  docRatingRow: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 4 },
  docRating: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  docFee: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#43A047", marginTop: 2 },
});
