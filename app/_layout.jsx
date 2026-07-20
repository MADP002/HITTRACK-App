import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getThemeName, C } from '../lib/theme';

// The saved theme is applied in index.js BEFORE expo-router imports any
// route module — it has to be, because module-scope StyleSheets capture
// their colours at import time. By the time this renders the palette is
// already correct, so there is nothing to wait for here. The old
// `ready` gate blocked the first paint for no benefit (the screens had
// already been built with the wrong palette anyway).
// polyfills are also loaded from index.js now.
export default function RootLayout() {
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
