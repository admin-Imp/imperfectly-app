import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, FlatList, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";

const CATEGORIES = ["All", "Meditation", "Sleep", "Stress Relief", "Focus", "Nature Sounds", "Instrumental", "Healing Frequencies", "Soft Piano", "Rain Sounds", "Positive Energy"];

const CATEGORY_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  "All": "grid-outline",
  "Meditation": "leaf-outline",
  "Sleep": "moon-outline",
  "Stress Relief": "water-outline",
  "Focus": "bulb-outline",
  "Nature Sounds": "flower-outline",
  "Instrumental": "musical-note-outline",
  "Healing Frequencies": "pulse-outline",
  "Soft Piano": "musical-notes-outline",
  "Rain Sounds": "rainy-outline",
  "Positive Energy": "sunny-outline",
};

export default function MusicScreen() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [playingId, setPlayingId] = useState<number | null>(null);
  const topInset = Platform.OS === "web" ? 67 : insets.top;

  const { data: tracks = [] } = useQuery<any[]>({
    queryKey: ["/api/music"],
  });

  const { data: favoriteIds = [] } = useQuery<number[]>({
    queryKey: ["/api/favorites", user?.id],
    enabled: !!user,
  });

  const toggleFav = useMutation({
    mutationFn: async (trackId: number) => {
      await apiRequest("POST", "/api/favorites/toggle", { userId: user?.id, trackId });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/favorites", user?.id] });
    },
  });

  const playTrack = useMutation({
    mutationFn: async (trackId: number) => {
      await apiRequest("POST", `/api/music/${trackId}/play`);
    },
  });

  const filteredTracks = selectedCategory === "All"
    ? tracks
    : tracks.filter((t: any) => t.category === selectedCategory);

  const handlePlay = (trackId: number) => {
    if (playingId === trackId) {
      setPlayingId(null);
    } else {
      setPlayingId(trackId);
      playTrack.mutate(trackId);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Calm Music</Text>
        <Text style={styles.subtitle}>{tracks.length} tracks available</Text>
      </View>

      <View style={styles.categoryContainer}>
        <FlatList
          data={CATEGORIES}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyExtractor={(item) => item}
          contentContainerStyle={styles.categoryList}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.categoryChip, selectedCategory === item && styles.categoryChipActive]}
              onPress={() => setSelectedCategory(item)}
            >
              <Ionicons
                name={CATEGORY_ICONS[item] || "ellipse-outline"}
                size={14}
                color={selectedCategory === item ? "#fff" : Colors.textSecondary}
              />
              <Text style={[styles.categoryText, selectedCategory === item && styles.categoryTextActive]}>
                {item}
              </Text>
            </TouchableOpacity>
          )}
        />
      </View>

      <FlatList
        data={filteredTracks}
        keyExtractor={(item: any) => item.id.toString()}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }: { item: any }) => {
          const isPlaying = playingId === item.id;
          const isFav = favoriteIds.includes(item.id);
          return (
            <TouchableOpacity
              style={[styles.trackCard, isPlaying && styles.trackCardPlaying]}
              onPress={() => handlePlay(item.id)}
              activeOpacity={0.7}
            >
              <View style={[styles.trackIcon, isPlaying && styles.trackIconPlaying]}>
                <Ionicons
                  name={isPlaying ? "pause" : "play"}
                  size={20}
                  color={isPlaying ? "#fff" : Colors.primary}
                />
              </View>
              <View style={styles.trackInfo}>
                <Text style={styles.trackTitle}>{item.title}</Text>
                <Text style={styles.trackArtist}>{item.artist} · {item.duration}</Text>
              </View>
              <TouchableOpacity onPress={() => toggleFav.mutate(item.id)} style={styles.favBtn}>
                <Ionicons
                  name={isFav ? "heart" : "heart-outline"}
                  size={22}
                  color={isFav ? Colors.primary : Colors.textLight}
                />
              </TouchableOpacity>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Ionicons name="musical-notes-outline" size={40} color={Colors.textLight} />
            <Text style={styles.emptyText}>No tracks in this category</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  subtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4 },
  categoryContainer: { marginTop: 12 },
  categoryList: { paddingHorizontal: 16, gap: 8 },
  categoryChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  categoryChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  categoryText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  categoryTextActive: { color: "#fff" },
  listContent: { padding: 20, paddingTop: 16 },
  trackCard: { flexDirection: "row", alignItems: "center", backgroundColor: Colors.card, borderRadius: 16, padding: 16, marginBottom: 10, ...Colors.cardShadow },
  trackCardPlaying: { borderWidth: 2, borderColor: Colors.primary },
  trackIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" },
  trackIconPlaying: { backgroundColor: Colors.primary },
  trackInfo: { flex: 1, marginLeft: 14 },
  trackTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  trackArtist: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  favBtn: { padding: 8 },
  emptyState: { alignItems: "center", paddingVertical: 40 },
  emptyText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 12 },
});
