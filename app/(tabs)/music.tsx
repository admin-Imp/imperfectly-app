import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { useQuery } from "@tanstack/react-query";
import { Audio } from "expo-av";
import Slider from "@react-native-community/slider";
import Colors from "@/constants/colors";
import { apiRequest } from "@/lib/query-client";

const resolveUrl = (u?: string | null) => {
  if (!u) return undefined;
  return u;
};

const MUSIC_COLORS = ["#7C3AED", "#06B6D4", "#10B981", "#F59E0B", "#EC4899", "#3B82F6", "#8B5CF6", "#14B8A6"];

const SKIP_MS = 15_000;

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

function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0:00";
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function Cover({ coverUrl, index, size, radius }: { coverUrl?: string | null; index: number; size: number; radius?: number }) {
  const [imgError, setImgError] = useState(false);
  const url = resolveUrl(coverUrl);
  const r = radius ?? 16;
  if (url && !imgError) {
    return (
      <Image
        source={{ uri: url }}
        style={{ width: size, height: size, borderRadius: r }}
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
      style={{ width: size, height: size, borderRadius: r, alignItems: "center", justifyContent: "center" }}
    >
      <Ionicons name="musical-notes" size={size * 0.35} color="rgba(255,255,255,0.7)" />
    </LinearGradient>
  );
}

export default function CalmMusicScreen() {
  const insets = useSafeAreaInsets();
  const headerTopInset = Platform.OS === "web" ? Math.max(insets.top, 16) : Math.max(insets.top, 8);
  const navTabBarHeight = useBottomTabBarHeight();
  const tabBarHeight = Platform.OS === "web" ? 84 : navTabBarHeight;

  const { data: tracks = [], isLoading, refetch } = useQuery<Track[]>({
    queryKey: ["/api/music"],
  });

  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [currentIdx, setCurrentIdx] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seeking, setSeeking] = useState(false);

  const soundRef = useRef<Audio.Sound | null>(null);
  const seekingRef = useRef(false);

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

  const currentTrack = currentIdx !== null ? filtered[currentIdx] ?? null : null;

  async function unloadCurrent() {
    if (soundRef.current) {
      try { await soundRef.current.stopAsync(); } catch {}
      try { await soundRef.current.unloadAsync(); } catch {}
      soundRef.current = null;
    }
  }

  const playAt = useCallback(
    async (idx: number) => {
      const track = filtered[idx];
      if (!track || !track.audioUrl) return;
      setLoadingId(track.id);
      try {
        await unloadCurrent();
        setPosition(0);
        setDuration(0);
        const { sound } = await Audio.Sound.createAsync(
          { uri: track.audioUrl },
          { shouldPlay: true },
          (status) => {
            if (!status.isLoaded) return;
            if (!seekingRef.current) {
              setPosition(status.positionMillis ?? 0);
            }
            if (typeof status.durationMillis === "number") {
              setDuration(status.durationMillis);
            }
            setIsPlaying(!!status.isPlaying);
            if (status.didJustFinish) {
              // Auto-advance to next track if available
              setIsPlaying(false);
              setPosition(0);
              const next = idx + 1 < filtered.length ? idx + 1 : null;
              if (next !== null) {
                playAt(next);
              } else {
                unloadCurrent();
                setCurrentIdx(null);
              }
            }
          },
        );
        soundRef.current = sound;
        setCurrentIdx(idx);
        setIsPlaying(true);
        apiRequest("POST", `/api/music/${track.id}/play`).catch(() => {});
      } catch (err) {
        console.warn("Failed to play track:", err);
        setCurrentIdx(null);
        setIsPlaying(false);
      } finally {
        setLoadingId(null);
      }
    },
    [filtered],
  );

  async function togglePlayPause() {
    if (!soundRef.current) return;
    try {
      if (isPlaying) {
        await soundRef.current.pauseAsync();
        setIsPlaying(false);
      } else {
        await soundRef.current.playAsync();
        setIsPlaying(true);
      }
    } catch {}
  }

  async function handleRowPress(idx: number) {
    if (currentIdx === idx) {
      await togglePlayPause();
    } else {
      await playAt(idx);
    }
  }

  async function skip(deltaMs: number) {
    if (!soundRef.current || !duration) return;
    const target = Math.max(0, Math.min(duration, position + deltaMs));
    try {
      await soundRef.current.setPositionAsync(target);
      setPosition(target);
    } catch {}
  }

  async function playNext() {
    if (currentIdx === null) return;
    const next = currentIdx + 1 < filtered.length ? currentIdx + 1 : 0;
    await playAt(next);
  }

  async function playPrev() {
    if (currentIdx === null) return;
    // If we're more than 3s into a track, jump back to the start instead of going to prev track.
    if (position > 3000) {
      try {
        await soundRef.current?.setPositionAsync(0);
        setPosition(0);
      } catch {}
      return;
    }
    const prev = currentIdx - 1 >= 0 ? currentIdx - 1 : filtered.length - 1;
    await playAt(prev);
  }

  async function closePlayer() {
    await unloadCurrent();
    setCurrentIdx(null);
    setIsPlaying(false);
    setPosition(0);
    setDuration(0);
  }

  // Player bar height (used for FlatList bottom padding)
  const playerBarHeight = currentTrack ? 152 : 0;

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
          contentContainerStyle={{
            paddingTop: 12,
            paddingBottom: 100 + playerBarHeight,
            paddingHorizontal: 16,
            gap: 10,
          }}
          renderItem={({ item, index }) => {
            const isCurrent = currentIdx === index;
            const isThisPlaying = isCurrent && isPlaying;
            const isItemLoading = loadingId === item.id;
            return (
              <TouchableOpacity
                style={[styles.row, isCurrent && styles.rowActive]}
                onPress={() => handleRowPress(index)}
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
                <View style={[styles.rowPlayBtn, isThisPlaying && styles.rowPlayBtnActive]}>
                  {isItemLoading ? (
                    <ActivityIndicator size="small" color={isThisPlaying ? "#fff" : Colors.primary} />
                  ) : (
                    <Ionicons
                      name={isThisPlaying ? "pause" : "play"}
                      size={18}
                      color={isThisPlaying ? "#fff" : Colors.primary}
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

      {currentTrack && (
        <View style={[styles.player, { bottom: tabBarHeight }]}>
          <View style={styles.playerTop}>
            <Cover coverUrl={currentTrack.coverUrl} index={currentIdx ?? 0} size={40} radius={8} />
            <View style={styles.playerInfo}>
              <Text style={styles.playerTitle} numberOfLines={1}>{currentTrack.title}</Text>
              <Text style={styles.playerArtist} numberOfLines={1}>
                {currentTrack.artist || currentTrack.category}
              </Text>
            </View>
            <TouchableOpacity onPress={closePlayer} style={styles.playerClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close" size={20} color="rgba(255,255,255,0.85)" />
            </TouchableOpacity>
          </View>

          <View style={styles.seekRow}>
            <Text style={styles.seekTime}>{formatTime(position)}</Text>
            <Slider
              style={styles.slider}
              minimumValue={0}
              maximumValue={Math.max(duration, 1)}
              value={Math.min(position, Math.max(duration, 1))}
              minimumTrackTintColor="#fff"
              maximumTrackTintColor="rgba(255,255,255,0.25)"
              thumbTintColor="#fff"
              onSlidingStart={() => { seekingRef.current = true; setSeeking(true); }}
              onValueChange={(v) => { if (seekingRef.current) setPosition(v); }}
              onSlidingComplete={async (v) => {
                try {
                  await soundRef.current?.setPositionAsync(v);
                  setPosition(v);
                } catch {}
                seekingRef.current = false;
                setSeeking(false);
              }}
            />
            <Text style={styles.seekTime}>{formatTime(duration)}</Text>
          </View>

          <View style={styles.controls}>
            <TouchableOpacity onPress={() => skip(-SKIP_MS)} style={styles.ctrlBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="play-back" size={20} color="#fff" />
              <Text style={styles.ctrlSkipLbl}>15</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={playPrev} style={styles.ctrlBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="play-skip-back" size={26} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity onPress={togglePlayPause} style={styles.playBigBtn} activeOpacity={0.85}>
              <Ionicons name={isPlaying ? "pause" : "play"} size={28} color="#4C1D95" />
            </TouchableOpacity>
            <TouchableOpacity onPress={playNext} style={styles.ctrlBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="play-skip-forward" size={26} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => skip(SKIP_MS)} style={styles.ctrlBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="play-forward" size={20} color="#fff" />
              <Text style={styles.ctrlSkipLbl}>15</Text>
            </TouchableOpacity>
          </View>
        </View>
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

  // Sticky player bar — sits flush above the bottom tab bar
  player: {
    position: "absolute",
    left: 0,
    right: 0,
    backgroundColor: "#4C1D95",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 12,
  },
  playerTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  playerInfo: { flex: 1, minWidth: 0 },
  playerTitle: { fontSize: 13.5, fontFamily: "Inter_700Bold", color: "#fff" },
  playerArtist: { fontSize: 11, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.7)", marginTop: 1 },
  playerClose: { padding: 4 },

  seekRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  slider: { flex: 1, height: 22 },
  seekTime: { fontSize: 10.5, fontFamily: "Inter_500Medium", color: "rgba(255,255,255,0.85)", minWidth: 32, textAlign: "center" },

  controls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2, paddingHorizontal: 8 },
  ctrlBtn: { alignItems: "center", justifyContent: "center", width: 40, height: 40 },
  ctrlSkipLbl: { fontSize: 9, fontFamily: "Inter_700Bold", color: "rgba(255,255,255,0.85)", marginTop: -2 },
  playBigBtn: {
    width: 50, height: 50, borderRadius: 25,
    backgroundColor: "#fff",
    alignItems: "center", justifyContent: "center",
    shadowColor: "#000", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.18, shadowRadius: 6, elevation: 4,
  },
});
