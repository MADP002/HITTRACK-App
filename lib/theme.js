// ============================================================
//  HITTRACK — Mobile theme (single source of truth for colors)
//
//  Warm palette aligned to the web app. Supports DARK (default) and a
//  LIGHT mode (panel request — a user "UI option"). Screens keep using
//  `C.bg` / `C.white` etc.; those keys are SEMANTIC (white = primary text,
//  bg = background), so flipping the palette themes the whole app.
//
//  HOW SWITCHING WORKS: `C` is a live object — `applyTheme()` copies the
//  chosen palette INTO it, so every module that imported `C` sees the new
//  colors immediately.
//
//  The catch is StyleSheet.create(): it reads its color VALUES when the
//  module is imported, so a sheet built at import time would keep the old
//  palette forever. Screens therefore register a rebuild factory
//  (registerThemedStyles) and applyTheme() re-runs them all, then notifies
//  subscribers so the tree re-renders against the fresh sheets.
//
//  That is why switching is instant and needs NO app reload. An earlier
//  version called DevSettings.reload(), which rebuilt the whole JS bundle
//  and re-ran auth — the multi-second delay when toggling the theme.
//
//  All values are 6-hex, so `C.x + '22'` still produces a valid 8-digit
//  color in BOTH themes. That's what makes it safe to store palette
//  colors in data objects (level/goal/rank maps) as well as styles.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';

const THEME_KEY = 'hittrack_theme';

const DARK = {
  bg: '#0f0d0d', card: '#1a1413', cardAlt: '#231b18', border: '#2e2a22', borderStrong: '#46402f',
  red: '#e84a2f', redDark: '#c93820', white: '#f0ece8', gray: '#8a857d', lightGray: '#b8b3ab',
  inputBg: '#1e1a17', errorBg: '#2a1215',
  green: '#4ade80', gold: '#f5c842', blue: '#42a5f5', purple: '#c084fc', orange: '#fb923c',
  // Elevation. Black reads as depth on dark surfaces; on cream it reads as
  // dirt — so light mode swaps in a warm brown (see LIGHT below).
  shadow: '#000000',
};

// Warm LIGHT theme — `white` becomes the DARK text color, `bg` becomes light.
//
// ACCENTS ARE DARKENED HERE ON PURPOSE. The dark-theme accents are tuned for
// dark surfaces; on white they wash out (the dark gold scores 1.6:1 — all but
// invisible). Every value below clears WCAG AA (>=4.5:1) as text on `card`
// AND as a fill behind white text. Keep it that way if you touch these.
// A WARM theme, not an inverted dark one. Surfaces are LAYERED
// (bg < cardAlt < card) so cards genuinely lift off the page instead of
// blending into it, and nothing is pure #ffffff — an all-white flip is what
// made the first attempt look cheap.
const LIGHT = {
  bg: '#efe8dc', card: '#fffdf9', cardAlt: '#f9f4ea', border: '#e5dbc8', borderStrong: '#d3c5aa',
  red: '#c0341b', redDark: '#a32a13', white: '#2a211b', gray: '#7b7062', lightGray: '#4a4239',
  inputBg: '#f3ece0', errorBg: '#fbe9e4',
  green: '#157f3c', gold: '#856100', blue: '#1565c0', purple: '#6d28d9', orange: '#b04a06',
  shadow: '#7a5c3a',
};

// Live palette object — mutated in place so every importer stays in sync.
export const C = { ...DARK };
let themeName = 'dark';

// ── THEMED STYLESHEET REGISTRY ───────────────────────────────────────
// StyleSheet.create() reads its colour values WHEN THE MODULE IS
// IMPORTED, and expo-router imports every route up front — so by the
// time the saved theme loads from AsyncStorage, every screen has already
// been built in the default palette. That is why the first attempt only
// managed to theme the tab bars (their colours are set inline, at render).
//
// Rather than rewriting ~1,461 colour references across 35 screens, each
// screen registers a factory that REBUILDS its StyleSheet. applyTheme()
// re-runs them all, reassigning each module's `let s`. Components read
// `s.foo` during render, so they pick up the new object on their next
// render — no component code has to change.
const styleFactories = new Set();

/**
 * Register a StyleSheet rebuilder. Call at module scope, right after
 * creating the sheet:
 *
 *   const mkStyles = () => StyleSheet.create({ ... });
 *   let s = mkStyles();
 *   registerThemedStyles(() => { s = mkStyles(); });
 */
export function registerThemedStyles(rebuild) {
  styleFactories.add(rebuild);
  return () => styleFactories.delete(rebuild);
}

// Listeners notified after a theme flip, so the UI can re-render with the
// rebuilt stylesheets. This is what makes switching instant — no bundle
// reload required.
const themeListeners = new Set();

export function subscribeTheme(fn) {
  themeListeners.add(fn);
  return () => themeListeners.delete(fn);
}

export function applyTheme(name) {
  themeName = name === 'light' ? 'light' : 'dark';
  Object.assign(C, themeName === 'light' ? LIGHT : DARK);
  // Rebuild every registered StyleSheet against the new palette...
  styleFactories.forEach((rebuild) => { try { rebuild(); } catch (_) {} });
  // ...then tell the tree to re-render so the new sheets are picked up.
  themeListeners.forEach((fn) => { try { fn(themeName); } catch (_) {} });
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

// Persist + apply a theme choice. applyTheme() rebuilds the registered
// stylesheets and notifies subscribers, so the UI updates immediately —
// the caller does NOT need to reload the app.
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
