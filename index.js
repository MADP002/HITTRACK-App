// ════════════════════════════════════════════════════════════════
//  APP ENTRY
//
//  Why this file exists instead of pointing `main` straight at
//  expo-router/entry:
//
//  StyleSheet.create() evaluates its colour values WHEN THE MODULE IS
//  IMPORTED, not when the component renders. This app has ~1,461 palette
//  references inside module-scope StyleSheets across 35 screens. Expo
//  Router imports every route module up front to build its route tree,
//  so if the saved theme is applied any later than that — as it was from
//  the root layout — every screen is already frozen in the dark palette.
//  That's why only the tab bar flipped: its colours are set inline in
//  screenOptions, which is evaluated at render time.
//
//  So: read the saved theme FIRST, apply it, and only then let
//  expo-router load. Every screen module then imports with the correct
//  palette already in place.
//
//  Theme changes call DevSettings.reload(), which re-runs this file, so
//  a toggle takes the same path as a cold start.
// ════════════════════════════════════════════════════════════════
import './polyfills';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { applyTheme } from './lib/theme';

const THEME_KEY = 'hittrack_theme';

function startApp() {
  // Deferred require: this is what pulls in expo-router and, with it,
  // every route module. It must not run until the palette is set.
  require('expo-router/entry');
}

AsyncStorage.getItem(THEME_KEY)
  .then((v) => applyTheme(v === 'light' ? 'light' : 'dark'))
  .catch(() => applyTheme('dark'))
  .finally(startApp);
