import React, { useState } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, Alert, Platform, Modal, ActivityIndicator, KeyboardAvoidingView, Linking,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery, useMutation } from "@tanstack/react-query";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { format } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { queryClient } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS, BOOKING_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { openInvoiceDownload } from "@/lib/invoice-download";
import { QueryError } from "@/components/QueryError";

const TOPUP_AMOUNTS = [100, 200, 500, 1000, 2000];

type TxType = "topup" | "payment" | "refund";
type PayStep = "select" | "checkout" | "processing" | "done";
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
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("No DOM available"));
  }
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
    s.src   = RZP_SCRIPT_URL;
    s.async = true;
    s.onload  = () => resolve();
    s.onerror = () => { rzpScriptPromise = null; reject(new Error("Failed to load Razorpay")); };
    document.head.appendChild(s);
  });
  return rzpScriptPromise;
}

export default function WalletScreen() {
  const { user, role } = useAuth();
  const insets   = useSafeAreaInsets();
  const topPad   = Platform.OS === "web" ? 67 : insets.top;

  const [showAddMoney, setShowAddMoney] = useState(false);
  const [customAmount, setCustomAmount] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [paymentStep, setPaymentStep] = useState<PayStep>("select");
  const [activeTab, setActiveTab] = useState<"transactions" | "purchases" | "invoices">("transactions");
  const [txFilter, setTxFilter] = useState<"all" | "portal">("all");
  const [checkoutTab, setCheckoutTab] = useState<CheckoutTab>("upi");
  const [orderInfo, setOrderInfo] = useState<{ orderId: string; amountPaise: number; demo: boolean } | null>(null);

  const [upiId, setUpiId]         = useState("");
  const [cardNum, setCardNum]     = useState("");
  const [cardExp, setCardExp]     = useState("");
  const [cardCvv, setCardCvv]     = useState("");
  const [cardName, setCardName]   = useState("");

  const { data: walletData, isLoading, isError: walletError, error: walletErrorObj, refetch: refetchWallet } = useQuery<{ balance: number; transactions: any[] }>({
    queryKey: ["/api/wallet", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", `/api/wallet/${user?.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id && role === "user",
  });

  const { data: invoiceList = [] } = useQuery<any[]>({
    queryKey: ["/api/invoices", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", `/api/invoices/${user?.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id && role === "user",
  });

  const { data: portalPurchases = [] } = useQuery<any[]>({
    queryKey: ["/api/wallet/portal-purchases", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", `/api/wallet/${user?.id}/portal-purchases`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id && role === "user",
  });

  const createOrderMutation = useMutation({
    mutationFn: async (amountRs: number) => {
      const amountPaise = amountRs * 100;
      // Create Razorpay order first — wallet credit happens after payment in /api/wallet/topup
      const res   = await apiRequestWithTimeout("POST", "/api/payment/create-order", { amount: amountPaise }, BOOKING_TIMEOUT_MS);
      const order = await res.json();
      if (!order.orderId) throw new Error(order.error || "Failed to create order");
      const keyId = (order.keyId as string | null) ?? null;
      return {
        orderId: order.orderId,
        amountPaise,
        // Live mode = server returned a real Razorpay key. Server sets mock:true only in demo.
        demo: order.mock === true || !keyId,
        keyId,
      };
    },
    onSuccess: (order) => {
      setOrderInfo(order);
      // LIVE mode: open the real Razorpay Checkout immediately (web).
      if (!order.demo && order.keyId) {
        if (Platform.OS === "web") {
          openRazorpayWeb(order.keyId, order.orderId, order.amountPaise);
        } else {
          Alert.alert(
            "Use the web app to add money",
            "Live Razorpay top-ups currently work in the web version. Open Imperfectly in your browser to add money to your wallet.",
            [{ text: "OK", onPress: () => closeModal() }]
          );
        }
        return;
      }
      // DEMO mode: keep the in-app mock checkout.
      setPaymentStep("checkout");
    },
    onError: (e: any, amountRs: number) => {
      const isTimeout = isTimeoutError(e);
      const msg = isTimeout ? TIMEOUT_MESSAGE : (e?.message || "Could not initiate payment. Try again.");
      if (isTimeout) {
        if (Platform.OS === "web") {
          const retry = window.confirm(msg + "\n\nTap OK to retry.");
          if (retry) { setPaymentStep("processing"); createOrderMutation.mutate(amountRs); }
        } else {
          Alert.alert("Request Timed Out", msg, [
            { text: "Retry", onPress: () => { setPaymentStep("processing"); createOrderMutation.mutate(amountRs); } },
            { text: "Cancel", style: "cancel" },
          ]);
        }
      } else {
        if (Platform.OS === "web") window.alert(msg);
        else Alert.alert("Error", msg);
      }
    },
  });

  const verifyMutation = useMutation({
    mutationFn: async ({ orderId, paymentId, signature, amountPaise }: { orderId: string; paymentId: string; signature?: string; amountPaise: number }) => {
      // /api/wallet/topup verifies Razorpay payment and credits wallet atomically
      const res  = await apiRequestWithTimeout("POST", "/api/wallet/topup", {
        orderId, paymentId, signature, amount: amountPaise,
      }, BOOKING_TIMEOUT_MS);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Verification failed");
      return { ...data, paymentId };
    },
    onSuccess: (data: any) => {
      const credited = orderInfo?.amountPaise ?? data?.verifiedAmount ?? 0;
      const paidId   = data?.paymentId ?? "";
      queryClient.invalidateQueries({ queryKey: ["/api/wallet", user?.id] });
      // Close the top-up modal first so the user lands cleanly on the success page.
      closeModal();
      router.replace(`/wallet/success?amount=${credited}&paymentId=${encodeURIComponent(paidId)}`);
    },
    onError: (e: any, variables: { orderId: string; paymentId: string; signature?: string; amountPaise: number }) => {
      // In live mode there is no in-app "checkout" step to return to — the Razorpay popup
      // has already closed. Fall back to amount selection so the user can retry cleanly.
      const liveMode = !!orderInfo && !orderInfo.demo;
      setPaymentStep(liveMode ? "select" : "checkout");
      const isTimeout = isTimeoutError(e);
      const msg = isTimeout ? TIMEOUT_MESSAGE : (e?.message || "Payment failed. Please retry.");
      if (isTimeout) {
        if (Platform.OS === "web") {
          const retry = window.confirm(msg + "\n\nTap OK to retry.");
          if (retry) { setPaymentStep("processing"); verifyMutation.mutate(variables); }
        } else {
          Alert.alert("Request Timed Out", msg, [
            { text: "Retry", onPress: () => { setPaymentStep("processing"); verifyMutation.mutate(variables); } },
            { text: "Cancel", style: "cancel" },
          ]);
        }
      } else {
        if (Platform.OS === "web") window.alert(msg);
        else Alert.alert("Payment Failed", msg);
      }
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
    try {
      await loadRazorpayScript();
    } catch {
      window.alert("Could not load Razorpay. Check your connection and retry.");
      return;
    }
    const RazorpayCtor = (window as any).Razorpay;
    if (!RazorpayCtor) {
      window.alert("Razorpay is not available right now. Please retry.");
      return;
    }
    setPaymentStep("processing");
    const rzp = new RazorpayCtor({
      key:      keyId,
      order_id: orderId,
      amount:   amountPaise,
      currency: "INR",
      name:     "Imperfectly",
      description: "Wallet top-up",
      prefill: {
        name:    user?.fullName || "",
        email:   user?.email    || "",
        contact: user?.phone    || "",
      },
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
          orderId:   resp.razorpay_order_id,
          paymentId: resp.razorpay_payment_id,
          signature: resp.razorpay_signature,
          amountPaise,
        });
      },
      modal: {
        ondismiss: () => {
          setPaymentStep("select");
        },
      },
    });
    rzp.on("payment.failed", (resp: any) => {
      setPaymentStep("select");
      const reason = resp?.error?.description || "Payment failed. Please retry.";
      window.alert(reason);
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
        if (Platform.OS === "web") window.alert("Enter a valid UPI ID (e.g. name@upi)");
        else Alert.alert("", "Enter a valid UPI ID (e.g. name@upi)");
        return;
      }
    } else {
      const digits = cardNum.replace(/\s/g, "");
      if (digits.length < 16) {
        if (Platform.OS === "web") window.alert("Enter a valid 16-digit card number");
        else Alert.alert("", "Enter a valid 16-digit card number");
        return;
      }
      if (!cardName.trim()) {
        if (Platform.OS === "web") window.alert("Enter the name on card");
        else Alert.alert("", "Enter the name on card");
        return;
      }
    }
    setPaymentStep("processing");
    const mockPaymentId = "pay_" + Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
    if (orderInfo.demo) {
      setTimeout(() => {
        verifyMutation.mutate({ orderId: orderInfo.orderId, paymentId: mockPaymentId, amountPaise: orderInfo.amountPaise });
      }, 1400);
    } else {
      verifyMutation.mutate({ orderId: orderInfo.orderId, paymentId: mockPaymentId, amountPaise: orderInfo.amountPaise });
    }
  }

  const balance      = walletData?.balance ?? 0;
  const transactions = walletData?.transactions ?? [];
  const isPortalTx   = (tx: any) => typeof tx.description === "string" && tx.description.startsWith("Portal:");
  const filteredTxs  = txFilter === "portal" ? transactions.filter(isPortalTx) : transactions;
  const portalCount  = transactions.filter(isPortalTx).length;

  return (
    <View style={[styles.container, { paddingTop: topPad }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace("/(tabs)/profile")} style={styles.backBtn}>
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
              ) : walletError ? (
                <QueryError
                  error={walletErrorObj}
                  onRetry={refetchWallet}
                  title="Couldn't load balance"
                  style={styles.balanceErrorWrap}
                />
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
          {(["transactions", "purchases", "invoices"] as const).map((t) => (
            <TouchableOpacity
              key={t}
              style={[styles.tabBtn, activeTab === t && styles.tabBtnActive]}
              onPress={() => setActiveTab(t)}
            >
              <Text style={[styles.tabBtnText, activeTab === t && styles.tabBtnTextActive]}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {activeTab === "transactions" && (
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
        )}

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
                  <TouchableOpacity
                    onPress={() => openInvoiceDownload(inv.id)}
                    accessibilityLabel={`Download invoice ${inv.invoiceNumber}`}
                    hitSlop={8}
                    style={{ marginLeft: 12, padding: 6 }}
                    testID={`download-invoice-${inv.id}`}
                  >
                    <Ionicons name="download-outline" size={20} color={Colors.primary} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )
        )}

        <View style={{ height: Platform.OS === "web" ? 34 : insets.bottom + 20 }} />
      </ScrollView>

      <Modal
        visible={showAddMoney}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!createOrderMutation.isPending && !verifyMutation.isPending &&
              (paymentStep === "select" || paymentStep === "checkout")) {
            closeModal();
          }
        }}
      >
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <View style={styles.modalOverlay}>
            <View style={styles.modalSheet}>

              {(createOrderMutation.isPending || verifyMutation.isPending) && (
                <View style={styles.walletLoadingOverlay}>
                  <ActivityIndicator size="large" color={Colors.primary} />
                  <Text style={styles.statusTitle}>
                    {createOrderMutation.isPending ? "Creating order…" : "Processing Payment…"}
                  </Text>
                  <Text style={styles.statusSub}>Please wait, do not close</Text>
                </View>
              )}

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

              {paymentStep === "done" && (
                <View style={styles.statusWrap}>
                  <Ionicons name="checkmark-circle" size={64} color="#43A047" />
                  <Text style={styles.statusTitle}>Payment Successful!</Text>
                  <Text style={styles.statusSub}>{fmt(orderInfo?.amountPaise ?? 0)} added to your wallet</Text>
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

  balanceCard:      { borderRadius: 22, backgroundColor: Colors.primary, padding: 24, marginBottom: 20, shadowColor: Colors.primary, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.35, shadowRadius: 14, elevation: 8 },
  balanceErrorWrap: { paddingTop: 0, marginTop: 4 },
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
  txDesc:           { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, flexShrink: 1 },
  txDate:           { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  txAmount:         { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  discountTag:      { fontSize: 11, fontFamily: "Inter_500Medium", color: "#43A047", marginTop: 2 },
  payMethod:        { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2, textTransform: "capitalize" },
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

  emptyWrap:        { alignItems: "center", paddingVertical: 60, gap: 10 },
  emptyText:        { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  emptySubText:     { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center" },

  modalOverlay:     { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  modalSheet:       { backgroundColor: "#fff", borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, paddingBottom: 40, minHeight: 340, overflow: "hidden" },
  walletLoadingOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", gap: 14, borderTopLeftRadius: 28, borderTopRightRadius: 28, zIndex: 99 },
  modalHandle:      { width: 40, height: 4, backgroundColor: "#E0DAD6", borderRadius: 2, alignSelf: "center", marginBottom: 20 },
  modalTitle:       { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 4 },
  modalSub:         { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 20 },

  quickAmounts:     { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
  qBtn:             { paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12, backgroundColor: "#F5F0ED", borderWidth: 2, borderColor: "transparent" },
  qBtnActive:       { borderColor: Colors.primary, backgroundColor: Colors.primary + "0D" },
  qBtnText:         { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  qBtnTextActive:   { color: Colors.primary },

  customInput:      { borderWidth: 1.5, borderColor: Colors.border, borderRadius: 14, padding: 14, fontSize: 16, fontFamily: "Inter_400Regular", color: Colors.textPrimary, marginBottom: 20 },

  payBtn:           { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: Colors.primary, borderRadius: 14, padding: 16, marginBottom: 12, marginTop: 4 },
  payBtnText:       { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
  cancelLink:       { alignItems: "center", paddingVertical: 4 },
  cancelText:       { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },

  rzpHeader:        { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14, borderBottomWidth: 1, borderBottomColor: "#F0EBE8", paddingBottom: 14 },
  rzpMerchantInfo:  { flexDirection: "row", alignItems: "center", gap: 12 },
  rzpLogoWrap:      { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center", justifyContent: "center" },
  rzpMerchant:      { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  rzpAmount:        { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  rzpClose:         { width: 36, height: 36, borderRadius: 18, backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },

  demoBadge:        { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#F3EFF8", borderRadius: 8, padding: 10, marginBottom: 14 },
  demoBadgeText:    { fontSize: 12, fontFamily: "Inter_500Medium", color: "#7B5EA7", flex: 1 },

  rzpTabs:          { flexDirection: "row", backgroundColor: "#F5F0ED", borderRadius: 10, padding: 3, marginBottom: 18 },
  rzpTab:           { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 8 },
  rzpTabActive:     { backgroundColor: "#fff", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 4, elevation: 2 },
  rzpTabText:       { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  rzpTabTextActive: { color: Colors.primary, fontFamily: "Inter_600SemiBold" },

  rzpForm:          { marginBottom: 8 },
  rzpFieldLabel:    { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 6, marginTop: 10 },
  rzpInput:         { borderWidth: 1.5, borderColor: Colors.border, borderRadius: 12, padding: 13, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary },
  rzpRow:           { flexDirection: "row", gap: 12 },
  rzpHint:          { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 6 },

  statusWrap:       { alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: 14 },
  statusTitle:      { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  statusSub:        { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
});
