import { useState, useEffect } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Redirect } from 'expo-router';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth, db } from '../firebase';
import { C } from '../lib/theme';

const CACHE_KEY = 'hittrack_last_route';

// ════════════════════════════════════════════════════════════════
//  ENTRY ROUTE — restores the session instead of always showing login.
//
//  Firebase auth persists to AsyncStorage, so a signed-in user survives
//  a restart or a JS reload (which is what a theme change triggers).
//
//  SPEED: resolving the role needs a Firestore read, and blocking the
//  splash on that network round-trip made every launch take seconds. So
//  the last resolved route is cached locally and, when the signed-in uid
//  matches, we redirect IMMEDIATELY and re-validate in the background.
//  A role/status change lands on the next launch, which is fine — the
//  destination screens enforce their own permissions anyway.
// ════════════════════════════════════════════════════════════════
function resolveRoute(data) {
  const blocked =
    data.disabled === true ||
    data.status === 'inactive' ||
    data.role === 'coach_pending' ||
    data.role === 'coach_rejected';
  if (blocked) return { route: '/(auth)/login' };
  if (data.role === 'admin')  return { route: '/(admin)/overview' };
  if (data.role === 'coach')  return { route: '/(coach)/home' };
  if (data.role === 'member') {
    return data.programSetupDone
      ? { route: '/(member)/home' }
      : { route: '/(auth)/program-builder', name: data.name || '' };
  }
  return { route: '/(auth)/login' };
}

export default function Index() {
  const [target, setTarget] = useState(null);
  const [name, setName]     = useState('');

  useEffect(() => {
    let done = false;
    const go = (r) => { if (!done) { done = true; setName(r.name || ''); setTarget(r.route); } };

    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) { await AsyncStorage.removeItem(CACHE_KEY).catch(() => {}); go({ route: '/(auth)/login' }); return; }

      // Email verification is checked from the auth object itself — no
      // network needed — so the gate still applies on the fast path.
      // 1) Fast path: trust the cached decision for this same uid.
      try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        if (raw) {
          const c = JSON.parse(raw);
          if (c.uid === user.uid && !(c.requiresEmailVerification && !user.emailVerified)) go(c);
        }
      } catch (_) {}

      // 2) Always re-validate against Firestore; updates the cache for
      //    next launch, and still routes if the fast path didn't fire.
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (!snap.exists()) { go({ route: '/(auth)/login' }); return; }
        const data = snap.data();
        if (data.requiresEmailVerification && !user.emailVerified) {
          await AsyncStorage.removeItem(CACHE_KEY).catch(() => {});
          go({ route: '/(auth)/login' });
          return;
        }
        const r = resolveRoute(data);
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify({
          ...r, uid: user.uid, requiresEmailVerification: !!data.requiresEmailVerification,
        })).catch(() => {});
        go(r);
      } catch (e) {
        console.warn('Session restore failed:', e?.message);
        go({ route: '/(auth)/login' });
      }
    });
    return () => unsub();
  }, []);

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
