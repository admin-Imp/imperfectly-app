import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, Platform, ScrollView } from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import Colors from "@/constants/colors";

export default function BookAppointmentScreen() {
  const { doctorId } = useLocalSearchParams<{ doctorId: string }>();
  const insets = useSafeAreaInsets();

  const { data: doctors = [] } = useQuery<any[]>({ queryKey: ["/api/doctors"] });
  const doctor = doctors.find((d: any) => d.id?.toString() === doctorId);

  return (
    <View style={[styles.container, { paddingTop: Platform.OS === "web" ? 67 : insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Book Appointment</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {doctor && (
          <View style={styles.doctorCard}>
            <View style={styles.doctorAvatarPlaceholder}>
              <Ionicons name="person" size={28} color={Colors.textLight} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.doctorId}>{doctor.doctorId}</Text>
              <Text style={styles.doctorType}>{doctor.expertType}</Text>
              {doctor.city && (
                <View style={styles.locationRow}>
                  <Ionicons name="location-outline" size={13} color={Colors.textSecondary} />
                  <Text style={styles.locationText}>{doctor.city}</Text>
                </View>
              )}
            </View>
            <View style={styles.feeBox}>
              <Text style={styles.feeLabel}>Fee</Text>
              <Text style={styles.feeAmount}>₹{doctor.consultationFee || 0}</Text>
            </View>
          </View>
        )}

        <View style={styles.comingSoonBox}>
          <View style={styles.comingSoonIcon}>
            <Ionicons name="calendar" size={40} color={Colors.primary} />
          </View>
          <Text style={styles.comingSoonTitle}>Booking Coming Soon</Text>
          <Text style={styles.comingSoonText}>
            Online appointment booking with secure payment is under development. Check back soon to schedule your session.
          </Text>
        </View>

        <View style={styles.infoSection}>
          <Text style={styles.infoTitle}>What to expect</Text>
          {[
            { icon: "calendar-outline", text: "Choose your preferred date and time slot" },
            { icon: "videocam-outline", text: "Select consultation mode (In Clinic, Video, Chat)" },
            { icon: "card-outline", text: "Secure payment via Razorpay" },
            { icon: "mail-outline", text: "Confirmation sent to your email" },
          ].map((item, i) => (
            <View key={i} style={styles.infoRow}>
              <View style={styles.infoIconBox}>
                <Ionicons name={item.icon as any} size={18} color={Colors.primary} />
              </View>
              <Text style={styles.infoText}>{item.text}</Text>
            </View>
          ))}
        </View>

        <TouchableOpacity style={styles.notifyBtn} activeOpacity={0.8}>
          <Ionicons name="notifications-outline" size={18} color="#fff" />
          <Text style={styles.notifyBtnText}>Notify Me When Available</Text>
        </TouchableOpacity>

        <View style={{ height: Platform.OS === "web" ? 34 : insets.bottom + 20 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F0EBE8" },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  headerTitle: { flex: 1, textAlign: "center", fontSize: 17, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  content: { padding: 20 },
  doctorCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 20, gap: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  doctorAvatarPlaceholder: { width: 52, height: 52, borderRadius: 26, backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  doctorId: { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  doctorType: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  locationRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
  locationText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  feeBox: { alignItems: "flex-end" },
  feeLabel: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  feeAmount: { fontSize: 16, fontFamily: "Inter_700Bold", color: "#43A047" },
  comingSoonBox: { backgroundColor: "#fff", borderRadius: 20, padding: 28, alignItems: "center", marginBottom: 20, borderWidth: 1.5, borderColor: Colors.primary + "20", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 1 },
  comingSoonIcon: { width: 80, height: 80, borderRadius: 40, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center", marginBottom: 16 },
  comingSoonTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 10 },
  comingSoonText: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 22 },
  infoSection: { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.04, shadowRadius: 6, elevation: 1 },
  infoTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 14 },
  infoRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 },
  infoIconBox: { width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.primary + "10", alignItems: "center", justifyContent: "center" },
  infoText: { flex: 1, fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 20 },
  notifyBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: Colors.primary, borderRadius: 14, padding: 16 },
  notifyBtnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
});
