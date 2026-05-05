import { useEffect } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, Platform } from 'react-native';

function getAdminUrl(): string {
  const raw = process.env.EXPO_PUBLIC_DOMAIN ?? '';
  if (raw.includes(':')) {
    const colonIdx = raw.lastIndexOf(':');
    const host = raw.slice(0, colonIdx);
    const port = raw.slice(colonIdx + 1);
    const dotIdx = host.indexOf('.');
    if (dotIdx !== -1) {
      const subdomain = host.slice(0, dotIdx);
      const rest = host.slice(dotIdx + 1);
      return `https://${subdomain}-${port}.${rest}/admin`;
    }
    return `https://${host}/admin`;
  }
  return `https://${raw}/admin`;
}

export default function AdminRedirect() {
  useEffect(() => {
    if (Platform.OS === 'web') {
      window.location.replace(getAdminUrl());
    }
  }, []);

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#6366f1" />
      <Text style={styles.text}>Opening Admin Dashboard…</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f9fafb',
    gap: 16,
  },
  text: {
    fontSize: 16,
    color: '#6b7280',
  },
});
