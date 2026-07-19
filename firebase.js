import { initializeApp, deleteApp } from "firebase/app";
import {
  initializeAuth, getReactNativePersistence, getAuth,
  createUserWithEmailAndPassword, signOut as fbSignOut, sendEmailVerification,
} from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import AsyncStorage from "@react-native-async-storage/async-storage";

const firebaseConfig = {
  apiKey: "AIzaSyAPok5DAhoG4iOT-jiRsAseAx-ZCwj8YC8",
  authDomain: "hittrack-eb904.firebaseapp.com",
  projectId: "hittrack-eb904",
  storageBucket: "hittrack-eb904.firebasestorage.app",
  messagingSenderId: "957114584443",
  appId: "1:957114584443:web:0593f7b6f3828c2ff481de"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Auth service — persisted to AsyncStorage so the login session survives
// app restarts and reloads, instead of resetting to memory-only each time.
// This also closes the brief "not authenticated yet" window right after
// a reload that was causing occasional "missing or insufficient
// permissions" errors on the very first Firestore request.
export const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(AsyncStorage),
});

// Firestore service
export const db = getFirestore(app);

// ════════════════════════════════════════════════════════════════
//  Create an Auth account WITHOUT touching the current session.
//
//  createUserWithEmailAndPassword() signs the new user in on whatever
//  app instance it's called on — so calling it from the admin screens
//  would kick the admin out of their own session. We instead spin up a
//  SECONDARY Firebase app with its own (memory-only) auth state, create
//  the account there, send the verification email, then tear the app
//  down. The admin's persisted session on the primary app is untouched.
//
//  Mirrors src/firebase.js on web. Used by: admin "Add Coach".
//  Returns the new user's uid.
// ════════════════════════════════════════════════════════════════
export async function createAuthUserDetached(email, password) {
  const secondary = initializeApp(firebaseConfig, `secondary-${Date.now()}`);
  try {
    const secondaryAuth = getAuth(secondary);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    try { await sendEmailVerification(cred.user); } catch (_) {}
    const uid = cred.user.uid;
    try { await fbSignOut(secondaryAuth); } catch (_) {}
    return uid;
  } finally {
    try { await deleteApp(secondary); } catch (_) {}
  }
}