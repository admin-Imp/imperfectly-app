import React, { useState, useCallback, useEffect } from "react";
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView, Alert, Platform, Linking, Modal, ActivityIndicator, Image } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format, isPast, parseISO } from "date-fns";
import { router, useLocalSearchParams } from "expo-router";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient, getApiUrl } from "@/lib/query-client";
import { expertDisplayLabel } from "@/lib/expert";
import TopBar from "@/components/TopBar";
import { RoleSwitcher } from "@/components/RoleSwitcher";
import { SwitchHintBanner } from "@/components/SwitchHintBanner";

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

type DetailView = "moods" | "journals" | "assessments" | "appointments" | null;

const STATUS_COLOR: Record<string, { bg: string; text: string }> = {
  Pending:   { bg: "#FFF8E1", text: "#F57F17" },
  Confirmed: { bg: "#E8F5E9", text: "#2E7D32" },
  Cancelled: { bg: "#FFEBEE", text: "#C62828" },
  Completed: { bg: "#E3F2FD", text: "#1565C0" },
};

export default function ProfileScreen() {
  const { user, logout, updateProfile } = useAuth();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ view?: string }>();
  const [editing, setEditing] = useState(false);
  const [detailView, setDetailView] = useState<DetailView>(null);
  const [showAllHistory, setShowAllHistory] = useState(false);

  // Honour the `?view=appointments` deep-link param. The 1-hour push
  // notification's tap handler routes here for non-online sessions; once
  // we land we auto-open the appointments panel so the patient sees the
  // exact appointment the reminder was about. Ran on every param change
  // so a second tap (after dismissing the panel) re-opens it.
  useEffect(() => {
    const requested = params?.view;
    if (typeof requested === "string" && (requested === "moods" || requested === "journals" || requested === "assessments" || requested === "appointments")) {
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

  const { data: appointments = [] } = useQuery<any[]>({
    queryKey: ["/api/appointments/user", user?.id],
    enabled: !!user,
    queryFn: async () => {
      if (!user?.id) return [];
      // Server now derives the user from the bearer token; the URL :userId
      // is only checked for an exact match. apiRequest attaches the token
      // automatically — a raw fetch() would skip it and 401.
      const res = await apiRequest("GET", `/api/appointments/user/${user.id}`);
      return res.json();
    },
  });

  const { data: walletData } = useQuery<{ balance: number }>({
    queryKey: ["/api/wallet", user?.id],
    queryFn: async () => {
      if (!user?.id) return { balance: 0 };
      const res = await apiRequest("GET", `/api/wallet/${user.id}`);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const cancelAppointment = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/appointments/${id}?userId=${user?.id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/user", user?.id] });
    },
  });

  // Medical Records
  const [mrExpanded, setMrExpanded] = useState(false);
  const [uploadingMR, setUploadingMR] = useState(false);
  const [viewingRecord, setViewingRecord] = useState<{ title: string; base64: string; fileType: string } | null>(null);
  const [loadingViewId, setLoadingViewId] = useState<number | null>(null);
  const [catExpanded, setCatExpanded] = useState(false);

  const { data: medicalRecords = [] } = useQuery<any[]>({
    queryKey: ["/api/medical-records", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const res = await apiRequest("GET", `/api/medical-records/${user.id}`);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const deleteMR = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/medical-records/${user?.id}/${id}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/medical-records", user?.id] }),
  });

  const handlePickImage = useCallback(async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Permission needed", "Please allow access to your photos.");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        base64: true,
        quality: 0.7,
        allowsEditing: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (!asset.base64) return Alert.alert("Error", "Could not read image data.");
      setUploadingMR(true);
      const ext = (asset.uri.split(".").pop() || "jpg").toLowerCase();
      const fileType = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : "image/jpeg";
      const title = `Image ${new Date().toLocaleDateString()}`;
      await apiRequest("POST", `/api/medical-records/${user?.id}`, {
        title,
        fileType,
        fileData: asset.base64,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/medical-records", user?.id] });
    } catch {
      Alert.alert("Error", "Failed to upload image.");
    } finally {
      setUploadingMR(false);
    }
  }, [user?.id]);

  const handleViewRecord = useCallback(async (rec: any) => {
    try {
      setLoadingViewId(rec.id);
      const res = await apiRequest("GET", `/api/medical-records/${user?.id}/${rec.id}/download`);
      const data = await res.json();
      const isImage = data.fileType?.startsWith("image/");
      const dataUri = `data:${data.fileType};base64,${data.fileData}`;
      if (Platform.OS === "web") {
        if (typeof window !== "undefined") window.open(dataUri, "_blank");
      } else if (isImage) {
        setViewingRecord({ title: data.title, base64: data.fileData, fileType: data.fileType });
      } else {
        await Linking.openURL(dataUri);
      }
    } catch {
      Alert.alert("Error", "Could not open this record.");
    } finally {
      setLoadingViewId(null);
    }
  }, [user?.id]);

  const handlePickDocument = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const uri = asset.uri;
      const fileType = asset.mimeType || "application/octet-stream";
      const title = asset.name || `Document ${new Date().toLocaleDateString()}`;
      setUploadingMR(true);
      const fetchRes = await fetch(uri);
      const blob = await fetchRes.blob();
      const base64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      await apiRequest("POST", `/api/medical-records/${user?.id}`, { title, fileType, fileData: base64 });
      queryClient.invalidateQueries({ queryKey: ["/api/medical-records", user?.id] });
    } catch (e: any) {
      if (!e?.message?.includes("cancel")) Alert.alert("Error", "Failed to upload document.");
    } finally {
      setUploadingMR(false);
    }
  }, [user?.id]);

  // Services & Packages Catalogue
  const { data: catalogueData } = useQuery<{ experts: any[]; services: any[]; packages: any[] }>({
    queryKey: ["/api/search/catalogue"],
    queryFn: async () => {
      const url = new URL("/api/search", getApiUrl());
      const res = await fetch(url.toString());
      if (!res.ok) return { experts: [], services: [], packages: [] };
      return res.json();
    },
    enabled: catExpanded,
  });
  const catalogueServices = catalogueData?.services?.slice(0, 5) ?? [];
  const cataloguePackages = catalogueData?.packages?.slice(0, 4) ?? [];

  // Emergency Contact
  const [ecExpanded, setEcExpanded] = useState(false);
  const [ecEditing, setEcEditing] = useState(false);
  const [ecForm, setEcForm] = useState({ name: "", phone: "", relation: "" });

  const { data: emergencyContact } = useQuery<any>({
    queryKey: ["/api/emergency-contact", user?.id],
    queryFn: async () => {
      if (!user?.id) return null;
      const res = await apiRequest("GET", `/api/emergency-contact/${user.id}`);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const saveEC = useMutation({
    mutationFn: async () => {
      await apiRequest("PUT", `/api/emergency-contact/${user?.id}`, ecForm);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/emergency-contact", user?.id] });
      setEcEditing(false);
    },
  });

  // Patient Notes
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [newNote, setNewNote] = useState("");
  const [editNoteId, setEditNoteId] = useState<number | null>(null);
  const [editNoteText, setEditNoteText] = useState("");

  const { data: patientNotes = [] } = useQuery<any[]>({
    queryKey: ["/api/patient-notes", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const res = await apiRequest("GET", `/api/patient-notes/${user.id}`);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const addNote = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", `/api/patient-notes/${user?.id}`, { content: newNote.trim() });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/patient-notes", user?.id] });
      setNewNote("");
    },
  });

  const updateNote = useMutation({
    mutationFn: async ({ id, content }: { id: number; content: string }) => {
      await apiRequest("PUT", `/api/patient-notes/${user?.id}/${id}`, { content });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/patient-notes", user?.id] });
      setEditNoteId(null);
      setEditNoteText("");
    },
  });

  const deleteNote = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/patient-notes/${user?.id}/${id}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/patient-notes", user?.id] }),
  });

  const upcomingAppointments = appointments.filter((a: any) => {
    const isPastDate = isPast(parseISO(a.appointmentDate));
    return !isPastDate && a.status !== "Cancelled" && a.status !== "Completed";
  });

  const pastAppointments = appointments.filter((a: any) => {
    const isPastDate = isPast(parseISO(a.appointmentDate));
    return isPastDate || a.status === "Cancelled" || a.status === "Completed";
  });

  const handleSave = async () => {
    try {
      await updateProfile(form);
      setEditing(false);
    } catch {
      if (Platform.OS === "web") {
        window.alert("Failed to update profile");
      } else {
        Alert.alert("Error", "Failed to update profile");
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
    { label: "Appointments",    value: appointments.length, icon: "calendar-outline",      viewKey: "appointments" },
  ];

  const detailTitle =
    detailView === "moods"        ? "Mood Entries"    :
    detailView === "journals"     ? "Journal Entries" :
    detailView === "appointments" ? "Appointments"    : "Assessments";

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

            {detailView === "appointments" && (
              appointments.length === 0 ? (
                <View style={styles.emptyDetail}>
                  <Ionicons name="calendar-outline" size={32} color={Colors.textLight} />
                  <Text style={styles.emptyDetailText}>No appointments yet</Text>
                </View>
              ) : (
                <View>
                  {upcomingAppointments.length > 0 && (
                    <Text style={styles.apptSectionLabel}>Upcoming</Text>
                  )}
                  {upcomingAppointments.map((item: any) => {
                    const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Pending"];
                    return (
                      <View key={item.id} style={styles.apptItem}>
                        <View style={[styles.detailIcon, { backgroundColor: Colors.primary + "15" }]}>
                          <Ionicons name="calendar" size={18} color={Colors.primary} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.detailItemTitle}>{item.doctorDisplayCode || item.doctorId || item.subcategoryName || item.serviceName || item.packageName || "Booking"}</Text>
                          <Text style={styles.detailItemSub}>
                            {item.appointmentDate} · {item.appointmentTime} · {item.mode}
                            {!item.doctorDisplayCode && !item.doctorId && (item.subcategoryName || item.serviceName || item.packageName) ? "  ·  Expert TBA" : ""}
                          </Text>
                        </View>
                        <View style={styles.apptRight}>
                          <View style={[styles.statusBadge, { backgroundColor: sc.bg }]}>
                            <Text style={[styles.statusText, { color: sc.text }]}>{item.status}</Text>
                          </View>
                          {(item.status === "Pending" || item.status === "Confirmed") && (
                            <TouchableOpacity
                              onPress={() => {
                                if (Platform.OS === "web") {
                                  if (window.confirm("Cancel this appointment?")) cancelAppointment.mutate(item.id);
                                } else {
                                  Alert.alert("Cancel Appointment", "Are you sure?", [
                                    { text: "No", style: "cancel" },
                                    { text: "Cancel Appointment", style: "destructive", onPress: () => cancelAppointment.mutate(item.id) },
                                  ]);
                                }
                              }}
                            >
                              <Text style={styles.cancelText}>Cancel</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    );
                  })}
                  {pastAppointments.length > 0 && (
                    <Text style={[styles.apptSectionLabel, { marginTop: 12 }]}>History</Text>
                  )}
                  {pastAppointments.slice(0, 5).map((item: any) => {
                    const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Completed"];
                    return (
                      <View key={item.id} style={[styles.apptItem, { opacity: 0.7 }]}>
                        <View style={[styles.detailIcon, { backgroundColor: "#F5F0ED" }]}>
                          <Ionicons name="calendar-outline" size={18} color={Colors.textSecondary} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.detailItemTitle}>{item.doctorDisplayCode || item.doctorId || item.subcategoryName || item.serviceName || item.packageName || "Booking"}</Text>
                          <Text style={styles.detailItemSub}>{item.appointmentDate} · {item.appointmentTime}</Text>
                        </View>
                        <View style={[styles.statusBadge, { backgroundColor: sc.bg }]}>
                          <Text style={[styles.statusText, { color: sc.text }]}>{item.status}</Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )
            )}
          </View>
        )}

        {upcomingAppointments.length > 0 && (
          <View style={styles.apptCard}>
            <View style={styles.apptCardHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Ionicons name="calendar" size={18} color={Colors.primary} />
                <Text style={styles.apptCardTitle}>Upcoming Appointments</Text>
              </View>
              <View style={[styles.statusBadge, { backgroundColor: Colors.primary + "12" }]}>
                <Text style={[styles.statusText, { color: Colors.primary }]}>{upcomingAppointments.length}</Text>
              </View>
            </View>
            {upcomingAppointments.map((item: any) => {
              const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Pending"];
              return (
                <View key={item.id} style={styles.upcomingApptItem}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.upcomingApptDoctor}>{item.doctorDisplayCode || item.doctorId || item.subcategoryName || item.serviceName || item.packageName || "Booking"}</Text>
                    <Text style={styles.upcomingApptDetail}>
                      {item.appointmentDate} · {item.appointmentTime} · {item.mode}
                      {!item.doctorDisplayCode && !item.doctorId && (item.subcategoryName || item.serviceName || item.packageName) ? "  ·  Expert TBA" : ""}
                    </Text>
                    <View style={[styles.statusBadge, { backgroundColor: sc.bg, alignSelf: "flex-start", marginTop: 4 }]}>
                      <Text style={[styles.statusText, { color: sc.text }]}>{item.status}</Text>
                    </View>
                  </View>
                  <View style={styles.apptBtns}>
                    <TouchableOpacity
                      style={[styles.apptActionBtn, { borderColor: Colors.primary + "40", backgroundColor: Colors.primary + "08" }]}
                      onPress={() => {
                        const params: Record<string, string> =
                          item.doctorId       ? { doctorId:       String(item.doctorId)      }
                        : item.subcategoryId  ? { subcategoryId:  String(item.subcategoryId) }
                        : item.serviceId      ? { serviceId:      String(item.serviceId)     }
                        : item.packageId      ? { packageId:      String(item.packageId)     }
                        : {};
                        router.push({ pathname: "/appointments/book", params });
                      }}
                    >
                      <Ionicons name="calendar-outline" size={16} color={Colors.primary} />
                      <Text style={[styles.apptActionText, { color: Colors.primary }]}>Reschedule</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.apptActionBtn}
                      onPress={() => {
                        if (Platform.OS === "web") {
                          if (window.confirm("Cancel this appointment?")) cancelAppointment.mutate(item.id);
                        } else {
                          Alert.alert("Cancel Appointment", "Are you sure?", [
                            { text: "No", style: "cancel" },
                            { text: "Cancel", style: "destructive", onPress: () => cancelAppointment.mutate(item.id) },
                          ]);
                        }
                      }}
                    >
                      <Ionicons name="close-circle-outline" size={16} color={Colors.error} />
                      <Text style={[styles.apptActionText, { color: Colors.error }]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {pastAppointments.length > 0 && (
          <View style={styles.apptCard}>
            <TouchableOpacity style={styles.apptCardHeader} onPress={() => setShowAllHistory((v) => !v)} activeOpacity={0.8}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Ionicons name="time-outline" size={18} color={Colors.textSecondary} />
                <Text style={[styles.apptCardTitle, { color: Colors.textSecondary }]}>Appointment History</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={[styles.statusBadge, { backgroundColor: "#F0EBE8" }]}>
                  <Text style={[styles.statusText, { color: Colors.textSecondary }]}>{pastAppointments.length}</Text>
                </View>
                <Ionicons name={showAllHistory ? "chevron-up" : "chevron-down"} size={18} color={Colors.textSecondary} />
              </View>
            </TouchableOpacity>
            {showAllHistory && pastAppointments.slice(0, 8).map((item: any) => {
              const sc = STATUS_COLOR[item.status] || STATUS_COLOR["Completed"];
              return (
                <View key={item.id} style={[styles.upcomingApptItem, { opacity: 0.75 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.upcomingApptDoctor}>{item.doctorDisplayCode || item.doctorId || item.subcategoryName || item.serviceName || item.packageName || "Booking"}</Text>
                    <Text style={styles.upcomingApptDetail}>{item.appointmentDate} · {item.appointmentTime} · {item.mode}</Text>
                  </View>
                  <View style={[styles.statusBadge, { backgroundColor: sc.bg }]}>
                    <Text style={[styles.statusText, { color: sc.text }]}>{item.status}</Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Personal Information</Text>
          {editing ? (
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
          )}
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

        {/* ── Medical Records ────────────────────────────────────── */}
        <View style={styles.section}>
          <TouchableOpacity style={styles.detailHeader} onPress={() => setMrExpanded(!mrExpanded)}>
            <Text style={styles.detailTitle}>Medical Records</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={styles.countBadge}>{medicalRecords.length}</Text>
              <Ionicons name={mrExpanded ? "chevron-up" : "chevron-down"} size={18} color={Colors.textSecondary} />
            </View>
          </TouchableOpacity>
          {mrExpanded && (
            <View style={{ gap: 10 }}>
              {medicalRecords.map((rec: any) => (
                <View key={rec.id} style={styles.recordItem}>
                  <View style={styles.recordIcon}>
                    <Ionicons name="document-outline" size={18} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recordTitle}>{rec.title}</Text>
                    <Text style={styles.recordDate}>{format(new Date(rec.createdAt), "MMM d, yyyy")}</Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <TouchableOpacity onPress={() => handleViewRecord(rec)} disabled={loadingViewId === rec.id}>
                      {loadingViewId === rec.id
                        ? <ActivityIndicator size="small" color={Colors.primary} />
                        : <Ionicons name="eye-outline" size={18} color={Colors.primary} />}
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => Alert.alert("Delete", "Remove this record?", [
                      { text: "Cancel", style: "cancel" },
                      { text: "Delete", style: "destructive", onPress: () => deleteMR.mutate(rec.id) },
                    ])}>
                      <Ionicons name="trash-outline" size={18} color={Colors.error} />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
              {medicalRecords.length === 0 && (
                <Text style={styles.emptyDetailText}>No records uploaded yet</Text>
              )}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TouchableOpacity style={[styles.miniBtn, styles.miniBtnPrimary, { flex: 1, justifyContent: "center" }]} onPress={handlePickImage} disabled={uploadingMR}>
                  {uploadingMR
                    ? <ActivityIndicator size="small" color="#fff" />
                    : <><Ionicons name="image-outline" size={14} color="#fff" /><Text style={[styles.miniBtnText, { color: "#fff" }]}>Upload Image</Text></>
                  }
                </TouchableOpacity>
                <TouchableOpacity style={[styles.miniBtn, { flex: 1, justifyContent: "center" }]} onPress={handlePickDocument} disabled={uploadingMR}>
                  <Ionicons name="document-attach-outline" size={14} color={Colors.primary} />
                  <Text style={styles.miniBtnText}>Upload Doc</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        {/* ── Patient Notes ──────────────────────────────────────── */}
        <View style={styles.section}>
          <TouchableOpacity style={styles.detailHeader} onPress={() => setNotesExpanded(!notesExpanded)}>
            <Text style={styles.detailTitle}>Notes</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={styles.countBadge}>{patientNotes.length}</Text>
              <Ionicons name={notesExpanded ? "chevron-up" : "chevron-down"} size={18} color={Colors.textSecondary} />
            </View>
          </TouchableOpacity>
          {notesExpanded && (
            <View style={{ gap: 12 }}>
              {/* Doctor notes — read-only */}
              {patientNotes.filter((n: any) => n.type === "doctor").length > 0 && (
                <View>
                  <Text style={styles.noteTypeLabel}>From Your Doctor</Text>
                  {patientNotes.filter((n: any) => n.type === "doctor").map((note: any) => (
                    <View key={note.id} style={[styles.noteCard, styles.noteCardDoctor]}>
                      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                        <Ionicons name="lock-closed-outline" size={14} color={Colors.textSecondary} style={{ marginTop: 3 }} />
                        <Text style={[styles.noteText, { flex: 1 }]}>{note.content}</Text>
                      </View>
                      <Text style={styles.noteDate}>{format(new Date(note.createdAt), "MMM d, yyyy")}</Text>
                    </View>
                  ))}
                </View>
              )}
              {/* Patient notes — editable */}
              {patientNotes.filter((n: any) => n.type !== "doctor").length > 0 && (
                <View>
                  <Text style={styles.noteTypeLabel}>My Personal Notes</Text>
                  {patientNotes.filter((n: any) => n.type !== "doctor").map((note: any) => (
                    <View key={note.id} style={[styles.noteCard, { marginBottom: 8 }]}>
                      {editNoteId === note.id ? (
                        <View style={{ gap: 8 }}>
                          <TextInput
                            style={[styles.fieldInput, styles.fieldInputMultiline]}
                            value={editNoteText}
                            onChangeText={setEditNoteText}
                            multiline
                            numberOfLines={3}
                            autoFocus
                          />
                          <View style={{ flexDirection: "row", gap: 8 }}>
                            <TouchableOpacity style={styles.miniBtn} onPress={() => { setEditNoteId(null); setEditNoteText(""); }}>
                              <Text style={styles.miniBtnText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.miniBtn, styles.miniBtnPrimary, { flex: 1, justifyContent: "center" }]}
                              onPress={() => updateNote.mutate({ id: note.id, content: editNoteText })}
                              disabled={updateNote.isPending}
                            >
                              <Text style={[styles.miniBtnText, { color: "#fff" }]}>{updateNote.isPending ? "Saving..." : "Save"}</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : (
                        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                          <Text style={[styles.noteText, { flex: 1 }]}>{note.content}</Text>
                          <View style={{ gap: 6 }}>
                            <TouchableOpacity onPress={() => { setEditNoteId(note.id); setEditNoteText(note.content); }}>
                              <Ionicons name="pencil-outline" size={16} color={Colors.textSecondary} />
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => deleteNote.mutate(note.id)}>
                              <Ionicons name="trash-outline" size={16} color={Colors.error} />
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                      <Text style={styles.noteDate}>{format(new Date(note.createdAt), "MMM d, yyyy")}</Text>
                    </View>
                  ))}
                </View>
              )}
              {patientNotes.length === 0 && (
                <Text style={styles.emptyDetailText}>No notes yet</Text>
              )}
              <View style={{ gap: 8 }}>
                <Text style={styles.noteTypeLabel}>Add a Note</Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMultiline]}
                  placeholder="Write something for yourself..."
                  placeholderTextColor={Colors.textLight}
                  value={newNote}
                  onChangeText={setNewNote}
                  multiline
                  numberOfLines={3}
                />
                <TouchableOpacity
                  style={[styles.miniBtn, styles.miniBtnPrimary, { opacity: newNote.trim() ? 1 : 0.4 }]}
                  onPress={() => addNote.mutate()}
                  disabled={!newNote.trim() || addNote.isPending}
                >
                  {addNote.isPending
                    ? <ActivityIndicator size="small" color="#fff" />
                    : <><Ionicons name="add-outline" size={14} color="#fff" /><Text style={[styles.miniBtnText, { color: "#fff" }]}>Add Note</Text></>
                  }
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        {/* ── Services & Packages Catalogue ─────────────────────── */}
        <View style={styles.section}>
          <TouchableOpacity style={styles.detailHeader} onPress={() => setCatExpanded(!catExpanded)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name="grid-outline" size={18} color={Colors.primary} />
              <Text style={styles.detailTitle}>Services & Packages</Text>
            </View>
            <Ionicons name={catExpanded ? "chevron-up" : "chevron-down"} size={18} color={Colors.textSecondary} />
          </TouchableOpacity>
          {catExpanded && (
            <View style={{ gap: 12 }}>
              {(catalogueServices.length > 0 || cataloguePackages.length > 0) ? (
                <>
                  {catalogueServices.length > 0 && (
                    <View>
                      <Text style={styles.noteTypeLabel}>Available Services</Text>
                      {catalogueServices.map((item: any, idx: number) => (
                        <View key={idx} style={styles.catItem}>
                          <View style={styles.catItemIcon}>
                            <Ionicons name="medical-outline" size={16} color="#0EA5E9" />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.catItemName}>{item.service.name}</Text>
                            <Text style={styles.catItemSub}>by {expertDisplayLabel(item.doctor)} · {item.service.durationMins} min</Text>
                          </View>
                          <View style={{ alignItems: "flex-end", gap: 4 }}>
                            <Text style={styles.catItemFee}>₹{item.service.fee}</Text>
                            <TouchableOpacity style={styles.catBookBtn} onPress={() => router.push({ pathname: "/doctors/[id]", params: { id: item.doctor.id } })}>
                              <Text style={styles.catBookBtnText}>Book</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                  {cataloguePackages.length > 0 && (
                    <View>
                      <Text style={styles.noteTypeLabel}>Available Packages</Text>
                      {cataloguePackages.map((item: any, idx: number) => (
                        <View key={idx} style={styles.catItem}>
                          <View style={[styles.catItemIcon, { backgroundColor: "#F3E8FF" }]}>
                            <Ionicons name="gift-outline" size={16} color="#8B5CF6" />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.catItemName}>{item.pkg.name}</Text>
                            <Text style={styles.catItemSub}>by {expertDisplayLabel(item.doctor)} · {item.pkg.sessions} sessions</Text>
                          </View>
                          <View style={{ alignItems: "flex-end", gap: 4 }}>
                            <Text style={styles.catItemFee}>₹{item.pkg.fee}</Text>
                            <TouchableOpacity style={styles.catBookBtn} onPress={() => router.push({ pathname: "/doctors/[id]", params: { id: item.doctor.id } })}>
                              <Text style={styles.catBookBtnText}>Book</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                  <TouchableOpacity style={styles.browseAllBtn} onPress={() => router.push("/(tabs)/search")}>
                    <Ionicons name="search-outline" size={14} color={Colors.primary} />
                    <Text style={styles.browseAllText}>Browse All in Search</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <View style={{ alignItems: "center", paddingVertical: 20 }}>
                  <ActivityIndicator color={Colors.primary} />
                  <Text style={[styles.emptyDetailText, { marginTop: 8 }]}>Loading catalogue…</Text>
                </View>
              )}
            </View>
          )}
        </View>

        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
          <Ionicons name="log-out-outline" size={20} color={Colors.error} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: Platform.OS === "web" ? 34 : Math.max(insets.bottom, 20) }} />
      </ScrollView>

      {/* ── Medical Record Viewer Modal (mobile) ──────────────────────── */}
      {viewingRecord && (
        <Modal visible animationType="slide" onRequestClose={() => setViewingRecord(null)}>
          <View style={{ flex: 1, backgroundColor: "#000" }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, paddingTop: insets.top + 12, backgroundColor: "#1a1a1a" }}>
              <Text style={{ color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold", flex: 1 }} numberOfLines={1}>{viewingRecord.title}</Text>
              <TouchableOpacity onPress={() => setViewingRecord(null)} style={{ padding: 4 }}>
                <Ionicons name="close" size={24} color="#fff" />
              </TouchableOpacity>
            </View>
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <ImageViewer base64={viewingRecord.base64} fileType={viewingRecord.fileType} />
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

function ImageViewer({ base64, fileType }: { base64: string; fileType: string }) {
  return (
    <View style={{ flex: 1, width: "100%" }}>
      <Image
        source={{ uri: `data:${fileType};base64,${base64}` }}
        style={{ width: "100%", height: "100%" }}
        resizeMode="contain"
      />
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
  walletCard:          { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff", borderRadius: 18, padding: 16, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2, borderWidth: 1.5, borderColor: Colors.primary + "20" },
  walletCardLeft:      { flexDirection: "row", alignItems: "center", gap: 12 },
  walletIconWrap:      { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  walletLabel:         { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  walletBalance:       { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 2 },
  walletCardRight:     { flexDirection: "row", alignItems: "center", gap: 4 },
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
});
