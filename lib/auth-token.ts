import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY_USER_TOKEN = "userToken";
const KEY_EXPERT_TOKEN = "expertToken";
const KEY_ACTIVE_ROLE = "activeRole";

let _token: string | null = null;

export function setAuthToken(token: string | null): void {
  _token = token;
}

export function getAuthToken(): string | null {
  return _token;
}

export async function getAuthTokenAsync(): Promise<string | null> {
  if (_token) return _token;
  try {
    const activeRole = await AsyncStorage.getItem(KEY_ACTIVE_ROLE);
    const key = activeRole === "expert" ? KEY_EXPERT_TOKEN : KEY_USER_TOKEN;
    const stored = await AsyncStorage.getItem(key);
    if (stored) {
      _token = stored;
    }
    return stored;
  } catch {
    return null;
  }
}
