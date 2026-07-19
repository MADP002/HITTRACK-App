// ============================================================
//  HITTRACK — Mobile theme (single source of truth for colors)
//
//  Warm palette aligned to the web app. Supports DARK (default) and a
//  LIGHT mode (panel request — a user "UI option"). Screens keep using
//  `C.bg` / `C.white` etc.; those keys are SEMANTIC (white = primary text,
//  bg = background), so flipping the palette themes the whole app.
//
//  HOW SWITCHING WORKS: `C` is a live object. `applyTheme()` copies the
//  chosen palette INTO `C` in place, so every module that imported `C`
//  sees the new colors. Because StyleSheet.create() captures colors when a
//  screen first loads, the saved theme is applied at startup (root layout
//  gate, before any screen loads) and a theme change reloads the app so all
//  StyleSheets recompute. All values are 6-hex so `C.x + '22'` alpha stays valid.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';

const THEME_KEY = 'hittrack_theme';

const DARK = {
  bg: '#0f0d0d', card: '#1a1413', cardAlt: '#231b18', border: '#2e2a22', borderStrong: '#46402f',
  red: '#e84a2f', redDark: '#c93820', white: '#f0ece8', gray: '#8a857d', lightGray: '#b8b3ab',
  inputBg: '#1e1a17', errorBg: '#2a1215',
  green: '#4ade80', gold: '#f5c842', blue: '#42a5f5', purple: '#c084fc', orange: '#fb923c',
};

// Warm LIGHT theme — `white` becomes the DARK text color, `bg` becomes light.
//
// ACCENTS ARE DARKENED HERE ON PURPOSE. The dark-theme accents are tuned for
// dark surfaces; on white they wash out (the dark gold scores 1.6:1 — all but
// invisible). Every value below clears WCAG AA (>=4.5:1) as text on `card`
// AND as a fill behind white text. Keep it that way if you touch these.
const LIGHT = {
  bg: '#f4f1ec', card: '#ffffff', cardAlt: '#efeae1', border: '#e4ded3', borderStrong: '#cec6b5',
  red: '#c0341b', redDark: '#a32a13', white: '#241d19', gray: '#6f6960', lightGray: '#4a453d',
  inputBg: '#eee9e0', errorBg: '#fdece9',
  green: '#157f3c', gold: '#856100', blue: '#1565c0', purple: '#6d28d9', orange: '#b04a06',
};

// Live palette object — mutated in place so every importer stays in sync.
export const C = { ...DARK };
let themeName = 'dark';

export function applyTheme(name) {
  themeName = name === 'light' ? 'light' : 'dark';
  Object.assign(C, themeName === 'light' ? LIGHT : DARK);
  return themeName;
}

export function getThemeName() { return themeName; }

// Called once at app startup (root layout) BEFORE any screen loads.
export async function loadSavedTheme() {
  try {
    const v = await AsyncStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark') applyTheme(v);
  } catch (_) {}
  return themeName;
}

// Persist + apply a theme choice (the caller reloads the app to fully apply).
export async function setTheme(name) {
  applyTheme(name);
  try { await AsyncStorage.setItem(THEME_KEY, themeName); } catch (_) {}
  return themeName;
}

// Reusable colored glow for HERO elements only (cards/buttons, not list rows).
export const glow = (color, { opacity = 0.25, radius = 12, height = 4, elevation = 6 } = {}) => ({
  shadowColor: color,
  shadowOffset: { width: 0, height },
  shadowOpacity: opacity,
  shadowRadius: radius,
  elevation,
});

export default C;
