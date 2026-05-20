import React, { useState, useCallback, useEffect } from "react";
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView, Alert, Platform, Linking, Modal, ActivityIndicator, Image } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";
import { router, useLocalSearchParams, useFocusEffect } from "expo-router";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { queryClient } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import TopBar from "@/components/TopBar";
import { QueryError } from "@/components/QueryError";
import { RoleSwitcher } from "@/components/RoleSwitcher";
import { SwitchHintBanner } from "@/components/SwitchHintBanner";
import { BookingDraft, loadDraft, clearDraft } from "@/lib/booking-draft";

const BUILTIN_ASSESSMENT_NAMES: Record<string, string> = {
  "adult-depression": "Adult Depression Screening",
  "stress-screening": "Stress Screening",
  "phq9": "Depression Screening (PHQ-9)",
  "gad7": "Anxiety Screening (GAD-7)",
  "partner-compatibility": "Spouse / Partner Deep Connection & Compatibility Assessment",
};

function getAssessmentTitle(assessmentType?: string): string {
  if (!assessmentType) return "Assessment";
  return BUILTIN_ASSESSMENT_NAMES[assessmentType] || assessmentType;
}

const MOOD_INFO: Record<string, { emoji: string; label: string; color: string }> = {
  happy: { emoji: "\u{1F604}", label: "Happy", color: "#43A047" },
  calm: { emoji: "\u{1F642}", label: "Calm", color: "#66BB6A" },
  sad: { emoji: "\u{1F614}", label: "Sad", color: "#FB8C00" },
  stressed: { emoji: "\u{1F61F}", label: "Stressed", color: "#EF6C00" },
  angry: { emoji: "\u{1F621}", label: "Angry", color: "#E53935" },
};

type DetailView = "moods" | "journals" | "assessments" | null;

export default function ProfileScreen() {
  const { user, logout, updateProfile } = useAuth();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ view?: string }>();
  const [editing, setEditing] = useState(false);
  const [detailView, setDetailView] = useState<DetailView>(null);

  // Honour the `?view=appointments` deep-link param. The 1-hour push
  // notification's tap handler routes here for non-online sessions; once
  // we land we auto-open the appointments panel so the patient sees the
  // exact appointment the reminder was about. Ran on every param change
  // so a second tap (after dismissing the panel) re-opens it.
  useEffect(() => {
    const requested = params?.view;
    if (typeof requested === "string" && (requested === "moods" || requested === "journals" || requested === "assessments")) {
      setDetailView(requested);
    }
  }, [params?.view]);
  const [form, setForm] = useState({
    fullName: user?.fullName || "",
    phone: user?.phone || "",
    age: user?.age || "",
    city: user?.city || "",
    zipCode: user?.zipCode || "",
    bio: user?.bio || "",
  });

  const { data: moods = [] } = useQuery<any[]>({
    queryKey: ["/api/mood", user?.id],
    enabled: !!user,
  });

  const { data: journals = [] } = useQuery<any[]>({
    queryKey: ["/api/journal", user?.id],
    enabled: !!user,
  });

  const { data: assessments = [] } = useQuery<any[]>({
    queryKey: ["/api/assessment", user?.id],
    enabled: !!user,
  });

  const { data: unreadData } = useQuery<{ unread: number }>({
    queryKey: ["/api/dm/unread"],
    enabled: !!user,
    refetchInterval: 30_000,
  });
  const unreadCount = unreadData?.unread ?? 0;

  const { data: walletData, isError: walletError, error: walletErrorObj, refetch: refetchWallet } = useQuery<{ balance: number }>({
    queryKey: ["/api/wallet", user?.id],
    queryFn: async ({ signal }) => {
      if (!user?.id) return { balance: 0 };
      const res = await apiRequestWithTimeout("GET", `/api/wallet/${user.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id,
  });

  // Pending booking draft
  const [pendingDraft, setPendingDraft] = useState<BookingDraft | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!user?.id) return;
      loadDraft(user.id).then(setPendingDraft);
    }, [user?.id])
  );

  const handleDiscardDraft = () => {
    if (!user?.id) return;
    if (Platform.OS === "web") {
      if (!window.confirm("Discard this saved booking draft?")) return;
      clearDraft(user.id).then(() => setPendingDraft(null));
    } else {
      Alert.alert("Discard Draft", "Remove this saved booking draft?", [
        { text: "Keep", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => clearDraft(user.id).then(() => setPendingDraft(null)),
        },
      ]);
    }
  };

  // Personal Information collapse
  const [piExpanded, setPiExpanded] = useState(true);
  const [privacyExpanded, setPrivacyExpanded] = useState(false);

  // Emergency Contact
  const [ecExpanded, setEcExpanded] = useState(false);
  const [ecEditing, setEcEditing] = useState(false);
  const [ecForm, setEcForm] = useState({ name: "", phone: "", relation: "" });

  const { data: emergencyContact } = useQuery<any>({
    queryKey: ["/api/emergency-contact", user?.id],
    queryFn: async ({ signal }) => {
      if (!user?.id) return null;
      const res = await apiRequestWithTimeout("GET", `/api/emergency-contact/${user.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const saveEC = useMutation({
    mutationFn: async () => {
      await apiRequestWithTimeout("PUT", `/api/emergency-contact/${user?.id}`, ecForm, DEFAULT_TIMEOUT_MS);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/emergency-contact", user?.id] });
      setEcEditing(false);
    },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : "Failed to save contact. Please try again.";
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });


  const handleSave = async () => {
    try {
      await updateProfile(form);
      setEditing(false);
    } catch (e: any) {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : "Failed to update profile";
      if (Platform.OS === "web") {
        window.alert(msg);
      } else {
        Alert.alert("Error", msg);
      }
    }
  };

  const handleLogout = () => {
    if (Platform.OS === "web") {
      if (window.confirm("Are you sure you want to sign out?")) {
        logout();
      }
    } else {
      Alert.alert("Sign Out", "Are you sure?", [
        { text: "Cancel", style: "cancel" },
        { text: "Sign Out", style: "destructive", onPress: logout },
      ]);
    }
  };

  const stats: { label: string; value: number; icon: keyof typeof Ionicons.glyphMap; viewKey: DetailView }[] = [
    { label: "Mood\nEntries",   value: moods.length,        icon: "heart-outline",         viewKey: "moods" },
    { label: "Journal\nEntries",value: journals.length,     icon: "document-text-outline", viewKey: "journals" },
    { label: "Assessments",     value: assessments.length,  icon: "clipboard-outline",     viewKey: "assessments" },
  ];

  const detailTitle =
    detailView === "moods"    ? "Mood Entries"    :
    detailView === "journals" ? "Journal Entries" : "Assessments";

  return (
    <View style={styles.outerContainer}>
      <TopBar title="Profile" />
      <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => editing ? handleSave() : setEditing(true)}>
            <Text style={styles.editBtn}>{editing ? "Save" : "Edit"}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.avatarSection}>
          <View style={styles.avatar}>
            <Ionicons name="person" size={40} color={Colors.primary} />
          </View>
          <Text style={styles.name}>{user?.fullName}</Text>
          <Text style={styles.email}>{user?.email}</Text>
        </View>

        <View style={styles.statsRow}>
          {stats.map((s, i) => (
            <TouchableOpacity
              key={i}
              style={[styles.statCard, detailView === s.viewKey && styles.statCardActive]}
              onPress={() => setDetailView(detailView === s.viewKey ? null : s.viewKey)}
              activeOpacity={0.7}
            >
              <Ionicons name={s.icon} size={20} color={Colors.primary} />
              <Text style={styles.statValue}>{s.value}</Text>
              <Text style={styles.statLabel}>{s.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Visible only to dual-role accounts (experts paired with a
            patient profile). Solo patients see nothing. */}
        <RoleSwitcher from="user" />

        {/* First-time-only coach-mark explaining that this side has its
            own data. No-op for solo patients and after first dismissal. */}
        <SwitchHintBanner forRole="user" />

        {walletError ? (
          <QueryError
            error={walletErrorObj}
            onRetry={refetchWallet}
            title="Couldn't load wallet"
            style={styles.walletErrorWrap}
          />
        ) : (
          <TouchableOpacity
            style={styles.walletCard}
            onPress={() => router.push("/wallet")}
            activeOpacity={0.85}
          >
            <View style={styles.walletCardLeft}>
              <View style={styles.walletIconWrap}>
                <Ionicons name="wallet" size={20} color="#fff" />
              </View>
              <View>
                <Text style={styles.walletLabel}>My Wallet</Text>
                <Text style={styles.walletBalance}>
                  ₹{((walletData?.balance ?? 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                </Text>
              </View>
            </View>
            <View style={styles.walletCardRight}>
              <Text style={styles.walletTopUpText}>View Payments</Text>
              <Ionicons name="chevron-forward" size={16} color={Colors.primary} />
            </View>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.walletCard}
          onPress={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/dm/unread"] });
            router.push("/(tabs)/messages");
          }}
          activeOpacity={0.85}
        >
          <View style={styles.walletCardLeft}>
            <View style={[styles.walletIconWrap, { backgroundColor: "#4A90D9" }]}>
              <Ionicons name="chatbubbles" size={20} color="#fff" />
            </View>
            <View>
              <Text style={styles.walletLabel}>Messages</Text>
              <Text style={[styles.walletBalance, { fontSize: 13, color: Colors.textSecondary }]}>Chat with your experts</Text>
            </View>
          </View>
          <View style={styles.walletCardRight}>
            {unreadCount > 0 && (
              <View style={styles.unreadBadge}>
                <Text style={styles.unreadBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
              </View>
            )}
            <Ionicons name="chevron-forward" size={16} color={Colors.primary} />
          </View>
        </TouchableOpacity>

        {pendingDraft && (
          <TouchableOpacity
            style={styles.draftCard}
            onPress={() => {
              const { targetType, targetId } = pendingDraft;
              const paramKey =
                targetType === "service"     ? "serviceId"
                : targetType === "package"   ? "packageId"
                : targetType === "subcategory" ? "subcategoryId"
                : "doctorId";
              router.push({ pathname: "/appointments/book", params: { [paramKey]: targetId ?? "" } });
            }}
            activeOpacity={0.85}
          >
            <View style={styles.draftCardLeft}>
              <View style={styles.draftIconWrap}>
                <Ionicons name="calendar" size={20} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.draftLabel}>Pending Booking</Text>
                <Text style={styles.draftDetail} numberOfLines={1}>
                  {pendingDraft.dateLabel
                    ? `${pendingDraft.weekday}, ${pendingDraft.dateLabel}`
                    : "Date not set"}
                  {pendingDraft.time ? `  ·  ${pendingDraft.time}` : ""}
                </Text>
                <Text style={styles.draftMeta}>
                  {pendingDraft.targetName
                    ? pendingDraft.targetName
                    : pendingDraft.targetType === "doctor"
                      ? "Doctor appointment"
                      : pendingDraft.targetType === "service"
                        ? "Service booking"
                        : pendingDraft.targetType === "package"
                          ? "Package booking"
                          : "Session booking"}
                  {pendingDraft.mode ? `  ·  ${pendingDraft.mode}` : ""}
                </Text>
              </View>
            </View>
            <TouchableOpacity style={styles.draftDiscardBtn} onPress={handleDiscardDraft} hitSlop={8}>
              <Ionicons name="trash-outline" size={16} color={Colors.error} />
            </TouchableOpacity>
          </TouchableOpacity>
        )}

        {detailView && (
          <View style={styles.detailSection}>
            <View style={styles.detailHeader}>
              <Text style={styles.detailTitle}>{detailTitle}</Text>
              <TouchableOpacity onPress={() => setDetailView(null)}>
                <Ionicons name="close-circle-outline" size={24} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {detailView === "moods" && (
              moods.length === 0 ? (
                <View style={styles.emptyDetail}>
                  <Ionicons name="heart-outline" size={32} color={Colors.textLight} />
                  <Text style={styles.emptyDetailText}>No mood entries yet</Text>
                </View>
              ) : (
                <View>
                  {moods.slice(0, 5).map((item: any) => {
                    const info = MOOD_INFO[item.mood];
                    return (
                      <View key={item.id} style={styles.detailItem}>
                        <View style={[styles.detailIcon, { backgroundColor: (info?.color || Colors.textLight) + "15" }]}>
                          <Text style={{ fontSize: 20 }}>{info?.emoji || "\u{1F610}"}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.detailItemTitle}>{info?.label || item.mood}</Text>
                          {item.note ? <Text style={styles.detailItemSub} numberOfLines={1}>{item.note}</Text> : null}
                        </View>
                        <Text style={styles.detailItemDate}>{format(new Date(item.createdAt), "MMM d")}</Text>
                      </View>
                    );
                  })}
                  {moods.length > 5 && (
                    <Text style={styles.detailMore}>+{moods.length - 5} more entries</Text>
                  )}
                </View>
              )
            )}

            {detailView === "journals" && (
              journals.length === 0 ? (
                <View style={styles.emptyDetail}>
                  <Ionicons name="document-text-outline" size={32} color={Colors.textLight} />
                  <Text style={styles.emptyDetailText}>No journal entries yet</Text>
                </View>
              ) : (
                <View>
                  {journals.slice(0, 5).map((item: any) => (
                    <View key={item.id} style={styles.detailItem}>
                      <View style={[styles.detailIcon, { backgroundColor: Colors.primary + "15" }]}>
                        <Ionicons name="document-text" size={20} color={Colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.detailItemTitle} numberOfLines={1}>{item.content}</Text>
                        {item.tags ? <Text style={styles.detailItemSub}>{item.tags}</Text> : null}
                      </View>
                      <Text style={styles.detailItemDate}>{format(new Date(item.createdAt), "MMM d")}</Text>
                    </View>
                  ))}
                  {journals.length > 5 && (
                    <Text style={styles.detailMore}>+{journals.length - 5} more entries</Text>
                  )}
                </View>
              )
            )}

            {detailView === "assessments" && (
              assessments.length === 0 ? (
                <View style={styles.emptyDetail}>
                  <Ionicons name="clipboard-outline" size={32} color={Colors.textLight} />
                  <Text style={styles.emptyDetailText}>No assessments yet</Text>
                </View>
              ) : (
                <View>
                  {assessments.slice(0, 5).map((item: any) => (
                    <View key={item.id} style={styles.detailItem}>
                      <View style={[styles.detailIcon, { backgroundColor: Colors.primary + "15" }]}>
                        <Ionicons name="clipboard" size={20} color={Colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.detailItemTitle}>{getAssessmentTitle(item.assessmentType)}</Text>
                        <Text style={styles.detailItemSub}>Score: {item.score ?? "N/A"}{item.result ? ` · ${item.result}` : ""}</Text>
                      </View>
                      <Text style={styles.detailItemDate}>{format(new Date(item.createdAt), "MMM d")}</Text>
                    </View>
                  ))}
                  {assessments.length > 5 && (
                    <Text style={styles.detailMore}>+{assessments.length - 5} more entries</Text>
                  )}
                </View>
              )
            )}

          </View>
        )}

        <View style={styles.section}>
          <TouchableOpacity style={styles.detailHeader} onPress={() => setPiExpanded(v => !v)} activeOpacity={0.7}>
            <Text style={styles.detailTitle}>Personal Information</Text>
            <Ionicons name={piExpanded ? "chevron-up" : "chevron-down"} size={18} color={Colors.textSecondary} />
          </TouchableOpacity>
          {piExpanded && (editing ? (
            <View style={styles.formSection}>
              {[
                { key: "fullName", label: "Full Name" },
                { key: "phone", label: "Phone" },
                { key: "age", label: "Age" },
                { key: "city", label: "City" },
                { key: "zipCode", label: "Zip Code" },
                { key: "bio", label: "Bio", multiline: true },
              ].map(field => (
                <View key={field.key} style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>{field.label}</Text>
                  <TextInput
                    style={[styles.fieldInput, field.multiline && styles.fieldInputMultiline]}
                    value={form[field.key as keyof typeof form]}
                    onChangeText={(val) => setForm(prev => ({ ...prev, [field.key]: val }))}
                    multiline={!!field.multiline}
                    numberOfLines={field.multiline ? 3 : 1}
                  />
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.infoList}>
              {[
                { icon: "call-outline" as const, label: "Phone", value: user?.phone },
                { icon: "calendar-outline" as const, label: "Age", value: user?.age },
                { icon: "location-outline" as const, label: "City", value: user?.city },
                { icon: "map-outline" as const, label: "Zip Code", value: user?.zipCode },
                { icon: "information-circle-outline" as const, label: "Bio", value: user?.bio },
              ].map((item, i) => (
                <View key={i} style={styles.infoItem}>
                  <Ionicons name={item.icon} size={20} color={Colors.textSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.infoLabel}>{item.label}</Text>
                    <Text style={styles.infoValue}>{item.value || "Not set"}</Text>
                  </View>
                </View>
              ))}
            </View>
          ))}
        </View>

        {/* ── Emergency Contact ──────────────────────────────────── */}
        <View style={styles.section}>
          <TouchableOpacity style={styles.detailHeader} onPress={() => { setEcExpanded(!ecExpanded); if (emergencyContact && !ecEditing) setEcForm({ name: emergencyContact.name, phone: emergencyContact.phone, relation: emergencyContact.relation }); }}>
            <Text style={styles.detailTitle}>Emergency Contact</Text>
            <Ionicons name={ecExpanded ? "chevron-up" : "chevron-down"} size={18} color={Colors.textSecondary} />
          </TouchableOpacity>
          {ecExpanded && (
            <View style={{ gap: 14 }}>
              {!ecEditing && emergencyContact ? (
                <View style={{ gap: 10 }}>
                  <View style={styles.infoItem}>
                    <Ionicons name="person-outline" size={18} color={Colors.textSecondary} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.infoLabel}>Name</Text>
                      <Text style={styles.infoValue}>{emergencyContact.name}</Text>
                    </View>
                  </View>
                  <View style={styles.infoItem}>
                    <Ionicons name="call-outline" size={18} color={Colors.textSecondary} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.infoLabel}>Phone</Text>
                      <Text style={styles.infoValue}>{emergencyContact.phone}</Text>
                    </View>
                  </View>
                  <View style={styles.infoItem}>
                    <Ionicons name="heart-outline" size={18} color={Colors.textSecondary} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.infoLabel}>Relation</Text>
                      <Text style={styles.infoValue}>{emergencyContact.relation}</Text>
                    </View>
                  </View>
                  <TouchableOpacity style={styles.miniBtn} onPress={() => { setEcEditing(true); setEcForm({ name: emergencyContact.name, phone: emergencyContact.phone, relation: emergencyContact.relation }); }}>
                    <Ionicons name="pencil-outline" size={14} color={Colors.primary} />
                    <Text style={styles.miniBtnText}>Edit</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ gap: 10 }}>
                  {[
                    { field: "name" as const, label: "Full Name", placeholder: "e.g. Priya Sharma", keyboard: "default" as const },
                    { field: "phone" as const, label: "Phone Number", placeholder: "e.g. +91 98765 43210", keyboard: "phone-pad" as const },
                    { field: "relation" as const, label: "Relation", placeholder: "e.g. Spouse, Parent, Sibling", keyboard: "default" as const },
                  ].map(({ field, label, placeholder, keyboard }) => (
                    <View key={field} style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>{label}</Text>
                      <TextInput
                        style={styles.fieldInput}
                        value={ecForm[field]}
                        onChangeText={v => setEcForm(f => ({ ...f, [field]: v }))}
                        placeholder={placeholder}
                        placeholderTextColor={Colors.textLight}
                        keyboardType={keyboard}
                      />
                    </View>
                  ))}
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    {emergencyContact && (
                      <TouchableOpacity style={[styles.miniBtn, { flex: 1, justifyContent: "center" }]} onPress={() => setEcEditing(false)}>
                        <Text style={styles.miniBtnText}>Cancel</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={[styles.miniBtn, styles.miniBtnPrimary, { flex: 2, justifyContent: "center" }]}
                      onPress={() => {
                        if (!ecForm.name.trim() || !ecForm.phone.trim() || !ecForm.relation.trim()) {
                          Alert.alert("Required", "Please fill in all fields.");
                          return;
                        }
                        saveEC.mutate();
                      }}
                      disabled={saveEC.isPending}
                    >
                      {saveEC.isPending ? <ActivityIndicator size="small" color="#fff" /> : <Text style={[styles.miniBtnText, { color: "#fff" }]}>Save Contact</Text>}
                    </TouchableOpacity>
                  </View>
                </View>
              )}
              {!emergencyContact && !ecEditing && (
                <TouchableOpacity style={styles.miniBtn} onPress={() => setEcEditing(true)}>
                  <Ionicons name="add-outline" size={14} color={Colors.primary} />
                  <Text style={styles.miniBtnText}>Add Emergency Contact</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>


        {/* ── Privacy Policy ─────────────────────────────────────── */}
        <View style={styles.section}>
          <TouchableOpacity style={styles.detailHeader} onPress={() => setPrivacyExpanded(v => !v)} activeOpacity={0.7}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name="shield-checkmark-outline" size={18} color={Colors.primary} />
              <Text style={styles.detailTitle}>Privacy Policy</Text>
            </View>
            <Ionicons name={privacyExpanded ? "chevron-up" : "chevron-down"} size={18} color={Colors.textSecondary} />
          </TouchableOpacity>
          {privacyExpanded && (
            <Text style={styles.policyText}>
              <Text style={styles.policyHeading}>Information We Collect{"\n"}</Text>
              We collect information you provide directly to us, including your name, email address, and any other information you choose to share when using Imperfectly.{"\n\n"}
              <Text style={styles.policyHeading}>How We Use Your Information{"\n"}</Text>
              Your information is used to provide and improve our services, communicate with you about appointments and platform updates, ensure the security of your account, and comply with applicable laws and regulations.{"\n\n"}
              <Text style={styles.policyHeading}>Your Health Data{"\n"}</Text>
              Any mood entries, journal entries, and assessment responses you create are stored securely and are only shared with healthcare experts you connect with on the platform. We never sell your personal or health data to third parties.{"\n\n"}
              <Text style={styles.policyHeading}>Data Security{"\n"}</Text>
              We implement industry-standard security measures to protect your personal information. Your password is hashed and never stored in plain text. We use encrypted connections for all data transmission.{"\n\n"}
              <Text style={styles.policyHeading}>Data Retention{"\n"}</Text>
              We retain your information for as long as your account is active or as needed to provide services. You may request deletion of your account and associated data by contacting our support team.{"\n\n"}
              <Text style={styles.policyHeading}>Contact Us{"\n"}</Text>
              If you have questions about this Privacy Policy or how we handle your data, please contact us at privacy@imperfectly.co.
            </Text>
          )}
        </View>

        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
          <Ionicons name="log-out-outline" size={20} color={Colors.error} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 20) }} />
      </ScrollView>

    </View>
  );
}


const styles = StyleSheet.create({
  outerContainer: { flex: 1, backgroundColor: "#FBF7F4" },
  container: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  header: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", marginBottom: 16 },
  editBtn: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  avatarSection: { alignItems: "center", marginBottom: 24 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  name: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  email: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 24 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 16, padding: 16, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2, borderWidth: 2, borderColor: "transparent" },
  statCardActive: { borderColor: Colors.primary, backgroundColor: Colors.primary + "08" },
  statValue: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 8 },
  statLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 4, textAlign: "center" },
  detailSection: { backgroundColor: "#fff", borderRadius: 20, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  detailHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  detailTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  detailItem: { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  detailIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", marginRight: 12 },
  detailItemTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  detailItemSub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  detailItemDate: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight, marginLeft: 8 },
  emptyDetail: { alignItems: "center", paddingVertical: 24 },
  emptyDetailText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 8 },
  detailMore: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary, textAlign: "center", paddingTop: 12, paddingBottom: 4 },
  section: { backgroundColor: "#fff", borderRadius: 20, padding: 20, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  sectionTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 16 },
  formSection: { gap: 14 },
  fieldGroup: { gap: 4 },
  fieldLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  fieldInput: { backgroundColor: "#FBF7F4", borderWidth: 1, borderColor: Colors.border, borderRadius: 12, padding: 14, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  fieldInputMultiline: { minHeight: 80, textAlignVertical: "top" },
  infoList: { gap: 16 },
  infoItem: { flexDirection: "row", alignItems: "center", gap: 12 },
  infoLabel: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  infoValue: { fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  logoutBtn:        { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 16, marginTop: 8 },
  logoutText:       { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.error },
  apptSectionLabel:    { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 },
  apptItem:            { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  apptRight:           { alignItems: "flex-end", gap: 4 },
  statusBadge:         { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  statusText:          { fontSize: 11, fontFamily: "Inter_600SemiBold" },
  cancelText:          { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.error },
  apptCard:            { backgroundColor: "#fff", borderRadius: 20, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  apptCardHeader:      { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  apptCardTitle:       { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  upcomingApptItem:    { flexDirection: "row", alignItems: "flex-start", paddingVertical: 12, borderTopWidth: 1, borderTopColor: "#F5F0ED" },
  upcomingApptDoctor:  { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  upcomingApptDetail:  { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  apptBtns:            { gap: 6, alignItems: "flex-end" },
  apptActionBtn:       { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: Colors.error + "40", backgroundColor: Colors.error + "08" },
  apptActionText:      { fontSize: 12, fontFamily: "Inter_500Medium" },
  walletErrorWrap:     { paddingTop: 0, marginBottom: 16 },
  walletCard:          { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff", borderRadius: 18, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2, borderWidth: 1.5, borderColor: Colors.primary + "20" },
  walletCardLeft:      { flexDirection: "row", alignItems: "center", gap: 12 },
  walletIconWrap:      { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  walletLabel:         { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  walletBalance:       { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 2 },
  walletCardRight:     { flexDirection: "row", alignItems: "center", gap: 4 },
  unreadBadge:         { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  unreadBadgeText:     { fontSize: 11, fontFamily: "Inter_700Bold", color: "#fff" },
  walletTopUpText:     { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  miniBtn:          { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08", alignSelf: "flex-start" },
  miniBtnPrimary:   { backgroundColor: Colors.primary, borderColor: Colors.primary },
  miniBtnText:      { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  countBadge:       { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, backgroundColor: "#F5F0ED", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  recordItem:       { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  recordIcon:       { width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" },
  recordTitle:      { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  recordDate:       { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 },
  noteCard:         { backgroundColor: "#FBF7F4", borderRadius: 12, padding: 12, gap: 6, borderWidth: 1, borderColor: "#EDE8E4" },
  noteCardDoctor:   { backgroundColor: "#F0F7FF", borderColor: "#BFDBFE" },
  noteText:         { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 21 },
  noteDate:         { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight },
  noteTypeLabel:    { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8, marginTop: 4 },

  catItem:        { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  catItemIcon:    { width: 36, height: 36, borderRadius: 10, backgroundColor: "#E0F2FE", alignItems: "center", justifyContent: "center" },
  catItemName:    { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  catItemSub:     { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  catItemFee:     { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  catBookBtn:     { backgroundColor: Colors.primary, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  catBookBtnText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#fff" },
  browseAllBtn:   { flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "center", paddingVertical: 10, marginTop: 4 },
  browseAllText:  { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  policyText:     { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 20, marginTop: 4 },
  policyHeading:  { fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },

  draftCard:        { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff", borderRadius: 18, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2, borderWidth: 1.5, borderColor: "#FF6B2220" },
  draftCardLeft:    { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  draftIconWrap:    { width: 40, height: 40, borderRadius: 12, backgroundColor: "#FF9F43", alignItems: "center", justifyContent: "center" },
  draftLabel:       { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  draftDetail:      { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 2 },
  draftMeta:        { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 1 },
  draftDiscardBtn:  { padding: 8 },
});
