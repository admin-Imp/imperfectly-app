import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Colors from "@/constants/colors";

export function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error && typeof (error as { name: unknown }).name === "string"
    ? (error as { name: string }).name
    : "";
  const message = "message" in error && typeof (error as { message: unknown }).message === "string"
    ? (error as { message: string }).message
    : "";
  return name === "AbortError" || name === "TimeoutError" || message.toLowerCase().includes("timeout");
}

type QueryErrorProps = {
  error?: unknown;
  onRetry: () => void;
  title?: string;
  style?: object;
};

export function QueryError({ error, onRetry, title, style }: QueryErrorProps) {
  const timedOut = isTimeoutError(error);

  const heading = timedOut
    ? "Request timed out"
    : title ?? "Couldn't load data";

  const detail = timedOut
    ? "Check your connection and try again."
    : "Something went wrong. Please try again.";

  return (
    <View style={[styles.wrap, style]}>
      <Ionicons
        name={timedOut ? "time-outline" : "cloud-offline-outline"}
        size={40}
        color={Colors.textLight}
      />
      <Text style={styles.heading}>{heading}</Text>
      <Text style={styles.detail}>{detail}</Text>
      <TouchableOpacity style={styles.retryBtn} onPress={() => onRetry()} activeOpacity={0.8}>
        <Ionicons name="refresh-outline" size={14} color={Colors.primary} />
        <Text style={styles.retryText}>Try Again</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 48,
    paddingHorizontal: 32,
    gap: 6,
  },
  heading: {
    fontSize: 17,
    fontFamily: "Inter_700Bold",
    color: Colors.textPrimary,
    marginTop: 14,
    textAlign: "center",
  },
  detail: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    color: Colors.textSecondary,
    textAlign: "center",
    lineHeight: 20,
  },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 14,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.primary + "40",
    backgroundColor: Colors.primary + "08",
  },
  retryText: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: Colors.primary,
  },
});
