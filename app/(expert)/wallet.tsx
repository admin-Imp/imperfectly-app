import React, { useState } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, Alert, Platform, Modal, ActivityIndicator, KeyboardAvoidingView, Linking,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequestWithTimeout, BOOKING_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { openInvoiceDownload } from "@/lib/invoice-download";

const TOPUP_AMOUNTS = [100, 200, 500, 1000, 2000];

type TxType = "topup" | "payment" | "refund";
type PayStep = "select" | "checkout" | "processing";
type CheckoutTab = "upi" | "card";

const TX_META: Record<TxType, { icon: keyof typeof Ionicons.glyphMap; color: string; label: string }> = {
  topup:   { icon: "arrow-down-circle",  color: "#43A047", label: "Added"    },
  payment: { icon: "arrow-up-circle",    color: "#E53935", label: "Paid"     },
  refund:  { icon: "refresh-circle",     color: "#1565C0", label: "Refunded" },
};

function fmt(paise: number) {
  return "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatCardNumber(raw: string) {
  return raw.replace(/\D/g, "").substring(0, 16).replace(/(.{4})/g, "$1 ").trim();
}

function formatExpiry(raw: string) {
  const digits = raw.replace(/\D/g, "").substring(0, 4);
  if (digits.length >= 3) return digits.substring(0, 2) + "/" + digits.substring(2);
  return digits;
}

const RZP_SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";
let rzpScriptPromise: Promise<void> | null = null;
function loadRazorpayScript(): Promise<void> {
  if (Platform.OS !== "web") return Promise.reject(new Error("Razorpay Web SDK is web-only"));
  if (typeof window === "undefined" || typeof document === "undefined") return Promise.reject(new Error("No DOM available"));
  if ((window as any).Razorpay) return Promise.resolve();
  if (rzpScriptPromise) return rzpScriptPromise;
  rzpScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(`script[src="${RZP_SCRIPT_URL}"]`) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Failed to load Razorpay")));
      if ((window as any).Razorpay) resolve();
      return;
    }
    const s = document.createElement("script");
    s.src = RZP_SCRIPT_URL;
    s.async = true;
    s.onload  = () => resolve();
    s.onerror = () => { rzpScriptPromise = null; reject(new Error("Failed to load Razorpay")); };
    document.head.appendChild(s);
  });
  return rzpScriptPromise;
}

export default function ExpertWalletScreen() {
  const { expert } = useAuth();
  const insets  = useSafeAreaInsets();
  const topPad  = Platform.OS === "web" ? 67 : insets.top;
  const qc      = useQueryClient();

  const [activeTab, setActiveTab]               = useState<"transactions" | "purchases" | "invoices">("transactions");
  const [txFilter, setTxFilter]                 = useState<"all" | "portal">("all");
  const [showAddMoney, setShowAddMoney]         = useState(false);
  const [customAmount, setCustomAmount]         = useState("");
  const [selectedAmount, setSelectedAmount]     = useState<number | null>(null);
  const [paymentStep, setPaymentStep]           = useState<PayStep>("select");
  const [checkoutTab, setCheckoutTab]           = useState<CheckoutTab>("upi");
  const [orderInfo, setOrderInfo]               = useState<{ orderId: string; amountPaise: number; demo: boolean; keyId: string | null } | null>(null);

  const [upiId, setUpiId]     = useState("");
  const [cardNum, setCardNum] = useState("");
  const [cardExp, setCardExp] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [cardName, setCardName] = useState("");

  const { data: walletData, isLoading } = useQuery<{ balance: number; transactions: any[] }>({
    queryKey: ["/api/expert/wallet"],
  });

  const { data: invoiceList = [] } = useQuery<any[]>({
    queryKey: ["/api/expert/invoices"],
  });

  const { data: portalPurchases = [] } = useQuery<any[]>({
    queryKey: ["/api/expert/wallet/portal-purchases"],
  });

  const createOrderMutation = useMutation({
    mutationFn: async (amountRs: number) => {
      const amountPaise = amountRs * 100;
      const res   = await apiRequestWithTimeout("POST", "/api/expert/payment/create-order", { amount: amountPaise }, BOOKING_TIMEOUT_MS);
      const order = await res.json();
      if (!order.orderId) throw new Error(order.error || "Failed to create order");
      const keyId = (order.keyId as string | null) ?? null;
      return { orderId: order.orderId, amountPaise, demo: order.mock === true || !keyId, keyId };
    },
    onSuccess: (order) => {
      setOrderInfo(order);
      if (!order.demo && order.keyId) {
        if (Platform.OS === "web") {
          openRazorpayWeb(order.keyId, order.orderId, order.amountPaise);
        } else {
          Alert.alert(
            "Use the web app to add money",
            "Live Razorpay top-ups work in the web version. Open Imperfectly in your browser to add money.",
            [{ text: "OK", onPress: closeModal }],
          );
        }
        return;
      }
      setPaymentStep("checkout");
    },
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not initiate payment. Try again.");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    },
  });

  const verifyMutation = useMutation({
    mutationFn: async ({ orderId, paymentId, signature, amountPaise }: { orderId: string; paymentId: string; signature?: string; amountPaise: number }) => {
      const res  = await apiRequestWithTimeout("POST", "/api/expert/wallet/topup", { orderId, paymentId, signature, amount: amountPaise }, BOOKING_TIMEOUT_MS);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Verification failed");
      return { ...data, paymentId };
    },
    onSuccess: (data: any) => {
      qc.invalidateQueries({ queryKey: ["/api/expert/wallet"] });
      closeModal();
      const credited = orderInfo?.amountPaise ?? data?.verifiedAmount ?? 0;
      if (Platform.OS === "web") {
        window.alert(`${fmt(credited)} added to your wallet!`);
      } else {
        Alert.alert("Top-up Successful", `${fmt(credited)} added to your wallet.`);
      }
    },
    onError: (e: any) => {
      setPaymentStep("select");
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Payment failed. Please retry.");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Payment Failed", msg);
    },
  });

  function closeModal() {
    setShowAddMoney(false);
    setPaymentStep("select");
    setSelectedAmount(null);
    setCustomAmount("");
    setOrderInfo(null);
    setUpiId(""); setCardNum(""); setCardExp(""); setCardCvv(""); setCardName("");
  }

  async function openRazorpayWeb(keyId: string, orderId: string, amountPaise: number) {
    try { await loadRazorpayScript(); } catch {
      window.alert("Could not load Razorpay. Check your connection and retry.");
      return;
    }
    const RazorpayCtor = (window as any).Razorpay;
    if (!RazorpayCtor) { window.alert("Razorpay is not available right now."); return; }
    setPaymentStep("processing");
    const rzp = new RazorpayCtor({
      key: keyId, order_id: orderId, amount: amountPaise, currency: "INR",
      name: "Imperfectly", description: "Expert wallet top-up",
      prefill: { name: expert?.name || "", email: expert?.email || "" },
      config: {
        display: {
          preferences: {
            show_default_blocks: true,
          },
        },
      },
      retry: { enabled: true, max_count: 3 },
      theme: { color: Colors.primary },
      handler: (resp: any) => {
        verifyMutation.mutate({
          orderId: resp.razorpay_order_id,
          paymentId: resp.razorpay_payment_id,
          signature: resp.razorpay_signature,
          amountPaise,
        });
      },
      modal: { ondismiss: () => setPaymentStep("select") },
    });
    rzp.on("payment.failed", (resp: any) => {
      setPaymentStep("select");
      window.alert(resp?.error?.description || "Payment failed. Please retry.");
    });
    rzp.open();
  }

  function handleProceed() {
    const rs = selectedAmount ?? parseInt(customAmount);
    if (!rs || rs < 10) {
      if (Platform.OS === "web") window.alert("Minimum top-up is ₹10");
      else Alert.alert("", "Minimum top-up is ₹10");
      return;
    }
    createOrderMutation.mutate(rs);
  }

  function handlePayNow() {
    if (!orderInfo) return;
    if (checkoutTab === "upi") {
      if (!upiId.includes("@")) {
        const msg = "Enter a valid UPI ID (e.g. name@upi)";
        if (Platform.OS === "web") window.alert(msg); else Alert.alert("", msg);
        return;
      }
    } else {
      const digits = cardNum.replace(/\s/g, "");
      if (digits.length < 16) {
        const msg = "Enter a valid 16-digit card number";
        if (Platform.OS === "web") window.alert(msg); else Alert.alert("", msg);
        return;
      }
      if (!cardName.trim()) {
        const msg = "Enter the name on card";
        if (Platform.OS === "web") window.alert(msg); else Alert.alert("", msg);
        return;
      }
    }
    setPaymentStep("processing");
    const mockPaymentId = "pay_" + Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
    setTimeout(() => {
      verifyMutation.mutate({ orderId: orderInfo.orderId, paymentId: mockPaymentId, amountPaise: orderInfo.amountPaise });
    }, orderInfo.demo ? 1400 : 0);
  }

  const balance      = walletData?.balance ?? 0;
  const transactions = walletData?.transactions ?? [];
  const isPortalTx   = (tx: any) => typeof tx.description === "string" && tx.description.startsWith("Portal:");
  const filteredTxs  = txFilter === "portal" ? transactions.filter(isPortalTx) : transactions;
  const portalCount  = transactions.filter(isPortalTx).length;

  return (
    <View style={[styles.container, { paddingTop: topPad }]}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.replace("/(expert)/profile" as any)}
          style={styles.backBtn}
        >
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Wallet</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Balance card */}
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
            <Ionicons name="add-circle-outline" size={18} color="#fff" />
            <Text style={styles.addMoneyText}>Add Money</Text>
          </TouchableOpacity>
        </View>

        {/* Tab switcher */}
        <View style={styles.tabRow}>
          {(["transactions", "purchases", "invoices"] as const).map((t) => (
            <TouchableOpacity
              key={t}
              style={[styles.tabBtn, activeTab === t && styles.tabBtnActive]}
              onPress={() => setActiveTab(t)}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabBtnText, activeTab === t && styles.tabBtnTextActive]}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Transactions */}
        {activeTab === "transactions" && (
          isLoading ? (
            <ActivityIndicator color={Colors.primary} style={{ marginTop: 24 }} />
          ) : (
            <>
              {transactions.length > 0 && (
                <View style={styles.filterRow}>
                  <TouchableOpacity
                    style={[styles.filterPill, txFilter === "all" && styles.filterPillActive]}
                    onPress={() => setTxFilter("all")}
                  >
                    <Text style={[styles.filterPillText, txFilter === "all" && styles.filterPillTextActive]}>All</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.filterPill, txFilter === "portal" && styles.filterPillActive]}
                    onPress={() => setTxFilter("portal")}
                  >
                    <Ionicons name="grid-outline" size={12} color={txFilter === "portal" ? "#fff" : Colors.primary} style={{ marginRight: 4 }} />
                    <Text style={[styles.filterPillText, txFilter === "portal" && styles.filterPillTextActive]}>
                      Portal{portalCount > 0 ? ` (${portalCount})` : ""}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
              {filteredTxs.length === 0 ? (
                <View style={styles.emptyWrap}>
                  <Ionicons name="receipt-outline" size={36} color={Colors.textLight} />
                  <Text style={styles.emptyText}>{txFilter === "portal" ? "No portal purchases yet" : "No transactions yet"}</Text>
                  <Text style={styles.emptySubText}>{txFilter === "portal" ? "Purchases from the portal will appear here" : "Add money to get started"}</Text>
                </View>
              ) : (
                <View style={styles.listCard}>
                  {filteredTxs.map((tx: any, i: number) => {
                    const meta = TX_META[tx.type as TxType] ?? TX_META.payment;
                    const sign = tx.type === "payment" ? "-" : "+";
                    const isPortal = isPortalTx(tx);
                    return (
                      <View key={tx.id} style={[styles.txRow, i === filteredTxs.length - 1 && { borderBottomWidth: 0 }]}>
                        <View style={[styles.txIcon, { backgroundColor: meta.color + "18" }]}>
                          <Ionicons name={meta.icon} size={22} color={meta.color} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <Text style={styles.txDesc} numberOfLines={1}>{tx.description || meta.label}</Text>
                            {isPortal && (
                              <View style={styles.portalBadge}>
                                <Text style={styles.portalBadgeText}>Portal</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.txDate}>{format(new Date(tx.createdAt), "MMM d, yyyy · h:mm a")}</Text>
                        </View>
                        <Text style={[styles.txAmount, { color: meta.color }]}>
                          {sign}{fmt(tx.amount)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </>
          )
        )}

        {/* Purchases */}
        {activeTab === "purchases" && (
          portalPurchases.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="bag-outline" size={36} color={Colors.textLight} />
              <Text style={styles.emptyText}>No purchases yet</Text>
              <Text style={styles.emptySubText}>Portal tools you buy will appear here</Text>
            </View>
          ) : (
            <View style={styles.listCard}>
              {portalPurchases.map((p: any, i: number) => {
                const isRefunded = p.status === "refunded";
                return (
                  <View key={p.id} style={[styles.txRow, i === portalPurchases.length - 1 && { borderBottomWidth: 0 }]}>
                    <View style={[styles.txIcon, { backgroundColor: isRefunded ? "#1565C018" : Colors.primary + "18" }]}>
                      <Ionicons
                        name={isRefunded ? "refresh-circle-outline" : "bag-check-outline"}
                        size={22}
                        color={isRefunded ? "#1565C0" : Colors.primary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <Text style={styles.txDesc} numberOfLines={1}>{p.toolName}</Text>
                        {isRefunded ? (
                          <View style={styles.refundedBadge}>
                            <Text style={styles.refundedBadgeText}>Refunded</Text>
                          </View>
                        ) : (
                          <View style={styles.portalBadge}>
                            <Text style={styles.portalBadgeText}>Portal</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.txDate}>{format(new Date(p.createdAt), "MMM d, yyyy · h:mm a")}</Text>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 6 }}>
                      <Text style={[styles.txAmount, { color: isRefunded ? Colors.textSecondary : Colors.textPrimary }]}>
                        {fmt(p.amountCharged)}
                      </Text>
                      {!isRefunded && !!p.contentUrl && (
                        <TouchableOpacity
                          onPress={() => Linking.openURL(p.contentUrl)}
                          style={styles.openBtn}
                          activeOpacity={0.75}
                        >
                          <Ionicons name="open-outline" size={13} color={Colors.primary} />
                          <Text style={styles.openBtnText}>Open</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )
        )}

        {/* Invoices */}
        {activeTab === "invoices" && (
          invoiceList.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="document-text-outline" size={36} color={Colors.textLight} />
              <Text style={styles.emptyText}>No invoices yet</Text>
              <Text style={styles.emptySubText}>Invoices appear after completed sessions</Text>
            </View>
          ) : (
            <View style={styles.listCard}>
              {invoiceList.map((inv: any, i: number) => (
                <View key={inv.id} style={[styles.txRow, i === invoiceList.length - 1 && { borderBottomWidth: 0 }]}>
                  <View style={[styles.txIcon, { backgroundColor: "#E8F5E918" }]}>
                    <Ionicons name="document-text-outline" size={22} color="#43A047" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.txDesc} numberOfLines={1}>Invoice #{inv.id}</Text>
                    <Text style={styles.txDate}>
                      {inv.createdAt ? format(new Date(inv.createdAt), "MMM d, yyyy") : "—"}
                      {inv.status ? ` · ${inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}` : ""}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.invDownloadBtn}
                    onPress={() => openInvoiceDownload(inv.id)}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="download-outline" size={16} color={Colors.primary} />
                    <Text style={styles.invDownloadText}>PDF</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )
        )}

        <View style={{ height: Platform.OS === "web" ? 34 : insets.bottom + 20 }} />
      </ScrollView>

      {/* Add Money modal */}
      <Modal
        visible={showAddMoney}
        transparent
        animationType="slide"
        onRequestClose={() => { if (paymentStep === "select" || paymentStep === "checkout") closeModal(); }}
      >
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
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
                  <TouchableOpacity
                    style={[styles.payBtn, createOrderMutation.isPending && { opacity: 0.6 }]}
                    onPress={handleProceed}
                    disabled={createOrderMutation.isPending}
                    activeOpacity={0.85}
                  >
                    {createOrderMutation.isPending
                      ? <ActivityIndicator color="#fff" />
                      : <>
                          <Ionicons name="shield-checkmark-outline" size={18} color="#fff" />
                          <Text style={styles.payBtnText}>Proceed to Pay</Text>
                        </>
                    }
                  </TouchableOpacity>
                  <TouchableOpacity onPress={closeModal} style={styles.cancelLink}>
                    <Text style={styles.cancelText}>Cancel</Text>
                  </TouchableOpacity>
                </>
              )}

              {paymentStep === "checkout" && orderInfo && (
                <>
                  <View style={styles.rzpHeader}>
                    <View style={styles.rzpMerchantInfo}>
                      <View style={styles.rzpLogoWrap}>
                        <Ionicons name="heart" size={20} color="#fff" />
                      </View>
                      <View>
                        <Text style={styles.rzpMerchant}>Imperfectly</Text>
                        <Text style={styles.rzpAmount}>Paying {fmt(orderInfo.amountPaise)}</Text>
                      </View>
                    </View>
                    <TouchableOpacity onPress={closeModal} style={styles.rzpClose}>
                      <Ionicons name="close" size={20} color={Colors.textSecondary} />
                    </TouchableOpacity>
                  </View>

                  {orderInfo.demo && (
                    <View style={styles.demoBadge}>
                      <Ionicons name="flask-outline" size={13} color="#7B5EA7" />
                      <Text style={styles.demoBadgeText}>Demo Mode — no real payment will be charged</Text>
                    </View>
                  )}

                  <View style={styles.rzpTabs}>
                    {(["upi", "card"] as CheckoutTab[]).map((t) => (
                      <TouchableOpacity
                        key={t}
                        style={[styles.rzpTab, checkoutTab === t && styles.rzpTabActive]}
                        onPress={() => setCheckoutTab(t)}
                      >
                        <Ionicons
                          name={t === "upi" ? "phone-portrait-outline" : "card-outline"}
                          size={15}
                          color={checkoutTab === t ? Colors.primary : Colors.textSecondary}
                        />
                        <Text style={[styles.rzpTabText, checkoutTab === t && styles.rzpTabTextActive]}>
                          {t === "upi" ? "UPI" : "Card"}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {checkoutTab === "upi" && (
                    <View style={styles.rzpForm}>
                      <Text style={styles.rzpFieldLabel}>UPI ID</Text>
                      <TextInput
                        style={styles.rzpInput}
                        placeholder="yourname@upi"
                        placeholderTextColor={Colors.textLight}
                        value={upiId}
                        onChangeText={setUpiId}
                        autoCapitalize="none"
                        keyboardType="email-address"
                      />
                      <Text style={styles.rzpHint}>
                        {orderInfo.demo ? "Enter any UPI ID to simulate payment" : "Enter your registered UPI ID"}
                      </Text>
                    </View>
                  )}

                  {checkoutTab === "card" && (
                    <View style={styles.rzpForm}>
                      <Text style={styles.rzpFieldLabel}>Card Number</Text>
                      <TextInput
                        style={styles.rzpInput}
                        placeholder="0000 0000 0000 0000"
                        placeholderTextColor={Colors.textLight}
                        value={cardNum}
                        onChangeText={(v) => setCardNum(formatCardNumber(v))}
                        keyboardType="numeric"
                        maxLength={19}
                      />
                      <View style={styles.rzpRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.rzpFieldLabel}>Expiry</Text>
                          <TextInput
                            style={styles.rzpInput}
                            placeholder="MM/YY"
                            placeholderTextColor={Colors.textLight}
                            value={cardExp}
                            onChangeText={(v) => setCardExp(formatExpiry(v))}
                            keyboardType="numeric"
                            maxLength={5}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.rzpFieldLabel}>CVV</Text>
                          <TextInput
                            style={styles.rzpInput}
                            placeholder="•••"
                            placeholderTextColor={Colors.textLight}
                            value={cardCvv}
                            onChangeText={(v) => setCardCvv(v.replace(/\D/g, "").substring(0, 4))}
                            keyboardType="numeric"
                            secureTextEntry
                            maxLength={4}
                          />
                        </View>
                      </View>
                      <Text style={styles.rzpFieldLabel}>Name on Card</Text>
                      <TextInput
                        style={styles.rzpInput}
                        placeholder="Full name"
                        placeholderTextColor={Colors.textLight}
                        value={cardName}
                        onChangeText={setCardName}
                        autoCapitalize="words"
                      />
                    </View>
                  )}

                  <TouchableOpacity style={styles.payBtn} onPress={handlePayNow} activeOpacity={0.85}>
                    <Ionicons name="lock-closed" size={16} color="#fff" />
                    <Text style={styles.payBtnText}>Pay {fmt(orderInfo.amountPaise)} Securely</Text>
                  </TouchableOpacity>
                </>
              )}

              {paymentStep === "processing" && (
                <View style={styles.statusWrap}>
                  <ActivityIndicator size="large" color={Colors.primary} />
                  <Text style={styles.statusTitle}>Processing Payment…</Text>
                  <Text style={styles.statusSub}>Please wait, do not close</Text>
                </View>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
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
  sectionTitle:     { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 12 },

  balanceCard:      { borderRadius: 22, backgroundColor: Colors.primary, padding: 24, marginBottom: 24, shadowColor: Colors.primary, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.35, shadowRadius: 14, elevation: 8 },
  balanceTop:       { flexDirection: "row", alignItems: "center", gap: 16, marginBottom: 20 },
  walletIconWrap:   { width: 48, height: 48, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  balanceLabel:     { fontSize: 13, fontFamily: "Inter_400Regular", color: "rgba(255,255,255,0.8)", marginBottom: 4 },
  balanceAmount:    { fontSize: 32, fontFamily: "Inter_700Bold", color: "#fff" },
  addMoneyBtn:      { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "rgba(255,255,255,0.22)", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 20, alignSelf: "flex-start", borderWidth: 1, borderColor: "rgba(255,255,255,0.35)" },
  addMoneyText:     { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#fff" },

  emptyWrap:        { alignItems: "center", paddingVertical: 40 },
  emptyText:        { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginTop: 12 },
  emptySubText:     { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4 },

  listCard:         { backgroundColor: "#fff", borderRadius: 18, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  txRow:            { flexDirection: "row", alignItems: "center", padding: 16, borderBottomWidth: 1, borderBottomColor: "#F5F0ED", gap: 12 },
  txIcon:           { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  txDesc:           { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flexShrink: 1 },
  txDate:           { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  txAmount:         { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  filterRow:        { flexDirection: "row", gap: 8, marginBottom: 12 },
  filterPill:       { flexDirection: "row", alignItems: "center", paddingVertical: 6, paddingHorizontal: 14, borderRadius: 20, backgroundColor: "#fff", borderWidth: 1.5, borderColor: Colors.primary },
  filterPillActive: { backgroundColor: Colors.primary },
  filterPillText:   { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.primary },
  filterPillTextActive: { color: "#fff" },
  portalBadge:      { backgroundColor: Colors.primary + "18", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  portalBadgeText:  { fontSize: 10, fontFamily: "Inter_600SemiBold", color: Colors.primary },
  refundedBadge:    { backgroundColor: "#E3F2FD", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  refundedBadgeText:{ fontSize: 10, fontFamily: "Inter_600SemiBold", color: "#1565C0" },
  openBtn:          { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: Colors.primary + "12", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  openBtnText:      { fontSize: 11, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  tabRow:           { flexDirection: "row", backgroundColor: "#F0EBE8", borderRadius: 12, padding: 3, marginBottom: 14 },
  tabBtn:           { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: "center" },
  tabBtnActive:     { backgroundColor: "#fff", shadowColor: "#000", shadowOpacity: 0.07, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  tabBtnText:       { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  tabBtnTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },

  invDownloadBtn:   { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#FFF0E6", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  invDownloadText:  { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.primary },

  modalOverlay:     { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" },
  modalSheet:       { backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40, minHeight: 320 },
  modalHandle:      { width: 40, height: 4, borderRadius: 2, backgroundColor: "#E0D8D3", alignSelf: "center", marginBottom: 20 },
  modalTitle:       { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 4 },
  modalSub:         { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 20 },

  quickAmounts:     { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
  qBtn:             { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 12, borderWidth: 1.5, borderColor: Colors.border, backgroundColor: "#FAFAFA" },
  qBtnActive:       { borderColor: Colors.primary, backgroundColor: "#FFF0E6" },
  qBtnText:         { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  qBtnTextActive:   { color: Colors.primary },

  customInput:      { borderWidth: 1.5, borderColor: Colors.border, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 20 },
  payBtn:           { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 16, marginBottom: 12 },
  payBtnText:       { fontSize: 15, fontFamily: "Inter_700Bold", color: "#fff" },
  cancelLink:       { alignItems: "center", paddingVertical: 8 },
  cancelText:       { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  rzpHeader:        { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16 },
  rzpMerchantInfo:  { flexDirection: "row", alignItems: "center", gap: 12 },
  rzpLogoWrap:      { width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  rzpMerchant:      { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  rzpAmount:        { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  rzpClose:         { padding: 6 },
  demoBadge:        { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#F3EEF9", borderRadius: 10, padding: 10, marginBottom: 16 },
  demoBadgeText:    { fontSize: 12, fontFamily: "Inter_500Medium", color: "#7B5EA7", flex: 1 },
  rzpTabs:          { flexDirection: "row", backgroundColor: "#F5F0ED", borderRadius: 10, padding: 3, marginBottom: 16 },
  rzpTab:           { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 9, borderRadius: 8 },
  rzpTabActive:     { backgroundColor: "#fff", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  rzpTabText:       { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  rzpTabTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },
  rzpForm:          { gap: 4, marginBottom: 20 },
  rzpFieldLabel:    { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6, marginTop: 10 },
  rzpInput:         { borderWidth: 1.5, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  rzpHint:          { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 4 },
  rzpRow:           { flexDirection: "row", gap: 12 },

  statusWrap:       { alignItems: "center", paddingVertical: 32, gap: 12 },
  statusTitle:      { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statusSub:        { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
});
