import React, { useEffect } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Platform, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams, Stack } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS } from "@/lib/fetch-with-timeout";

function fmt(paise: number) {
  return "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export default function WalletSuccessScreen() {
  const { amount, paymentId } = useLocalSearchParams<{ amount?: string; paymentId?: string }>();
  const { user } = useAuth();
  const insets   = useSafeAreaInsets();
  const topPad   = Platform.OS === "web" ? 67 : insets.top;

  const amountPaise = Number(amount ?? 0);

  // Make sure the wallet card on the previous screen is fresh as soon as we mount.
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ["/api/wallet", user?.id] });
  }, [user?.id]);

  const { data: walletData, isLoading } = useQuery<{ balance: number; transactions: any[] }>({
    queryKey: ["/api/wallet", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", `/api/wallet/${user?.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const balance = walletData?.balance ?? 0;

  return (
    <View style={[styles.container, { paddingTop: topPad }]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={styles.card}>
        <View style={styles.iconWrap}>
          <Ionicons name="checkmark" size={56} color="#fff" />
        </View>
        <Text style={styles.title}>Payment Successful</Text>
        <Text style={styles.subtitle}>Your wallet has been topped up</Text>

        <View style={styles.amountRow}>
          <Text style={styles.amountLabel}>Amount Added</Text>
          <Text style={styles.amountValue}>{fmt(amountPaise)}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.amountRow}>
          <Text style={styles.amountLabel}>New Wallet Balance</Text>
          {isLoading
            ? <ActivityIndicator color={Colors.primary} />
            : <Text style={styles.balanceValue}>{fmt(balance)}</Text>}
        </View>

        {paymentId ? (
          <Text style={styles.paymentId}>Payment ID: {paymentId}</Text>
        ) : null}
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => router.replace("/wallet")}
          activeOpacity={0.85}
        >
          <Text style={styles.primaryBtnText}>Back to Wallet</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={() => router.replace("/(tabs)")}
          activeOpacity={0.85}
        >
          <Text style={styles.secondaryBtnText}>Go to Home</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container:      { flex: 1, backgroundColor: "#FBF7F4", paddingHorizontal: 20, justifyContent: "center" },
  card:           { backgroundColor: "#fff", borderRadius: 22, padding: 28, alignItems: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 16, elevation: 4 },
  iconWrap:       { width: 96, height: 96, borderRadius: 48, backgroundColor: "#43A047", alignItems: "center", justifyContent: "center", marginBottom: 20, shadowColor: "#43A047", shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.3, shadowRadius: 12, elevation: 6 },
  title:          { fontSize: 24, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 6 },
  subtitle:       { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 24 },
  amountRow:      { flexDirection: "row", justifyContent: "space-between", alignItems: "center", width: "100%", paddingVertical: 12 },
  amountLabel:    { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  amountValue:    { fontSize: 22, fontFamily: "Inter_700Bold", color: "#43A047" },
  balanceValue:   { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.primary },
  divider:        { height: 1, backgroundColor: "#F0EBE8", width: "100%" },
  paymentId:      { marginTop: 16, fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight },
  actions:        { marginTop: 24 },
  primaryBtn:     { backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, alignItems: "center", marginBottom: 12 },
  primaryBtnText: { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  secondaryBtn:   { backgroundColor: "transparent", borderWidth: 1.5, borderColor: Colors.primary, borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  secondaryBtnText:{ color: Colors.primary, fontSize: 15, fontFamily: "Inter_600SemiBold" },
});
