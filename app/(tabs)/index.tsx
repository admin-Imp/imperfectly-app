import React, { useState, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform, FlatList, Image, Modal, TextInput, KeyboardAvoidingView, Alert, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { parseISO, isToday, isTomorrow, format, isAfter, startOfDay } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { getApiUrl, apiRequest } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";
import { expertDisplayLabel } from "@/lib/expert";
import TopBar from "@/components/TopBar";
import { QueryError } from "@/components/QueryError";

function resolveUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

const DAILY_QUOTES: { text: string; sub: string }[] = [
  { text: "Progress is not linear, and that's okay.", sub: "Stay kind to yourself today." },
  { text: "You don't have to be perfect to be worthy of love and belonging.", sub: "Embrace who you are." },
  { text: "Rest is not a reward — it's a necessity.", sub: "Take a breath. You've earned it." },
  { text: "Small steps forward are still steps forward.", sub: "Every bit of effort counts." },
  { text: "Your feelings are valid, even when they're hard to explain.", sub: "Be gentle with yourself." },
  { text: "Healing isn't a straight line — it's a journey.", sub: "Trust the process." },
  { text: "You are allowed to be both a work in progress and a masterpiece.", sub: "Both are true at once." },
  { text: "It's okay to ask for help. Strength isn't doing it alone.", sub: "Reach out when you need it." },
  { text: "Today, just showing up is enough.", sub: "That takes courage too." },
  { text: "Your mental health matters as much as your physical health.", sub: "Prioritise yourself." },
  { text: "You've survived every difficult day so far.", sub: "You're stronger than you think." },
  { text: "Feelings are visitors — let them come and go.", sub: "Observe without judgment." },
  { text: "One day at a time. Sometimes, one hour at a time.", sub: "Take it at your own pace." },
  { text: "Be the friend to yourself that you are to others.", sub: "Self-compassion matters." },
  { text: "Growth happens outside of your comfort zone.", sub: "Celebrate each step out." },
  { text: "Breathe. You have survived hard moments before.", sub: "This too shall pass." },
  { text: "You don't need to earn your rest.", sub: "Rest is part of recovery." },
  { text: "Not every day needs to be productive. Some days, surviving is enough.", sub: "Give yourself grace." },
  { text: "Your worth is not measured by your output.", sub: "You are enough as you are." },
  { text: "It's okay to not be okay.", sub: "Acknowledging it is the first step." },
  { text: "Vulnerability is courage, not weakness.", sub: "Opening up takes strength." },
  { text: "You are doing better than you think.", sub: "Look how far you've come." },
  { text: "Peace begins with a pause.", sub: "Take a mindful moment today." },
  { text: "Comparison is the thief of joy.", sub: "Your journey is your own." },
  { text: "Asking for help is an act of self-love.", sub: "You don't have to carry it alone." },
  { text: "Every morning is a chance to begin again.", sub: "Today is a fresh start." },
  { text: "Be patient with yourself — you are learning.", sub: "Growth takes time." },
  { text: "Your thoughts don't define you. You define you.", sub: "You have the power to reframe." },
  { text: "Take care of your mind, and everything else will follow.", sub: "Mental wellness is the foundation." },
  { text: "Joy can coexist with struggle. Both are real.", sub: "Hold space for all your feelings." },
];

function getDailyQuote() {
  const now = new Date();
  const dayOfYear = Math.floor((now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 86400000);
  return DAILY_QUOTES[dayOfYear % DAILY_QUOTES.length];
}

const MUSIC_COLORS = ["#7B61FF", "#3B82F6", "#06B6D4", "#8B5CF6", "#EC4899", "#F59E0B"];
const DOC_COLORS = ["#E3F2FD", "#FFF0E6", "#F0EBFF", "#E8F5E9", "#FCE4EC", "#FFF3E0"];
const SVC_GRADIENTS: string[][] = [
  ["#0EA5E9", "#0369A1"],
  ["#22C55E", "#15803D"],
  ["#F97316", "#C2410C"],
  ["#06B6D4", "#0E7490"],
];
const PKG_GRADIENTS: string[][] = [
  ["#8B5CF6", "#6D28D9"],
  ["#EC4899", "#BE185D"],
  ["#F59E0B", "#B45309"],
  ["#14B8A6", "#0F766E"],
];

function MusicCover({ coverUrl, index, style }: { coverUrl?: string | null; index: number; style: any }) {
  const [imgError, setImgError] = useState(false);
  const url = resolveUrl(coverUrl);
  if (url && !imgError) {
    return <Image source={{ uri: url }} style={style} onError={() => setImgError(true)} />;
  }
  return (
    <LinearGradient
      colors={[MUSIC_COLORS[index % MUSIC_COLORS.length], MUSIC_COLORS[(index + 2) % MUSIC_COLORS.length]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={style}
    >
      <Ionicons name="musical-notes" size={28} color="rgba(255,255,255,0.6)" />
    </LinearGradient>
  );
}

export default function HomeScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const firstName = user?.fullName?.split(" ")[0] || "there";
  const dailyQuote = useMemo(() => getDailyQuote(), []);


  const { data: tracks = [] } = useQuery<any[]>({
    queryKey: ["/api/music"],
  });

  const { data: doctors = [] } = useQuery<any[]>({
    queryKey: ["/api/doctors"],
  });

  const { data: catalogue } = useQuery<{ experts: any[]; services: any[]; packages: any[] }>({
    queryKey: ["/api/search"],
  });
  const { data: serviceCatalogue = [] } = useQuery<any[]>({
    queryKey: ["/api/service-categories"],
  });
  const previewExperts = useMemo(() => (doctors ?? []).slice(0, 6), [doctors]);

  const [corpModalVisible, setCorpModalVisible] = useState(false);
  const [corpCode, setCorpCode] = useState("");
  const [corpLoading, setCorpLoading] = useState(false);

  const handleCorpCodeSubmit = async () => {
    if (!corpCode.trim()) { Alert.alert("Enter Code", "Please enter your unique corporate code."); return; }
    setCorpLoading(true);
    try {
      const resp = await apiRequest("POST", "/api/corporate/validate-code", { code: corpCode.trim().toUpperCase() });
      const company = await resp.json();
      setCorpLoading(false);
      setCorpModalVisible(false);
      setCorpCode("");
      router.push({ pathname: "/assessment/wellness" as any, params: { companyId: String(company.id), companyName: company.name } });
    } catch (err: any) {
      setCorpLoading(false);
      let msg = "The code you entered is not valid. Please check with your HR team and try again.";
      if (err?.message) {
        try { const j = JSON.parse(err.message.replace(/^\d+: /, "")); if (j?.error) msg = j.error; } catch {}
      }
      Alert.alert("Invalid Code", msg);
    }
  };
  const previewSubcategories = useMemo(() => {
    const flat: any[] = [];
    for (const cat of serviceCatalogue) {
      for (const sub of (cat.subcategories ?? [])) {
        flat.push({ ...sub, categoryName: cat.name, categoryIcon: cat.icon });
      }
    }
    return flat.slice(0, 6);
  }, [serviceCatalogue]);
  const previewPackages = useMemo(() => (catalogue?.packages ?? []).slice(0, 6), [catalogue]);

  const { data: appointments = [], isError: apptError, error: apptErrorObj, refetch: refetchAppts } = useQuery<any[]>({
    queryKey: ["/api/appointments/user", user?.id],
    enabled: !!user?.id,
    queryFn: async ({ signal }) => {
      if (!user?.id) return [];
      // apiRequest attaches the bearer token; the server now requires it
      // and ignores any client-supplied requesterId/userId param.
      const res = await apiRequestWithTimeout("GET", `/api/appointments/user/${user.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
  });

  const upcomingAppts = useMemo(() => {
    const today = startOfDay(new Date());
    return (appointments ?? [])
      .filter((a: any) => {
        if (!a?.appointmentDate) return false;
        if (a.status === "Cancelled") return false;
        try {
          const d = parseISO(a.appointmentDate);
          return isAfter(d, today) || isToday(d);
        } catch { return false; }
      })
      .sort((a: any, b: any) => a.appointmentDate.localeCompare(b.appointmentDate))
      .slice(0, 2);
  }, [appointments]);

  const doctorById = useMemo(() => {
    const map = new Map<number, any>();
    (doctors ?? []).forEach(d => map.set(d.id, d));
    return map;
  }, [doctors]);

  const formatApptDate = (iso: string): string => {
    try {
      const d = parseISO(iso);
      if (isToday(d)) return "Today";
      if (isTomorrow(d)) return "Tomorrow";
      return format(d, "EEE, MMM d");
    } catch { return iso; }
  };

  const modeIcon = (mode: string): keyof typeof Ionicons.glyphMap => {
    if (mode?.includes("Video")) return "videocam-outline";
    if (mode?.includes("Audio")) return "call-outline";
    if (mode?.includes("Chat")) return "chatbubble-outline";
    if (mode?.includes("Home")) return "home-outline";
    return "medical-outline";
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
          <View style={styles.quoteAccent} />
          <View style={styles.quoteContent}>
            <View style={styles.quoteLabelRow}>
              <Ionicons name="sunny-outline" size={13} color={Colors.primary} />
              <Text style={styles.quoteLabel}>Daily Reflection</Text>
            </View>
            <Text style={styles.quoteText}>"{dailyQuote.text}"</Text>
            <Text style={styles.quoteSub}>{dailyQuote.sub}</Text>
          </View>
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Upcoming Appointments</Text>
          {upcomingAppts.length > 0 && (
            <TouchableOpacity onPress={() => router.push("/appointments" as any)}>
              <Text style={styles.seeAll}>See All  <Ionicons name="chevron-forward" size={13} color={Colors.primary} /></Text>
            </TouchableOpacity>
          )}
        </View>

        {apptError ? (
          <QueryError
            error={apptErrorObj}
            onRetry={refetchAppts}
            title="Couldn't load appointments"
            style={styles.apptErrorWrap}
          />
        ) : upcomingAppts.length === 0 ? (
          <TouchableOpacity
            style={styles.emptyApptCard}
            onPress={() => router.push("/(tabs)/experts")}
            activeOpacity={0.85}
          >
            <View style={styles.emptyApptIcon}>
              <Ionicons name="calendar-outline" size={22} color={Colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.emptyApptTitle}>No upcoming appointments</Text>
              <Text style={styles.emptyApptSub}>Book a session with a mental health expert</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={Colors.textLight} />
          </TouchableOpacity>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.apptHScroll}
          >
            {upcomingAppts.map((a: any, idx: number) => (
              <TouchableOpacity
                key={a.id}
                style={[styles.apptCard, idx === 0 && styles.apptCardFirst]}
                onPress={() => router.push("/appointments" as any)}
                activeOpacity={0.8}
              >
                <View style={[styles.apptIconCircle, idx === 0 && styles.apptIconCircleFirst]}>
                  <Ionicons name={modeIcon(a.mode)} size={15} color={idx === 0 ? "#fff" : Colors.primary} />
                </View>
                <Text style={[styles.apptDateLabel, idx === 0 && styles.apptDateLabelFirst]}>{formatApptDate(a.appointmentDate)}</Text>
                <Text style={[styles.apptTimeLabel, idx === 0 && styles.apptTimeLabelFirst]}>{a.appointmentTime}</Text>
                <Text style={[styles.apptMode, idx === 0 && styles.apptModeFirst]} numberOfLines={1}>{a.mode ?? "Online"}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        <LinearGradient
          colors={["#4338CA", "#4F46E5", "#6366F1"]}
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

        {/* ---------- Browse Services CTA ---------- */}
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => router.push("/services" as any)}
          style={styles.ctaShadow}
        >
          <LinearGradient
            colors={["#FF8A4C", "#FF6B2C", "#E55A1B"] as any}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.ctaCard}
          >
            <View style={styles.ctaIconWrap}>
              <Ionicons name="grid" size={24} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.ctaTitle}>Browse Services</Text>
              <Text style={styles.ctaSub}>Pick a category — we'll assign the right expert.</Text>
            </View>
            <View style={styles.ctaChevron}>
              <Ionicons name="chevron-forward" size={18} color="#fff" />
            </View>
          </LinearGradient>
        </TouchableOpacity>

        {/* ---------- Our Packages CTA ---------- */}
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => router.push("/packages" as any)}
          style={styles.ctaShadow}
        >
          <LinearGradient
            colors={["#F59E0B", "#D97706", "#B45309"] as any}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.ctaCard}
          >
            <View style={styles.ctaIconWrap}>
              <Ionicons name="cube" size={24} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.ctaTitle}>Our Packages</Text>
              <Text style={styles.ctaSub}>Bundled plans for ongoing care & support.</Text>
            </View>
            <View style={styles.ctaChevron}>
              <Ionicons name="chevron-forward" size={18} color="#fff" />
            </View>
          </LinearGradient>
        </TouchableOpacity>

        {/* ---------- Visit Our Experts CTA ---------- */}
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => router.push("/doctors" as any)}
          style={styles.ctaShadow}
        >
          <LinearGradient
            colors={["#7C3AED", "#6D28D9", "#4C1D95"] as any}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.ctaCard}
          >
            <View style={styles.ctaIconWrap}>
              <Ionicons name="people" size={24} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.ctaTitle}>Visit Our Experts</Text>
              <Text style={styles.ctaSub}>Browse therapists, coaches & doctors — book directly.</Text>
            </View>
            <View style={styles.ctaChevron}>
              <Ionicons name="chevron-forward" size={18} color="#fff" />
            </View>
          </LinearGradient>
        </TouchableOpacity>

        {/* ---------- Corporate Programs ---------- */}
        <TouchableOpacity activeOpacity={0.9} style={styles.corpShadow} onPress={() => setCorpModalVisible(true)}>
          <LinearGradient
            colors={["#0D7377", "#14A085", "#1ABC9C"] as any}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.ctaCard}
          >
            <View style={styles.ctaIconWrap}>
              <Ionicons name="business" size={24} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.ctaTitle}>Corporate Programs</Text>
              <Text style={styles.ctaSub}>Quick employee stress and wellbeing assessment.</Text>
            </View>
            <View style={styles.ctaChevron}>
              <Ionicons name="chevron-forward" size={18} color="#fff" />
            </View>
          </LinearGradient>
        </TouchableOpacity>

        {/* ---------- Experts (hidden on home per request — kept for easy re-enable) ---------- */}
        {false && (<>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Our Experts</Text>
          <TouchableOpacity onPress={() => router.push("/doctors" as any)}>
            <Text style={styles.seeAll}>View More  <Ionicons name="chevron-forward" size={13} color={Colors.primary} /></Text>
          </TouchableOpacity>
        </View>
        {previewExperts.length > 0 ? (
          <FlatList
            data={previewExperts}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item: any) => `exp-${item.id}`}
            contentContainerStyle={styles.catList}
            renderItem={({ item, index }: { item: any; index: number }) => {
              const photo = resolveUrl(item.photoUrl);
              return (
                <TouchableOpacity
                  style={styles.expertCard}
                  onPress={() => router.push(`/doctors/${item.id}` as any)}
                  activeOpacity={0.85}
                >
                  <View style={[styles.expertPhotoWrap, { backgroundColor: DOC_COLORS[index % DOC_COLORS.length] }]}>
                    {photo ? (
                      <Image source={{ uri: photo }} style={styles.expertPhoto} />
                    ) : (
                      <Ionicons name="person" size={36} color={Colors.primary} />
                    )}
                    {item.rating ? (
                      <View style={styles.ratingBadge}>
                        <Ionicons name="star" size={10} color="#FBBF24" />
                        <Text style={styles.ratingBadgeText}>{Number(item.rating).toFixed(1)}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.expertName} numberOfLines={1}>{expertDisplayLabel(item)}</Text>
                  <Text style={styles.expertType} numberOfLines={1}>{item.expertType}</Text>
                  <View style={styles.cardFooter}>
                    <Text style={styles.cardFee}>₹{item.consultationFee ?? 0}</Text>
                    <Text style={styles.cardFeeLabel}> / session</Text>
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        ) : (
          <View style={styles.emptyMini}>
            <Text style={styles.emptyMiniText}>No experts available right now</Text>
          </View>
        )}
        </>)}

        {/* ---------- Services (hidden on home per request — kept for easy re-enable) ---------- */}
        {false && (<>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Services</Text>
          <TouchableOpacity onPress={() => router.push("/services" as any)}>
            <Text style={styles.seeAll}>View More  <Ionicons name="chevron-forward" size={13} color={Colors.primary} /></Text>
          </TouchableOpacity>
        </View>
        {previewSubcategories.length > 0 ? (
          <FlatList
            data={previewSubcategories}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item: any, idx: number) => `sub-${item?.id ?? idx}`}
            contentContainerStyle={styles.catList}
            renderItem={({ item, index }: { item: any; index: number }) => (
              <TouchableOpacity
                style={styles.svcCard}
                onPress={() => router.push({ pathname: "/services/subcategory/[id]", params: { id: String(item.id) } } as any)}
                activeOpacity={0.85}
              >
                <LinearGradient
                  colors={SVC_GRADIENTS[index % SVC_GRADIENTS.length] as any}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.svcHeader}
                >
                  <Ionicons name={(item.categoryIcon as any) || "medical-outline"} size={26} color="rgba(255,255,255,0.95)" />
                  {item.fee ? (
                    <View style={styles.svcPricePill}>
                      <Text style={styles.svcPriceText}>₹{item.fee}</Text>
                    </View>
                  ) : null}
                </LinearGradient>
                <View style={styles.svcBody}>
                  <Text style={styles.svcTitle} numberOfLines={2}>{item.name ?? "Service"}</Text>
                  <Text style={styles.svcDoctor} numberOfLines={1}>{item.categoryName} · {item.durationMins} mins</Text>
                </View>
              </TouchableOpacity>
            )}
          />
        ) : (
          <View style={styles.emptyMini}>
            <Text style={styles.emptyMiniText}>No services available right now</Text>
          </View>
        )}
        </>)}

        {/* ---------- Packages (hidden on home per request — kept for easy re-enable) ---------- */}
        {false && (<>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Packages</Text>
          <TouchableOpacity onPress={() => router.push("/(tabs)/music" as any)}>
            <Text style={styles.seeAll}>View More  <Ionicons name="chevron-forward" size={13} color={Colors.primary} /></Text>
          </TouchableOpacity>
        </View>
        {previewPackages.length > 0 ? (
          <FlatList
            data={previewPackages}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item: any, idx: number) => `pkg-${item?.pkg?.id ?? idx}`}
            contentContainerStyle={styles.catList}
            renderItem={({ item, index }: { item: any; index: number }) => {
              const pkg = item.pkg ?? item;
              const doctor = item.doctor;
              return (
                <TouchableOpacity
                  style={styles.svcCard}
                  onPress={() => router.push({ pathname: "/packages/[id]", params: { id: pkg.id } } as any)}
                  activeOpacity={0.85}
                >
                  <LinearGradient
                    colors={PKG_GRADIENTS[index % PKG_GRADIENTS.length] as any}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.svcHeader}
                  >
                    <Ionicons name="gift-outline" size={26} color="rgba(255,255,255,0.95)" />
                    {pkg.fee ? (
                      <View style={styles.svcPricePill}>
                        <Text style={styles.svcPriceText}>₹{pkg.fee}</Text>
                      </View>
                    ) : null}
                  </LinearGradient>
                  <View style={styles.svcBody}>
                    <Text style={styles.svcTitle} numberOfLines={2}>{pkg.name ?? pkg.title ?? "Package"}</Text>
                    {doctor ? (
                      <Text style={styles.svcDoctor} numberOfLines={1}>by {expertDisplayLabel(doctor)}</Text>
                    ) : pkg.sessionCount ? (
                      <Text style={styles.svcDoctor} numberOfLines={1}>{pkg.sessionCount} sessions</Text>
                    ) : null}
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        ) : (
          <View style={styles.emptyMini}>
            <Text style={styles.emptyMiniText}>No packages available right now</Text>
          </View>
        )}
        </>)}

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
              <MusicCover coverUrl={item.coverUrl} index={index} style={styles.musicCover} />
              <Text style={styles.musicTitle} numberOfLines={1}>{item.title}</Text>
              <Text style={styles.musicArtist} numberOfLines={1}>{item.artist}</Text>
            </TouchableOpacity>
          )}
        />

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Quick Actions</Text>
        </View>
        <View style={styles.quickActions}>
          <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/assessment")} activeOpacity={0.85}>
            <LinearGradient colors={["#FF8A4C", "#FF6B2C"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.quickGradient}>
              <View style={styles.quickIconWrap}>
                <Ionicons name="clipboard-outline" size={26} color="#fff" />
              </View>
              <Text style={styles.quickText}>Self{"\n"}Assessment</Text>
            </LinearGradient>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/(tabs)/mood")} activeOpacity={0.85}>
            <LinearGradient colors={["#7C3AED", "#6D28D9"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.quickGradient}>
              <View style={styles.quickIconWrap}>
                <Ionicons name="journal-outline" size={26} color="#fff" />
              </View>
              <Text style={styles.quickText}>Journal</Text>
            </LinearGradient>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickCard} onPress={() => router.push("/(tabs)/music")} activeOpacity={0.85}>
            <LinearGradient colors={["#0EA5E9", "#0369A1"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.quickGradient}>
              <View style={styles.quickIconWrap}>
                <Ionicons name="musical-notes-outline" size={26} color="#fff" />
              </View>
              <Text style={styles.quickText}>Music</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* ---------- Corporate Code Modal ---------- */}
      <Modal visible={corpModalVisible} animationType="fade" transparent onRequestClose={() => setCorpModalVisible(false)}>
        <KeyboardAvoidingView style={styles.corpOverlay} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={() => setCorpModalVisible(false)} />
          <View style={styles.corpModal}>
            <View style={styles.corpModalHeader}>
              <View style={styles.corpModalIcon}>
                <Ionicons name="business" size={22} color="#0D7377" />
              </View>
              <TouchableOpacity onPress={() => setCorpModalVisible(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={22} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.corpModalTitle}>Corporate Programs</Text>
            <Text style={styles.corpModalSub}>Enter the unique code provided by your organisation to access your corporate wellness program.</Text>
            <TextInput
              style={styles.corpCodeInput}
              placeholder="Enter your unique code"
              placeholderTextColor={Colors.textLight}
              value={corpCode}
              onChangeText={setCorpCode}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={[styles.corpSubmitBtn, corpLoading && { opacity: 0.7 }]}
              onPress={handleCorpCodeSubmit}
              disabled={corpLoading}
              activeOpacity={0.85}
            >
              {corpLoading
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.corpSubmitText}>Submit Code</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>


    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scrollContent: { padding: 20, paddingBottom: 40 },
  greetingSection: { marginBottom: 16, marginTop: 8 },
  greetingText: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  quoteCard: {
    flexDirection: "row", backgroundColor: "#fff", borderRadius: 18,
    marginBottom: 16, overflow: "hidden",
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 10, elevation: 2,
  },
  quoteAccent: { width: 4, backgroundColor: Colors.primary, borderRadius: 2 },
  quoteContent: { flex: 1, paddingHorizontal: 16, paddingVertical: 16 },
  quoteLabelRow: { flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 8 },
  quoteLabel: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary, textTransform: "uppercase", letterSpacing: 0.6 },
  quoteText: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, lineHeight: 23, marginBottom: 8 },
  quoteSub: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  feelingCard: { borderRadius: 20, paddingHorizontal: 20, paddingVertical: 22, marginBottom: 16 },
  feelingCardOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: 20, overflow: "hidden" },
  feelingCircle1: { position: "absolute", top: -30, right: -20, width: 120, height: 120, borderRadius: 60, backgroundColor: "rgba(255,255,255,0.12)" },
  feelingCircle2: { position: "absolute", bottom: -40, right: 40, width: 100, height: 100, borderRadius: 50, backgroundColor: "rgba(255,255,255,0.08)" },
  feelingTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 6 },
  feelingSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", marginBottom: 18 },
  feelingButtons: { flexDirection: "row", gap: 10 },
  feelingBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "#fff", paddingVertical: 12, paddingHorizontal: 8, borderRadius: 24 },
  feelingBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  browseServicesCard: {
    flexDirection: "row", alignItems: "center", gap: 14,
    backgroundColor: "#FFF8F2", borderRadius: 18, padding: 16, marginBottom: 16,
    borderWidth: 1, borderColor: "#FFE4D2",
  },
  browseServicesIcon: {
    width: 48, height: 48, borderRadius: 14, backgroundColor: "#FFF0E6",
    alignItems: "center", justifyContent: "center",
  },
  browseServicesTitle: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  browseServicesSub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  ctaShadow: {
    marginBottom: 14, borderRadius: 20,
    shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  ctaCard: {
    flexDirection: "row", alignItems: "center", gap: 14,
    borderRadius: 20, padding: 18,
  },
  ctaIconWrap: {
    width: 52, height: 52, borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.22)",
    alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderColor: "rgba(255,255,255,0.35)",
  },
  ctaTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: "#fff", letterSpacing: 0.2 },
  ctaSub: { fontSize: 12.5, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.92)", marginTop: 3, lineHeight: 17 },
  ctaChevron: {
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.22)",
    alignItems: "center", justifyContent: "center",
  },
  corpShadow: {
    marginBottom: 14, borderRadius: 20,
    shadowColor: "#0D7377", shadowOpacity: 0.28, shadowRadius: 14, shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  corpOverlay: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center", alignItems: "center", padding: 24,
  },
  corpModal: {
    backgroundColor: "#fff", borderRadius: 24, padding: 24, width: "100%",
    shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  corpModalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16 },
  corpModalIcon: {
    width: 46, height: 46, borderRadius: 14,
    backgroundColor: "#E8F8F7", alignItems: "center", justifyContent: "center",
  },
  corpModalTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 8 },
  corpModalSub: { fontSize: 13.5, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 20, marginBottom: 20 },
  corpCodeInput: {
    backgroundColor: "#F7F7F7", borderWidth: 1.5, borderColor: Colors.borderLight,
    borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14,
    fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary,
    letterSpacing: 2, marginBottom: 16,
  },
  corpSubmitBtn: {
    backgroundColor: "#0D7377", borderRadius: 14,
    paddingVertical: 15, alignItems: "center",
  },
  corpSubmitText: { fontSize: 15, fontFamily: "Inter_700Bold", color: "#fff" },
  portalCard: { borderRadius: 20, padding: 24, marginBottom: 24, overflow: "hidden" },
  portalTitle: { fontSize: 22, fontFamily: "Inter_700Bold", color: "#fff", marginBottom: 6 },
  portalSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.85)", lineHeight: 20, marginBottom: 20 },
  portalBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", paddingVertical: 12, paddingHorizontal: 24, borderRadius: 24, alignSelf: "flex-start" },
  portalBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  sectionTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  seeAll: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  musicList: { gap: 12, paddingRight: 4, marginBottom: 24 },
  catList: { gap: 12, paddingRight: 4, marginBottom: 24 },
  emptyMini: { backgroundColor: "#fff", borderRadius: 14, padding: 18, marginBottom: 24, alignItems: "center" },
  emptyMiniText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  expertCard: { width: 160, backgroundColor: "#fff", borderRadius: 16, padding: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  expertPhotoWrap: { width: "100%", height: 110, borderRadius: 12, alignItems: "center", justifyContent: "center", marginBottom: 10, overflow: "hidden", position: "relative" },
  expertPhoto: { width: "100%", height: "100%" },
  ratingBadge: { position: "absolute", top: 8, right: 8, flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 6, paddingVertical: 3, borderRadius: 10 },
  ratingBadgeText: { fontSize: 10, color: "#fff", fontFamily: "Inter_600SemiBold" },
  expertName: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  expertType: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 2 },
  cardFooter: { flexDirection: "row", alignItems: "baseline", marginTop: 8 },
  cardFee: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  cardFeeLabel: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  svcCard: { width: 180, backgroundColor: "#fff", borderRadius: 16, overflow: "hidden", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  svcHeader: { height: 90, padding: 12, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  svcPricePill: { backgroundColor: "rgba(255,255,255,0.95)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  svcPriceText: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  svcBody: { padding: 12 },
  svcTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, lineHeight: 18, minHeight: 36 },
  svcDoctor: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 4 },
  musicCard: { width: 140 },
  musicCover: { width: 140, height: 140, borderRadius: 16, alignItems: "center", justifyContent: "center", marginBottom: 8 },
  musicTitle: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  musicArtist: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  quickActions: { flexDirection: "row", gap: 12 },
  quickCard: {
    flex: 1, borderRadius: 18, overflow: "hidden",
    shadowColor: "#000", shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14, shadowRadius: 10, elevation: 4,
  },
  quickGradient: { flex: 1, paddingTop: 20, paddingBottom: 16, paddingHorizontal: 12, alignItems: "center", gap: 12 },
  quickIconWrap: {
    width: 52, height: 52, borderRadius: 26,
    backgroundColor: "rgba(255,255,255,0.22)",
    alignItems: "center", justifyContent: "center",
  },
  quickIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  quickText: { fontSize: 12, fontFamily: "Inter_700Bold", color: "#fff", textAlign: "center", lineHeight: 17 },
  rxBadge: { position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: "#E53935", alignItems: "center", justifyContent: "center", paddingHorizontal: 3, borderWidth: 1.5, borderColor: "#fff" },
  rxBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff", lineHeight: 13 },
  apptList: { gap: 10, marginBottom: 24 },
  apptHScroll: { paddingBottom: 20, paddingTop: 4, paddingLeft: 2, gap: 12 },
  apptCard: {
    width: 140, height: 130,
    backgroundColor: "#fff", borderRadius: 18,
    borderWidth: 1.5, borderColor: "#E8E0D8",
    paddingHorizontal: 13, paddingVertical: 13,
    justifyContent: "space-between",
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 6, elevation: 2,
  },
  apptCardFirst: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
    shadowColor: Colors.primary, shadowOpacity: 0.35, shadowRadius: 10, elevation: 5,
  },
  apptIconCircle: {
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center",
  },
  apptIconCircleFirst: { backgroundColor: "rgba(255,255,255,0.25)" },
  apptCardTop: { flexDirection: "column", padding: 12, gap: 3 },
  apptDateBox: { width: 80, alignItems: "center", justifyContent: "center" },
  apptDateLabel: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.primary },
  apptDateLabelFirst: { color: "#fff" },
  apptTimeLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  apptTimeLabelFirst: { color: "rgba(255,255,255,0.95)" },
  apptDivider: { width: 1, height: 36, backgroundColor: Colors.borderLight, marginHorizontal: 12 },
  apptInfo: { flex: 1 },
  apptDoctor: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  apptType: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  apptModeRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  apptMode: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  apptModeFirst: { color: "rgba(255,255,255,0.8)" },
  emptyApptCard: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 24,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2,
  },
  emptyApptIcon: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: "#FFF1E6", alignItems: "center", justifyContent: "center",
  },
  emptyApptTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  emptyApptSub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  doctorList: { gap: 12, paddingRight: 4, marginBottom: 24 },
  docCard: { width: 130, backgroundColor: "#fff", borderRadius: 16, padding: 12, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  docPhoto: { width: 60, height: 60, borderRadius: 30, marginBottom: 8 },
  docName: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  docType: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2, textAlign: "center" },
  docRatingRow: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 4 },
  docRating: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  docFee: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#43A047", marginTop: 2 },
  apptErrorWrap: { paddingTop: 0, marginBottom: 24 },
});
