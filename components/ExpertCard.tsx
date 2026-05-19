import React, { useState, useMemo } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, Image, ScrollView,
  Modal, Alert, Platform, ActivityIndicator, Switch, TextInput,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, addDays, getDay } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, queryClient, getApiUrl } from "@/lib/query-client";
import { apiRequestWithTimeout, DEFAULT_TIMEOUT_MS, BOOKING_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { expertDisplayLabel } from "@/lib/expert";
import { openInvoiceDownload } from "@/lib/invoice-download";

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const RZP_SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";
let rzpScriptPromise: Promise<void> | null = null;
function loadRazorpayScript(): Promise<void> {
  if (Platform.OS !== "web") return Promise.reject(new Error("web-only"));
  if (typeof window === "undefined") return Promise.reject(new Error("No DOM"));
  if ((window as any).Razorpay) return Promise.resolve();
  if (rzpScriptPromise) return rzpScriptPromise;
  rzpScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(`script[src="${RZP_SCRIPT_URL}"]`) as HTMLScriptElement | null;
    if (existing) {
      if ((window as any).Razorpay) { resolve(); return; }
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Failed to load Razorpay")));
      return;
    }
    const s = document.createElement("script");
    s.src = RZP_SCRIPT_URL; s.async = true;
    s.onload  = () => resolve();
    s.onerror = () => { rzpScriptPromise = null; reject(new Error("Failed to load Razorpay")); };
    document.head.appendChild(s);
  });
  return rzpScriptPromise;
}

function generateTimeSlots(start: string, end: string, stepMins = 30): string[] {
  const slots: string[] = [];
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let cur = sh * 60 + sm;
  const endMin = eh * 60 + em;
  while (cur + stepMins <= endMin) {
    const h = Math.floor(cur / 60);
    const m = cur % 60;
    const ampm = h >= 12 ? "PM" : "AM";
    const hh = h % 12 === 0 ? 12 : h % 12;
    slots.push(`${hh}:${m.toString().padStart(2, "0")} ${ampm}`);
    cur += stepMins;
  }
  return slots;
}

function resolveUrl(url?: string | null): string | null {
  if (!url) return null;
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("data:") ||
    url.startsWith("blob:") ||
    url.startsWith("file:")
  ) return url;
  try { return getApiUrl().replace(/\/$/, "") + url; } catch { return url; }
}

const DOC_COLORS = ["#E3F2FD", "#FFF0E6", "#F0EBFF", "#E8F5E9", "#FCE4EC", "#FFF3E0"];

type TypeStyle = { bg: string; border: string; text: string };
const TYPE_STYLE_FALLBACK: TypeStyle = { bg: "#EEF2FF", border: "#C7D2FE", text: "#4338CA" };
const TYPE_STYLE_PALETTE: TypeStyle[] = [
  { bg: "#E8F4FB", border: "#BBDEFB", text: "#1976D2" },
  { bg: "#F3E8FF", border: "#E9D5FF", text: "#7E22CE" },
  { bg: "#E8F5E9", border: "#C8E6C9", text: "#2E7D32" },
  { bg: "#FFF3E0", border: "#FFE0B2", text: "#E65100" },
  { bg: "#FCE4EC", border: "#F8BBD0", text: "#AD1457" },
  { bg: "#E0F2F1", border: "#B2DFDB", text: "#00695C" },
  { bg: "#FFF8E1", border: "#FFECB3", text: "#B26A00" },
  { bg: "#EDE7F6", border: "#D1C4E9", text: "#4527A0" },
];
const TYPE_STYLE_OVERRIDES: Record<string, TypeStyle> = {
  psychiatrist:       { bg: "#E8F4FB", border: "#BBDEFB", text: "#1976D2" },
  neuropsychiatrist:  { bg: "#E8F4FB", border: "#BBDEFB", text: "#1976D2" },
  psychologist:       { bg: "#F3E8FF", border: "#E9D5FF", text: "#7E22CE" },
  counsellor:         { bg: "#E8F5E9", border: "#C8E6C9", text: "#2E7D32" },
  counselor:          { bg: "#E8F5E9", border: "#C8E6C9", text: "#2E7D32" },
  therapist:          { bg: "#FFF3E0", border: "#FFE0B2", text: "#E65100" },
  coach:              { bg: "#E0F2F1", border: "#B2DFDB", text: "#00695C" },
  "life coach":       { bg: "#E0F2F1", border: "#B2DFDB", text: "#00695C" },
  nutritionist:       { bg: "#FFF8E1", border: "#FFECB3", text: "#B26A00" },
  dietitian:          { bg: "#FFF8E1", border: "#FFECB3", text: "#B26A00" },
  "child specialist": { bg: "#FCE4EC", border: "#F8BBD0", text: "#AD1457" },
};
function getExpertTypeStyle(label?: string | null): TypeStyle {
  if (!label) return TYPE_STYLE_FALLBACK;
  const key = String(label).trim().toLowerCase();
  if (TYPE_STYLE_OVERRIDES[key]) return TYPE_STYLE_OVERRIDES[key];
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return TYPE_STYLE_PALETTE[h % TYPE_STYLE_PALETTE.length];
}

// Deterministic demo profile photo when no uploaded photoUrl exists, so the
// experts list never looks empty. Pravatar exposes ~70 real-looking faces
// keyed 1..70; we map by stable expert id so each doctor keeps the same face
// across renders. We defensively coerce the seed so a non-finite / non-numeric
// id can never produce NaN or a negative idx.
function demoPhotoFor(expert: any): string {
  let seed = Number(expert?.id);
  if (!Number.isFinite(seed) || seed <= 0) {
    seed = String(expert?.doctorId || expert?.displayCode || expert?.name || "x")
      .split("")
      .reduce((acc, c) => acc + c.charCodeAt(0), 0);
  }
  const idx = (Math.abs(Math.floor(seed)) % 70) + 1;
  return `https://i.pravatar.cc/300?img=${idx}`;
}

function getInitials(expert: any): string {
  const raw = (expert?.name || expert?.displayCode || "").toString().trim();
  if (!raw) return "?";
  const stripped = raw.replace(/^Dr\.?\s+/i, "");
  const words = stripped.split(/\s+/).filter(Boolean);
  if (words.length === 0) return raw.slice(0, 2).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export default function ExpertCard({ expert }: { expert: any }) {
  const router = useRouter();
  const { user } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<{ date: Date; label: string; weekday: string } | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);

  const photo = resolveUrl(expert.photoUrl) || demoPhotoFor(expert);
  const initials = getInitials(expert);
  const avatarBg = DOC_COLORS[(Number(expert?.id) || 0) % DOC_COLORS.length];
  const [photoFailed, setPhotoFailed] = useState(false);
  const showPhoto = !!photo && !photoFailed;
  const fee = expert.consultationFee ?? 0;
  const feePaise = fee * 100;

  const availability = (expert.availability && typeof expert.availability === "object")
    ? expert.availability as Record<string, any> : {};

  const availableDates = useMemo(() => {
    const out: { date: Date; label: string; weekday: string }[] = [];
    const today = new Date();
    for (let i = 0; i <= 21; i++) {
      const d = addDays(today, i);
      const wd = WEEKDAY_NAMES[getDay(d)];
      if (Array.isArray(availability[wd]) && availability[wd].length > 0) {
        out.push({ date: d, label: i === 0 ? `Today\n${format(d, "MMM d")}` : format(d, "EEE\nMMM d"), weekday: wd });
      }
    }
    return out;
  }, [availability]);

  const timeSlots = useMemo(() => {
    if (!selectedDate) return [];
    const slots = availability[selectedDate.weekday];
    if (!Array.isArray(slots)) return [];
    let all: string[] = [];
    slots.forEach((slot: any) => {
      if (typeof slot === "string") all.push(slot);
      else if (slot?.start && slot?.end) all.push(...generateTimeSlots(slot.start, slot.end));
    });
    // On today, hide slots that are fewer than 30 minutes away.
    const now = new Date();
    if (format(selectedDate.date, "yyyy-MM-dd") === format(now, "yyyy-MM-dd")) {
      const cutoffMins = now.getHours() * 60 + now.getMinutes() + 30;
      all = all.filter((slot) => {
        const [timePart, ampm] = slot.split(" ");
        const [h, m] = timePart.split(":").map(Number);
        const h24 = ampm === "PM" ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
        return h24 * 60 + m >= cutoffMins;
      });
    }
    return all;
  }, [selectedDate, availability]);

  const { data: walletData, isLoading: walletLoading, isFetching: walletFetching } = useQuery<{ balance: number }>({
    queryKey: ["/api/wallet", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", `/api/wallet/${user?.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id && expanded,
  });
  const walletBalance = walletData?.balance ?? 0;
  const walletReady = !!walletData && !walletLoading && !walletFetching;

  // User opt-in for using their wallet balance on this booking. Defaults to
  // true to preserve the long-standing wallet-first behavior. When the user
  // turns it off (and they have a balance), the wallet is skipped entirely
  // and the full fee goes through Razorpay. The flag is also mirrored to
  // the server so it doesn't unilaterally drain the wallet.
  const [useWalletBalance, setUseWalletBalance] = useState(true);

  // Coupon entry state. couponResult holds the server's validation reply so
  // we can show "20% off applied" / error inline and apply the discount to
  // the local price preview. The server re-validates and re-computes the
  // discount at /api/appointments/book-and-pay, so this is preview-only.
  const [couponCode, setCouponCode] = useState("");
  const [couponResult, setCouponResult] = useState<{ valid: boolean; discountPercent?: number; maxDiscountAmount?: number | null; error?: string } | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);

  // Mirror the server's discount math: percent first, then cap by
  // maxDiscountAmount (in paise). Keeping these in sync matters because the
  // user sees the preview total before confirming and would distrust the
  // app if the charged total didn't match.
  const discountPaise = (() => {
    if (!couponResult?.valid) return 0;
    const pct = Math.floor(feePaise * (couponResult.discountPercent ?? 0) / 100);
    const cap = couponResult.maxDiscountAmount;
    return cap != null ? Math.min(pct, cap) : pct;
  })();
  const finalPaise = Math.max(0, feePaise - discountPaise);

  const walletPortionPaise   = useWalletBalance ? Math.min(walletBalance, finalPaise) : 0;
  const razorpayPortionPaise = Math.max(0, finalPaise - walletPortionPaise);
  const walletCoversFull     = razorpayPortionPaise === 0 && finalPaise > 0;
  const walletDisabledByUser = !useWalletBalance && walletBalance > 0;

  const validateCoupon = async () => {
    const code = couponCode.trim();
    if (!code) return;
    setValidatingCoupon(true);
    try {
      const url = new URL(`/api/coupons/validate/${code}`, getApiUrl());
      // Pass the user so the server can also reject coupons this user has
      // already redeemed (one-per-user rule). Without this, the user would
      // only learn at the pay step that the coupon is exhausted for them.
      if (user?.id) url.searchParams.set("userId", String(user.id));
      const res = await fetch(url.toString());
      const data = await res.json();
      setCouponResult(data);
    } catch {
      setCouponResult({ valid: false, error: "Could not validate coupon" });
    } finally {
      setValidatingCoupon(false);
    }
  };

  const defaultMode = useMemo(() => {
    const modes: string[] = Array.isArray(expert.consultationModes) ? expert.consultationModes : [];
    if (modes.some((m) => ["Video Call", "Audio Call", "Chat"].includes(m))) return "Online";
    if (modes.some((m) => ["In Clinic", "At Home", "Home Visit"].includes(m))) return "Offline";
    return "Online";
  }, [expert.consultationModes]);

  const goWallet = () => router.push("/wallet" as any);

  const [rzpLoading, setRzpLoading] = useState(false);

  const successAndReset = (data?: any) => {
    queryClient.invalidateQueries({ queryKey: ["/api/wallet", user?.id] });
    queryClient.invalidateQueries({ queryKey: ["/api/appointments/user", user?.id] });
    queryClient.invalidateQueries({ queryKey: ["/api/invoices", user?.id] });
    // Reset the wallet toggle back to its default (on) so the next booking
    // on this same expert card doesn't silently inherit a stale opt-out.
    const reset = () => {
      setExpanded(false);
      setSelectedDate(null);
      setSelectedTime(null);
      setSelectedMode(null);
      setUseWalletBalance(true);
      // Clear coupon entry so the next booking on this card doesn't silently
      // re-apply a stale code. Server enforces one-redemption-per-user, but
      // the input shouldn't lie about what's still active.
      setCouponCode("");
      setCouponResult(null);
    };
    const invoiceId = data?.invoice?.id;
    const download = () => { if (invoiceId) openInvoiceDownload(invoiceId); };
    if (Platform.OS === "web") {
      if (invoiceId) {
        const yes = window.confirm("Appointment booked! Download your invoice now?");
        if (yes) download();
      } else {
        window.alert("Appointment booked! Our team will confirm shortly.");
      }
      reset();
    } else {
      const buttons: any[] = [];
      if (invoiceId) buttons.push({ text: "Download Invoice", onPress: () => { download(); reset(); } });
      buttons.push({ text: "OK", style: "cancel" as const, onPress: reset });
      Alert.alert("Booked!", "Your appointment is confirmed.", buttons);
    }
  };

  const bookMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequestWithTimeout("POST", "/api/appointments/book-and-pay", {
        doctorId: expert.id,
        appointmentDate: format(selectedDate!.date, "yyyy-MM-dd"),
        appointmentTime: selectedTime!,
        mode: selectedMode ?? defaultMode,
        paymentMethod: "wallet",
        amount: finalPaise,
        // User explicitly chose wallet payment, so this is always true here.
        useWallet: true,
        // Server re-validates and re-applies the discount; this is just so
        // the redemption record is tied to the right coupon.
        couponCode: couponResult?.valid ? couponCode.trim() : undefined,
      }, BOOKING_TIMEOUT_MS);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Booking failed");
      return data;
    },
    onSuccess: (data: any) => successAndReset(data),
    onError: (e: any) => {
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Could not book appointment");
      const low = !isTimeoutError(e) && /insufficient/i.test(msg);
      if (low) promptLowBalance();
      else Alert.alert("Error", msg);
    },
  });

  const payRazorpay = async () => {
    if (!selectedDate || !selectedTime) return;
    // Wait for wallet balance before initiating Razorpay so we don't
    // create an order for the full fee while the wallet is still loading.
    if (!walletReady) return;

    // Free booking — either no fee or coupon brought the total to zero.
    if (finalPaise <= 0) {
      bookMutation.mutate();
      return;
    }

    // If the wallet covers the full fee AND the user hasn't opted out of
    // using it, skip Razorpay and book via wallet. If the user disabled the
    // wallet for this booking, fall through and charge the full amount via
    // Razorpay.
    if (walletCoversFull && useWalletBalance) {
      bookMutation.mutate();
      return;
    }

    setRzpLoading(true);
    try {
      // Razorpay only charges the portion not covered by the wallet.
      const rzpAmount = razorpayPortionPaise;

      // Create order — must match the actual backend route shape
      // (POST /api/payment/create-order returns { orderId, keyId, mock, ... }
      // with no `success` field).
      const orderRes = await apiRequestWithTimeout("POST", "/api/payment/create-order", {
        amount: rzpAmount,
      }, BOOKING_TIMEOUT_MS);
      const orderData = await orderRes.json();
      if (!orderData.orderId) throw new Error(orderData.error || "Could not start payment");
      const { orderId, keyId, mock } = orderData;

      const finalizeBooking = async (payment: { paymentId: string; orderId: string; signature?: string }) => {
        const res = await apiRequestWithTimeout("POST", "/api/appointments/book-and-pay", {
          doctorId: expert.id,
          appointmentDate: format(selectedDate.date, "yyyy-MM-dd"),
          appointmentTime: selectedTime,
          mode: selectedMode ?? defaultMode,
          paymentMethod: "razorpay",
          amount: finalPaise,
          // Hybrid: wallet covers part, Razorpay covers the rest.
          // Server is authoritative and recomputes this — sent for clarity.
          walletAmount: walletPortionPaise,
          // Tells the server whether to apply the wallet at all. When false,
          // server skips wallet entirely and Razorpay covers the full bill.
          useWallet: useWalletBalance,
          // Server re-validates and re-applies the discount; this is just so
          // the redemption record is tied to the right coupon.
          couponCode: couponResult?.valid ? couponCode.trim() : undefined,
          orderId: payment.orderId,
          paymentId: payment.paymentId,
          signature: payment.signature,
        }, BOOKING_TIMEOUT_MS);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || "Booking failed");
        // Pass the booking response so successAndReset can offer the
        // "Download Invoice" CTA (which needs data.invoice.id) — without
        // this the Razorpay path silently skipped the invoice prompt.
        successAndReset(data);
      };

      // Real (non-mock) Razorpay checkout requires the web SDK; on native we
      // ask the user to open the web app, since react-native-razorpay isn't
      // bundled in this Expo Go build.
      if (!mock && Platform.OS !== "web") {
        Alert.alert(
          "Use Web App",
          "Razorpay payment works in the web version. Please open Imperfectly in your browser to pay."
        );
        setRzpLoading(false);
        return;
      }

      if (Platform.OS === "web" && !mock) {
        await loadRazorpayScript();
        const Rzp = (window as any).Razorpay;
        const rzp = new Rzp({
          key: keyId,
          amount: rzpAmount,
          currency: "INR",
          name: "Imperfectly",
          description: `Consultation with ${expertDisplayLabel(expert)}`,
          order_id: orderId,
          prefill: { name: user?.fullName || "", email: user?.email || "" },
          theme: { color: Colors.primary },
          handler: async (resp: any) => {
            try {
              await finalizeBooking({
                paymentId: resp.razorpay_payment_id,
                orderId: resp.razorpay_order_id,
                signature: resp.razorpay_signature,
              });
            } catch (err: any) {
              window.alert(err?.message || "Booking failed after payment");
            } finally {
              setRzpLoading(false);
            }
          },
          modal: { ondismiss: () => setRzpLoading(false) },
        });
        rzp.on("payment.failed", (resp: any) => {
          setRzpLoading(false);
          window.alert(resp?.error?.description || "Payment failed");
        });
        rzp.open();
      } else {
        // Demo / native fallback
        await finalizeBooking({
          paymentId: "mock_pay_" + Date.now(),
          orderId,
          signature: "mock_sig",
        });
        setRzpLoading(false);
      }
    } catch (e: any) {
      setRzpLoading(false);
      const msg = isTimeoutError(e) ? TIMEOUT_MESSAGE : (e?.message || "Payment failed");
      if (Platform.OS === "web") window.alert(msg); else Alert.alert("Error", msg);
    }
  };

  const promptLowBalance = () => {
    // Use the discounted total so the message stays accurate after a
    // coupon is applied (otherwise it would tell users they need ₹500 when
    // a coupon dropped the price to ₹400).
    const need = (finalPaise / 100).toFixed(0);
    const have = (walletBalance / 100).toFixed(0);
    const txt = `Your wallet balance is ₹${have}, but this booking costs ₹${need}. Add money to your wallet to continue.`;
    if (Platform.OS === "web") {
      if (window.confirm(txt + "\n\nGo to wallet?")) goWallet();
    } else {
      Alert.alert("Low Wallet Balance", txt, [
        { text: "Cancel", style: "cancel" },
        { text: "Add Money", onPress: goWallet },
      ]);
    }
  };

  const handleBookPress = () => {
    if (!user) { router.push("/(auth)/login" as any); return; }
    setExpanded((v) => {
      // Clear coupon entry whenever the panel collapses so the next time
      // the user re-opens it they don't see a stale "Apply"-pending code or
      // a previously-validated discount that hasn't actually been re-checked.
      if (v) {
        setCouponCode("");
        setCouponResult(null);
      }
      return !v;
    });
  };

  const handleConfirm = () => {
    if (!walletReady) return;
    if (walletBalance < finalPaise) { promptLowBalance(); return; }
    bookMutation.mutate();
  };

  const expertTypeLabel: string | null =
    expert.expertType ||
    (Array.isArray(expert.specialties) && expert.specialties[0]) ||
    null;
  const typeStyle = getExpertTypeStyle(expertTypeLabel);

  const langs: string[] = Array.isArray(expert.languages)
    ? expert.languages.slice(0, 4)
    : [];

  const locationText = expert.city
    ? `${expert.area ? expert.area + ", " : ""}${expert.city}`
    : null;

  return (
    <View style={s.card}>
      <View style={s.accentBar} />

      <View style={s.cardBody}>
        <View style={s.row}>
          {showPhoto ? (
            <Image
              source={{ uri: photo }}
              style={s.photo}
              onError={() => setPhotoFailed(true)}
            />
          ) : (
            <View style={[s.photo, s.photoPh, { backgroundColor: avatarBg }]}>
              <Text style={s.photoInitials}>{initials}</Text>
            </View>
          )}

          <View style={s.info}>
            <View style={s.codeRow}>
              <Text style={s.code} numberOfLines={1}>
                {expertDisplayLabel(expert)}
              </Text>
              <TouchableOpacity
                onPress={() => setInfoOpen(true)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                testID={`info-${expert.id}`}
                accessibilityLabel="Expert details"
              >
                <Ionicons
                  name="information-circle"
                  size={16}
                  color={Colors.primary}
                />
              </TouchableOpacity>
            </View>

            {expertTypeLabel && (
              <View style={[s.specPill, { backgroundColor: typeStyle.bg, borderColor: typeStyle.border }]}>
                <Text style={[s.specPillText, { color: typeStyle.text }]} numberOfLines={1}>
                  {expertTypeLabel}
                </Text>
              </View>
            )}

            <View style={s.metaLine}>
              {locationText && (
                <View style={s.metaItem}>
                  <Ionicons name="location-sharp" size={12} color={Colors.primary} />
                  <Text style={s.metaItemText} numberOfLines={1}>
                    {locationText}
                  </Text>
                </View>
              )}
              <View style={s.metaItem}>
                <Ionicons name="briefcase" size={11} color={Colors.primary} />
                <Text style={s.metaItemText}>
                  {expert.experienceYears || 0} years
                </Text>
              </View>
            </View>

            {langs.length > 0 && (
              <View style={s.langRow}>
                {langs.map((l, i) => (
                  <View key={i} style={s.langPill}>
                    <Text style={s.langPillText}>
                      {l.slice(0, 3).toUpperCase()}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={s.right}>
            <Text style={s.price}>₹{fee}</Text>
            <TouchableOpacity
              onPress={handleBookPress}
              style={[s.bookBtn, expanded && s.bookBtnActive]}
              testID={`book-${expert.id}`}
            >
              <Text style={[s.bookText, expanded && s.bookTextActive]}>
                {expanded ? "Close" : "Book"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {expanded && (
        <View style={s.expand}>
          <Text style={s.stepLabel}>Select Date</Text>
          {availableDates.length === 0 ? (
            <View style={s.emptyMini}>
              <Ionicons name="calendar-outline" size={20} color={Colors.textLight} />
              <Text style={s.emptyMiniText}>No dates available</Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={s.dateScroll}
            >
              {availableDates.map((d, i) => {
                const active = selectedDate?.date.toDateString() === d.date.toDateString();
                return (
                  <TouchableOpacity
                    key={i}
                    style={[s.dateChip, active && s.dateChipActive]}
                    onPress={() => { setSelectedDate(d); setSelectedTime(null); }}
                    testID={`date-${expert.id}-${i}`}
                  >
                    <Text style={[s.dateChipText, active && s.dateChipTextActive]}>
                      {d.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {selectedDate && (
            <>
              <Text style={[s.stepLabel, { marginTop: 16 }]}>Select Time</Text>
              {timeSlots.length === 0 ? (
                <View style={s.emptyMini}>
                  <Ionicons name="time-outline" size={20} color={Colors.textLight} />
                  <Text style={s.emptyMiniText}>No time slots for this day</Text>
                </View>
              ) : (
                <View style={s.timeWrap}>
                  {timeSlots.map((t, i) => {
                    const active = selectedTime === t;
                    return (
                      <TouchableOpacity
                        key={i}
                        style={[s.timeChip, active && s.timeChipActive]}
                        onPress={() => setSelectedTime(t)}
                        testID={`time-${expert.id}-${i}`}
                      >
                        <Text style={[s.timeChipText, active && s.timeChipTextActive]}>{t}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </>
          )}

          {selectedDate && selectedTime && (
            <>
              <Text style={[s.stepLabel, { marginTop: 16 }]}>Select Mode</Text>
              <View style={{ gap: 8 }}>
                {([
                  { label: "Online Consultation", detail: "Video / Audio / Chat session", icon: "videocam-outline" as const, value: "Online" },
                  { label: "In-Person / At Location", detail: "Clinic visit or home visit", icon: "business-outline" as const, value: "Offline" },
                ]).map((opt) => {
                  const active = (selectedMode ?? defaultMode) === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[s.modeCard, active && s.modeCardActive]}
                      onPress={() => setSelectedMode(opt.value)}
                      activeOpacity={0.8}
                      testID={`mode-${expert.id}-${opt.value.toLowerCase()}`}
                    >
                      <View style={[s.modeIcon, active && s.modeIconActive]}>
                        <Ionicons name={opt.icon} size={20} color={active ? "#fff" : Colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.modeLabel, active && s.modeLabelActive]}>{opt.label}</Text>
                        <Text style={s.modeDetail}>{opt.detail}</Text>
                      </View>
                      {active && <Ionicons name="checkmark-circle" size={20} color={Colors.primary} />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}

          {selectedDate && selectedTime && (
            <View style={s.payBox}>
              <View style={s.payRow}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Ionicons name="wallet-outline" size={14} color={Colors.textSecondary} />
                  <Text style={s.payLbl}>Wallet balance</Text>
                </View>
                <Text style={s.payVal}>₹{(walletBalance / 100).toFixed(0)}</Text>
              </View>

              {/* Always render the toggle row when there is a fee, even at
                   ₹0 balance — users asked to see it consistently so they
                   know it exists. The Switch is disabled when there's
                   nothing to toggle. */}
              {feePaise > 0 && (
                <View style={[s.payRow, { marginTop: 4 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Ionicons name="wallet" size={13} color={useWalletBalance && walletBalance > 0 ? "#2E7D32" : Colors.textSecondary} />
                    <Text style={s.payLbl}>Use wallet balance</Text>
                  </View>
                  <Switch
                    value={useWalletBalance && walletBalance > 0}
                    onValueChange={setUseWalletBalance}
                    disabled={walletBalance <= 0}
                    trackColor={{ false: "#E0E0E0", true: "#A5D6A7" }}
                    thumbColor={useWalletBalance && walletBalance > 0 ? "#2E7D32" : "#f4f3f4"}
                    ios_backgroundColor="#E0E0E0"
                    style={Platform.OS === "ios" ? { transform: [{ scaleX: 0.85 }, { scaleY: 0.85 }] } : undefined}
                    testID={`use-wallet-toggle-${expert.id}`}
                  />
                </View>
              )}

              {/* Coupon code entry. The server is the source of truth — this
                   block only previews the discount; the booking endpoint
                   re-validates and re-applies the percentage and cap. */}
              {feePaise > 0 && (
                <View style={s.couponBox}>
                  <View style={s.couponRow}>
                    <View style={s.couponInputRow}>
                      <Ionicons name="pricetag-outline" size={14} color={Colors.textSecondary} />
                      <TextInput
                        style={s.couponInput}
                        placeholder="Coupon code"
                        placeholderTextColor={Colors.textSecondary}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        value={couponCode}
                        onChangeText={(t) => {
                          setCouponCode(t);
                          // Any keystroke invalidates a previously-validated
                          // result so users can't apply CODE-A then edit it
                          // to CODE-B and keep the first discount.
                          if (couponResult) setCouponResult(null);
                        }}
                        editable={!validatingCoupon}
                        testID={`coupon-input-${expert.id}`}
                      />
                    </View>
                    {couponResult?.valid ? (
                      <TouchableOpacity
                        onPress={() => { setCouponCode(""); setCouponResult(null); }}
                        style={s.couponBtnGhost}
                        testID={`coupon-remove-${expert.id}`}
                      >
                        <Text style={s.couponBtnGhostText}>Remove</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        onPress={validateCoupon}
                        disabled={validatingCoupon || !couponCode.trim()}
                        style={[s.couponBtn, (validatingCoupon || !couponCode.trim()) && { opacity: 0.5 }]}
                        testID={`coupon-apply-${expert.id}`}
                      >
                        {validatingCoupon
                          ? <ActivityIndicator color="#fff" size="small" />
                          : <Text style={s.couponBtnText}>Apply</Text>}
                      </TouchableOpacity>
                    )}
                  </View>
                  {couponResult && (
                    <Text style={[s.couponMsg, { color: couponResult.valid ? "#2E7D32" : "#C62828" }]}>
                      {couponResult.valid
                        ? `${couponResult.discountPercent}% off applied — you save ₹${(discountPaise / 100).toFixed(0)}`
                        : (couponResult.error || "Invalid coupon")}
                    </Text>
                  )}
                </View>
              )}

              {/* Show fee → discount → total breakdown when a coupon is
                   active, otherwise just the total. Without the line items
                   the user can't tell why the total dropped. */}
              {discountPaise > 0 ? (
                <>
                  <View style={s.payRow}>
                    <Text style={s.payLbl}>Consultation fee</Text>
                    <Text style={[s.payVal, { textDecorationLine: "line-through", color: Colors.textSecondary }]}>₹{fee}</Text>
                  </View>
                  <View style={s.payRow}>
                    <Text style={s.payLbl}>Coupon discount</Text>
                    <Text style={[s.payVal, { color: "#2E7D32" }]}>- ₹{(discountPaise / 100).toFixed(0)}</Text>
                  </View>
                  <View style={s.payRow}>
                    <Text style={s.payLbl}>Total</Text>
                    <Text style={s.payTotal}>₹{(finalPaise / 100).toFixed(0)}</Text>
                  </View>
                </>
              ) : (
                <View style={s.payRow}>
                  <Text style={s.payLbl}>Total</Text>
                  <Text style={s.payTotal}>₹{fee}</Text>
                </View>
              )}

              {walletReady && walletPortionPaise > 0 && razorpayPortionPaise > 0 && (
                <>
                  <View style={[s.payRow, { marginTop: 4 }]}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Ionicons name="wallet" size={13} color="#2E7D32" />
                      <Text style={s.payLbl}>From wallet</Text>
                    </View>
                    <Text style={[s.payVal, { color: "#2E7D32" }]}>
                      - ₹{(walletPortionPaise / 100).toFixed(0)}
                    </Text>
                  </View>
                  <View style={s.payRow}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Ionicons name="card" size={13} color={Colors.textSecondary} />
                      <Text style={s.payLbl}>Payable Amount</Text>
                    </View>
                    <Text style={s.payVal}>
                      ₹{(razorpayPortionPaise / 100).toFixed(0)}
                    </Text>
                  </View>
                </>
              )}

              <View style={s.payBtnRow}>
                {/*
                  The wallet button stays visible regardless of the toggle so
                  the user always has a way to act on their wallet (pay with
                  it when on, top it up when off / when balance is short).
                  When the user has opted out (walletDisabledByUser), we
                  always render this as a "Top up Wallet" CTA — clicking it
                  takes them to the wallet page rather than paying via
                  current balance, which they explicitly disabled.
                */}
                <TouchableOpacity
                  style={[s.payBtn, s.payBtnWallet, (bookMutation.isPending || !walletReady || rzpLoading) && { opacity: 0.7 }]}
                  disabled={bookMutation.isPending || !walletReady || rzpLoading}
                  onPress={
                    walletDisabledByUser
                      ? goWallet
                      : (walletReady && walletBalance < finalPaise ? goWallet : handleConfirm)
                  }
                  testID={`book-now-wallet-${expert.id}`}
                >
                  {bookMutation.isPending ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : !walletReady ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (walletDisabledByUser || walletBalance < finalPaise) ? (
                    <>
                      <Ionicons name="add-circle" size={14} color="#fff" />
                      <Text style={s.payBtnText} numberOfLines={1}>Top up Wallet</Text>
                    </>
                  ) : (
                    <>
                      <Ionicons name="wallet" size={14} color="#fff" />
                      <Text style={s.payBtnText} numberOfLines={1}>Pay through Wallet</Text>
                    </>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    s.payBtn,
                    s.payBtnRzp,
                    (rzpLoading || bookMutation.isPending || !walletReady || (walletCoversFull && useWalletBalance)) && { opacity: 0.6 },
                  ]}
                  disabled={rzpLoading || bookMutation.isPending || !walletReady || (walletCoversFull && useWalletBalance)}
                  onPress={payRazorpay}
                  testID={`book-now-rzp-${expert.id}`}
                >
                  {rzpLoading ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : !walletReady ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <>
                      <Ionicons name="card" size={14} color="#fff" />
                      <Text style={s.payBtnText} numberOfLines={1}>
                        Pay via Razorpay
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
              <Text style={s.payHint}>
                {walletDisabledByUser
                  ? `Wallet is off — full ₹${fee} will be charged via Razorpay.`
                  : walletReady && walletCoversFull
                    ? `Your wallet covers the full ₹${fee}. Use 'Pay through Wallet'.`
                    : walletPortionPaise > 0 && razorpayPortionPaise > 0
                      ? `₹${(walletPortionPaise / 100).toFixed(0)} will be deducted from wallet, balance ₹${(razorpayPortionPaise / 100).toFixed(0)} via Razorpay.`
                      : "Choose Wallet or Razorpay. We'll assign the right expert after booking."}
              </Text>
            </View>
          )}
        </View>
      )}

      <Modal
        visible={infoOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setInfoOpen(false)}
      >
        <TouchableOpacity style={s.modalBg} activeOpacity={1} onPress={() => setInfoOpen(false)}>
          <TouchableOpacity activeOpacity={1} style={s.modalSheet} onPress={() => {}}>
            <View style={s.modalHandle} />
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
              <View style={s.modalHero}>
                {showPhoto ? (
                  <Image
                    source={{ uri: photo }}
                    style={s.modalPhoto}
                    onError={() => setPhotoFailed(true)}
                  />
                ) : (
                  <View style={[s.modalPhoto, s.photoPh, { backgroundColor: avatarBg }]}>
                    <Text style={s.modalPhotoInitials}>{initials}</Text>
                  </View>
                )}
                <Text style={s.modalName}>{expertDisplayLabel(expert)}</Text>
                <Text style={s.modalType}>{expert.expertType}</Text>
                {parseFloat(expert.rating) > 0 && (
                  <View style={s.modalRating}>
                    <Ionicons name="star" size={14} color="#F59E0B" />
                    <Text style={s.modalRatingText}>{parseFloat(expert.rating).toFixed(1)}</Text>
                  </View>
                )}
              </View>

              <View style={s.detailsBlock}>
                {expert.city && (
                  <DetailRow
                    icon="location-outline"
                    label="Location"
                    value={`${expert.area ? expert.area + ", " : ""}${expert.city}`}
                  />
                )}
                <DetailRow
                  icon="briefcase-outline"
                  label="Experience"
                  value={`${expert.experienceYears || 0} years`}
                />
                <DetailRow icon="cash-outline" label="Consultation fee" value={`₹${fee}`} />
                {expert.qualifications && (
                  <DetailRow icon="school-outline" label="Qualifications" value={Array.isArray(expert.qualifications) ? expert.qualifications.join(", ") : expert.qualifications} />
                )}
                {Array.isArray(expert.languages) && expert.languages.length > 0 && (
                  <DetailRow icon="language-outline" label="Languages" value={expert.languages.join(", ")} />
                )}
                {Array.isArray(expert.consultationModes) && expert.consultationModes.length > 0 && (
                  <DetailRow icon="videocam-outline" label="Modes" value={expert.consultationModes.join(", ")} />
                )}
              </View>

              {Array.isArray(expert.specialties) && expert.specialties.length > 0 && (
                <View style={{ marginTop: 18 }}>
                  <Text style={s.sectionLbl}>Specialties</Text>
                  <View style={s.tagsRowWrap}>
                    {expert.specialties.map((sp: string, i: number) => (
                      <View key={i} style={s.tag}><Text style={s.tagText}>{sp}</Text></View>
                    ))}
                  </View>
                </View>
              )}

              {expert.about && (
                <View style={{ marginTop: 18 }}>
                  <Text style={s.sectionLbl}>About</Text>
                  <Text style={s.aboutText}>{expert.about}</Text>
                </View>
              )}
            </ScrollView>

            <TouchableOpacity style={s.closeBtn} onPress={() => setInfoOpen(false)}>
              <Text style={s.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

function DetailRow({ icon, label, value }: { icon: any; label: string; value: string }) {
  return (
    <View style={s.dRow}>
      <Ionicons name={icon} size={18} color={Colors.primary} style={{ marginRight: 10 }} />
      <Text style={s.dLbl}>{label}</Text>
      <Text style={s.dVal} numberOfLines={2}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: "#fff", borderRadius: 16, marginBottom: 10, overflow: "hidden", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  row: { flexDirection: "row", alignItems: "center" },
  photo: { width: 48, height: 48, borderRadius: 24, marginRight: 10 },
  photoPh: { backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  photoInitials: { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.primary, letterSpacing: 0.5 },
  modalPhotoInitials: { fontSize: 36, fontFamily: "Inter_700Bold", color: Colors.primary, letterSpacing: 0.5 },
  info: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  type: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  locRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 },
  locText: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary, flex: 1 },
  metaRow: { flexDirection: "row", alignItems: "center", marginTop: 4 },
  metaText: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  metaDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: Colors.textLight, marginHorizontal: 6 },
  fee: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#43A047" },

  accentBar: { height: 3, backgroundColor: Colors.primary },
  cardBody: { paddingHorizontal: 12, paddingVertical: 10 },

  codeRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  code: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary, letterSpacing: 0.2, flexShrink: 1 },

  specPill: {
    alignSelf: "flex-start",
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "#E8F4FB",
    borderWidth: 1,
    borderColor: "#BBDEFB",
    maxWidth: "100%",
  },
  specPillText: { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#1976D2" },

  metaLine: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10, marginTop: 5 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 3 },
  metaItemText: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textPrimary },

  langRow: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 5 },
  langPill: {
    paddingHorizontal: 8,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: "#F3F4F6",
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  langPillText: { fontSize: 10, fontFamily: "Inter_600SemiBold", color: "#6B7280", letterSpacing: 0.3 },

  right: { alignItems: "flex-end", justifyContent: "space-between", marginLeft: 8, alignSelf: "stretch", paddingVertical: 1 },
  price: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.primary },

  bookBtn: { paddingHorizontal: 18, paddingVertical: 6, borderRadius: 18, backgroundColor: Colors.primary, minWidth: 68, alignItems: "center" },
  bookBtnActive: { backgroundColor: "#F5F0ED" },
  bookText: { fontSize: 13, fontFamily: "Inter_700Bold", color: "#fff" },
  bookTextActive: { color: Colors.textPrimary },

  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F5F0ED" },
  tag: { backgroundColor: "#F0EBFF", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  tagText: { fontSize: 11, fontFamily: "Inter_500Medium", color: "#6A1B9A" },
  moreTag: { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textLight, paddingVertical: 4 },

  expand: { marginTop: 0, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 14, borderTopWidth: 1, borderTopColor: "#F5F0ED" },
  stepLabel: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 },
  dateScroll: { gap: 8, paddingRight: 4 },
  dateChip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: "#F5F0ED", minWidth: 64, alignItems: "center" },
  dateChipActive: { backgroundColor: Colors.primary },
  dateChipText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center", lineHeight: 16 },
  dateChipTextActive: { color: "#fff" },
  timeWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  timeChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: "#F5F0ED" },
  timeChipActive: { backgroundColor: Colors.primary },
  timeChipText: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textPrimary },
  timeChipTextActive: { color: "#fff", fontFamily: "Inter_600SemiBold" },
  emptyMini: { alignItems: "center", paddingVertical: 16, gap: 6 },
  emptyMiniText: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight },

  payBox: { marginTop: 16, padding: 14, backgroundColor: "#FBF7F4", borderRadius: 12 },
  payRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  payLbl: { fontSize: 12, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  payVal: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  payTotal: { fontSize: 16, fontFamily: "Inter_700Bold", color: Colors.primary },
  confirmBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 12, paddingVertical: 13, marginTop: 4 },
  confirmText: { fontSize: 14, fontFamily: "Inter_700Bold", color: "#fff" },
  payBtnRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  payBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 8, minHeight: 44 },
  payBtnWallet: { backgroundColor: Colors.primary },
  payBtnRzp: { backgroundColor: "#2563EB" },
  payBtnText: { fontSize: 12, fontFamily: "Inter_700Bold", color: "#fff" },
  payHint: { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center", marginTop: 8 },
  couponBox: { marginTop: 8, marginBottom: 4 },
  couponRow: { flexDirection: "row", alignItems: "center" },
  couponInputRow: {
    flex: 1, flexDirection: "row", alignItems: "center",
    backgroundColor: "#fff", borderWidth: 1, borderColor: "#E0E0E0",
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4,
    marginRight: 8,
  },
  couponInput: {
    flex: 1, minWidth: 0, fontSize: 12, fontFamily: "Inter_500Medium",
    color: Colors.textPrimary, paddingVertical: 6, marginLeft: 6,
  },
  couponBtn: {
    flexShrink: 0, backgroundColor: Colors.primary, borderRadius: 6,
    paddingHorizontal: 12, paddingVertical: 6, minWidth: 60, alignItems: "center",
  },
  couponBtnText: { fontSize: 11, fontFamily: "Inter_700Bold", color: "#fff" },
  couponBtnGhost: {
    borderWidth: 1, borderColor: "#C62828", borderRadius: 6,
    paddingHorizontal: 10, paddingVertical: 6,
  },
  couponBtnGhostText: { fontSize: 11, fontFamily: "Inter_700Bold", color: "#C62828" },
  couponMsg: { fontSize: 11, fontFamily: "Inter_500Medium", marginTop: 4, marginLeft: 2 },

  modeCard: {
    flexDirection: "row", alignItems: "center", gap: 10, padding: 12,
    borderRadius: 12, borderWidth: 1.5, borderColor: "#E5E7EB",
    backgroundColor: "#fff",
  },
  modeCardActive: { borderColor: Colors.primary, backgroundColor: "#FFF5EF" },
  modeIcon: {
    width: 40, height: 40, borderRadius: 10, backgroundColor: "#F5F0ED",
    alignItems: "center", justifyContent: "center",
  },
  modeIconActive: { backgroundColor: Colors.primary },
  modeLabel: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  modeLabelActive: { color: Colors.primary },
  modeDetail: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 1 },

  modalBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  modalSheet: { backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 20, maxHeight: "90%" },
  modalHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: "#E5E7EB", alignSelf: "center", marginBottom: 12 },
  modalHero: { alignItems: "center", paddingVertical: 12 },
  modalPhoto: { width: 110, height: 110, borderRadius: 55, marginBottom: 12 },
  modalName: { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, textAlign: "center" },
  modalType: { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.primary, marginTop: 4 },
  modalRating: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8, backgroundColor: "#FFF8E1", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  modalRatingText: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#F59E0B" },
  detailsBlock: { marginTop: 12 },
  dRow: { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  dLbl: { flex: 1, fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  dVal: { flex: 1.4, fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "right" },
  sectionLbl: { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 },
  tagsRowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  aboutText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textPrimary, lineHeight: 20 },
  closeBtn: { backgroundColor: "#F5F0ED", borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 8 },
  closeBtnText: { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
});
