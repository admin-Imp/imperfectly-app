import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, Alert, Platform, Linking, ActivityIndicator, Switch, Modal, BackHandler,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, router, useFocusEffect, useNavigation } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, addDays, getDay } from "date-fns";
import Colors from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { queryClient, getApiUrl } from "@/lib/query-client";
import { mergeSignals, apiRequestWithTimeout, DEFAULT_TIMEOUT_MS, BOOKING_TIMEOUT_MS, isTimeoutError, TIMEOUT_MESSAGE } from "@/lib/fetch-with-timeout";
import { expertDisplayLabel } from "@/lib/expert";
import { openInvoiceDownload } from "@/lib/invoice-download";
import { QueryError } from "@/components/QueryError";

const PENDING_BOOKING_KEY_PREFIX = "pending_booking_draft";

function draftKey(userId: number | string): string {
  return `${PENDING_BOOKING_KEY_PREFIX}:${userId}`;
}

interface BookingDraft {
  userId: number | string;
  targetType: "doctor" | "service" | "package" | "subcategory";
  targetId: string | undefined;
  dateIso: string;
  dateLabel: string;
  weekday: string;
  time: string;
  mode: string | null;
  notes: string;
  couponCode: string;
  savedAt: number;
  step?: number;
}

async function saveDraft(draft: BookingDraft): Promise<void> {
  try {
    await AsyncStorage.setItem(draftKey(draft.userId), JSON.stringify(draft));
  } catch (e) {
    if (__DEV__) console.warn("[booking-draft] save failed", e);
  }
}

async function clearDraft(userId: number | string): Promise<void> {
  try {
    await AsyncStorage.removeItem(draftKey(userId));
  } catch (e) {
    if (__DEV__) console.warn("[booking-draft] clear failed", e);
  }
}

async function loadDraft(userId: number | string): Promise<BookingDraft | null> {
  try {
    const raw = await AsyncStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as BookingDraft;
    if (String(draft.userId) !== String(userId)) {
      await clearDraft(userId);
      return null;
    }
    return draft;
  } catch (e) {
    if (__DEV__) console.warn("[booking-draft] load failed", e);
    return null;
  }
}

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

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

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
    const mm = m.toString().padStart(2, "0");
    slots.push(`${hh}:${mm} ${ampm}`);
    cur += stepMins;
  }
  return slots;
}

function getAvailableDates(availability: Record<string, { start: string; end: string }[]>, days = 28) {
  const today = new Date();
  const results: { date: Date; label: string; weekday: string }[] = [];
  for (let i = 0; i <= days; i++) {
    const d = addDays(today, i);
    const weekday = WEEKDAY_NAMES[getDay(d)];
    if (availability[weekday] && availability[weekday].length > 0) {
      results.push({ date: d, label: i === 0 ? `Today, ${format(d, "MMM d")}` : format(d, "EEE, MMM d"), weekday });
    }
  }
  return results;
}

const DOCTOR_STEPS  = ["Date", "Time", "Mode", "Confirm"];
const CATALOG_STEPS = ["Date", "Time", "Confirm"];

function getGenericDates(days = 14) {
  const out: { date: Date; label: string; weekday: string }[] = [];
  const today = new Date();
  for (let i = 0; i <= days; i++) {
    const d = addDays(today, i);
    out.push({ date: d, label: i === 0 ? `Today, ${format(d, "MMM d")}` : format(d, "EEE, MMM d"), weekday: WEEKDAY_NAMES[getDay(d)] });
  }
  return out;
}

const GENERIC_TIME_SLOTS = generateTimeSlots("09:00", "19:00", 30);

export default function BookAppointmentScreen() {
  const params = useLocalSearchParams<{ doctorId?: string; serviceId?: string; packageId?: string; subcategoryId?: string }>();
  const doctorId       = params.doctorId;
  const serviceId      = params.serviceId;
  const packageId      = params.packageId;
  const subcategoryId  = params.subcategoryId;
  const bookingTarget: "doctor" | "service" | "package" | "subcategory" =
    subcategoryId ? "subcategory" : serviceId ? "service" : packageId ? "package" : "doctor";
  const STEP_LABELS = bookingTarget === "package" ? CATALOG_STEPS : DOCTOR_STEPS;

  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [step, setStep] = useState(0);
  const [selectedDate, setSelectedDate] = useState<{ date: Date; label: string; weekday: string } | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const draftChecked = useRef(false);
  const draftBelongsHere = useRef(false);
  const [couponCode, setCouponCode] = useState("");
  const [couponResult, setCouponResult] = useState<{ valid: boolean; discountPercent?: number; maxDiscountAmount?: number | null; error?: string } | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [rzpLoading, setRzpLoading] = useState(false);
  // Whether the user wants to apply their wallet balance to this booking.
  // Defaults to true (the long-standing behavior) so wallet money still gets
  // used unless the user explicitly opts out via the toggle on the Confirm
  // step. Mirrored to the server in book-and-pay so the server skips the
  // wallet deduction entirely when this is false.
  const [useWalletBalance, setUseWalletBalance] = useState(true);

  const { data: doctors = [] } = useQuery<any[]>({
    queryKey: ["/api/doctors"],
    enabled: bookingTarget === "doctor",
    staleTime: 0,
    refetchOnMount: "always",
  });
  const doctor = doctors.find((d: any) => d.id?.toString() === doctorId);

  const { data: serviceData, isError: serviceError, error: serviceErrorObj, refetch: refetchService } = useQuery<any>({
    queryKey: ["/api/services", serviceId],
    queryFn: async ({ signal }) => {
      const url = new URL(`/api/services/${serviceId}`, getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Service not found");
      return res.json();
    },
    enabled: bookingTarget === "service" && !!serviceId,
  });
  const service = serviceData?.service;

  const { data: packageData, isError: packageError, error: packageErrorObj, refetch: refetchPackage } = useQuery<any>({
    queryKey: ["/api/packages", packageId],
    queryFn: async ({ signal }) => {
      const url = new URL(`/api/packages/${packageId}`, getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Package not found");
      return res.json();
    },
    enabled: bookingTarget === "package" && !!packageId,
  });
  const pkg = packageData?.pkg;

  const { data: subcategoryData, isError: subcategoryError, error: subcategoryErrorObj, refetch: refetchSubcategory } = useQuery<any>({
    queryKey: ["/api/service-subcategories", subcategoryId],
    queryFn: async ({ signal }) => {
      const url = new URL(`/api/service-subcategories/${subcategoryId}`, getApiUrl());
      const res = await fetch(url.toString(), { signal: mergeSignals(AbortSignal.timeout(DEFAULT_TIMEOUT_MS), signal) });
      if (!res.ok) throw new Error("Subcategory not found");
      return res.json();
    },
    enabled: bookingTarget === "subcategory" && !!subcategoryId,
  });
  const subcategory = subcategoryData?.subcategory;
  const subcategoryCategory = subcategoryData?.category;

  const primaryDataError =
    (bookingTarget === "service" && serviceError) ||
    (bookingTarget === "package" && packageError) ||
    (bookingTarget === "subcategory" && subcategoryError);
  const primaryDataErrorObj = primaryDataError
    ? (bookingTarget === "service" ? serviceErrorObj : bookingTarget === "package" ? packageErrorObj : subcategoryErrorObj)
    : undefined;
  const refetchPrimary =
    bookingTarget === "service" ? refetchService
    : bookingTarget === "package" ? refetchPackage
    : refetchSubcategory;

  useEffect(() => {
    if (bookingTarget === "subcategory" && subcategory?.consultationMode && !selectedMode) {
      setSelectedMode(subcategory.consultationMode);
    }
  }, [bookingTarget, subcategory?.consultationMode, selectedMode]);

  const targetIdValue =
    bookingTarget === "doctor"      ? doctorId
    : bookingTarget === "service"   ? serviceId
    : bookingTarget === "package"   ? packageId
    : subcategoryId;

  useEffect(() => {
    if (draftChecked.current) return;
    if (!user?.id) return;
    draftChecked.current = true;
    const uid = user.id;
    loadDraft(uid).then((draft) => {
      if (!draft) return;
      if (draft.targetType !== bookingTarget || draft.targetId !== targetIdValue) {
        clearDraft(uid);
        return;
      }
      const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
      if (Date.now() - draft.savedAt > TWO_DAYS_MS) {
        clearDraft(uid);
        return;
      }
      const restoredDate = new Date(draft.dateIso);
      if (isNaN(restoredDate.getTime())) { clearDraft(uid); return; }
      if (restoredDate < new Date(new Date().toDateString())) {
        clearDraft(uid);
        return;
      }
      draftBelongsHere.current = true;
      const confirmResume = () => {
        setSelectedDate({ date: restoredDate, label: draft.dateLabel, weekday: draft.weekday });
        if (draft.time) setSelectedTime(draft.time);
        if (draft.mode) setSelectedMode(draft.mode);
        setNotes(draft.notes ?? "");
        if (draft.couponCode) setCouponCode(draft.couponCode);
        // Resume at the exact step the user was on, falling back to inference
        let resumeStep = 0;
        if (draft.step !== undefined && draft.step >= 0 && draft.step < STEP_LABELS.length) {
          resumeStep = draft.step;
        } else {
          if (draft.dateIso) resumeStep = 1;
          if (draft.time) {
            const needsMode = bookingTarget === "doctor";
            if (needsMode && draft.mode) {
              resumeStep = STEP_LABELS.length - 1; // confirm
            } else if (!needsMode) {
              resumeStep = STEP_LABELS.length - 1; // confirm
            } else {
              resumeStep = 2; // mode step
            }
          }
        }
        setStep(resumeStep);
      };
      const confirmDiscard = () => {
        draftBelongsHere.current = false;
        clearDraft(uid);
      };
      if (Platform.OS === "web") {
        const want = window.confirm(
          "You have an unfinished booking.\n\nWould you like to resume where you left off?"
        );
        if (want) confirmResume(); else confirmDiscard();
      } else {
        Alert.alert(
          "Resume Booking?",
          "You have an unfinished booking. Would you like to pick up where you left off?",
          [
            { text: "Resume", onPress: confirmResume },
            { text: "Start Over", style: "destructive", onPress: confirmDiscard },
          ],
          { cancelable: false }
        );
      }
    });
  }, [user?.id]);

  const confirmStepIndex = STEP_LABELS.length - 1;
  const isOnConfirmStep = step === confirmStepIndex;

  useEffect(() => {
    if (!user?.id || !selectedDate) return;
    draftBelongsHere.current = true;
    saveDraft({
      userId: user.id,
      targetType: bookingTarget,
      targetId: targetIdValue,
      dateIso: selectedDate.date.toISOString(),
      dateLabel: selectedDate.label,
      weekday: selectedDate.weekday,
      time: selectedTime ?? "",
      mode: selectedMode,
      notes,
      couponCode,
      savedAt: Date.now(),
      step,
    });
  }, [selectedDate, selectedTime, selectedMode, notes, couponCode, step]);

  const subjectTitle =
    bookingTarget === "doctor"      ? expertDisplayLabel(doctor)
  : bookingTarget === "service"     ? (service?.name ?? "Service")
  : bookingTarget === "subcategory" ? (subcategory?.name ?? "Service")
  :                                    (pkg?.name ?? "Package");
  const subjectSubtitle =
    bookingTarget === "doctor"      ? (doctor?.expertType ?? "")
  : bookingTarget === "service"     ? `${service?.durationMins ?? ""} min · Expert assigned by admin`
  : bookingTarget === "subcategory" ? `${subcategoryCategory?.name ?? ""} · ${subcategory?.durationMins ?? ""} min · Expert assigned by admin`
  :                                    `${pkg?.sessions ?? ""} sessions · Expert assigned by admin`;
  const subjectIcon: keyof typeof Ionicons.glyphMap =
    bookingTarget === "doctor" ? "person"
  : bookingTarget === "subcategory" ? ((subcategoryCategory?.icon as any) || "medkit-outline")
  : bookingTarget === "service" ? "medical-outline"
  : "gift-outline";

  const { data: walletData } = useQuery<{ balance: number }>({
    queryKey: ["/api/wallet", user?.id],
    queryFn: async ({ signal }) => {
      const res = await apiRequestWithTimeout("GET", `/api/wallet/${user?.id}`, undefined, DEFAULT_TIMEOUT_MS, signal);
      return res.json();
    },
    enabled: !!user?.id,
  });

  const validateCoupon = async () => {
    if (!couponCode.trim()) return;
    setValidatingCoupon(true);
    try {
      const url = new URL(`/api/coupons/validate/${couponCode.trim()}`, getApiUrl());
      // Pass the current user so the server can also reject coupons this user
      // has already redeemed (one-per-user rule). Without this, the user
      // would only learn at the pay step that the coupon is exhausted for
      // them, which is a worse experience.
      if (user?.id) url.searchParams.set("userId", String(user.id));
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS) });
      const data = await res.json();
      setCouponResult(data);
    } catch {
      setCouponResult({ valid: false, error: "Could not validate coupon" });
    } finally {
      setValidatingCoupon(false);
    }
  };

  const availability = useMemo(() => {
    if (!doctor?.availability || typeof doctor.availability !== "object") return {};
    return doctor.availability as Record<string, any>;
  }, [doctor]);

  const availableDates = useMemo(() => {
    if (bookingTarget !== "doctor") return getGenericDates(14);
    return getAvailableDates(availability);
  }, [availability, bookingTarget]);

  const timeSlots = useMemo(() => {
    if (!selectedDate) return [];
    let raw: string[] = [];
    if (bookingTarget !== "doctor") {
      raw = GENERIC_TIME_SLOTS;
    } else {
      const slots = availability[selectedDate.weekday];
      if (!Array.isArray(slots)) return [];
      slots.forEach((s: any) => {
        if (typeof s === "string") raw.push(s);
        else if (s && typeof s.start === "string" && typeof s.end === "string")
          raw.push(...generateTimeSlots(s.start, s.end));
      });
    }

    // If today is selected, hide slots that are less than 30 minutes away.
    const now = new Date();
    const todayStr = format(now, "yyyy-MM-dd");
    const selectedStr = format(selectedDate.date, "yyyy-MM-dd");
    if (selectedStr === todayStr) {
      const cutoffMins = now.getHours() * 60 + now.getMinutes() + 30;
      raw = raw.filter((slot) => {
        const [timePart, ampm] = slot.split(" ");
        const [h, m] = timePart.split(":").map(Number);
        const h24 = ampm === "PM" ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
        return h24 * 60 + m >= cutoffMins;
      });
    }
    return raw;
  }, [selectedDate, availability, bookingTarget]);

  const consultationModes = useMemo(() => {
    if (bookingTarget !== "doctor") return [];
    const modes: string[] = Array.isArray(doctor?.consultationModes) ? doctor.consultationModes : [];
    const online = modes.filter((m: string) => ["Video Call", "Audio Call", "Chat"].includes(m));
    const offline = modes.filter((m: string) => ["In Clinic", "At Home"].includes(m));
    const result: { label: string; icon: keyof typeof Ionicons.glyphMap; value: string }[] = [];
    if (online.length > 0) result.push({ label: `${online.join(" / ")}`, icon: "videocam-outline", value: "Online" });
    if (offline.length > 0) result.push({ label: `${offline.join(" / ")}`, icon: "business-outline", value: "Offline" });
    return result;
  }, [doctor, bookingTarget]);

  const fee =
    bookingTarget === "doctor"      ? (doctor?.consultationFee ?? 0)
  : bookingTarget === "service"     ? (service?.fee ?? 0)
  : bookingTarget === "subcategory" ? (subcategory?.fee ?? 0)
  :                                    (pkg?.fee ?? 0);
  const feePaise = fee * 100;
  // Mirror the server's discount math (percent first, then cap by
  // maxDiscountAmount in paise). Keeping these in sync matters because the
  // user sees the preview total before confirming and would distrust the
  // app if the charged total didn't match.
  const discountPaise = (() => {
    if (!couponResult?.valid) return 0;
    const pct = Math.floor(feePaise * (couponResult.discountPercent ?? 0) / 100);
    const cap = couponResult.maxDiscountAmount;
    return cap != null ? Math.min(pct, cap) : pct;
  })();
  const finalPaise = feePaise - discountPaise;
  const walletBalance = walletData?.balance ?? 0;
  const isFree = finalPaise <= 0;
  // Wallet is applied first when the user has opted in (default). If the
  // user toggles "Use wallet balance" off, the wallet portion is forced to
  // 0 and Razorpay charges the full bill. Mirrored on the server so the
  // wallet isn't silently debited regardless of the user's preference.
  const walletPortionPaise = isFree || !useWalletBalance
    ? 0
    : Math.min(walletBalance, finalPaise);
  const razorpayPortionPaise = isFree ? 0 : finalPaise - walletPortionPaise;
  const walletCoversFull = !isFree && razorpayPortionPaise === 0;


  function buildSuccessActions(data: any, bookedId?: number) {
    if (user?.id) clearDraft(user.id);
    queryClient.invalidateQueries({ queryKey: ["/api/appointments/user", user?.id] });
    queryClient.invalidateQueries({ queryKey: ["/api/wallet", user?.id] });
    const waNumber = data?.bookingWhatsApp || "918448073838";
    const subjectLine =
      bookingTarget === "doctor"      ? `Expert: ${expertDisplayLabel(doctor)} (${doctor?.expertType ?? ""})`
    : bookingTarget === "service"     ? `Service: ${service?.name ?? ""} (Expert to be assigned)`
    : bookingTarget === "subcategory" ? `${subcategoryCategory?.name ?? ""}: ${subcategory?.name ?? ""} (Expert to be assigned)`
    :                                    `Package: ${pkg?.name ?? ""} (Expert to be assigned)`;
    const msg = [
      `Hello, I'd like to confirm my booking via Imperfectly.`,
      ``,
      subjectLine,
      `Date: ${selectedDate?.label ?? ""}`,
      `Time: ${selectedTime ?? ""}`,
      `Mode: ${selectedMode ?? "Online"}`,
      notes.trim() ? `Notes: ${notes.trim()}` : null,
      bookedId ? `Booking ID: #${bookedId}` : null,
      ``,
      `Please confirm. Thank you!`,
    ].filter((l) => l !== null).join("\n");
    const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(msg)}`;
    const openWa = () => Linking.openURL(waUrl).catch(() => {});
    const invoiceId: number | undefined = data?.invoice?.id;
    const downloadInvoice = () => { if (invoiceId) openInvoiceDownload(invoiceId); };
    if (Platform.OS === "web") {
      // On web we can't show a multi-button native alert. Offer the
      // invoice download first (the more common immediate need), then the
      // WhatsApp confirmation. Both are skippable.
      if (invoiceId) {
        const wantInvoice = window.confirm("Appointment booked! Download your invoice now?");
        if (wantInvoice) downloadInvoice();
      }
      const confirmed = window.confirm("Open WhatsApp to send a confirmation message?");
      if (confirmed) window.open(waUrl, "_blank");
      router.canGoBack() ? router.back() : router.replace("/(tabs)");
    } else {
      const goBack = () => router.canGoBack() ? router.back() : router.replace("/(tabs)");
      const buttons: any[] = [];
      if (invoiceId) {
        buttons.push({ text: "Download Invoice", onPress: () => { downloadInvoice(); goBack(); } });
      }
      buttons.push({ text: "Send WhatsApp", onPress: () => { openWa(); goBack(); } });
      buttons.push({ text: "Done", style: "cancel" as const, onPress: goBack });
      Alert.alert("Booked!", "Your appointment is confirmed.", buttons);
    }
  }

  const targetIds = {
    doctorId:        bookingTarget === "doctor"      ? parseInt(doctorId!)       : undefined,
    serviceId:       bookingTarget === "service"     ? parseInt(serviceId!)      : undefined,
    packageId:       bookingTarget === "package"     ? parseInt(packageId!)      : undefined,
    subcategoryId:   bookingTarget === "subcategory" ? parseInt(subcategoryId!)  : undefined,
  };

  const bookMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequestWithTimeout("POST", "/api/appointments", {
        ...targetIds,
        appointmentDate: format(selectedDate!.date, "yyyy-MM-dd"),
        appointmentTime: selectedTime!,
        mode: selectedMode || "Online",
        notes: notes.trim() || undefined,
      }, BOOKING_TIMEOUT_MS);
      return res.json();
    },
    onSuccess: (data: any) => buildSuccessActions(data, data?.id),
    onError: (e: any) => {
      if (isTimeoutError(e)) {
        Alert.alert("Request Timed Out", TIMEOUT_MESSAGE, [
          { text: "Retry", onPress: () => bookMutation.mutate() },
          { text: "Cancel", style: "cancel" },
        ]);
      } else {
        Alert.alert("Error", "Failed to book appointment. Please try again.");
      }
    },
  });

  type PayOpts =
    | { method: "wallet" }
    | { method: "razorpay"; orderId: string; paymentId: string; signature?: string };

  const bookAndPayMutation = useMutation({
    mutationFn: async (payOpts: PayOpts = { method: "wallet" }) => {
      const body: Record<string, any> = {
        ...targetIds,
        appointmentDate: format(selectedDate!.date, "yyyy-MM-dd"),
        appointmentTime: selectedTime!,
        mode: selectedMode || "Online",
        notes: notes.trim() || undefined,
        paymentMethod: payOpts.method,
        amount: feePaise,
        couponCode: couponResult?.valid ? couponCode.trim() : undefined,
        // Tell the server whether to apply the wallet balance to this
        // booking. The server still computes the actual deduction from
        // the live balance — this is just the user's opt-in flag.
        useWallet: useWalletBalance,
      };
      if (payOpts.method === "razorpay") {
        body.orderId      = payOpts.orderId;
        body.paymentId    = payOpts.paymentId;
        body.signature    = payOpts.signature;
        // Hybrid: wallet covers part, Razorpay covers the rest.
        body.walletAmount = walletPortionPaise;
      }
      const res  = await apiRequestWithTimeout("POST", "/api/appointments/book-and-pay", body, BOOKING_TIMEOUT_MS);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Payment failed");
      return data;
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/wallet", user?.id] });
      buildSuccessActions(data, data.appointment?.id);
    },
    onError: (e: any, variables: PayOpts) => {
      if (isTimeoutError(e)) {
        Alert.alert("Request Timed Out", TIMEOUT_MESSAGE, [
          { text: "Retry", onPress: () => bookAndPayMutation.mutate(variables) },
          { text: "Cancel", style: "cancel" },
        ]);
      } else {
        Alert.alert("Error", e?.message || "Payment failed. Please try again.");
      }
    },
  });

  const navigation = useNavigation();
  const isMutationPending = bookMutation.isPending || bookAndPayMutation.isPending || rzpLoading;

  useEffect(() => {
    if (Platform.OS !== "web") {
      navigation.setOptions({ gestureEnabled: !isMutationPending });
    }
  }, [isMutationPending, navigation]);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === "web") return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        if (isMutationPending) {
          Alert.alert(
            "Booking in Progress",
            "Your booking is being processed. Please wait — navigating away now may leave your booking in an uncertain state.",
            [{ text: "Stay", style: "cancel" }],
            { cancelable: false }
          );
          return true;
        }
        return false;
      });
      return () => subscription.remove();
    }, [isMutationPending])
  );

  async function handlePayViaRazorpay() {
    setRzpLoading(true);
    try {
      // Razorpay only charges the portion not covered by the wallet.
      const rzpAmount = razorpayPortionPaise;
      if (rzpAmount <= 0) {
        // Wallet covers the full bill — no Razorpay needed.
        bookAndPayMutation.mutate({ method: "wallet" });
        setRzpLoading(false);
        return;
      }
      const res   = await apiRequestWithTimeout("POST", "/api/payment/create-order", { amount: rzpAmount }, BOOKING_TIMEOUT_MS);
      const order = await res.json();
      if (!order.orderId) throw new Error(order.error || "Failed to create order");
      const isDemo = order.mock === true || !order.keyId;

      if (!isDemo) {
        if (Platform.OS !== "web") {
          Alert.alert("Use Web App", "Razorpay payment works in the web version. Please open Imperfectly in your browser to pay.");
          setRzpLoading(false);
          return;
        }
        await loadRazorpayScript();
        const RazorpayCtor = (window as any).Razorpay;
        if (!RazorpayCtor) throw new Error("Razorpay not available");
        const rzp = new RazorpayCtor({
          key:      order.keyId,
          order_id: order.orderId,
          amount:   rzpAmount,
          currency: "INR",
          name:     "Imperfectly",
          description: subjectTitle,
          prefill: { name: user?.fullName || "", email: user?.email || "", contact: user?.phone || "" },
          theme: { color: Colors.primary },
          handler: (resp: any) => {
            bookAndPayMutation.mutate({
              method:    "razorpay",
              orderId:   resp.razorpay_order_id,
              paymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            });
          },
          modal: { ondismiss: () => setRzpLoading(false) },
        });
        rzp.open();
        return; // rzpLoading stays true until handler/dismiss fires
      }

      // Demo mode — call directly with mock IDs
      bookAndPayMutation.mutate({
        method:    "razorpay",
        orderId:   order.orderId,
        paymentId: "mock_pay_" + Date.now(),
        signature: undefined,
      });
    } catch (err: any) {
      const isTimeout = isTimeoutError(err);
      const msg = isTimeout ? TIMEOUT_MESSAGE : (err?.message || "Could not initiate payment. Please try again.");
      if (isTimeout) {
        if (Platform.OS === "web") {
          const retry = window.confirm(msg + "\n\nTap OK to retry.");
          if (retry) { setRzpLoading(false); handlePayViaRazorpay(); return; }
        } else {
          Alert.alert("Request Timed Out", msg, [
            { text: "Retry", onPress: () => handlePayViaRazorpay() },
            { text: "Cancel", style: "cancel" },
          ]);
        }
      } else {
        if (Platform.OS === "web") window.alert(msg);
        else Alert.alert("Error", msg);
      }
    } finally {
      setRzpLoading(false);
    }
  }

  const currentStep = STEP_LABELS[step];

  const canNext = () => {
    if (currentStep === "Date") return !!selectedDate;
    if (currentStep === "Time") return !!selectedTime;
    if (currentStep === "Mode") return !!selectedMode;
    return true;
  };

  const goNext = () => {
    if (step < STEP_LABELS.length - 1) {
      setStep(step + 1);
    }
  };

  const topPad = Platform.OS === "web" ? 20 : Math.max(insets.top - 10, 4);

  return (
    <View style={[styles.container, { paddingTop: topPad }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => {
          if (isMutationPending) {
            Alert.alert(
              "Booking in Progress",
              "Your booking is being processed. Please wait — navigating away now may leave your booking in an uncertain state.",
              [{ text: "Stay", style: "cancel" }],
              { cancelable: false }
            );
            return;
          }
          if (step > 0) {
            setStep((s) => s - 1);
          } else {
            if (user?.id && draftBelongsHere.current) clearDraft(user.id);
            router.canGoBack() ? router.back() : router.replace("/(tabs)");
          }
        }} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={isMutationPending ? Colors.textSecondary : Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Book Appointment</Text>
        <View style={{ width: 40 }} />
      </View>

      <View style={styles.stepBar}>
        {STEP_LABELS.map((label, i) => (
          <View key={i} style={styles.stepItem}>
            <View style={[styles.stepDot, i < step && styles.stepDotDone, i === step && styles.stepDotActive]}>
              {i < step ? (
                <Ionicons name="checkmark" size={12} color="#fff" />
              ) : (
                <Text style={[styles.stepNum, i === step && styles.stepNumActive]}>{i + 1}</Text>
              )}
            </View>
            {i < STEP_LABELS.length - 1 && <View style={[styles.stepLine, i < step && styles.stepLineDone]} />}
          </View>
        ))}
      </View>

      {primaryDataError && (
        <QueryError
          error={primaryDataErrorObj}
          onRetry={refetchPrimary}
          title="Couldn't load booking details"
        />
      )}

      {(bookingTarget === "doctor" ? !!doctor : bookingTarget === "service" ? !!service : bookingTarget === "subcategory" ? !!subcategory : !!pkg) && (
        <View style={styles.doctorCard}>
          <View style={styles.doctorAvatar}>
            <Ionicons name={subjectIcon} size={22} color={Colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.doctorName} numberOfLines={1}>{subjectTitle}</Text>
            <Text style={styles.doctorType} numberOfLines={1}>{subjectSubtitle}</Text>
          </View>
          <View style={styles.feeBox}>
            <Text style={styles.feeLabel}>Fee</Text>
            <Text style={styles.feeAmount}>₹{fee}</Text>
          </View>
        </View>
      )}

      {bookingTarget !== "doctor" && (
        <View style={styles.assignBanner}>
          <Ionicons name="information-circle" size={16} color="#0369A1" />
          <Text style={styles.assignBannerText}>
            An expert will be assigned to you by our team after this booking is confirmed.
          </Text>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {currentStep === "Date" && (
          <View>
            <Text style={styles.stepTitle}>Select a Date</Text>
            <Text style={styles.stepHint}>
              {bookingTarget === "doctor" ? "Available days based on the doctor's schedule" : "Pick your preferred date"}
            </Text>
            {availableDates.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="calendar-outline" size={32} color={Colors.textLight} />
                <Text style={styles.emptyText}>No available dates in the next 4 weeks</Text>
              </View>
            ) : (
              <View style={styles.dateGrid}>
                {availableDates.map((d, i) => (
                  <TouchableOpacity
                    key={i}
                    style={[styles.dateChip, selectedDate?.label === d.label && styles.dateChipActive]}
                    onPress={() => { setSelectedDate(d); setSelectedTime(null); }}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.dateChipWeekday, selectedDate?.label === d.label && styles.dateChipTextActive]}>
                      {format(d.date, "EEE")}
                    </Text>
                    <Text style={[styles.dateChipDay, selectedDate?.label === d.label && styles.dateChipTextActive]}>
                      {format(d.date, "d")}
                    </Text>
                    <Text style={[styles.dateChipMonth, selectedDate?.label === d.label && styles.dateChipTextActive]}>
                      {format(d.date, "MMM")}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}

        {currentStep === "Time" && (
          <View>
            <Text style={styles.stepTitle}>Select a Time</Text>
            <Text style={styles.stepHint}>{selectedDate?.label}</Text>
            {timeSlots.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="time-outline" size={32} color={Colors.textLight} />
                <Text style={styles.emptyText}>No time slots available for this day</Text>
              </View>
            ) : (
              <View style={styles.timeGrid}>
                {timeSlots.map((t, i) => (
                  <TouchableOpacity
                    key={i}
                    style={[styles.timeChip, selectedTime === t && styles.timeChipActive]}
                    onPress={() => setSelectedTime(t)}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="time-outline" size={14} color={selectedTime === t ? "#fff" : Colors.textSecondary} />
                    <Text style={[styles.timeChipText, selectedTime === t && styles.timeChipTextActive]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}

        {currentStep === "Mode" && (
          <View>
            <Text style={styles.stepTitle}>Select Mode</Text>
            <Text style={styles.stepHint}>How would you like to consult?</Text>
            {consultationModes.length === 0 ? (
              <View style={{ gap: 10 }}>
                {([
                  { label: "Online Consultation", detail: "Video / Audio / Chat session", icon: "videocam-outline" as const, value: "Online" },
                  { label: "In-Person / At Location", detail: "Clinic visit or home visit", icon: "business-outline" as const, value: "Offline" },
                ] as { label: string; detail: string; icon: keyof typeof Ionicons.glyphMap; value: string }[]).map((m) => (
                  <TouchableOpacity
                    key={m.value}
                    style={[styles.modeCard, selectedMode === m.value && styles.modeCardActive]}
                    onPress={() => setSelectedMode(m.value)}
                    activeOpacity={0.8}
                  >
                    <View style={[styles.modeIcon, selectedMode === m.value && styles.modeIconActive]}>
                      <Ionicons name={m.icon} size={22} color={selectedMode === m.value ? "#fff" : Colors.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.modeLabel, selectedMode === m.value && styles.modeLabelActive]}>{m.label}</Text>
                      <Text style={styles.modeDetail}>{m.detail}</Text>
                    </View>
                    {selectedMode === m.value && <Ionicons name="checkmark-circle" size={22} color={Colors.primary} />}
                  </TouchableOpacity>
                ))}
              </View>
            ) : (
              consultationModes.map((m, i) => (
                <TouchableOpacity
                  key={i}
                  style={[styles.modeCard, selectedMode === m.value && styles.modeCardActive]}
                  onPress={() => setSelectedMode(m.value)}
                  activeOpacity={0.8}
                >
                  <View style={[styles.modeIcon, selectedMode === m.value && styles.modeIconActive]}>
                    <Ionicons name={m.icon} size={22} color={selectedMode === m.value ? "#fff" : Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.modeLabel, selectedMode === m.value && styles.modeLabelActive]}>
                      {m.value}
                    </Text>
                    <Text style={styles.modeDetail}>{m.label}</Text>
                  </View>
                  {selectedMode === m.value && (
                    <Ionicons name="checkmark-circle" size={22} color={Colors.primary} />
                  )}
                </TouchableOpacity>
              ))
            )}
          </View>
        )}

        {currentStep === "Confirm" && (
          <View>
            <Text style={styles.stepTitle}>Confirm Appointment</Text>
            <Text style={styles.stepHint}>Review details and choose how to pay</Text>

            <View style={styles.summaryCard}>
              {(bookingTarget === "doctor"
                ? [
                    { icon: "person-outline" as const,   label: "Expert",    value: expertDisplayLabel(doctor) },
                    { icon: "medical-outline" as const,  label: "Specialty", value: doctor?.expertType || "-" },
                    { icon: "calendar-outline" as const, label: "Date",      value: selectedDate?.label || "-" },
                    { icon: "time-outline" as const,     label: "Time",      value: selectedTime || "-" },
                    { icon: "videocam-outline" as const, label: "Mode",      value: selectedMode || "Online" },
                  ]
                : bookingTarget === "service"
                ? [
                    { icon: "medical-outline" as const,  label: "Service",   value: service?.name || "-" },
                    { icon: "person-outline" as const,   label: "Expert",    value: "Assigned by admin" },
                    { icon: "calendar-outline" as const, label: "Preferred Date", value: selectedDate?.label || "-" },
                    { icon: "time-outline" as const,     label: "Preferred Time", value: selectedTime || "-" },
                    { icon: "videocam-outline" as const, label: "Mode",      value: selectedMode || "Online" },
                  ]
                : bookingTarget === "subcategory"
                ? [
                    { icon: "apps-outline" as const,     label: "Category",  value: subcategoryCategory?.name || "-" },
                    { icon: "medical-outline" as const,  label: "Service",   value: subcategory?.name || "-" },
                    { icon: "person-outline" as const,   label: "Expert",    value: "Assigned by admin" },
                    { icon: "calendar-outline" as const, label: "Preferred Date", value: selectedDate?.label || "-" },
                    { icon: "time-outline" as const,     label: "Preferred Time", value: selectedTime || "-" },
                    { icon: "videocam-outline" as const, label: "Mode",      value: selectedMode || "Online" },
                  ]
                : [
                    { icon: "gift-outline" as const,     label: "Package",   value: pkg?.name || "-" },
                    { icon: "person-outline" as const,   label: "Expert",    value: "Assigned by admin" },
                    { icon: "calendar-outline" as const, label: "Preferred Date", value: selectedDate?.label || "-" },
                    { icon: "time-outline" as const,     label: "Preferred Time", value: selectedTime || "-" },
                    { icon: "layers-outline" as const,   label: "Sessions",  value: pkg?.sessions ? `${pkg.sessions}` : "-" },
                  ]
              ).map((row, i) => (
                <View key={i} style={styles.summaryRow}>
                  <View style={styles.summaryIcon}>
                    <Ionicons name={row.icon} size={16} color={Colors.primary} />
                  </View>
                  <Text style={styles.summaryLabel}>{row.label}</Text>
                  <Text style={styles.summaryValue}>{row.value}</Text>
                </View>
              ))}
              <View style={[styles.summaryRow, { borderBottomWidth: 0 }]}>
                <View style={styles.summaryIcon}>
                  <Ionicons name="cash-outline" size={16} color={Colors.primary} />
                </View>
                <Text style={styles.summaryLabel}>{bookingTarget === "package" ? "Package Fee" : bookingTarget === "service" ? "Service Fee" : "Consultation Fee"}</Text>
                <Text style={[styles.summaryValue, { color: "#43A047" }]}>₹{fee}</Text>
              </View>
            </View>

            <View style={styles.notesCard}>
              <Text style={styles.notesLabel}>
                Notes <Text style={styles.notesOptional}>(optional)</Text>
              </Text>
              <TextInput
                style={styles.notesInputInline}
                placeholder={
                  bookingTarget === "doctor"
                    ? "Any details for the doctor (symptoms, concerns…)"
                    : "Anything our team should know before assigning your expert"
                }
                placeholderTextColor={Colors.textLight}
                value={notes}
                onChangeText={setNotes}
                multiline
                numberOfLines={3}
              />
            </View>

            <View style={styles.couponCard}>
              <Text style={styles.couponLabel}>Have a coupon code?</Text>
              <View style={styles.couponRow}>
                <TextInput
                  style={styles.couponInput}
                  placeholder="Enter code"
                  placeholderTextColor={Colors.textLight}
                  value={couponCode}
                  onChangeText={(t) => { setCouponCode(t.toUpperCase()); setCouponResult(null); }}
                  autoCapitalize="characters"
                />
                <TouchableOpacity
                  style={[styles.couponApplyBtn, (!couponCode.trim() || validatingCoupon) && { opacity: 0.5 }]}
                  onPress={validateCoupon}
                  disabled={!couponCode.trim() || validatingCoupon}
                >
                  <Text style={styles.couponApplyText}>{validatingCoupon ? "…" : "Apply"}</Text>
                </TouchableOpacity>
              </View>
              {couponResult && (
                <View style={[styles.couponBadge, { backgroundColor: couponResult.valid ? "#E8F5E9" : "#FFEBEE" }]}>
                  <Ionicons
                    name={couponResult.valid ? "checkmark-circle" : "close-circle"}
                    size={14}
                    color={couponResult.valid ? "#2E7D32" : Colors.error}
                  />
                  <Text style={[styles.couponBadgeText, { color: couponResult.valid ? "#2E7D32" : Colors.error }]}>
                    {couponResult.valid ? `${couponResult.discountPercent}% off applied` : couponResult.error}
                  </Text>
                </View>
              )}
              {couponResult?.valid && (
                <View style={styles.priceBreakdown}>
                  <View style={styles.priceRow}>
                    <Text style={styles.priceRowLabel}>Original fee</Text>
                    <Text style={styles.priceRowValue}>₹{fee}</Text>
                  </View>
                  <View style={styles.priceRow}>
                    <Text style={[styles.priceRowLabel, { color: "#2E7D32" }]}>Discount ({couponResult.discountPercent}%)</Text>
                    <Text style={[styles.priceRowValue, { color: "#2E7D32" }]}>- ₹{(discountPaise / 100).toFixed(0)}</Text>
                  </View>
                  <View style={[styles.priceRow, { borderTopWidth: 1, borderTopColor: "#F0EBE8", paddingTop: 8, marginTop: 4 }]}>
                    <Text style={[styles.priceRowLabel, { fontFamily: "Inter_700Bold" }]}>Subtotal</Text>
                    <Text style={[styles.priceRowValue, { fontFamily: "Inter_700Bold", color: Colors.primary }]}>₹{(finalPaise / 100).toFixed(0)}</Text>
                  </View>
                </View>
              )}
            </View>

            {!isFree && walletBalance > 0 && (
              <View style={styles.walletToggleCard}>
                <View style={styles.walletToggleLeft}>
                  <View style={styles.walletToggleIconWrap}>
                    <Ionicons name="wallet" size={18} color="#2E7D32" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.walletToggleTitle}>Use wallet balance</Text>
                    <Text style={styles.walletToggleSubtitle}>
                      Available: ₹{(walletBalance / 100).toLocaleString("en-IN")}
                    </Text>
                  </View>
                </View>
                <Switch
                  value={useWalletBalance}
                  onValueChange={setUseWalletBalance}
                  trackColor={{ false: "#E0E0E0", true: "#A5D6A7" }}
                  thumbColor={useWalletBalance ? "#2E7D32" : "#f4f3f4"}
                  ios_backgroundColor="#E0E0E0"
                  testID="use-wallet-toggle"
                />
              </View>
            )}

            {!isFree && (
              <View style={styles.payAmountCard}>
                <View style={{ flex: 1 }}>
                  {walletPortionPaise > 0 ? (
                    <>
                      <View style={styles.payBreakRow}>
                        <View style={styles.payBreakLabelWrap}>
                          <Ionicons name="wallet" size={14} color="#2E7D32" />
                          <Text style={styles.payBreakLabel}>From wallet</Text>
                        </View>
                        <Text style={styles.payBreakValueGreen}>- ₹{(walletPortionPaise / 100).toLocaleString("en-IN")}</Text>
                      </View>
                      <View style={[styles.payBreakRow, { marginTop: 6 }]}>
                        <View style={styles.payBreakLabelWrap}>
                          <Ionicons
                            name={walletCoversFull ? "checkmark-circle" : "card"}
                            size={14}
                            color={walletCoversFull ? "#2E7D32" : Colors.textSecondary}
                          />
                          <Text style={styles.payBreakLabel}>
                            {walletCoversFull ? "Razorpay" : "Payable Amount"}
                          </Text>
                        </View>
                        <Text style={styles.payBreakValue}>
                          ₹{(razorpayPortionPaise / 100).toLocaleString("en-IN")}
                        </Text>
                      </View>
                    </>
                  ) : (
                    <Text style={styles.payAmountLabel}>Amount to pay via Razorpay</Text>
                  )}
                </View>
                {walletPortionPaise === 0 && (
                  <Text style={styles.payAmountValue}>₹{(finalPaise / 100).toLocaleString("en-IN")}</Text>
                )}
              </View>
            )}

            <View style={styles.waNote}>
              <Ionicons name="logo-whatsapp" size={18} color="#25D366" />
              <Text style={styles.waNoteText}>
                After booking, you'll be prompted to send a WhatsApp confirmation message.
              </Text>
            </View>
          </View>
        )}

        <View style={{ height: Platform.OS === "web" ? 34 : insets.bottom + 100 }} />
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: (Platform.OS === "web" ? 34 : insets.bottom) + 12 }]}>
        {step < STEP_LABELS.length - 1 ? (
          <TouchableOpacity
            style={[styles.nextBtn, !canNext() && styles.nextBtnDisabled]}
            onPress={goNext}
            disabled={!canNext()}
            activeOpacity={0.8}
          >
            <Text style={styles.nextBtnText}>Continue</Text>
            <Ionicons name="arrow-forward" size={18} color="#fff" />
          </TouchableOpacity>
        ) : (
          <View style={styles.confirmBtns}>
            {isFree ? (
              <TouchableOpacity
                style={[styles.nextBtn, bookMutation.isPending && styles.nextBtnDisabled]}
                onPress={() => bookMutation.mutate()}
                disabled={bookMutation.isPending}
                activeOpacity={0.8}
              >
                <Ionicons name="calendar" size={18} color="#fff" />
                <Text style={styles.nextBtnText}>
                  {bookMutation.isPending ? "Booking…" : "Confirm Booking"}
                </Text>
              </TouchableOpacity>
            ) : (rzpLoading || bookAndPayMutation.isPending) ? (
              <View style={[styles.nextBtn, styles.nextBtnDisabled]}>
                <ActivityIndicator size="small" color="#fff" />
                <Text style={styles.nextBtnText}>Processing…</Text>
              </View>
            ) : (!useWalletBalance && walletBalance > 0) ? (
              // User has explicitly opted out of using wallet money for this
              // booking — collapse the dual-button layout into a single
              // full-width Razorpay button so there's no ambiguity about how
              // they're paying.
              <TouchableOpacity
                style={[styles.nextBtn]}
                onPress={handlePayViaRazorpay}
                activeOpacity={0.8}
                testID="book-now-rzp"
              >
                <Ionicons name="card" size={18} color="#fff" />
                <Text style={styles.nextBtnText}>Pay via Razorpay</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.payDualRow}>
                <TouchableOpacity
                  style={[styles.payDualBtn, styles.payDualBtnWallet]}
                  onPress={
                    walletCoversFull
                      ? () => bookAndPayMutation.mutate({ method: "wallet" })
                      : () => router.push("/wallet" as any)
                  }
                  activeOpacity={0.8}
                  testID="book-now-wallet"
                >
                  <Ionicons
                    name={walletCoversFull ? "wallet" : "add-circle"}
                    size={16}
                    color="#fff"
                  />
                  <Text style={styles.payDualBtnText} numberOfLines={1}>
                    {walletCoversFull ? "Pay through Wallet" : "Top up Wallet"}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.payDualBtn,
                    styles.payDualBtnRzp,
                    walletCoversFull && { opacity: 0.55 },
                  ]}
                  onPress={handlePayViaRazorpay}
                  disabled={walletCoversFull}
                  activeOpacity={0.8}
                  testID="book-now-rzp"
                >
                  <Ionicons name="card" size={16} color="#fff" />
                  <Text style={styles.payDualBtnText} numberOfLines={1}>
                    Pay via Razorpay
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}
      </View>

      <Modal
        visible={bookMutation.isPending || bookAndPayMutation.isPending || rzpLoading}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {}}
      >
        <View style={styles.loadingOverlay}>
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={styles.loadingTitle}>
              {bookMutation.isPending ? "Booking…" : "Processing Payment…"}
            </Text>
            <Text style={styles.loadingSubtitle}>Please wait, do not close the app</Text>
          </View>
        </View>
      </Modal>

    </View>
  );
}

const styles = StyleSheet.create({
  container:          { flex: 1, backgroundColor: "#FBF7F4" },
  header:             { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F0EBE8" },
  backBtn:            { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  headerTitle:        { flex: 1, textAlign: "center", fontSize: 17, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },

  stepBar:            { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingHorizontal: 20, paddingVertical: 14 },
  stepItem:           { flexDirection: "row", alignItems: "center" },
  stepDot:            { width: 28, height: 28, borderRadius: 14, backgroundColor: "#F0EBE8", alignItems: "center", justifyContent: "center" },
  stepDotActive:      { backgroundColor: Colors.primary },
  stepDotDone:        { backgroundColor: "#43A047" },
  stepNum:            { fontSize: 12, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  stepNumActive:      { color: "#fff" },
  stepLine:           { width: 22, height: 2, backgroundColor: "#F0EBE8", marginHorizontal: 2 },
  stepLineDone:       { backgroundColor: "#43A047" },

  doctorCard:         { flexDirection: "row", alignItems: "center", marginHorizontal: 16, marginBottom: 10, backgroundColor: "#fff", borderRadius: 14, padding: 14, gap: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2 },
  doctorAvatar:       { width: 44, height: 44, borderRadius: 22, backgroundColor: "#F5F0ED", alignItems: "center", justifyContent: "center" },
  doctorName:         { fontSize: 15, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  doctorType:         { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.primary, marginTop: 2 },
  assignBanner:       { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 16, marginBottom: 10, padding: 12, backgroundColor: "#E0F2FE", borderRadius: 12 },
  assignBannerText:   { flex: 1, fontSize: 12, fontFamily: "Inter_500Medium", color: "#0369A1", lineHeight: 17 },
  feeBox:             { alignItems: "flex-end" },
  feeLabel:           { fontSize: 11, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  feeAmount:          { fontSize: 15, fontFamily: "Inter_700Bold", color: "#43A047" },

  content:            { padding: 20 },
  stepTitle:          { fontSize: 20, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 6 },
  stepHint:           { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 20 },

  emptyBox:           { alignItems: "center", paddingVertical: 40, gap: 12 },
  emptyText:          { fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center" },

  dateGrid:           { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  dateChip:           { width: 70, alignItems: "center", paddingVertical: 12, backgroundColor: "#fff", borderRadius: 14, borderWidth: 2, borderColor: "transparent", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  dateChipActive:     { borderColor: Colors.primary, backgroundColor: Colors.primary + "0A" },
  dateChipWeekday:    { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  dateChipDay:        { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginVertical: 2 },
  dateChipMonth:      { fontSize: 11, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  dateChipTextActive: { color: Colors.primary },

  timeGrid:           { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  timeChip:           { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: "#fff", borderRadius: 12, borderWidth: 2, borderColor: "transparent", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 1 },
  timeChipActive:     { backgroundColor: Colors.primary, borderColor: Colors.primary },
  timeChipText:       { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  timeChipTextActive: { color: "#fff" },

  modeCard:           { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, gap: 14, borderWidth: 2, borderColor: "transparent", shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  modeCardActive:     { borderColor: Colors.primary, backgroundColor: Colors.primary + "06" },
  modeIcon:           { width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.primary + "12", alignItems: "center", justifyContent: "center" },
  modeIconActive:     { backgroundColor: Colors.primary },
  modeLabel:          { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  modeLabelActive:    { color: Colors.primary },
  modeDetail:         { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },

  notesInput:         { backgroundColor: "#fff", borderWidth: 1.5, borderColor: Colors.border, borderRadius: 14, padding: 14, fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary, minHeight: 130, textAlignVertical: "top" },
  notesCard:          { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2 },
  notesLabel:         { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 8 },
  notesOptional:      { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight },
  notesInputInline:   { backgroundColor: "#FAF7F4", borderWidth: 1, borderColor: Colors.border, borderRadius: 12, padding: 12, fontSize: 14, fontFamily: "Inter_400Regular", color: Colors.textPrimary, minHeight: 72, textAlignVertical: "top" },

  summaryCard:        { backgroundColor: "#fff", borderRadius: 18, padding: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2, marginBottom: 16 },
  summaryRow:         { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F5F0ED" },
  summaryIcon:        { width: 30, height: 30, borderRadius: 8, backgroundColor: Colors.primary + "10", alignItems: "center", justifyContent: "center", marginRight: 12 },
  summaryLabel:       { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary, flex: 1 },
  summaryValue:       { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },

  waNote:             { flexDirection: "row", alignItems: "flex-start", gap: 10, backgroundColor: "#E8F5E9", borderRadius: 12, padding: 14 },
  waNoteText:         { flex: 1, fontSize: 13, fontFamily: "Inter_400Regular", color: "#2E7D32", lineHeight: 20 },

  couponCard:         { backgroundColor: "#fff", borderRadius: 16, padding: 16, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2 },
  couponLabel:        { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 10 },
  couponRow:          { flexDirection: "row", alignItems: "center" },
  couponInput:        { flex: 1, minWidth: 0, backgroundColor: "#FBF7F4", borderWidth: 1.5, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textPrimary, marginRight: 8 },
  couponApplyBtn:     { flexShrink: 0, width: 72, backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 10, justifyContent: "center" as const, alignItems: "center" as const },
  couponApplyText:    { color: "#fff", fontSize: 14, fontFamily: "Inter_600SemiBold" },
  couponBadge:        { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginTop: 8 },
  couponBadgeText:    { fontSize: 12, fontFamily: "Inter_500Medium" },
  priceBreakdown:     { marginTop: 12, gap: 6 },
  priceRow:           { flexDirection: "row", justifyContent: "space-between" },
  priceRowLabel:      { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary },
  priceRowValue:      { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },

  payMethodSection:     { marginBottom: 12 },
  payMethodSectionLabel:{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 10 },
  payMethodCard:        { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 10, gap: 12, borderWidth: 2, borderColor: "transparent", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 2 },
  payMethodCardActive:  { borderColor: Colors.primary, backgroundColor: Colors.primary + "06" },
  payMethodCardDim:     { opacity: 0.75 },
  pmIcon:               { width: 42, height: 42, borderRadius: 12, backgroundColor: Colors.primary + "15", alignItems: "center", justifyContent: "center" },
  pmIconRzp:            { backgroundColor: "#EBF3FF" },
  pmIconActive:         { backgroundColor: Colors.primary },
  pmTitle:              { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  pmSub:                { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  pmRadioEmpty:         { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: Colors.border },
  addMoneyMiniBtn:      { backgroundColor: Colors.primary, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  addMoneyMiniText:     { fontSize: 11, fontFamily: "Inter_600SemiBold", color: "#fff" },

  payRow:               { flexDirection: "row", gap: 10 },
  payBtnWallet:         { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 10 },
  payBtnRzp:            { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#3395FF", borderRadius: 14, paddingVertical: 14, paddingHorizontal: 10 },
  payBtnDim:            { backgroundColor: "#B0A9A4" },
  payBtnText:           { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },

  payAmountCard:        { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff", borderRadius: 14, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: "#F0EBE8" },
  walletToggleCard:     { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: "#E8F5E9" },
  walletToggleLeft:     { flexDirection: "row", alignItems: "center", flex: 1, gap: 12 },
  walletToggleIconWrap: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#E8F5E9", alignItems: "center", justifyContent: "center" },
  walletToggleTitle:    { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  walletToggleSubtitle: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginTop: 2 },
  payBreakRow:          { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  payBreakLabelWrap:    { flexDirection: "row", alignItems: "center", gap: 6 },
  payBreakLabel:        { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  payBreakValue:        { fontSize: 14, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  payBreakValueGreen:   { fontSize: 14, fontFamily: "Inter_700Bold", color: "#2E7D32" },
  payAmountLabel:       { fontSize: 14, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  payAmountValue:       { fontSize: 22, fontFamily: "Inter_700Bold", color: Colors.primary },

  payModalBackdrop:     { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  payModalSheet:        { backgroundColor: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 10 },
  payModalHandle:       { width: 40, height: 4, borderRadius: 2, backgroundColor: "#E0DAD6", alignSelf: "center", marginBottom: 14 },
  payModalTitle:        { fontSize: 18, fontFamily: "Inter_700Bold", color: Colors.textPrimary, marginBottom: 4 },
  payModalSub:          { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, marginBottom: 16 },
  payModalCancel:       { alignItems: "center", paddingVertical: 14, marginTop: 4 },
  payModalCancelText:   { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },

  loadingOverlay:     { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" },
  loadingCard:        { backgroundColor: "#fff", borderRadius: 20, padding: 32, alignItems: "center", gap: 14, width: 240 },
  loadingTitle:       { fontSize: 16, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, textAlign: "center" },
  loadingSubtitle:    { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textSecondary, textAlign: "center", lineHeight: 18 },

  footer:             { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "#fff", paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderTopColor: "#F0EBE8" },
  confirmBtns:        { gap: 8 },
  payDualRow:         { flexDirection: "row", gap: 10 },
  payDualBtn:         { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 10, minHeight: 50 },
  payDualBtnWallet:   { backgroundColor: Colors.primary },
  payDualBtnRzp:      { backgroundColor: "#3395FF" },
  payDualBtnText:     { color: "#fff", fontSize: 14, fontFamily: "Inter_700Bold" },
  nextBtn:            { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: Colors.primary, borderRadius: 14, padding: 16 },
  addMoneyInlineBtn:  { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: Colors.primary, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 16, marginTop: 10, alignSelf: "flex-start" },
  addMoneyInlineText: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: "#fff" },
  nextBtnDisabled:    { opacity: 0.45 },
  nextBtnText:        { color: "#fff", fontSize: 16, fontFamily: "Inter_600SemiBold" },
});
