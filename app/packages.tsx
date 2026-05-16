import React, { useMemo } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import Colors from "@/constants/colors";
import { expertDisplayLabel } from "@/lib/expert";

const PKG_GRADIENTS: string[][] = [
  ["#FF8A4C", "#FF6B2C"],
  ["#7C3AED", "#6D28D9"],
  ["#0D7377", "#14A085"],
  ["#F59E0B", "#D97706"],
  ["#3B82F6", "#2563EB"],
  ["#EC4899", "#DB2777"],
];

export default function PackagesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data: catalogue, isLoading } = useQuery<{ experts: any[]; services: any[]; packages: any[] }>({
    queryKey: ["/api/search"],
  });

  const packages = useMemo(() => catalogue?.packages ?? [], [catalogue]);

  const renderItem = ({ item, index }: { item: any; index: number }) => {
    const pkg = item.pkg ?? item;
    const doctor = item.doctor;

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => router.push({ pathname: "/packages/[id]", params: { id: pkg.id } } as any)}
        activeOpacity={0.85}
      >
        <LinearGradient
          colors={PKG_GRADIENTS[index % PKG_GRADIENTS.length] as any}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.cardHeader}
        >
          <View style={styles.iconCircle}>
            <Ionicons name="gift-outline" size={24} color="#fff" />
          </View>
          {pkg.fee ? (
            <View style={styles.pricePill}>
              <Text style={styles.priceText}>₹{pkg.fee}</Text>
            </View>
          ) : null}
        </LinearGradient>
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle} numberOfLines={2}>{pkg.name ?? pkg.title ?? "Package"}</Text>
          {doctor ? (
            <Text style={styles.cardSub} numberOfLines={1}>by {expertDisplayLabel(doctor)}</Text>
          ) : pkg.sessionCount ? (
            <Text style={styles.cardSub} numberOfLines={1}>{pkg.sessionCount} sessions</Text>
          ) : pkg.durationWeeks ? (
            <Text style={styles.cardSub} numberOfLines={1}>{pkg.durationWeeks} weeks</Text>
          ) : null}
          {pkg.description ? (
            <Text style={styles.cardDesc} numberOfLines={2}>{pkg.description}</Text>
          ) : null}
          <View style={styles.bookBtn}>
            <Text style={styles.bookBtnText}>View Package</Text>
            <Ionicons name="arrow-forward" size={13} color={Colors.primary} />
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()} activeOpacity={0.75}>
          <Ionicons name="arrow-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Our Packages</Text>
        <View style={{ width: 40 }} />
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={Colors.primary} size="large" />
        </View>
      ) : packages.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Ionicons name="cube-outline" size={56} color={Colors.textLight} />
          <Text style={styles.emptyTitle}>No packages available</Text>
          <Text style={styles.emptySub}>Check back soon for bundled care plans.</Text>
        </View>
      ) : (
        <FlatList
          data={packages}
          keyExtractor={(item: any, idx) => String(item?.pkg?.id ?? item?.id ?? idx)}
          renderItem={renderItem}
          numColumns={2}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FBF7F4" },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 20, paddingBottom: 14, backgroundColor: "#FBF7F4",
    borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  headerTitle: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#FFF0E6", alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  list: { padding: 16, paddingBottom: 40 },
  row: { gap: 12, marginBottom: 12 },
  card: {
    flex: 1, backgroundColor: "#fff", borderRadius: 18, overflow: "hidden",
    shadowColor: "#000", shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08, shadowRadius: 10, elevation: 3,
  },
  cardHeader: { height: 100, padding: 14, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  iconCircle: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center",
  },
  pricePill: { backgroundColor: "rgba(255,255,255,0.95)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  priceText: { fontSize: 12, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  cardBody: { padding: 12 },
  cardTitle: { fontSize: 13, fontFamily: "Inter_700Bold", color: Colors.textPrimary, lineHeight: 18, marginBottom: 4 },
  cardSub: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary, marginBottom: 4 },
  cardDesc: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, lineHeight: 15, marginBottom: 8 },
  bookBtn: { flexDirection: "row", alignItems: "center", gap: 4 },
  bookBtnText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 12 },
  emptyTitle: { fontSize: 18, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  emptySub: { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center" },
});
