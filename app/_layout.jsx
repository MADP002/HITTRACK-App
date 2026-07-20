import '../polyfills';
import { useState, useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { loadSavedTheme, getThemeName, C } from '../lib/theme';

export default function RootLayout() {
  // Load the saved theme BEFORE rendering any screen, so every screen's
  // StyleSheet is created with the correct palette.
  const [ready, setReady] = useState(false);
  useEffect(() => { loadSavedTheme().finally(() => setReady(true)); }, []);

  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  const isLight = getThemeName() === 'light';
  return (
    <SafeAreaProvider>
      <StatusBar
        style={isLight ? 'dark' : 'light'}
        translucent={false}
        backgroundColor={C.bg}
      />
      <Stack screenOptions={{ headerShown: false }} />
    </SafeAreaProvider>
  );
}