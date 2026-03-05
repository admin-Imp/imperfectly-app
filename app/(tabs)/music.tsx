import React, { useState, useRef, useEffect, useCallback } from "react";
import { View, Text, StyleSheet, TouchableOpacity, FlatList, Platform, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Audio } from "expo-av";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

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
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const webAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (soundRef.current) {
        soundRef.current.unloadAsync();
        soundRef.current = null;
      }
      if (Platform.OS === "web" && webAudioRef.current) {
        webAudioRef.current.pause();
        webAudioRef.current = null;
      }
    };
  }, []);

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

  const stopAudio = useCallback(async () => {
    if (Platform.OS === "web") {
      if (webAudioRef.current) {
        webAudioRef.current.pause();
        webAudioRef.current.currentTime = 0;
        webAudioRef.current = null;
      }
    } else {
      if (soundRef.current) {
        await soundRef.current.stopAsync();
        await soundRef.current.unloadAsync();
        soundRef.current = null;
      }
    }
  }, []);

  const playAudio = useCallback(async (audioUrl: string) => {
    if (Platform.OS === "web") {
      const audio = new window.Audio(audioUrl);
      webAudioRef.current = audio;
      audio.onended = () => {
        setPlayingId(null);
        webAudioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingId(null);
        webAudioRef.current = null;
      };
      await audio.play();
    } else {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const { sound } = await Audio.Sound.createAsync(
        { uri: audioUrl },
        { shouldPlay: true }
      );
      soundRef.current = sound;
      sound.setOnPlaybackStatusUpdate((status) => {
        if (status.isLoaded && status.didJustFinish) {
          setPlayingId(null);
          sound.unloadAsync();
          soundRef.current = null;
        }
      });
    }
  }, []);

  const handlePlay = useCallback(async (track: any) => {
    if (playingId === track.id) {
      await stopAudio();
      setPlayingId(null);
      return;
    }

    if (!track.audioUrl) {
      return;
    }

    setIsLoading(true);
    try {
      await stopAudio();
      setPlayingId(track.id);
      await playAudio(track.audioUrl);
      playTrack.mutate(track.id);
    } catch (e) {
      setPlayingId(null);
    } finally {
      setIsLoading(false);
    }
  }, [playingId, stopAudio, playAudio, playTrack]);

  return (
    <View style={styles.container}>
      <TopBar title="Calm Music" />

      <View style={styles.header}>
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
          const hasAudio = !!item.audioUrl;
          return (
            <TouchableOpacity
              style={[styles.trackCard, isPlaying && styles.trackCardPlaying]}
              onPress={() => handlePlay(item)}
              activeOpacity={0.7}
            >
              {item.coverUrl ? (
                <View style={styles.trackThumbWrap}>
                  <Image source={{ uri: item.coverUrl }} style={styles.trackThumb} />
                  <View style={styles.trackThumbOverlay}>
                    <Ionicons name={isPlaying ? "pause" : "play"} size={16} color="#fff" />
                  </View>
                </View>
              ) : (
                <View style={[styles.trackIcon, isPlaying && styles.trackIconPlaying, !hasAudio && styles.trackIconDisabled]}>
                  <Ionicons
                    name={isPlaying ? "pause" : "play"}
                    size={20}
                    color={isPlaying ? "#fff" : hasAudio ? Colors.primary : Colors.textLight}
                  />
                </View>
              )}
              <View style={styles.trackInfo}>
                <Text style={styles.trackTitle}>{item.title}</Text>
                <Text style={styles.trackArtist}>
                  {item.artist} · {item.duration}
                  {!hasAudio ? " · No audio" : ""}
                </Text>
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
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8 },
  subtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  categoryContainer: { marginTop: 12 },
  categoryList: { paddingHorizontal: 16, gap: 8 },
  categoryChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: "#fff", borderWidth: 1, borderColor: Colors.border },
  categoryChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  categoryText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  categoryTextActive: { color: "#fff" },
  listContent: { padding: 20, paddingTop: 16 },
  trackCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  trackCardPlaying: { borderWidth: 2, borderColor: Colors.primary },
  trackThumbWrap: { width: 48, height: 48, borderRadius: 12, overflow: "hidden", position: "relative" as const },
  trackThumb: { width: 48, height: 48, borderRadius: 12 },
  trackThumbOverlay: { position: "absolute" as const, top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.25)", alignItems: "center", justifyContent: "center", borderRadius: 12 },
  trackIcon: { width: 48, height: 48, borderRadius: 12, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" },
  trackIconPlaying: { backgroundColor: Colors.primary },
  trackIconDisabled: { backgroundColor: "#F0EDEA" },
  trackInfo: { flex: 1, marginLeft: 14 },
  trackTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  trackArtist: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  favBtn: { padding: 8 },
  emptyState: { alignItems: "center", paddingVertical: 40 },
  emptyText: { fontSize: 15, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 12 },
});
