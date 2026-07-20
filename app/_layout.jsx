import '../polyfills';
import { useState, useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { loadSavedTheme, getThemeName, C } from '../lib/theme';

// NOTE ON THEMING (read before changing this):
// Applying the theme here is LATE. expo-router imports every route module
// to build its route tree, and module-scope StyleSheet.create() captures
// its colour values at import time — so screens are already built with the
// default palette by the time this runs. Only render-time colours (the tab
// bars' screenOptions, inline styles) follow the saved theme.
//
// Applying it earlier from a custom entry does NOT work: expo-router/entry
// must be required synchronously or React Native never registers the "main"
// component ("App entry not found"). Deferring it behind an AsyncStorage
// read breaks the app outright.
//
// A full fix means building each screen's styles at render time
// (useMemo on the theme) instead of at module scope.
export default function RootLayout() {
  const [, setTick] = useState(0);
  useEffect(() => {
    // Re-render once the saved theme is known so render-time colours pick it up.
    loadSavedTheme().finally(() => setTick(t => t + 1));
  }, []);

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
