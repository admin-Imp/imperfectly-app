import React, { useState } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, Alert, Platform, Modal, ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient, getApiUrl } from "@/lib/query-client";

const TOPUP_AMOUNTS = [100, 200, 500, 1000, 2000];

type TxType = "topup" | "payment" | "refund";

const TX_META: Record<TxType, { icon: keyof typeof Ionicons.glyphMap; color: string; label: string }> = {
  topup:   { icon: "arrow-down-circle",  color: "#43A047", label: "Added"   },
  payment: { icon: "arrow-up-circle",    color: "#E53935", label: "Paid"    },
  refund:  { icon: "refresh-circle",     color: "#1565C0", label: "Refunded"},
};

function fmt(paise: number) {
  return "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export default function WalletScreen() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const topPad = Platform.OS === "web" ? 67 : insets.top;

  const [showAddMoney, setShowAddMoney] = useState(false);
  const [customAmount, setCustomAmount] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [paymentStep, setPaymentStep] = useState<"select" | "processing" | "done">("select");
  const [activeTab, setActiveTab] = useState<"transactions" | "invoices">("transactions");

  const { data: walletData, isLoading } = useQuery<{ balance: number; transactions: any[] }>({
    queryKey: ["/api/wallet", user?.id],
    queryFn: async () => {
      const url = new URL(`/api/wallet/${user?.id}`, getApiUrl());
      const res = await fetch(url.toString());
      return res.json();
    },
    enabled: !!user?.id,
  });

  const { data: invoiceList = [] } = useQuery<any[]>({
    queryKey: ["/api/invoices", user?.id],
    queryFn: async () => {
      const url = new URL(`/api/invoices/${user?.id}`, getApiUrl());
      const res = await fetch(url.toString());
      return res.json();
    },
    enabled: !!user?.id,
  });

  const topupMutation = useMutation({
    mutationFn: async (amountRs: number) => {
      const amountPaise = amountRs * 100;
      setPaymentStep("processing");
      const orderRes = await apiRequest("POST", "/api/payment/create-order", { amount: amountPaise });
      const order = await orderRes.json();
      await new Promise(r => setTimeout(r, 1500));
      const verifyRes = await apiRequest("POST", "/api/payment/verify", {
        userId: user?.id,
        orderId: order.orderId,
        paymentId: "mock_pay_" + Date.now().toString(36),
        amount: amountPaise,
        mock: true,
      });
      return verifyRes.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/wallet", user?.id] });
      setPaymentStep("done");
      setTimeout(() => {
        setShowAddMoney(false);
        setPaymentStep("select");
        setSelectedAmount(null);
        setCustomAmount("");
      }, 1500);
    },
    onError: () => {
      setPaymentStep("select");
      if (Platform.OS === "web") window.alert("Payment failed. Please try again.");
      else Alert.alert("Error", "Payment failed. Please try again.");
    },
  });

  const handlePay = () => {
    const rs = selectedAmount ?? parseInt(customAmount);
    if (!rs || rs < 10) {
      if (Platform.OS === "web") window.alert("Minimum top-up is ₹10");
      else Alert.alert("", "Minimum top-up is ₹10");
      return;
    }
    topupMutation.mutate(rs);
  };

  const balance = walletData?.balance ?? 0;
  const transactions = walletData?.transactions ?? [];

  return (
    <View style={[styles.container, { paddingTop: topPad }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Wallet</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.balanceCard}>
          <View style={styles.balanceTop}>
            <View style={styles.walletIconWrap}>
              <Ionicons name="wallet" size={24} color="#fff" />
            </View>
            <View>
              <Text style={styles.balanceLabel}>Available Balance</Text>
              {isLoading ? (
                <ActivityIndicator color="#fff" style={{ marginTop: 6 }} />
              ) : (
                <Text style={styles.balanceAmount}>{fmt(balance)}</Text>
              )}
            </View>
          </View>
          <TouchableOpacity style={styles.addMoneyBtn} onPress={() => setShowAddMoney(true)} activeOpacity={0.85}>
            <Ionicons name="add-circle-outline" size={18} color={Colors.primary} />
            <Text style={styles.addMoneyText}>Add Money</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.tabRow}>
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === "transactions" && styles.tabBtnActive]}
            onPress={() => setActiveTab("transactions")}
          >
            <Text style={[styles.tabBtnText, activeTab === "transactions" && styles.tabBtnTextActive]}>Transactions</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === "invoices" && styles.tabBtnActive]}
            onPress={() => setActiveTab("invoices")}
          >
            <Text style={[styles.tabBtnText, activeTab === "invoices" && styles.tabBtnTextActive]}>Invoices</Text>
          </TouchableOpacity>
        </View>

        {activeTab === "transactions" && (
          transactions.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="receipt-outline" size={36} color={Colors.textLight} />
              <Text style={styles.emptyText}>No transactions yet</Text>
              <Text style={styles.emptySubText}>Add money to get started</Text>
            </View>
          ) : (
            <View style={styles.listCard}>
              {transactions.map((tx: any, i: number) => {
                const meta = TX_META[tx.type as TxType] ?? TX_META.payment;
                const sign = tx.type === "payment" ? "-" : "+";
                return (
                  <View key={tx.id} style={[styles.txRow, i === transactions.length - 1 && { borderBottomWidth: 0 }]}>
                    <View style={[styles.txIcon, { backgroundColor: meta.color + "18" }]}>
                      <Ionicons name={meta.icon} size={22} color={meta.color} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.txDesc} numberOfLines={1}>{tx.description || meta.label}</Text>
                      <Text style={styles.txDate}>{format(new Date(tx.createdAt), "MMM d, yyyy · h:mm a")}</Text>
                    </View>
                    <Text style={[styles.txAmount, { color: meta.color }]}>
                      {sign}{fmt(tx.amount)}
                    </Text>
                  </View>
                );
              })}
            </View>
          )
        )}

        {activeTab === "invoices" && (
          invoiceList.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="document-text-outline" size={36} color={Colors.textLight} />
              <Text style={styles.emptyText}>No invoices yet</Text>
              <Text style={styles.emptySubText}>Invoices are generated after paid appointments</Text>
            </View>
          ) : (
            <View style={styles.listCard}>
              {invoiceList.map((inv: any, i: number) => (
                <View key={inv.id} style={[styles.txRow, i === invoiceList.length - 1 && { borderBottomWidth: 0 }]}>
                  <View style={[styles.txIcon, { backgroundColor: Colors.primary + "12" }]}>
                    <Ionicons name="receipt" size={20} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.txDesc}>{inv.invoiceNumber}</Text>
                    <Text style={styles.txDate}>
                      {format(new Date(inv.createdAt), "MMM d, yyyy")}
                      {inv.couponCode ? ` · Coupon: ${inv.couponCode}` : ""}
                    </Text>
                    {(inv.discount ?? 0) > 0 && (
                      <Text style={styles.discountTag}>Saved {fmt(inv.discount)}</Text>
                    )}
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <Text style={styles.txAmount}>{fmt(inv.finalAmount)}</Text>
                    <Text style={styles.payMethod}>{inv.paymentMethod}</Text>
                  </View>
                </View>
              ))}
            </View>
          )
        )}

        <View style={{ height: Platform.OS === "web" ? 34 : insets.bottom + 20 }} />
      </ScrollView>

      <Modal visible={showAddMoney} transparent animationType="slide" onRequestClose={() => { if (paymentStep === "select") { setShowAddMoney(false); setSelectedAmount(null); setCustomAmount(""); } }}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            {paymentStep === "select" && (
              <>
                <View style={styles.modalHandle} />
                <Text style={styles.modalTitle}>Add Money to Wallet</Text>
                <Text style={styles.modalSub}>Select or enter an amount</Text>
                <View style={styles.quickAmounts}>
                  {TOPUP_AMOUNTS.map(amt => (
                    <TouchableOpacity
                      key={amt}
                      style={[styles.qBtn, selectedAmount === amt && styles.qBtnActive]}
                      onPress={() => { setSelectedAmount(amt); setCustomAmount(""); }}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.qBtnText, selectedAmount === amt && styles.qBtnTextActive]}>₹{amt}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TextInput
                  style={styles.customInput}
                  placeholder="Or enter custom amount (₹)"
                  placeholderTextColor={Colors.textLight}
                  keyboardType="numeric"
                  value={customAmount}
                  onChangeText={(v) => { setCustomAmount(v); setSelectedAmount(null); }}
                />
                <TouchableOpacity style={styles.payBtn} onPress={handlePay} activeOpacity={0.85}>
                  <Ionicons name="shield-checkmark-outline" size={18} color="#fff" />
                  <Text style={styles.payBtnText}>Proceed to Pay</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => { setShowAddMoney(false); setSelectedAmount(null); setCustomAmount(""); }} style={styles.cancelLink}>
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>
              </>
            )}

            {paymentStep === "processing" && (
              <View style={styles.processingWrap}>
                <ActivityIndicator size="large" color={Colors.primary} />
                <Text style={styles.processingTitle}>Processing Payment…</Text>
                <Text style={styles.processingSub}>Please wait, do not close</Text>
              </View>
            )}

            {paymentStep === "done" && (
              <View style={styles.processingWrap}>
                <View style={styles.doneIcon}>
                  <Ionicons name="checkmark-circle" size={56} color="#43A047" />
                </View>
                <Text style={styles.processingTitle}>Payment Successful!</Text>
                <Text style={styles.processingSub}>Wallet balance updated</Text>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container:        { flex: 1, backgroundColor: "#FBF7F4" },
  header:           { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F0EBE8" },
  backBtn:          { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  headerTitle:      { flex: 1, textAlign: "center", fontSize: 17, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  content:          { padding: 20 },

  balanceCard:      { borderRadius: 22, background: "transparent", backgroundColor: Colors.primary, padding: 24, marginBottom: 20, shadowColor: Colors.primary, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.35, shadowRadius: 14, elevation: 8 },
  balanceTop:       { flexDirection: "row", alignItems: "center", gap: 16, marginBottom: 20 },
  walletIconWrap:   { width: 48, height: 48, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  balanceLabel:     { fontSize: 13, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.8)", marginBottom: 4 },
  balanceAmount:    { fontSize: 32, fontFamily: "Inter_700Bold", color: "#fff" },

  addMoneyBtn:      { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#fff", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 20, alignSelf: "flex-start" },
  addMoneyText:     { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  tabRow:           { flexDirection: "row", backgroundColor: "#fff", borderRadius: 12, padding: 4, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  tabBtn:           { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  tabBtnActive:     { backgroundColor: Colors.primary },
  tabBtnText:       { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  tabBtnTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },

  listCard:         { backgroundColor: "#fff", borderRadius: 18, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  txRow:            { flexDirection: "row", alignItems: "center", padding: 16, borderBottomWidth: 1, borderBottomColor: "#F5F0ED", gap: 12 },
  txIcon:           { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  txDesc:           { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  txDate:           { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  txAmount:         { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  discountTag:      { fontSize: 11, fontFamily: "Inter_500Medium", color: "#43A047", marginTop: 2 },
  payMethod:        { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2, textTransform: "capitalize" },

  emptyWrap:        { alignItems: "center", paddingVertical: 60, gap: 10 },
  emptyText:        { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  emptySubText:     { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center" },

  modalOverlay:     { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  modalSheet:       { backgroundColor: "#fff", borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 28, paddingBottom: 40, minHeight: 360 },
  modalHandle:      { width: 40, height: 4, backgroundColor: "#E0DAD6", borderRadius: 2, alignSelf: "center", marginBottom: 20 },
  modalTitle:       { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 4 },
  modalSub:         { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 20 },

  quickAmounts:     { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
  qBtn:             { paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12, backgroundColor: "#F5F0ED", borderWidth: 2, borderColor: "transparent" },
  qBtnActive:       { borderColor: Colors.primary, backgroundColor: Colors.primary + "0D" },
  qBtnText:         { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  qBtnTextActive:   { color: Colors.primary },

  customInput:      { borderWidth: 1.5, borderColor: Colors.border, borderRadius: 14, padding: 14, fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 20 },

  payBtn:           { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: Colors.primary, borderRadius: 14, padding: 16, marginBottom: 12 },
  payBtnText:       { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  cancelLink:       { alignItems: "center" },
  cancelText:       { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  processingWrap:   { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 40, gap: 14 },
  processingTitle:  { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  processingSub:    { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  doneIcon:         { marginBottom: 8 },
});
