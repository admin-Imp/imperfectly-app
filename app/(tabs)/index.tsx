import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform, Alert, Linking, FlatList } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

const MUSIC_COLORS = ["#7B61FF", "#3B82F6", "#06B6D4", "#8B5CF6", "#EC4899", "#F59E0B"];

export default function HomeScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const firstName = user?.fullName?.split(" ")[0] || "there";

  const { data: tracks = [] } = useQuery<any[]>({
    queryKey: ["/api/music"],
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

  const previewTracks = tracks.slice(0, 6);

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.topBar}>
        <View style={styles.topBarLeft}>
          <View style={styles.logoIcon}>
            <Ionicons name="leaf" size={20} color="#fff" />
          </View>
          <Text style={styles.logoText}>Imperfectly</Text>
        </View>
        <View style={styles.topBarRight}>
          <TouchableOpacity style={styles.notifBtn}>
            <Ionicons name="notifications-outline" size={22} color={Colors.primary} />
            <View style={styles.notifDot} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.avatarBtn} onPress={() => router.push("/(tabs)/profile")}>
            <Ionicons name="person" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.divider} />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <View style={styles.greetingSection}>
          <Text style={styles.greetingText}>Hello, {firstName}</Text>
          <Text style={styles.motivationText}>You don't need to have it all together to start healing.</Text>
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
              <LinearGradient
                colors={[MUSIC_COLORS[index % MUSIC_COLORS.length], MUSIC_COLORS[(index + 2) % MUSIC_COLORS.length]]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.musicCover}
              >
                <Ionicons name="musical-notes" size={28} color="rgba(255,255,255,0.6)" />
              </LinearGradient>
              <Text style={styles.musicTitle} numberOfLines={1}>{item.title}</Text>
              <Text style={styles.musicArtist} numberOfLines={1}>{item.artist}</Text>
            </TouchableOpacity>
          )}
        />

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
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 12 },
  topBarLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  logoIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  logoText: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  topBarRight: { flexDirection: "row", alignItems: "center", gap: 12 },
  notifBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  notifDot: { position: "absolute", top: 8, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: "#E53935" },
  avatarBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  divider: { height: 1, backgroundColor: Colors.border, marginHorizontal: 20 },
  scrollContent: { padding: 20, paddingBottom: 40 },
  greetingSection: { marginBottom: 20, marginTop: 8 },
  greetingText: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 6 },
  motivationText: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 22 },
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
});
