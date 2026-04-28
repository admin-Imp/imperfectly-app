import { Platform, Linking } from "react-native";
import { getApiUrl } from "@/lib/query-client";
import { getAuthToken } from "@/lib/auth-token";

/**
 * Builds the download URL for a given invoice id, including the auth
 * token in the query string so it can be opened via window.open() or
 * Linking.openURL() (which can't attach an Authorization header).
 */
export function buildInvoiceDownloadUrl(invoiceId: number | string): string | null {
  const token = getAuthToken();
  if (!token) return null;
  const base = getApiUrl();
  const url = new URL(`/api/invoices/${invoiceId}/download`, base);
  url.searchParams.set("token", token);
  return url.toString();
}

/**
 * Opens the invoice PDF in a new tab (web) or hands it off to the
 * platform's URL handler (native). On web we use `noopener,noreferrer`
 * so the new tab can't reach back into our app.
 */
export async function openInvoiceDownload(invoiceId: number | string): Promise<boolean> {
  const url = buildInvoiceDownloadUrl(invoiceId);
  if (!url) return false;
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
      return true;
    }
    return false;
  }
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}
