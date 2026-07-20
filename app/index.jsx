import { useState, useEffect } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Redirect } from 'expo-router';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { C } from '../lib/theme';

// ════════════════════════════════════════════════════════════════
//  ENTRY POINT — restores an existing session instead of always
//  bouncing to the login screen.
//
//  Firebase auth is persisted to AsyncStorage (see firebase.js), so a
//  signed-in user survives an app restart or a JS reload. This screen
//  used to redirect to /login unconditionally, which made every reload
//  LOOK like a logout — most visibly when switching the theme, since
//  that reloads the bundle to rebuild the cached StyleSheets.
//
//  Routing mirrors (auth)/login.jsx so a restored session lands where a
//  fresh login would, and the same gates still apply.
// ════════════════════════════════════════════════════════════════
export default function Index() {
  const [target, setTarget] = useState(null);   // resolved destination
  const [name, setName]     = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) { setTarget('/(auth)/login'); return; }
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (!snap.exists()) { setTarget('/(auth)/login'); return; }
        const data = snap.data();

        // Same gates as login.jsx — a restored session must not bypass them.
        const blocked =
          data.disabled === true ||
          data.status === 'inactive' ||
          data.role === 'coach_pending' ||
          data.role === 'coach_rejected' ||
          (data.requiresEmailVerification && !user.emailVerified);
        if (blocked) { setTarget('/(auth)/login'); return; }

        if (data.role === 'admin') { setTarget('/(admin)/overview'); return; }
        if (data.role === 'coach') { setTarget('/(coach)/home');     return; }
        if (data.role === 'member') {
          if (!data.programSetupDone) {
            setName(data.name || '');
            setTarget('/(auth)/program-builder');
          } else {
            setTarget('/(member)/home');
          }
          return;
        }
        setTarget('/(auth)/login');
      } catch (e) {
        console.warn('Session restore failed:', e?.message);
        setTarget('/(auth)/login');
      }
    });
    return () => unsub();
  }, []);

  // Splash while auth resolves — uses the loaded palette so there's no
  // dark flash when the app is in light mode.
  if (!target) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color={C.red} />
      </View>
    );
  }

  if (target === '/(auth)/program-builder') {
    return <Redirect href={{ pathname: '/(auth)/program-builder', params: { name } }} />;
  }
  return <Redirect href={target} />;
}
