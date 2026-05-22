import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Platform, Image, Alert, ActivityIndicator, Modal, TextInput,
  KeyboardAvoidingView, LayoutAnimation, UIManager, Animated,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { getApiUrl } from "@/lib/query-client";
import { apiRequestWithTimeout, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { RoleSwitcher } from "@/components/RoleSwitcher";
import { SwitchHintBanner } from "@/components/SwitchHintBanner";
import { MediaImage } from "@/components/MediaImage";
import { resolveMediaUrl } from "@/lib/media";

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const SYNTHETIC_EMAIL_DOMAIN = "no-email.imperfectly.local";
function isSyntheticEmail(e: string | null | undefined) {
  return !!e && e.toLowerCase().endsWith("@" + SYNTHETIC_EMAIL_DOMAIN);
}

const MODE_OPTIONS = ["Video Call", "Audio Call", "Chat", "In Clinic", "Home Visit"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TIME_SLOTS = [
  "8:00 AM", "8:30 AM", "9:00 AM", "9:30 AM", "10:00 AM", "10:30 AM",
  "11:00 AM", "11:30 AM", "12:00 PM", "12:30 PM", "1:00 PM", "1:30 PM",
  "2:00 PM", "2:30 PM", "3:00 PM", "3:30 PM", "4:00 PM", "4:30 PM",
  "5:00 PM", "5:30 PM", "6:00 PM", "6:30 PM", "7:00 PM", "7:30 PM",
];

type EditSection = "profile" | "specialties" | "skills" | "modes" | "languages" | "medical";

// ── CollapsibleCard ─────────────────────────────────────────────────────────
function CollapsibleCard({
  title, icon, defaultOpen = false, badge, onEdit, children,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  defaultOpen?: boolean;
  badge?: string | number;
  onEdit?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const rot = useRef(new Animated.Value(defaultOpen ? 1 : 0)).current;

  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    const next = !open;
    setOpen(next);
    Animated.timing(rot, {
      toValue: next ? 1 : 0,
      duration: 200,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  };

  const chevronRot = rot.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] });

  return (
    <View style={card.wrap}>
      <TouchableOpacity style={card.header} onPress={toggle} activeOpacity={0.85}>
        <View style={card.headerLeft}>
          <View style={card.iconWrap}>
            <Ionicons name={icon} size={16} color={Colors.primary} />
          </View>
          <Text style={card.title}>{title}</Text>
          {badge !== undefined && badge !== "" ? (
            <View style={card.badge}><Text style={card.badgeText}>{badge}</Text></View>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {onEdit ? (
            <TouchableOpacity
              onPress={e => { e.stopPropagation?.(); onEdit(); }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={card.editBtn}
              activeOpacity={0.75}
            >
              <Ionicons name="create-outline" size={13} color={Colors.primary} />
              <Text style={card.editBtnText}>Edit</Text>
            </TouchableOpacity>
          ) : null}
          <Animated.View style={{ transform: [{ rotate: chevronRot }] }}>
            <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
          </Animated.View>
        </View>
      </TouchableOpacity>
      {open ? (
        <View style={card.body}>
          <View style={card.divider} />
          {children}
        </View>
      ) : null}
    </View>
  );
}

// ── InfoRow ─────────────────────────────────────────────────────────────────
const InfoRow = ({ icon, label, value }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string | number | null | undefined;
}) => {
  if (value === null || value === undefined || value === "") return null;
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIcon}>
        <Ionicons name={icon} size={15} color={Colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue}>{String(value)}</Text>
      </View>
    </View>
  );
};

// ── TagEditor ────────────────────────────────────────────────────────────────
function TagEditor({ tags, setTags }: { tags: string[]; setTags: (t: string[]) => void }) {
  const [input, setInput] = useState("");
  const add = () => {
    const trimmed = input.trim();
    if (!trimmed || tags.includes(trimmed)) { setInput(""); return; }
    setTags([...tags, trimmed]);
    setInput("");
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={em.tagsWrap}>
        {tags.length === 0
          ? <Text style={em.emptyTagHint}>No items yet. Add one below.</Text>
          : tags.map((t, i) => (
            <View key={i} style={em.tagChip}>
              <Text style={em.tagChipText}>{t}</Text>
              <TouchableOpacity onPress={() => setTags(tags.filter((_, j) => j !== i))} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                <Ionicons name="close-circle" size={16} color={Colors.primary} />
              </TouchableOpacity>
            </View>
          ))
        }
      </View>
      <View style={em.addRow}>
        <TextInput
          style={em.addInput}
          value={input}
          onChangeText={setInput}
          placeholder="Type and press Add…"
          placeholderTextColor={Colors.textLight}
          onSubmitEditing={add}
          returnKeyType="done"
          autoCapitalize="words"
        />
        <TouchableOpacity style={em.addBtn} onPress={add} activeOpacity={0.85}>
          <Text style={em.addBtnText}>Add</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ── SectionEditModal ─────────────────────────────────────────────────────────
function SectionEditModal({
  section,
  expert,
  onClose,
  onSaved,
}: {
  section: EditSection | null;
  expert: any;
  onClose: () => void;
  onSaved: (data: any) => void;
}) {
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { updateExpert } = useAuth();
  const [error, setError] = useState("");

  // Profile fields
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [city, setCity] = useState("");
  const [pincode, setPincode] = useState("");

  // Tag-based fields
  const [tags, setTags] = useState<string[]>([]);

  // Modes
  const [modes, setModes] = useState<string[]>([]);

  // Medical Record fields
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [stampUri, setStampUri] = useState<string | null>(null);
  const [stampUploading, setStampUploading] = useState(false);

  // Reset state whenever section changes (also clears any stale error)
  useEffect(() => {
    setError("");
    setStampUploading(false);
    if (!section || !expert) return;
    if (section === "profile") {
      setName(expert.name ?? "");
      setArea(expert.area ?? "");
      setCity(expert.city ?? "");
      setPincode(expert.pincode ?? "");
    } else if (section === "specialties") {
      setTags(expert.specialties ?? []);
    } else if (section === "skills") {
      setTags(expert.skills ?? []);
    } else if (section === "languages") {
      setTags(expert.languages ?? []);
    } else if (section === "modes") {
      setModes(expert.consultationModes ?? []);
    } else if (section === "medical") {
      setRegistrationNumber(expert.registrationNumber ?? "");
      setStampUri(expert.stampUrl ? resolveMediaUrl(expert.stampUrl) : null);
    }
  }, [section]);

  const pickStamp = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert("Permission needed", "Please allow photo library access."); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: "images", quality: 0.8, allowsEditing: false });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setError("");
    setStampUri(asset.uri);
    setStampUploading(true);
    try {
      const formData = new FormData();
      if (Platform.OS === "web") {
        const blobRes = await fetch(asset.uri);
        const blob = await blobRes.blob();
        formData.append("stamp", blob, "stamp.jpg");
      } else {
        formData.append("stamp", { uri: asset.uri, name: "stamp.jpg", type: asset.mimeType ?? "image/jpeg" } as any);
      }
      const apiBase = getApiUrl();
      const { default: AsyncStorage } = await import("@react-native-async-storage/async-storage");
      const token = await AsyncStorage.getItem("expertToken");
      const res = await fetch(new URL("/api/expert/stamp", apiBase).toString(), {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      if (res.ok) {
        const data = await res.json();
        const resolved = resolveMediaUrl(data.url);
        setStampUri(resolved);
        updateExpert({ stampUrl: data.url });
        qc.invalidateQueries({ queryKey: ["/api/expert/me"] });
      } else {
        Alert.alert("Upload failed", "Could not upload stamp. Try again.");
      }
    } catch {
      Alert.alert("Upload failed", "Could not upload stamp. Try again.");
    } finally {
      setStampUploading(false);
    }
  };

  const mutation = useMutation({
    mutationFn: async () => {
      let payload: Record<string, any> = {};
      if (section === "profile") {
        if (!name.trim()) throw new Error("Name is required");
        payload = { name: name.trim(), area: area.trim() || null, city: city.trim() || null, pincode: pincode.trim() || null };
      } else if (section === "specialties") {
        payload = { specialties: tags };
      } else if (section === "skills") {
        payload = { skills: tags };
      } else if (section === "languages") {
        payload = { languages: tags };
      } else if (section === "modes") {
        payload = { consultationModes: modes };
      } else if (section === "medical") {
        const regNum = registrationNumber.trim();
        if (regNum) payload.registrationNumber = regNum;
        else payload.registrationNumber = null;
      }
      const res = await apiRequestWithTimeout("PUT", "/api/expert/profile", payload);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as any).error || "Failed to save");
      }
      return res.json();
    },
    onSuccess: (data: any) => {
      const { password: _, ...safe } = data ?? {};
      qc.invalidateQueries({ queryKey: ["/api/expert/me"] });
      onSaved(safe);
    },
    onError: (e: any) => setError(isTimeoutError(e) ? TIMEOUT_MESSAGE : (e.message || "Something went wrong")),
  });

  const sectionTitle: Record<EditSection, string> = {
    profile: "Edit Profile",
    specialties: "Edit Specialties",
    skills: "Edit Skills",
    modes: "Edit Consultation Modes",
    languages: "Edit Languages",
    medical: "Edit Medical Record",
  };

  const bottomPad = Platform.OS === "web" ? 34 : insets.bottom;

  return (
    <Modal
      visible={!!section}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={[em.container, { paddingBottom: bottomPad }]}>
          {/* Header */}
          <View style={em.header}>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close" size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
            <Text style={em.headerTitle}>{section ? sectionTitle[section] : ""}</Text>
            <View style={{ width: 30 }} />
          </View>

          <ScrollView
            contentContainerStyle={em.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Profile section */}
            {section === "profile" ? (
              <View style={{ gap: 14 }}>
                <View style={em.fieldGroup}>
                  <Text style={em.label}>Full Name</Text>
                  <TextInput
                    style={em.input}
                    value={name}
                    onChangeText={setName}
                    placeholder="Dr. Sarah Patel"
                    placeholderTextColor={Colors.textLight}
                    autoCapitalize="words"
                  />
                </View>
                <View style={em.fieldGroup}>
                  <Text style={em.label}>Area</Text>
                  <TextInput
                    style={em.input}
                    value={area}
                    onChangeText={setArea}
                    placeholder="Bandra West"
                    placeholderTextColor={Colors.textLight}
                  />
                </View>
                <View style={em.fieldGroup}>
                  <Text style={em.label}>City</Text>
                  <TextInput
                    style={em.input}
                    value={city}
                    onChangeText={setCity}
                    placeholder="Mumbai"
                    placeholderTextColor={Colors.textLight}
                  />
                </View>
                <View style={em.fieldGroup}>
                  <Text style={em.label}>Pincode</Text>
                  <TextInput
                    style={em.input}
                    value={pincode}
                    onChangeText={setPincode}
                    placeholder="400050"
                    placeholderTextColor={Colors.textLight}
                    keyboardType="number-pad"
                  />
                </View>
              </View>
            ) : null}

            {/* Tag-based sections */}
            {(section === "specialties" || section === "skills" || section === "languages") ? (
              <TagEditor tags={tags} setTags={setTags} />
            ) : null}

            {/* Consultation modes */}
            {section === "modes" ? (
              <View style={em.modesWrap}>
                {MODE_OPTIONS.map(m => {
                  const active = modes.includes(m);
                  return (
                    <TouchableOpacity
                      key={m}
                      style={[em.modeChip, active && em.modeChipActive]}
                      onPress={() => setModes(prev => prev.includes(m) ? prev.filter(x => x !== m) : [...prev, m])}
                      activeOpacity={0.85}
                    >
                      {active
                        ? <Ionicons name="checkmark-circle" size={18} color="#fff" />
                        : <Ionicons name="ellipse-outline" size={18} color={Colors.textSecondary} />
                      }
                      <Text style={[em.modeChipText, active && em.modeChipTextActive]}>{m}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            {/* Medical Record */}
            {section === "medical" ? (
              <View style={{ gap: 14 }}>
                <View style={em.fieldGroup}>
                  <Text style={em.label}>Expert Registration Number</Text>
                  <TextInput
                    style={em.input}
                    value={registrationNumber}
                    onChangeText={setRegistrationNumber}
                    placeholder="e.g. MCI-12345-2019"
                    placeholderTextColor={Colors.textLight}
                    autoCapitalize="characters"
                  />
                </View>

                <View style={em.fieldGroup}>
                  <Text style={em.label}>Expert Stamp</Text>
                  <TouchableOpacity
                    style={em.stampUploadBox}
                    onPress={pickStamp}
                    activeOpacity={0.8}
                    disabled={stampUploading}
                  >
                    {stampUploading ? (
                      <ActivityIndicator color={Colors.primary} size="small" />
                    ) : stampUri ? (
                      <View style={em.stampPreviewWrap}>
                        <Image source={{ uri: stampUri }} style={em.stampPreview} resizeMode="contain" />
                        <View style={em.stampChangeOverlay}>
                          <Ionicons name="camera-outline" size={16} color="#fff" />
                          <Text style={em.stampChangeText}>Change</Text>
                        </View>
                      </View>
                    ) : (
                      <View style={em.stampPlaceholder}>
                        <Ionicons name="cloud-upload-outline" size={28} color={Colors.primary} />
                        <Text style={em.stampPlaceholderText}>Tap to upload stamp</Text>
                        <Text style={em.stampPlaceholderSub}>PNG or JPG — white background preferred</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {error ? <Text style={em.error}>{error}</Text> : null}

            {/* Save button */}
            <TouchableOpacity
              style={[em.saveBtn, mutation.isPending && { opacity: 0.6 }]}
              onPress={() => mutation.mutate()}
              disabled={mutation.isPending}
              activeOpacity={0.85}
            >
              {mutation.isPending
                ? <ActivityIndicator color="#fff" size="small" />
                : <>
                    <Ionicons name="save-outline" size={16} color="#fff" />
                    <Text style={em.saveBtnText}>Save Changes</Text>
                  </>
              }
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Main screen ──────────────────────────────────────────────────────────────
export default function ExpertProfile() {
  const { expert, logout, updateExpert, expertPushBlocked } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === "web" ? 67 : insets.top;
  const qc = useQueryClient();

  const [editSection, setEditSection] = useState<EditSection | null>(null);

  // ── Schedule state ───────────────────────────────────────────────────────
  const initial = useMemo(() => {
    const av = (expert?.availability as Record<string, string[]> | undefined) ?? {};
    const out: Record<string, Set<string>> = {};
    for (const d of DAYS) out[d] = new Set(av[d] ?? []);
    return out;
  }, [expert?.availability]);

  const [schedule, setSchedule] = useState<Record<string, Set<string>>>(initial);
  const [activeDay, setActiveDay] = useState<string>(DAYS[0]);
  useEffect(() => { setSchedule(initial); }, [initial]);

  const isDirty = useMemo(() => {
    for (const d of DAYS) {
      const a = Array.from(schedule[d] ?? []).sort();
      const b = Array.from(initial[d] ?? []).sort();
      if (a.length !== b.length) return true;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
    }
    return false;
  }, [schedule, initial]);

  const toggleSlot = (day: string, slot: string) => {
    setSchedule(prev => {
      const next = { ...prev };
      const set = new Set(next[day]);
      if (set.has(slot)) set.delete(slot); else set.add(slot);
      next[day] = set;
      return next;
    });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const availability: Record<string, string[]> = {};
      for (const d of DAYS) {
        const list = Array.from(schedule[d] ?? []);
        if (list.length > 0) {
          list.sort((a, b) => TIME_SLOTS.indexOf(a) - TIME_SLOTS.indexOf(b));
          availability[d] = list;
        }
      }
      const res = await apiRequestWithTimeout("PUT", "/api/expert/availability", { availability });
      return res.json();
    },
    onSuccess: (data: any) => {
      updateExpert({ availability: data.availability });
      qc.invalidateQueries({ queryKey: ["/api/expert/me"] });
      if (Platform.OS === "web") window.alert("Schedule saved");
      else Alert.alert("Saved", "Your schedule has been updated.");
    },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Failed to save schedule");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const resetSchedule = () => setSchedule(initial);
  const dayCount = (d: string) => schedule[d]?.size ?? 0;
  const totalScheduledSlots = DAYS.reduce((acc, d) => acc + dayCount(d), 0);

  // ── Referred patients ─────────────────────────────────────────────────────
  const { data: referredPatients = [] } = useQuery<any[]>({
    queryKey: ["/api/expert/referred-patients"],
  });

  const handleLogout = async () => {
    const proceed = async () => { await logout(); router.replace("/(auth)/login"); };
    if (Platform.OS === "web") {
      if (window.confirm("Sign out of your expert account?")) await proceed();
    } else {
      Alert.alert("Sign Out", "Are you sure you want to sign out?", [
        { text: "Cancel", style: "cancel" },
        { text: "Sign Out", style: "destructive", onPress: proceed },
      ]);
    }
  };

  const photoUrl = resolveMediaUrl(expert?.photoUrl as any);
  const initials = (expert?.name || "Dr")
    .split(" ").filter(Boolean).slice(0, 2)
    .map((p: string) => p[0]).join("").toUpperCase();

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Header card */}
        <View style={styles.headerCard}>
          {photoUrl ? (
            <MediaImage
              source={{ uri: photoUrl }}
              style={styles.avatar}
              fallbackElement={
                <View style={[styles.avatar, styles.avatarFallback]}>
                  <Text style={styles.avatarInitials}>{initials}</Text>
                </View>
              }
            />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Text style={styles.avatarInitials}>{initials}</Text>
            </View>
          )}
          <Text style={styles.name}>{expert?.name || "Expert"}</Text>
          <Text style={styles.role}>{expert?.expertType}</Text>
          {expert?.email && !isSyntheticEmail(expert.email)
            ? <Text style={styles.email}>{expert.email}</Text>
            : null}
        </View>

        {isSyntheticEmail(expert?.email) ? (
          <TouchableOpacity
            style={styles.emailWarning}
            onPress={() => router.push("/(expert)/edit-profile" as any)}
            activeOpacity={0.85}
            testID="expert-add-email-banner"
          >
            <Ionicons name="warning-outline" size={18} color="#8A4B00" />
            <View style={{ flex: 1 }}>
              <Text style={styles.emailWarningTitle}>Add a real email address</Text>
              <Text style={styles.emailWarningBody}>
                Your account uses a placeholder. Add your email so you can receive password-reset links.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#8A4B00" />
          </TouchableOpacity>
        ) : null}

        {expertPushBlocked ? (
          <View style={styles.pushBlockedBanner} testID="expert-push-blocked-banner">
            <Ionicons name="notifications-off-outline" size={18} color="#5A3E00" />
            <View style={{ flex: 1 }}>
              <Text style={styles.pushBlockedTitle}>Push notifications unavailable</Text>
              <Text style={styles.pushBlockedBody}>
                Your expert account hasn{"'"}t been linked to a user profile yet. Contact your administrator to complete account pairing.
              </Text>
            </View>
          </View>
        ) : null}

        {/* Wallet */}
        <TouchableOpacity style={styles.walletBtn} onPress={() => router.push("/(expert)/wallet" as any)} activeOpacity={0.85}>
          <View style={styles.walletBtnLeft}>
            <View style={styles.walletBtnIcon}>
              <Ionicons name="wallet-outline" size={18} color="#fff" />
            </View>
            <Text style={styles.walletBtnText}>My Wallet</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.7)" />
        </TouchableOpacity>

        <RoleSwitcher from="expert" />
        <SwitchHintBanner forRole="expert" />

        {/* Quick stats */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{expert?.experienceYears ?? 0}</Text>
            <Text style={styles.statLabel}>Years</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{expert?.rating ?? "—"}</Text>
            <Text style={styles.statLabel}>Rating</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>₹{expert?.consultationFee ?? 0}</Text>
            <Text style={styles.statLabel}>Fee</Text>
          </View>
        </View>

        {/* ── Collapsible sections ──────────────────────────────────────── */}

        <CollapsibleCard
          title="Personal Details"
          icon="person-circle-outline"
          defaultOpen
          onEdit={() => setEditSection("profile")}
        >
          <InfoRow icon="card-outline" label="Expert ID" value={expert?.displayCode || expert?.doctorId} />
          <InfoRow icon="person-outline" label="Registered Name" value={expert?.name} />
          <InfoRow icon="location-outline" label="Location" value={[expert?.area, expert?.city].filter(Boolean).join(", ")} />
          <InfoRow icon="pin-outline" label="Pincode" value={expert?.pincode} />
        </CollapsibleCard>

        <CollapsibleCard
          title="Medical Record"
          icon="medkit-outline"
          onEdit={() => setEditSection("medical")}
        >
          <InfoRow
            icon="ribbon-outline"
            label="Registration Number"
            value={expert?.registrationNumber || undefined}
          />
          {expert?.stampUrl ? (
            <View style={{ paddingTop: 12 }}>
              <Text style={[styles.infoLabel, { marginBottom: 8 }]}>Expert Stamp</Text>
              <MediaImage
                source={{ uri: resolveMediaUrl(expert.stampUrl) ?? undefined }}
                style={styles.stampThumb}
                resizeMode="contain"
                fallbackElement={
                  <View style={[styles.stampThumb, styles.stampUnavailable]}>
                    <Ionicons name="image-outline" size={24} color={Colors.textLight} />
                    <Text style={styles.stampUnavailableText}>Stamp unavailable</Text>
                  </View>
                }
              />
            </View>
          ) : (
            <View style={{ paddingTop: 12 }}>
              <Text style={[styles.infoLabel, { marginBottom: 6 }]}>Expert Stamp</Text>
              <Text style={styles.emptyHint}>No stamp uploaded yet.</Text>
            </View>
          )}
        </CollapsibleCard>

        {(expert?.specialties?.length ?? 0) > 0 ? (
          <CollapsibleCard
            title="Specialties"
            icon="star-outline"
            badge={expert.specialties.length}
            onEdit={() => setEditSection("specialties")}
          >
            <View style={styles.tagsBox}>
              {expert.specialties.map((s: string, i: number) => (
                <View key={i} style={styles.tag}><Text style={styles.tagText}>{s}</Text></View>
              ))}
            </View>
          </CollapsibleCard>
        ) : (
          <CollapsibleCard title="Specialties" icon="star-outline" onEdit={() => setEditSection("specialties")}>
            <Text style={styles.emptyHint}>No specialties added yet.</Text>
          </CollapsibleCard>
        )}

        {(expert?.skills?.length ?? 0) > 0 ? (
          <CollapsibleCard
            title="Skills"
            icon="flash-outline"
            badge={expert.skills.length}
            onEdit={() => setEditSection("skills")}
          >
            <View style={styles.tagsBox}>
              {expert.skills.map((s: string, i: number) => (
                <View key={i} style={styles.tag}><Text style={styles.tagText}>{s}</Text></View>
              ))}
            </View>
          </CollapsibleCard>
        ) : (
          <CollapsibleCard title="Skills" icon="flash-outline" onEdit={() => setEditSection("skills")}>
            <Text style={styles.emptyHint}>No skills added yet.</Text>
          </CollapsibleCard>
        )}

        {(expert?.consultationModes?.length ?? 0) > 0 ? (
          <CollapsibleCard
            title="Consultation Modes"
            icon="videocam-outline"
            onEdit={() => setEditSection("modes")}
          >
            <View style={styles.tagsBox}>
              {expert.consultationModes.map((s: string, i: number) => (
                <View key={i} style={[styles.tag, { backgroundColor: "#FFF0E6", borderColor: "#FFD0B0" }]}>
                  <Text style={[styles.tagText, { color: Colors.primary }]}>{s}</Text>
                </View>
              ))}
            </View>
          </CollapsibleCard>
        ) : (
          <CollapsibleCard title="Consultation Modes" icon="videocam-outline" onEdit={() => setEditSection("modes")}>
            <Text style={styles.emptyHint}>No consultation modes set.</Text>
          </CollapsibleCard>
        )}

        {(expert?.languages?.length ?? 0) > 0 ? (
          <CollapsibleCard
            title="Languages"
            icon="language-outline"
            badge={expert.languages.length}
            onEdit={() => setEditSection("languages")}
          >
            <View style={styles.tagsBox}>
              {expert.languages.map((s: string, i: number) => (
                <View key={i} style={styles.tag}><Text style={styles.tagText}>{s}</Text></View>
              ))}
            </View>
          </CollapsibleCard>
        ) : (
          <CollapsibleCard title="Languages" icon="language-outline" onEdit={() => setEditSection("languages")}>
            <Text style={styles.emptyHint}>No languages added yet.</Text>
          </CollapsibleCard>
        )}

        {/* Referred Patients */}
        <CollapsibleCard
          title="Referred Patients"
          icon="people-outline"
          badge={referredPatients.length > 0 ? referredPatients.length : undefined}
        >
          {referredPatients.length === 0 ? (
            <Text style={styles.emptyHint}>No patients have been referred to you yet.</Text>
          ) : (
            <View style={{ gap: 10 }}>
              {referredPatients.map((p: any) => {
                const nameStr: string = p.patientName || "Patient";
                const parts = nameStr.trim().split(/\s+/);
                const initStr = parts.length >= 2
                  ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
                  : nameStr.slice(0, 2).toUpperCase();
                return (
                  <TouchableOpacity
                    key={p.referralId}
                    activeOpacity={0.8}
                    style={styles.referredRow}
                    onPress={() => router.push({
                      pathname: "/(expert)/referred-patient-detail" as any,
                      params: {
                        userId: p.patientUserId,
                        name: p.patientName || "Patient",
                        age: p.patientAge ?? "",
                      },
                    })}
                  >
                    <View style={styles.referredAvatar}>
                      <Text style={styles.referredAvatarText}>{initStr}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.referredName}>{p.patientName || "Unknown"}</Text>
                      <Text style={styles.referredMeta}>
                        {[p.patientAge ? `${p.patientAge} yrs` : null, p.patientCity].filter(Boolean).join(" · ") || p.patientEmail || "—"}
                      </Text>
                    </View>
                    <View style={styles.referredBadge}>
                      <Text style={styles.referredBadgeText}>Referred</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </CollapsibleCard>

        {/* Schedule */}
        <CollapsibleCard
          title="Schedule"
          icon="calendar-outline"
          badge={totalScheduledSlots > 0 ? `${totalScheduledSlots} slots` : undefined}
        >
          <Text style={styles.scheduleSubtitle}>Set the time slots you're available each day</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow} style={styles.dayRowWrap}>
            {DAYS.map(d => {
              const active = activeDay === d;
              const count = dayCount(d);
              return (
                <TouchableOpacity key={d} onPress={() => setActiveDay(d)} style={[styles.dayChip, active && styles.dayChipActive]} activeOpacity={0.85}>
                  <Text style={[styles.dayChipText, active && styles.dayChipTextActive]}>{d.slice(0, 3)}</Text>
                  {count > 0 && (
                    <View style={[styles.countBadge, active && styles.countBadgeActive]}>
                      <Text style={[styles.countBadgeText, active && styles.countBadgeTextActive]}>{count}</Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <Text style={styles.dayLabel}>{activeDay} — tap to toggle slots</Text>
          <View style={styles.slotGrid}>
            {TIME_SLOTS.map(slot => {
              const selected = schedule[activeDay]?.has(slot);
              return (
                <TouchableOpacity key={slot} onPress={() => toggleSlot(activeDay, slot)} style={[styles.slot, selected && styles.slotSelected]} activeOpacity={0.85}>
                  <Text style={[styles.slotText, selected && styles.slotTextSelected]}>{slot}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.actionsRow}>
            <TouchableOpacity onPress={resetSchedule} style={styles.resetBtn} disabled={!isDirty} activeOpacity={0.85}>
              <Text style={[styles.resetText, !isDirty && { opacity: 0.4 }]}>Reset</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => saveMutation.mutate()}
              style={[styles.saveBtn, (!isDirty || saveMutation.isPending) && styles.saveBtnDisabled]}
              disabled={!isDirty || saveMutation.isPending}
              activeOpacity={0.85}
            >
              {saveMutation.isPending
                ? <ActivityIndicator color="#fff" size="small" />
                : <><Ionicons name="save-outline" size={15} color="#fff" /><Text style={styles.saveText}>Save Changes</Text></>
              }
            </TouchableOpacity>
          </View>
        </CollapsibleCard>

        {/* Privacy Policy */}
        <CollapsibleCard title="Privacy Policy" icon="shield-checkmark-outline">
          <Text style={styles.policyText}>
            <Text style={styles.policyHeading}>PROFESSIONAL PLATFORM ENGAGEMENT AGREEMENT{"\n"}</Text>
            {"This Agreement\n"}
            {"This Professional Platform Engagement Agreement (\"Agreement\") is entered into on the date when the Expert access is activated, and between Imperfectly Tech Private Limited (\"Company\" or \"Platform\") & the \"Professional or Expert\"\n\n"}
            {"The Company and the Professional shall collectively be referred to as the \"Parties\".\n\n"}

            <Text style={styles.policyHeading}>{"1. PURPOSE\n"}</Text>
            {"Imperfectly Tech operates a digital mental health and wellness platform that enables psychologists, psychiatrists, therapists, and mental health professionals to manage appointments, scheduling, patient records, payments, assessments, communication, engagement tools, reports, and related services.\n\n"}
            {"The Professional agrees to use the Platform for providing services to clients under the terms of this Agreement.\n\n"}

            <Text style={styles.policyHeading}>{"2. CLIENT SOURCING\n"}</Text>
            {"Clients may originate from either:\n\n"}
            {"    1. Clients referred/generated by Imperfectly Tech; or\n"}
            {"    2. Existing/personal clients of the Professional using the Platform.\n\n"}
            {"The Professional may onboard personal clients onto the Platform for:\n\n"}
            {"    •   Appointment booking\n"}
            {"    •   Scheduling\n"}
            {"    •   Session management\n"}
            {"    •   Payment collection\n"}
            {"    •   Digital records\n"}
            {"    •   Assessments and tools\n"}
            {"    •   Patient engagement features\n"}
            {"    •   Reports and follow-ups\n"}
            {"    •   Communication and reminders\n\n"}
            {"The Company may also provide clients/leads through its marketing, institutional partnerships, campaigns, or platform network.\n\n"}

            <Text style={styles.policyHeading}>{"3. PLATFORM SERVICES\n"}</Text>
            {"The Platform may provide:\n\n"}
            {"    •   Appointment and calendar management\n"}
            {"    •   Video/audio consultation tools\n"}
            {"    •   Patient database and record management\n"}
            {"    •   Assessments and engagement tools\n"}
            {"    •   AI-supported workflow tools\n"}
            {"    •   Automated reminders and communication\n"}
            {"    •   Payment processing\n"}
            {"    •   Analytics and reporting\n"}
            {"    •   Corporate and institutional access\n"}
            {"    •   Wellness and engagement features\n\n"}
            {"The Company may update, modify, add, or discontinue features at its discretion while ensuring no client service is affected.\n\n"}

            <Text style={styles.policyHeading}>{"4. PROFESSIONAL OBLIGATIONS\n"}</Text>
            {"The Professional agrees to:\n\n"}
            {"    •   Maintain valid qualifications and licenses;\n"}
            {"    •   Follow applicable ethical and professional standards;\n"}
            {"    •   Maintain confidentiality of patient information;\n"}
            {"    •   Use the Platform responsibly and lawfully;\n"}
            {"    •   Avoid misuse of data, systems, or communication tools;\n"}
            {"    •   Maintain professional conduct with clients;\n"}
            {"    •   Ensure accurate records and documentation;\n"}
            {"    •   Comply with applicable Indian laws and telehealth regulations.\n\n"}
            {"The Professional remains solely responsible for clinical decisions, prescriptions, therapy, diagnosis, treatment, and professional advice.\n\n"}

            <Text style={styles.policyHeading}>{"5. FEES AND PAYMENTS\n"}</Text>
            <Text style={styles.policyHeading}>{"5.1 Platform Charges\n"}</Text>
            {"The Company may charge:\n\n"}
            {"    •   Subscription fees;\n"}
            {"    •   Revenue-sharing fees;\n"}
            {"    •   Transaction/platform fees;\n"}
            {"    •   Payment gateway charges;\n"}
            {"    •   Feature-based charges;\n"}
            {"    •   Institutional service charges.\n\n"}
            {"Commercial terms may be communicated separately and updated with reasonable notice.\n\n"}
            <Text style={styles.policyHeading}>{"5.2 Payments\n"}</Text>
            {"Payments collected through the Platform may be:\n\n"}
            {"    •   Settled to the Professional after applicable deductions; or\n"}
            {"    •   Retained by the Professional where integrated systems permit.\n\n"}
            {"Applicable taxes, TDS, gateway fees, refunds, or chargebacks may be deducted.\n\n"}
            <Text style={styles.policyHeading}>{"5.3 No Guaranteed Earnings\n"}</Text>
            {"The Company does not guarantee minimum revenue, client volume, bookings, or income.\n\n"}

            <Text style={styles.policyHeading}>{"6. CLIENT DATA AND CONFIDENTIALITY\n"}</Text>
            {"The Parties shall maintain confidentiality of all patient/client information.\n\n"}
            {"The Professional agrees:\n\n"}
            {"    •   Not to misuse patient data;\n"}
            {"    •   Not to share confidential records unlawfully;\n"}
            {"    •   To comply with the Digital Personal Data Protection Act, 2023 and applicable Indian laws.\n\n"}
            {"Client data stored on the Platform may be used by the Company for operational, legal, analytical, safety, compliance, and service-improvement purposes subject to applicable law.\n\n"}

            <Text style={styles.policyHeading}>{"7. PLATFORM OWNERSHIP\n"}</Text>
            {"All rights relating to the Platform, software, systems, branding, technology, assessments, workflows, reports, tools, and intellectual property shall remain exclusive property of Imperfectly Tech.\n\n"}
            {"The Professional receives only a limited right to use the Platform during the term of this Agreement.\n\n"}

            <Text style={styles.policyHeading}>{"8. RESTRICTIONS\n"}</Text>
            {"The Professional shall not:\n\n"}
            {"    •   Reverse engineer or copy the Platform;\n"}
            {"    •   Share login credentials;\n"}
            {"    •   Use the Platform for unlawful purposes;\n"}
            {"    •   Upload harmful software or malicious content;\n"}
            {"    •   Misrepresent qualifications or services;\n"}
            {"    •   Use Platform data for unauthorized commercial purposes.\n\n"}

            <Text style={styles.policyHeading}>{"9. INDEPENDENT RELATIONSHIP\n"}</Text>
            {"The Professional acts as an independent service provider and not as an employee, partner, or agent of the Company.\n\n"}
            {"Nothing in this Agreement creates employment, partnership, or joint venture.\n\n"}

            <Text style={styles.policyHeading}>{"10. LIABILITY AND INDEMNITY\n"}</Text>
            {"The Professional shall remain responsible for their professional conduct, services, treatment decisions, and legal compliance.\n\n"}
            {"The Professional agrees to indemnify and hold harmless Imperfectly Tech against claims arising from:\n\n"}
            {"    •   Professional negligence;\n"}
            {"    •   Misconduct;\n"}
            {"    •   Breach of law;\n"}
            {"    •   Ethical violations;\n"}
            {"    •   Incorrect treatment or advice;\n"}
            {"    •   Unauthorized disclosures.\n\n"}
            {"To the maximum extent permitted under law, the Company shall not be liable for indirect or consequential damages, platform interruptions, cyber incidents, or client disputes.\n\n"}

            <Text style={styles.policyHeading}>{"11. TERM AND TERMINATION\n"}</Text>
            {"This Agreement shall continue until terminated by either Party with thirty (30) days' written notice.\n\n"}
            {"The Company may suspend or terminate access immediately in cases involving:\n\n"}
            {"    •   Misconduct;\n"}
            {"    •   Legal violations;\n"}
            {"    •   Ethical concerns;\n"}
            {"    •   Data breaches;\n"}
            {"    •   Fraudulent activity;\n"}
            {"    •   Platform misuse;\n"}
            {"    •   Reputational harm.\n\n"}
            {"Upon termination, Platform access may be disabled and pending dues adjusted against liabilities if applicable.\n\n"}

            <Text style={styles.policyHeading}>{"12. GOVERNING LAW AND DISPUTES\n"}</Text>
            {"This Agreement shall be governed by the laws of India.\n\n"}
            {"Any disputes shall first be resolved amicably, failing which they shall be subject to arbitration under the Arbitration and Conciliation Act, 1996. Courts at New Delhi shall have jurisdiction.\n\n"}

            <Text style={styles.policyHeading}>{"13. ACCEPTANCE\n"}</Text>
            {"The Professional confirms that they:\n\n"}
            {"    •   Have read and understood this Agreement;\n"}
            {"    •   Possess required qualifications and permissions;\n"}
            {"    •   Agree to comply with Platform policies and applicable law.\n"}
            {"    •   Using the platform automatically is considered as acceptance of all mentioned terms."}
          </Text>
        </CollapsibleCard>

        {/* Sign Out */}
        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.85}>
          <Ionicons name="log-out-outline" size={18} color={Colors.error} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Section edit modal */}
      <SectionEditModal
        section={editSection}
        expert={expert}
        onClose={() => setEditSection(null)}
        onSaved={(data) => {
          updateExpert(data);
          setEditSection(null);
        }}
      />
    </View>
  );
}

// ── Card styles ──────────────────────────────────────────────────────────────
const card = StyleSheet.create({
  wrap: { backgroundColor: "#fff", borderRadius: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2, overflow: "hidden" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 15 },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  iconWrap: { width: 32, height: 32, borderRadius: 10, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  title: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flex: 1 },
  badge: { backgroundColor: "#FFF0E6", borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  editBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#FFF0E6", borderRadius: 10, paddingHorizontal: 9, paddingVertical: 5 },
  editBtnText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  divider: { height: 1, backgroundColor: "#F0EBE6", marginHorizontal: 16 },
  body: { paddingHorizontal: 16, paddingBottom: 16 },
});

// ── Section edit modal styles ────────────────────────────────────────────────
const em = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: "#F0EBE6", backgroundColor: "#fff" },
  headerTitle: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  scroll: { padding: 20, gap: 0 },
  fieldGroup: { marginBottom: 14 },
  label: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: Platform.OS === "ios" ? 13 : 10, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff" },
  tagsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, minHeight: 40 },
  emptyTagHint: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, fontStyle: "italic" },
  tagChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFF0E6", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: "#FFD0B0" },
  tagChipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary },
  addRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  addInput: { flex: 1, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: Platform.OS === "ios" ? 12 : 9, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, backgroundColor: "#fff" },
  addBtn: { backgroundColor: Colors.primary, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 12, justifyContent: "center" },
  addBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  modesWrap: { gap: 10 },
  modeChip: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#fff", borderRadius: 12, borderWidth: 1.5, borderColor: Colors.border, paddingHorizontal: 14, paddingVertical: 13 },
  modeChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  modeChipText: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  modeChipTextActive: { color: "#fff" },
  error: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.error, textAlign: "center", marginTop: 8 },
  saveBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, marginTop: 24 },
  saveBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  stampUploadBox: { borderWidth: 1.5, borderColor: Colors.border, borderStyle: "dashed", borderRadius: 14, backgroundColor: "#FFFAF7", overflow: "hidden", minHeight: 140, justifyContent: "center", alignItems: "center" },
  stampPreviewWrap: { width: "100%", alignItems: "center", paddingVertical: 12, position: "relative" },
  stampPreview: { width: 200, height: 120 },
  stampChangeOverlay: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 8, backgroundColor: Colors.primary, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6 },
  stampChangeText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#fff" },
  stampPlaceholder: { alignItems: "center", gap: 6, padding: 24 },
  stampPlaceholderText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  stampPlaceholderSub: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center" },
});

// ── Screen styles ────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  scroll: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 20 },
  headerCard: { backgroundColor: "#fff", borderRadius: 20, padding: 24, alignItems: "center", marginBottom: 14, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  avatar: { width: 84, height: 84, borderRadius: 42, marginBottom: 12, backgroundColor: Colors.surface },
  avatarFallback: { alignItems: "center", justifyContent: "center", backgroundColor: Colors.primary },
  avatarInitials: { color: "#fff", fontFamily: "Inter_700Bold", fontSize: 30 },
  name: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center" },
  role: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  email: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 6 },
  emailWarning: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FFF4E5", borderWidth: 1, borderColor: "#FFB74D", borderRadius: 12, padding: 14, marginBottom: 12 },
  emailWarningTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: "#8A4B00" },
  emailWarningBody: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#8A4B00", marginTop: 2, lineHeight: 16 },
  pushBlockedBanner: { flexDirection: "row", alignItems: "flex-start", gap: 10, backgroundColor: "#FFF8E1", borderWidth: 1, borderColor: "#FFD54F", borderRadius: 12, padding: 14, marginBottom: 12 },
  pushBlockedTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: "#5A3E00" },
  pushBlockedBody: { fontSize: 12, fontFamily: "Inter_400Regular", color: "#5A3E00", marginTop: 2, lineHeight: 16 },
  walletBtn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 10, shadowColor: Colors.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  walletBtnLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
  walletBtnIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  walletBtnText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 14 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 14, paddingVertical: 14, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 1 },
  statValue: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 2 },
  infoRow: { flexDirection: "row", alignItems: "center", paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: "#F0EBE6" },
  infoIcon: { width: 30, height: 30, borderRadius: 10, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center", marginRight: 12 },
  infoLabel: { fontSize: 10, fontFamily: "Inter_500Medium", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.6 },
  infoValue: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, marginTop: 1 },
  tagsBox: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 12 },
  tag: { backgroundColor: "#F7F3F0", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: Colors.border },
  tagText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  emptyHint: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, fontStyle: "italic", paddingTop: 10, paddingBottom: 4 },
  referredRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#F0F0F0" },
  referredAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.primary + "22", alignItems: "center", justifyContent: "center" },
  referredAvatarText: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.primary },
  referredName: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  referredMeta: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 },
  referredBadge: { backgroundColor: "#FFF0E6", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  referredBadgeText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  scheduleSubtitle: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 10, marginBottom: 14 },
  dayRowWrap: { marginBottom: 14 },
  dayRow: { gap: 8, alignItems: "center" },
  dayChip: { flexDirection: "row", alignItems: "center", gap: 6, height: 38, paddingHorizontal: 13, borderRadius: 19, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#F7F3F0" },
  dayChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  dayChipText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  dayChipTextActive: { color: "#fff" },
  countBadge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  countBadgeActive: { backgroundColor: "#fff" },
  countBadgeText: { fontSize: 10, fontFamily: "Inter_700Bold", color: "#fff" },
  countBadgeTextActive: { color: Colors.primary },
  dayLabel: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 12 },
  slotGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  slot: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 11, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#F7F3F0" },
  slotSelected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  slotText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  slotTextSelected: { color: "#fff" },
  actionsRow: { flexDirection: "row", gap: 12, marginTop: 18, alignItems: "center", justifyContent: "flex-end" },
  resetBtn: { paddingVertical: 12, paddingHorizontal: 16 },
  resetText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.primary, paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12 },
  saveBtnDisabled: { opacity: 0.5 },
  saveText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },
  logoutBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#fff", borderWidth: 1, borderColor: "#FFEBEE", borderRadius: 14, paddingVertical: 14, marginTop: 4 },
  logoutText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.error },
  policyText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 20, paddingTop: 10 },
  policyHeading: { fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  stampThumb: { width: 180, height: 110, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: "#f9f9f9" },
  stampUnavailable: { alignItems: "center", justifyContent: "center", gap: 4 },
  stampUnavailableText: { fontSize: 11, color: Colors.textLight, marginTop: 2 },
});
