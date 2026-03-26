import React, { useState, useRef, useEffect, useCallback } from "react";
import { View, Text, StyleSheet, TouchableOpacity, FlatList, Platform, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Audio } from "expo-av";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient, getApiUrl } from "@/lib/query-client";
import TopBar from "@/components/TopBar";

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) return url;
  try {
    return getApiUrl().replace(/\/$/, "") + url;
  } catch {
    return url;
  }
}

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

function TrackThumb({ coverUrl, isPlaying, hasAudio }: { coverUrl?: string | null; isPlaying: boolean; hasAudio: boolean }) {
  const [imgError, setImgError] = useState(false);
  const url = resolveUrl(coverUrl);
  if (url && !imgError) {
    return (
      <View style={styles.trackThumbWrap}>
        <Image source={{ uri: url }} style={styles.trackThumb} onError={() => setImgError(true)} />
        <View style={styles.trackThumbOverlay}>
          <Ionicons name={isPlaying ? "pause" : "play"} size={16} color="#fff" />
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.trackIcon, isPlaying && styles.trackIconPlaying, !hasAudio && styles.trackIconDisabled]}>
      <Ionicons
        name={isPlaying ? "pause" : "play"}
        size={20}
        color={isPlaying ? "#fff" : hasAudio ? Colors.primary : Colors.textLight}
      />
    </View>
  );
}

function PlayerThumb({ coverUrl }: { coverUrl?: string | null }) {
  const [imgError, setImgError] = useState(false);
  const url = resolveUrl(coverUrl);
  if (url && !imgError) {
    return <Image source={{ uri: url }} style={styles.playerThumb} onError={() => setImgError(true)} />;
  }
  return (
    <View style={styles.playerThumbPlaceholder}>
      <Ionicons name="musical-notes" size={18} color="#fff" />
    </View>
  );
}

export default function MusicScreen() {
  const { user } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const soundRef = useRef<Audio.Sound | null>(null);
  const webAudioRef = useRef<HTMLAudioElement | null>(null);
  const progressTimer = useRef<any>(null);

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
      if (progressTimer.current) clearInterval(progressTimer.current);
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

  const playTrackApi = useMutation({
    mutationFn: async (trackId: number) => {
      await apiRequest("POST", `/api/music/${trackId}/play`);
    },
  });

  const filteredTracks = selectedCategory === "All"
    ? tracks
    : tracks.filter((t: any) => t.category === selectedCategory);

  const stopAudio = useCallback(async () => {
    if (progressTimer.current) {
      clearInterval(progressTimer.current);
      progressTimer.current = null;
    }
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
    setProgress(0);
    setDuration(0);
  }, []);

  const startWebProgressTracking = useCallback(() => {
    if (progressTimer.current) clearInterval(progressTimer.current);
    progressTimer.current = setInterval(() => {
      if (webAudioRef.current) {
        setProgress(webAudioRef.current.currentTime);
        setDuration(webAudioRef.current.duration || 0);
      }
    }, 500);
  }, []);

  const playAudio = useCallback(async (audioUrl: string) => {
    setAudioError(null);
    if (Platform.OS === "web") {
      const audio = new window.Audio(audioUrl);
      webAudioRef.current = audio;
      audio.onended = () => {
        setPlayingId(null);
        setProgress(0);
        setDuration(0);
        webAudioRef.current = null;
        if (progressTimer.current) clearInterval(progressTimer.current);
      };
      audio.onerror = () => {
        setPlayingId(null);
        setProgress(0);
        webAudioRef.current = null;
        if (progressTimer.current) clearInterval(progressTimer.current);
        setAudioError("Could not load audio");
        setTimeout(() => setAudioError(null), 3000);
      };
      audio.onloadedmetadata = () => {
        setDuration(audio.duration || 0);
      };
      await audio.play();
      startWebProgressTracking();
    } else {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const { sound } = await Audio.Sound.createAsync(
        { uri: audioUrl },
        { shouldPlay: true }
      );
      soundRef.current = sound;
      sound.setOnPlaybackStatusUpdate((status) => {
        if (status.isLoaded) {
          setProgress(status.positionMillis / 1000);
          setDuration((status.durationMillis || 0) / 1000);
          if (status.didJustFinish) {
            setPlayingId(null);
            setProgress(0);
            setDuration(0);
            sound.unloadAsync();
            soundRef.current = null;
          }
        }
      });
    }
  }, [startWebProgressTracking]);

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
      playTrackApi.mutate(track.id);
    } catch (e) {
      setPlayingId(null);
      setAudioError("Could not load audio");
      setTimeout(() => setAudioError(null), 3000);
    } finally {
      setIsLoading(false);
    }
  }, [playingId, stopAudio, playAudio, playTrackApi]);

  const skipForward = useCallback(async () => {
    if (!playingId) return;
    const playableTracks = filteredTracks.filter((t: any) => !!t.audioUrl);
    if (playableTracks.length === 0) return;
    const currentIdx = playableTracks.findIndex((t: any) => t.id === playingId);
    if (currentIdx < 0) return;
    const nextIdx = (currentIdx + 1) % playableTracks.length;
    const nextTrack = playableTracks[nextIdx];
    if (nextTrack) {
      await stopAudio();
      setPlayingId(nextTrack.id);
      setIsLoading(true);
      try {
        await playAudio(nextTrack.audioUrl);
        playTrackApi.mutate(nextTrack.id);
      } catch (e) {
        setPlayingId(null);
      } finally {
        setIsLoading(false);
      }
    }
  }, [playingId, filteredTracks, stopAudio, playAudio, playTrackApi]);

  const skipBackward = useCallback(async () => {
    if (!playingId) return;
    const playableTracks = filteredTracks.filter((t: any) => !!t.audioUrl);
    if (playableTracks.length === 0) return;
    const currentIdx = playableTracks.findIndex((t: any) => t.id === playingId);
    if (currentIdx < 0) return;
    const prevIdx = (currentIdx - 1 + playableTracks.length) % playableTracks.length;
    const prevTrack = playableTracks[prevIdx];
    if (prevTrack) {
      await stopAudio();
      setPlayingId(prevTrack.id);
      setIsLoading(true);
      try {
        await playAudio(prevTrack.audioUrl);
        playTrackApi.mutate(prevTrack.id);
      } catch (e) {
        setPlayingId(null);
      } finally {
        setIsLoading(false);
      }
    }
  }, [playingId, filteredTracks, stopAudio, playAudio, playTrackApi]);

  const seekForward = useCallback(async () => {
    const seekAmount = 15;
    if (Platform.OS === "web") {
      if (webAudioRef.current) {
        webAudioRef.current.currentTime = Math.min(webAudioRef.current.currentTime + seekAmount, webAudioRef.current.duration || 0);
      }
    } else {
      if (soundRef.current) {
        const status = await soundRef.current.getStatusAsync();
        if (status.isLoaded) {
          const newPos = Math.min((status.positionMillis + seekAmount * 1000), (status.durationMillis || 0));
          await soundRef.current.setPositionAsync(newPos);
        }
      }
    }
  }, []);

  const seekBackward = useCallback(async () => {
    const seekAmount = 15;
    if (Platform.OS === "web") {
      if (webAudioRef.current) {
        webAudioRef.current.currentTime = Math.max(webAudioRef.current.currentTime - seekAmount, 0);
      }
    } else {
      if (soundRef.current) {
        const status = await soundRef.current.getStatusAsync();
        if (status.isLoaded) {
          const newPos = Math.max(status.positionMillis - seekAmount * 1000, 0);
          await soundRef.current.setPositionAsync(newPos);
        }
      }
    }
  }, []);

  const currentTrack = tracks.find((t: any) => t.id === playingId);

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  return (
    <View style={styles.container}>
      <TopBar title="Calm Music" />

      {audioError && (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle" size={16} color="#fff" />
          <Text style={styles.errorText}>{audioError}</Text>
        </View>
      )}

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
        contentContainerStyle={[styles.listContent, currentTrack ? { paddingBottom: 140 } : {}]}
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
              <TrackThumb coverUrl={item.coverUrl} isPlaying={isPlaying} hasAudio={hasAudio} />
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

      {currentTrack && (
        <View style={styles.playerBar}>
          <View style={styles.playerProgress}>
            <View style={[styles.playerProgressFill, { width: duration > 0 ? `${(progress / duration) * 100}%` : "0%" }]} />
          </View>
          <View style={styles.playerContent}>
            <PlayerThumb coverUrl={currentTrack.coverUrl} />
            <View style={styles.playerInfo}>
              <Text style={styles.playerTitle} numberOfLines={1}>{currentTrack.title}</Text>
              <Text style={styles.playerArtist} numberOfLines={1}>
                {currentTrack.artist} · {formatTime(progress)} / {formatTime(duration)}
              </Text>
            </View>
            <View style={styles.playerControls}>
              <TouchableOpacity onPress={skipBackward} style={styles.controlBtn} testID="skip-back">
                <Ionicons name="play-skip-back" size={20} color={Colors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity onPress={seekBackward} style={styles.controlBtn} testID="seek-back">
                <Ionicons name="play-back" size={18} color={Colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => handlePlay(currentTrack)} style={styles.playPauseBtn} testID="play-pause">
                <Ionicons name={playingId ? "pause" : "play"} size={22} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity onPress={seekForward} style={styles.controlBtn} testID="seek-forward">
                <Ionicons name="play-forward" size={18} color={Colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity onPress={skipForward} style={styles.controlBtn} testID="skip-forward">
                <Ionicons name="play-skip-forward" size={20} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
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
  playerBar: {
    position: "absolute" as const,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "#fff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 8,
    paddingBottom: Platform.OS === "web" ? 34 : 0,
  },
  playerProgress: {
    height: 3,
    backgroundColor: "#F0EDEA",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: "hidden" as const,
  },
  playerProgressFill: {
    height: 3,
    backgroundColor: Colors.primary,
    borderRadius: 2,
  },
  playerContent: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  playerThumb: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  playerThumbPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: Colors.primary,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  },
  playerInfo: {
    flex: 1,
    marginLeft: 12,
  },
  playerTitle: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: Colors.textPrimary,
  },
  playerArtist: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.textSecondary,
    marginTop: 2,
  },
  playerControls: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
  },
  controlBtn: {
    padding: 6,
  },
  playPauseBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primary,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  },
  errorBanner: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    backgroundColor: "#E53935",
    marginHorizontal: 20,
    marginTop: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  errorText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: "#fff",
  },
});
