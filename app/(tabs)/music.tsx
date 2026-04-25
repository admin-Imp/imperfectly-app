import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Image,
  Platform,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { Audio } from "expo-av";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

const resolveUrl = (u?: string | null) => {
  if (!u) return undefined;
  return u;
};

const MUSIC_COLORS = ["#7C3AED", "#06B6D4", "#10B981", "#F59E0B", "#EC4899", "#3B82F6", "#8B5CF6", "#14B8A6"];

type Track = {
  id: number;
  title: string;
  artist?: string | null;
  duration: string;
  category: string;
  coverUrl?: string | null;
  audioUrl?: string | null;
  playCount?: number | null;
};

function Cover({ coverUrl, index, size }: { coverUrl?: string | null; index: number; size: number }) {
  const [imgError, setImgError] = useState(false);
  const url = resolveUrl(coverUrl);
  if (url && !imgError) {
    return (
      <Image
        source={{ uri: url }}
        style={{ width: size, height: size, borderRadius: 16 }}
        onError={() => setImgError(true)}
      />
    );
  }
  return (
    <LinearGradient
      colors={[
        MUSIC_COLORS[index % MUSIC_COLORS.length],
        MUSIC_COLORS[(index + 2) % MUSIC_COLORS.length],
      ] as any}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ width: size, height: size, borderRadius: 16, alignItems: "center", justifyContent: "center" }}
    >
      <Ionicons name="musical-notes" size={size * 0.35} color="rgba(255,255,255,0.7)" />
    </LinearGradient>
  );
}

export default function CalmMusicScreen() {
  const insets = useSafeAreaInsets();
  const headerTopInset = Platform.OS === "web" ? Math.max(insets.top, 16) : Math.max(insets.top, 8);

  const { data: tracks = [], isLoading, refetch } = useQuery<Track[]>({
    queryKey: ["/api/music"],
  });

  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const soundRef = useRef<Audio.Sound | null>(null);

  // Configure audio session once
  useEffect(() => {
    Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: false,
      shouldDuckAndroid: true,
    }).catch(() => {});
    return () => {
      if (soundRef.current) {
        soundRef.current.unloadAsync().catch(() => {});
        soundRef.current = null;
      }
    };
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    tracks.forEach((t) => t.category && set.add(t.category));
    return ["All", ...Array.from(set)];
  }, [tracks]);

  const filtered = useMemo(() => {
    if (selectedCategory === "All") return tracks;
    return tracks.filter((t) => t.category === selectedCategory);
  }, [tracks, selectedCategory]);

  async function stopCurrent() {
    if (soundRef.current) {
      try {
        await soundRef.current.stopAsync();
      } catch {}
      try {
        await soundRef.current.unloadAsync();
      } catch {}
      soundRef.current = null;
    }
  }

  async function togglePlay(track: Track) {
    if (!track.audioUrl) return;

    // Same track tapped again → pause/stop
    if (playingId === track.id) {
      await stopCurrent();
      setPlayingId(null);
      return;
    }

    setLoadingId(track.id);
    try {
      await stopCurrent();
      const { sound } = await Audio.Sound.createAsync(
        { uri: track.audioUrl },
        { shouldPlay: true },
      );
      soundRef.current = sound;
      sound.setOnPlaybackStatusUpdate((status) => {
        if (status.isLoaded && status.didJustFinish) {
          setPlayingId(null);
          stopCurrent();
        }
      });
      setPlayingId(track.id);

      // Fire-and-forget play count tracking
      apiRequest("POST", `/api/music/${track.id}/play`).catch(() => {});
    } catch (err) {
      console.warn("Failed to play track:", err);
      setPlayingId(null);
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={["#7C3AED", "#6D28D9", "#4C1D95"] as any}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.header, { paddingTop: headerTopInset + 8 }]}
      >
        <View style={styles.headerIconWrap}>
          <Ionicons name="musical-notes" size={26} color="#fff" />
        </View>
        <Text style={styles.headerTitle}>Calm Music</Text>
        <Text style={styles.headerSub}>Soothing sounds to relax, focus, and sleep.</Text>
      </LinearGradient>

      {categories.length > 1 ? (
        <View style={styles.chipsWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
            {categories.map((cat) => {
              const active = cat === selectedCategory;
              return (
                <TouchableOpacity
                  key={cat}
                  onPress={() => setSelectedCategory(cat)}
                  style={[styles.chip, active && styles.chipActive]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{cat}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {isLoading ? (
        <View style={styles.empty}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : filtered.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="musical-notes-outline" size={48} color={Colors.textLight} />
          <Text style={styles.emptyText}>No tracks available right now</Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => `track-${item.id}`}
          numColumns={2}
          columnWrapperStyle={{ gap: 14, paddingHorizontal: 16 }}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100, gap: 14 }}
          renderItem={({ item, index }) => {
            const isPlaying = playingId === item.id;
            const isLoading = loadingId === item.id;
            return (
              <TouchableOpacity
                style={styles.card}
                onPress={() => togglePlay(item)}
                activeOpacity={0.85}
              >
                <View>
                  <Cover coverUrl={item.coverUrl} index={index} size={170} />
                  <View style={styles.playBtn}>
                    {isLoading ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Ionicons name={isPlaying ? "pause" : "play"} size={20} color="#fff" />
                    )}
                  </View>
                  {item.duration ? (
                    <View style={styles.durationBadge}>
                      <Text style={styles.durationText}>{item.duration}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
                <Text style={styles.artist} numberOfLines={1}>{item.artist || item.category}</Text>
              </TouchableOpacity>
            );
          }}
          refreshing={isLoading}
          onRefresh={() => refetch()}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FAFAFA" },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  headerIconWrap: {
    width: 52, height: 52, borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.22)",
    alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderColor: "rgba(255,255,255,0.35)",
    marginBottom: 14,
  },
  headerTitle: { fontSize: 26, fontFamily: "Inter_700Bold", color: "#fff", letterSpacing: 0.3 },
  headerSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.9)", marginTop: 4 },
  chipsWrap: { paddingTop: 14, paddingBottom: 4 },
  chipsRow: { paddingHorizontal: 16, gap: 8 },
  chip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
    backgroundColor: "#fff", borderWidth: 1, borderColor: "#EEE",
  },
  chipActive: { backgroundColor: "#4C1D95", borderColor: "#4C1D95" },
  chipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 12 },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
  card: { width: 170 },
  playBtn: {
    position: "absolute", right: 10, bottom: 10,
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center", justifyContent: "center",
  },
  durationBadge: {
    position: "absolute", left: 10, top: 10,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: 10,
  },
  durationText: { fontSize: 11, fontFamily: "Inter_500Medium", color: "#fff" },
  title: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 8 },
  artist: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
});
