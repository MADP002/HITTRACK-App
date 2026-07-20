import '../polyfills';
import { useState, useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { loadSavedTheme, getThemeName, subscribeTheme, C } from '../lib/theme';

// ── THEME BOOT ORDER (this gate matters — don't remove it) ──
// Screens build their StyleSheets when their module is imported, and
// expo-router imports every route up front, so they are all created in the
// default (dark) palette before the saved theme is known.
//
// Each screen registers a rebuild factory (see registerThemedStyles in
// lib/theme.js), and applyTheme() re-runs them all. So the sequence is:
//   1. routes import      -> stylesheets built in the default palette
//   2. loadSavedTheme()   -> applyTheme() -> every stylesheet rebuilt
//   3. gate opens         -> screens mount and read the rebuilt styles
//
// Holding the gate until step 2 finishes is what stops a dark first paint.
// It is a single AsyncStorage read, so the wait is a few milliseconds.
//
// ── SWITCHING AT RUNTIME ──
// applyTheme() rebuilds the stylesheets and then notifies subscribers. We
// bump `themeTick` and use it as the Stack's key, which remounts the
// navigator so every mounted screen re-reads its rebuilt sheet. That makes
// a switch effectively instant — it replaces the old DevSettings.reload(),
// which rebuilt the whole JS bundle and re-ran auth (the multi-second wait).
export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => { loadSavedTheme().finally(() => setReady(true)); }, []);
  useEffect(() => subscribeTheme(() => setThemeTick((t) => t + 1)), []);

  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  const isLight = getThemeName() === 'light';
  return (
    <SafeAreaProvider>
      <StatusBar
        style={isLight ? 'dark' : 'light'}
        translucent={false}
        backgroundColor={C.bg}
      />
      <Stack key={themeTick} screenOptions={{ headerShown: false }} />
    </SafeAreaProvider>
  );
}
