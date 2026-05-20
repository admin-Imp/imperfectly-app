import AsyncStorage from "@react-native-async-storage/async-storage";

export const PENDING_BOOKING_KEY_PREFIX = "pending_booking_draft";

export function draftKey(userId: number | string): string {
  return `${PENDING_BOOKING_KEY_PREFIX}:${userId}`;
}

export interface BookingDraft {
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
  targetName?: string;
}

export async function saveDraft(draft: BookingDraft): Promise<void> {
  try {
    await AsyncStorage.setItem(draftKey(draft.userId), JSON.stringify(draft));
  } catch (e) {
    if (__DEV__) console.warn("[booking-draft] save failed", e);
  }
}

export async function clearDraft(userId: number | string): Promise<void> {
  try {
    await AsyncStorage.removeItem(draftKey(userId));
  } catch (e) {
    if (__DEV__) console.warn("[booking-draft] clear failed", e);
  }
}

export async function loadDraft(userId: number | string): Promise<BookingDraft | null> {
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
