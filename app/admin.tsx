import { useEffect } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, Platform } from 'react-native';

export default function AdminRedirect() {
  useEffect(() => {
    if (Platform.OS === 'web') {
      const raw = process.env.EXPO_PUBLIC_DOMAIN ?? '';
      const host = raw.includes(':') ? raw.split(':')[0] : raw;
      window.location.replace(`https://${host}/admin`);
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
