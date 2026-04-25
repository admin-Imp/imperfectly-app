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
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100, paddingHorizontal: 16, gap: 10 }}
          renderItem={({ item, index }) => {
            const isPlaying = playingId === item.id;
            const isItemLoading = loadingId === item.id;
            return (
              <TouchableOpacity
                style={[styles.row, isPlaying && styles.rowActive]}
                onPress={() => togglePlay(item)}
                activeOpacity={0.85}
              >
                <Cover coverUrl={item.coverUrl} index={index} size={56} />
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
                  <View style={styles.rowMetaWrap}>
                    <Text style={styles.rowArtist} numberOfLines={1}>
                      {item.artist || item.category}
                    </Text>
                    {item.duration ? (
                      <>
                        <Text style={styles.rowDot}>·</Text>
                        <Text style={styles.rowDuration}>{item.duration}</Text>
                      </>
                    ) : null}
                  </View>
                </View>
                <View style={[styles.rowPlayBtn, isPlaying && styles.rowPlayBtnActive]}>
                  {isItemLoading ? (
                    <ActivityIndicator size="small" color={isPlaying ? "#fff" : Colors.primary} />
                  ) : (
                    <Ionicons
                      name={isPlaying ? "pause" : "play"}
                      size={18}
                      color={isPlaying ? "#fff" : Colors.primary}
                    />
                  )}
                </View>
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
  row: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: "#fff", borderRadius: 14, padding: 10,
    borderWidth: 1, borderColor: "#F0F0F0",
  },
  rowActive: { borderColor: "#7C3AED", backgroundColor: "#F5F3FF" },
  rowBody: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 14.5, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  rowMetaWrap: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3 },
  rowArtist: { fontSize: 12.5, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flexShrink: 1 },
  rowDot: { fontSize: 12.5, color: Colors.textLight },
  rowDuration: { fontSize: 12.5, fontFamily: "Inter_500Medium", color: Colors.textLight },
  rowPlayBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: "#FFF0E6",
    alignItems: "center", justifyContent: "center",
  },
  rowPlayBtnActive: { backgroundColor: "#7C3AED" },
});
