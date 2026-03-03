import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView, Alert, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import TopBar from "@/components/TopBar";

export default function ProfileScreen() {
  const { user, logout, updateProfile } = useAuth();
  const insets = useSafeAreaInsets();
  const [editing, setEditing] = useState(false);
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

  const stats = [
    { label: "Mood Entries", value: moods.length, icon: "heart-outline" as const },
    { label: "Journal Entries", value: journals.length, icon: "document-text-outline" as const },
    { label: "Assessments", value: assessments.length, icon: "clipboard-outline" as const },
  ];

  return (
    <View style={styles.outerContainer}>
      <TopBar />
      <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Text style={styles.title}>Profile</Text>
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
            <View key={i} style={styles.statCard}>
              <Ionicons name={s.icon} size={20} color={Colors.primary} />
              <Text style={styles.statValue}>{s.value}</Text>
              <Text style={styles.statLabel}>{s.label}</Text>
            </View>
          ))}
        </View>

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
                    value={(form as any)[field.key]}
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
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 24 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  editBtn: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  avatarSection: { alignItems: "center", marginBottom: 24 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  name: { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  email: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 24 },
  statCard: { flex: 1, backgroundColor: "#fff", borderRadius: 16, padding: 16, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  statValue: { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginTop: 8 },
  statLabel: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginTop: 4, textAlign: "center" },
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
  logoutBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 16, marginTop: 8 },
  logoutText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.error },
});
