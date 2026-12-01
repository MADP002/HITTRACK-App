import React, { useState, useMemo, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
  StyleSheet, SafeAreaView, KeyboardAvoidingView,
  Platform, ScrollView, ActivityIndicator, Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, sendEmailVerification } from 'firebase/auth';
import { doc, setDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../firebase';

import { C, registerThemedStyles } from '../../lib/theme';

const MONTHS = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
];

// ── Password strength ─────────────────────────────────────────────────────
function getStrength(pw) {
  if (!pw) return null;
  // Score based on the 4 required criteria + bonus for extra length.
  // Password only reaches 'Strong' once all 4 requirements are satisfied.
  const hasLength  = pw.length >= 8;
  const hasUpper   = /[A-Z]/.test(pw);
  const hasDigit   = /[0-9]/.test(pw);
  const hasSpecial = /[^A-Za-z0-9]/.test(pw);
  const bonusLen   = pw.length >= 12;
  const score = [hasLength, hasUpper, hasDigit, hasSpecial, bonusLen].filter(Boolean).length;
  if (score <= 1) return { label: 'Weak',   color: C.red,    pct: 20  };
  if (score === 2) return { label: 'Fair',   color: C.orange, pct: 45  };
  if (score === 3) return { label: 'Good',   color: C.gold,   pct: 70  };
  if (score === 4) return { label: 'Strong', color: C.green,  pct: 90  };
  return                  { label: 'Strong', color: C.green,  pct: 100 };
}

// Seconds the member must wait between verification emails. Firebase throttles
// rapid resends (auth/too-many-requests), so we pace the button instead.
const RESEND_COOLDOWN_S = 60;

function resendErrorMessage(e) {
  const msgs = {
    'auth/too-many-requests': 'Too many requests — a verification email was already sent. Check your inbox and spam folder, then wait a few minutes before resending.',
    'auth/network-request-failed': 'No internet connection. Please check your network.',
  };
  return msgs[e.code] || `Could not resend (${e.code || e.message || 'unknown error'}). Check your inbox first — the original link may still work.`;
}

// ── Age from DOB ──────────────────────────────────────────────────────────
function calcAge(day, month, year) {
  if (!day || !month || !year || year.length < 4) return null;
  const d   = parseInt(day, 10);
  const m   = parseInt(month, 10);
  const y   = parseInt(year, 10);
  if (isNaN(d) || isNaN(m) || isNaN(y)) return null;
  const dob   = new Date(y, m - 1, d);
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const monthDiff = today.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) age--;
  return age;
}

export default function SignUpScreen() {
  const router = useRouter();

  // Public signup is MEMBERS ONLY. Coach accounts are created by an admin from
  // the admin dashboard so not just anyone can become a coach.
  const [form, setForm] = useState({
    firstName: '', lastName: '', email: '',
    phone: '', password: '', confirmPassword: '',
    dobDay: '', dobMonth: '', dobYear: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm,  setShowConfirm]  = useState(false);
  const [loading,      setLoading]      = useState(false);
  const [errors,       setErrors]       = useState({});

  // ── "Check your email" screen ──
  // After signup we stay here instead of an alert that jumps to Login, so a
  // member whose link never arrived can resend it right away — before, the
  // resend button only appeared after a failed unverified login. Mirrors web.
  const [verifyEmail, setVerifyEmail] = useState('');    // set once the account exists
  const [verifySent,  setVerifySent]  = useState(false); // did the signup-time email go out?
  const [resending,   setResending]   = useState(false);
  const [resendMsg,   setResendMsg]   = useState(null);  // { ok, text }
  const [cooldown,    setCooldown]    = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const updateField = (field, value) => {
    setForm(prev => ({ ...prev, [field]: value }));
    setErrors(prev => ({ ...prev, [field]: null, general: null }));
  };

  const strength = useMemo(() => getStrength(form.password), [form.password]);
  const age      = useMemo(() => calcAge(form.dobDay, form.dobMonth, form.dobYear), [form.dobDay, form.dobMonth, form.dobYear]);
  const isUnder18 = age !== null && age < 18;

  // ── Validation ─────────────────────────────────────────────────────────
  const validate = () => {
    const e = {};
    if (!form.firstName.trim()) e.firstName = 'First name is required.';
    if (!form.lastName.trim())  e.lastName  = 'Last name is required.';
    if (!form.email.trim())     e.email     = 'Email is required.';
    else if (!/\S+@\S+\.\S+/.test(form.email)) e.email = 'Enter a valid email.';
    if (!form.phone.trim()) e.phone = 'Phone number is required.';
    else {
      const digits = form.phone.replace(/\D/g, '');
      if (digits.length !== 11) e.phone = 'Phone number must be exactly 11 digits.';
    }
    // DOB
    if (!form.dobDay || !form.dobMonth || !form.dobYear)
      e.dob = 'Please enter your complete date of birth.';
    else {
      const d = parseInt(form.dobDay, 10);
      const m = parseInt(form.dobMonth, 10);
      const y = parseInt(form.dobYear, 10);
      if (d < 1 || d > 31)           e.dob = 'Day must be between 1 and 31.';
      else if (m < 1 || m > 12)      e.dob = 'Month must be between 1 and 12.';
      else if (y < 1900 || y > new Date().getFullYear()) e.dob = 'Enter a valid year.';
    }
    if (!form.password) {
      e.password = 'Password is required.';
    } else {
      // Enforce all four password requirements — only applied to new accounts
      // going forward; existing accounts are unaffected (Firebase never re-checks
      // the old password, this validation only runs at the signup form level).
      if (form.password.length < 8)
        e.password = 'Password must be at least 8 characters.';
      else if (!/[A-Z]/.test(form.password))
        e.password = 'Password must include at least 1 uppercase letter.';
      else if (!/[0-9]/.test(form.password))
        e.password = 'Password must include at least 1 number.';
      else if (!/[^A-Za-z0-9]/.test(form.password))
        e.password = 'Password must include at least 1 special character (e.g. !@#$).';
    }
    if (!form.confirmPassword) e.confirmPassword = 'Please confirm your password.';
    else if (form.password !== form.confirmPassword) e.confirmPassword = 'Passwords do not match.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  // ── Submit ──────────────────────────────────────────────────────────────
  const handleSignUp = async () => {
    if (!validate()) return;
    setLoading(true);
    try {
      const cred    = await createUserWithEmailAndPassword(auth, form.email.trim(), form.password);
      const uid     = cred.user.uid;
      const fullName = `${form.firstName.trim()} ${form.lastName.trim()}`;
      const dobStr  = `${form.dobYear}-${form.dobMonth.padStart(2,'0')}-${form.dobDay.padStart(2,'0')}`;

      // Email verification — send the link right after account creation.
      let sent = false;
      try { await sendEmailVerification(cred.user); sent = true; } catch (_) {}

      {
        // Member — seed the 7-day trial + one-trial-per-email stamp, mirroring
        // web Signup.jsx so members created on mobile get a real membership and
        // the trial-per-email rule holds across both apps.
        const normalizedEmail = form.email.trim().toLowerCase();

        // Trial abuse protection: each email gets ONE free trial, tracked in
        // /trialUsage/{email} (immutable, survives account deletion).
        const trialDocRef = doc(db, 'trialUsage', normalizedEmail);
        let trialAlreadyClaimed = false;
        try {
          const trialDoc = await getDoc(trialDocRef);
          trialAlreadyClaimed = trialDoc.exists();
        } catch (e) {
          // If we can't read, fail closed — no trial (safer).
          console.warn('Trial-usage check failed:', e.message);
          trialAlreadyClaimed = true;
        }

        const TRIAL_DAYS = 7;
        const trialEnd = new Date(Date.now() + TRIAL_DAYS * 86400000);

        if (!trialAlreadyClaimed) {
          try {
            await setDoc(trialDocRef, {
              email: normalizedEmail,
              claimedAt: serverTimestamp(),
              claimedByName: fullName,
            });
          } catch (e) { console.warn('Could not stamp trial usage:', e.message); }
        }

        await setDoc(doc(db, 'users', uid), {
          uid, name: fullName, email: normalizedEmail,
          role: 'member', status: 'active', programSetupDone: false,
          dob: dobStr,
          requiresEmailVerification: true,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          age: age ?? null,
          bmi: null, bmiLabel: null, currentLevel: null,
          daysPerWeek: null, experience: null, goal: null,
          height: null, injuries: [], nickname: null,
          programGeneratedAt: null, stance: null, weight: null,
          weeklyProgram: null, weeklyPct: 0, streak: 0, totalWorkouts: 0,
          membership: trialAlreadyClaimed ? {
            // No trial — must pay before access (bookings/leaderboard/stats locked).
            trialStartedAt: null, trialEndsAt: null, trialUsed: true,
            startedAt: null, expiresAt: null, pausedAt: null,
            totalPauseDays: 0, lastRenewedAt: null, lastRenewedBy: null,
            lastRenewedByName: null, previouslyClaimedTrial: true,
          } : {
            trialStartedAt: serverTimestamp(), trialEndsAt: trialEnd, trialUsed: true,
            startedAt: null, expiresAt: trialEnd, pausedAt: null,
            totalPauseDays: 0, lastRenewedAt: null, lastRenewedBy: null,
            lastRenewedByName: null,
          },
        });
        // Require email verification before first login (which then routes to
        // the program builder). Sign out so they must verify + log in.
        await signOut(auth);
        setVerifySent(sent);
        setCooldown(sent ? RESEND_COOLDOWN_S : 0);  // if the first send failed, allow an immediate retry
        setVerifyEmail(normalizedEmail);
      }
    } catch (error) {
      let msg = 'Sign up failed. Please try again.';
      if (error.code === 'auth/email-already-in-use') msg = 'This email is already registered. Try logging in instead.';
      else if (error.code === 'auth/weak-password')   msg = 'Password is too weak. Use at least 8 characters.';
      else if (error.code === 'auth/invalid-email')   msg = 'Invalid email address.';
      else if (error.code === 'auth/network-request-failed') msg = 'No internet connection.';
      setErrors({ general: msg });
    } finally {
      setLoading(false);
    }
  };

  // Resend the verification link. The member is signed out (login is gated on
  // verification), so — like login.jsx — sign in briefly with the password they
  // just typed, send, and sign straight back out.
  const handleResend = async () => {
    if (resending || cooldown > 0) return;
    setResending(true);
    setResendMsg(null);
    try {
      const cred = await signInWithEmailAndPassword(auth, verifyEmail, form.password);
      await sendEmailVerification(cred.user);
      await signOut(auth);
      setVerifySent(true);
      setCooldown(RESEND_COOLDOWN_S);
      setResendMsg({ ok: true, text: `A new verification link was sent to ${verifyEmail}.` });
    } catch (e) {
      console.error('[resendVerification] failed:', e);
      signOut(auth).catch(() => {});
      setResendMsg({ ok: false, text: resendErrorMessage(e) });
    } finally {
      setResending(false);
    }
  };

  // Gmail app if installed, otherwise Gmail in the browser.
  const openGmail = () => {
    Linking.openURL('googlegmail://').catch(() => Linking.openURL('https://mail.google.com/').catch(() => {}));
  };

  if (verifyEmail) {
    const isGmail   = /@(gmail|googlemail)\.com$/i.test(verifyEmail);
    const canResend = !resending && cooldown <= 0;
    return (
      <SafeAreaView style={s.safe}>
        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <View style={[s.card, { marginTop: 24 }]}>
            <View style={s.vHead}>
              <View style={s.vIconWrap}>
                <Ionicons name="mail-unread-outline" size={34} color={C.red} />
              </View>
              <Text style={s.vEyebrow}>ACCOUNT CREATED · ONE LAST STEP</Text>
              <Text style={s.vTitle}>Verify your email</Text>
              <Text style={s.vSub}>
                {verifySent ? 'We sent a verification link to' : 'Your account is ready, but the verification email could not be sent to'}
              </Text>
              <Text style={s.vEmail}>{verifyEmail}</Text>
            </View>

            {!verifySent && !resendMsg && (
              <View style={s.waiverNotice}>
                <Ionicons name="warning-outline" size={14} color={C.gold} />
                <Text style={s.waiverNoticeText}>
                  Tap <Text style={{ fontWeight: '800' }}>Resend verification email</Text> below to get your link.
                </Text>
              </View>
            )}

            <View style={s.vSteps}>
              {['Open your email inbox', 'Tap the verification link in the email', 'Come back here and log in'].map((t, i) => (
                <View key={t} style={s.vStepRow}>
                  <View style={s.vStepNum}><Text style={s.vStepNumText}>{i + 1}</Text></View>
                  <Text style={s.vStepText}>{t}</Text>
                </View>
              ))}
            </View>

            {isGmail && (
              <TouchableOpacity style={s.vGmailBtn} onPress={openGmail} activeOpacity={0.85}>
                <Ionicons name="open-outline" size={16} color={C.white} />
                <Text style={s.vGmailText}>Open Gmail</Text>
              </TouchableOpacity>
            )}

            <View style={s.vTips}>
              <Text style={s.vTipsTitle}>DIDN'T GET IT?</Text>
              {[
                'Check your Spam and Promotions folders',
                'Search your inbox for “verify”',
                'Give it a minute or two to arrive',
                'Wrong email address? Ask the front desk to fix it',
              ].map(t => <Text key={t} style={s.vTip}>• {t}</Text>)}
            </View>

            {resendMsg && (
              <View style={[s.errorBox, resendMsg.ok && { backgroundColor: C.green + '14', borderColor: C.green }]}>
                <Ionicons name={resendMsg.ok ? 'checkmark-circle-outline' : 'alert-circle-outline'} size={16} color={resendMsg.ok ? C.green : C.red} />
                <Text style={[s.errorBoxText, resendMsg.ok && { color: C.green }]}>{resendMsg.text}</Text>
              </View>
            )}

            <TouchableOpacity style={[s.vResendBtn, !canResend && { opacity: 0.55 }]} onPress={handleResend} disabled={!canResend} activeOpacity={0.85}>
              {resending
                ? <ActivityIndicator color={C.blue} />
                : <>
                    <Ionicons name="mail-outline" size={16} color={C.blue} />
                    <Text style={s.vResendText}>
                      {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Resend verification email'}
                    </Text>
                  </>
              }
            </TouchableOpacity>

            <TouchableOpacity style={s.submitBtn} onPress={() => router.replace('/(auth)/login')} activeOpacity={0.85}>
              <Text style={s.submitBtnText}>I'VE VERIFIED — LOG IN</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          {/* ── HEADER ── */}
          <View style={s.header}>
            <TouchableOpacity style={s.backBtn} onPress={() => router.back()}>
              <Ionicons name="arrow-back" size={22} color={C.white} />
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={s.appName}>🥊 WILDBOUT:HITTRACK</Text>
              <Text style={s.pageTitle}>Create Account</Text>
              <Text style={s.pageSub}>Member registration</Text>
            </View>
          </View>

          <View style={s.card}>
            {errors.general && (
              <View style={s.errorBox}>
                <Ionicons name="alert-circle-outline" size={16} color={C.red} />
                <Text style={s.errorBoxText}>{errors.general}</Text>
              </View>
            )}

            {/* Coaching staff are onboarded by an admin, not through public signup. */}
            <View style={s.coachNotice}>
              <Ionicons name="information-circle-outline" size={16} color={C.blue} />
              <Text style={s.coachNoticeText}>
                Applying as a <Text style={{ fontWeight: '800', color: C.blue }}>coach</Text>? Coach accounts are created by the gym admin — please speak with the front desk.
              </Text>
            </View>

            {/* ── NAME ROW ── */}
            <View style={s.nameRow}>
              <View style={[s.fieldGroup, { flex: 1, marginRight: 10 }]}>
                <Text style={s.label}>First Name</Text>
                <View style={[s.inputRow, errors.firstName && s.inputError]}>
                  <TextInput style={s.input} placeholder="Juan" placeholderTextColor={C.gray}
                    value={form.firstName} onChangeText={t => updateField('firstName', t)} autoCapitalize="words" />
                </View>
                {errors.firstName && <Text style={s.errorText}>{errors.firstName}</Text>}
              </View>
              <View style={[s.fieldGroup, { flex: 1 }]}>
                <Text style={s.label}>Last Name</Text>
                <View style={[s.inputRow, errors.lastName && s.inputError]}>
                  <TextInput style={s.input} placeholder="Dela Cruz" placeholderTextColor={C.gray}
                    value={form.lastName} onChangeText={t => updateField('lastName', t)} autoCapitalize="words" />
                </View>
                {errors.lastName && <Text style={s.errorText}>{errors.lastName}</Text>}
              </View>
            </View>

            {/* ── EMAIL ── */}
            <View style={s.fieldGroup}>
              <Text style={s.label}>Email</Text>
              <View style={[s.inputRow, errors.email && s.inputError]}>
                <Ionicons name="mail-outline" size={18} color={C.gray} style={s.icon} />
                <TextInput style={s.input} placeholder="juandelacruz@email.com" placeholderTextColor={C.gray}
                  value={form.email} onChangeText={t => updateField('email', t)}
                  keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              </View>
              {errors.email && <Text style={s.errorText}>{errors.email}</Text>}
            </View>

            {/* ── PHONE — max 11 digits ── */}
            <View style={s.fieldGroup}>
              <Text style={s.label}>Phone Number</Text>
              <View style={[s.inputRow, errors.phone && s.inputError]}>
                <Ionicons name="call-outline" size={18} color={C.gray} style={s.icon} />
                <TextInput style={s.input} placeholder="09XXXXXXXXX" placeholderTextColor={C.gray}
                  value={form.phone}
                  onChangeText={t => {
                    const digits = t.replace(/\D/g, '').slice(0, 11);
                    updateField('phone', digits);
                  }}
                  keyboardType="phone-pad" maxLength={11} />
              </View>
              {errors.phone
                ? <Text style={s.errorText}>{errors.phone}</Text>
                : <Text style={s.hintTextSmall}>{form.phone.replace(/\D/g,'').length}/11 digits</Text>
              }
            </View>

            {/* ── DATE OF BIRTH ── */}
            <View style={s.fieldGroup}>
              <Text style={s.label}>Date of Birth</Text>
              <View style={[s.dobRow, errors.dob && { opacity: 1 }]}>
                {/* Day */}
                <View style={[s.dobField, errors.dob && s.inputError]}>
                  <TextInput style={s.dobInput} placeholder="DD" placeholderTextColor={C.gray}
                    value={form.dobDay}
                    onChangeText={t => updateField('dobDay', t.replace(/\D/g,'').slice(0,2))}
                    keyboardType="number-pad" maxLength={2} textAlign="center" />
                </View>
                <Text style={s.dobSep}>/</Text>
                {/* Month */}
                <View style={[s.dobField, errors.dob && s.inputError]}>
                  <TextInput style={s.dobInput} placeholder="MM" placeholderTextColor={C.gray}
                    value={form.dobMonth}
                    onChangeText={t => updateField('dobMonth', t.replace(/\D/g,'').slice(0,2))}
                    keyboardType="number-pad" maxLength={2} textAlign="center" />
                </View>
                <Text style={s.dobSep}>/</Text>
                {/* Year */}
                <View style={[s.dobFieldWide, errors.dob && s.inputError]}>
                  <TextInput style={s.dobInput} placeholder="YYYY" placeholderTextColor={C.gray}
                    value={form.dobYear}
                    onChangeText={t => updateField('dobYear', t.replace(/\D/g,'').slice(0,4))}
                    keyboardType="number-pad" maxLength={4} textAlign="center" />
                </View>
              </View>
              {errors.dob
                ? <Text style={s.errorText}>{errors.dob}</Text>
                : form.dobYear.length === 4 && age !== null && (
                    <Text style={s.hintTextSmall}>
                      {age >= 0 ? `Age: ${age} years old` : 'Invalid date'}
                    </Text>
                  )
              }
              {/* Waiver notice — members only, under 18 only */}
              {isUnder18 && (
                <View style={s.waiverNotice}>
                  <Ionicons name="warning-outline" size={14} color={C.gold} />
                  <Text style={s.waiverNoticeText}>
                    Minors are required to sign a <Text style={{ fontWeight: '800' }}>waiver at the gym</Text> before their first training session.
                  </Text>
                </View>
              )}
            </View>

            {/* ── PASSWORD ── */}
            <View style={s.fieldGroup}>
              <Text style={s.label}>Password</Text>
              <View style={[s.inputRow, errors.password && s.inputError]}>
                <Ionicons name="lock-closed-outline" size={18} color={C.gray} style={s.icon} />
                <TextInput style={s.input} placeholder="Min 8 chars, A-Z, 0-9, symbol" placeholderTextColor={C.gray}
                  value={form.password} onChangeText={t => updateField('password', t)}
                  secureTextEntry={!showPassword} autoCapitalize="none" />
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={s.eyeBtn}>
                  <Ionicons name={showPassword ? 'eye-outline' : 'eye-off-outline'} size={18} color={C.gray} />
                </TouchableOpacity>
              </View>
              {errors.password && <Text style={s.errorText}>{errors.password}</Text>}

              {/* Password strength indicator */}
              {form.password.length > 0 && strength && (
                <View style={s.strengthWrap}>
                  <View style={s.strengthBarBg}>
                    <View style={[s.strengthBarFill, { width: `${strength.pct}%`, backgroundColor: strength.color }]} />
                  </View>
                  <Text style={[s.strengthLabel, { color: strength.color }]}>{strength.label}</Text>
                </View>
              )}
              {/* Requirements checklist — shown as user types */}
              {form.password.length > 0 && (
                <View style={s.reqList}>
                  {[
                    { label: 'At least 8 characters',      met: form.password.length >= 8 },
                    { label: 'At least 1 uppercase letter', met: /[A-Z]/.test(form.password) },
                    { label: 'At least 1 number',          met: /[0-9]/.test(form.password) },
                    { label: 'At least 1 special character (e.g. !@#$)', met: /[^A-Za-z0-9]/.test(form.password) },
                  ].map(r => (
                    <View key={r.label} style={s.reqRow}>
                      <Ionicons
                        name={r.met ? 'checkmark-circle' : 'ellipse-outline'}
                        size={13}
                        color={r.met ? C.green : C.gray}
                      />
                      <Text style={[s.reqText, r.met && { color: C.green }]}>{r.label}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {/* ── CONFIRM PASSWORD ── */}
            <View style={s.fieldGroup}>
              <Text style={s.label}>Confirm Password</Text>
              <View style={[s.inputRow, errors.confirmPassword && s.inputError]}>
                <Ionicons name="shield-checkmark-outline" size={18} color={C.gray} style={s.icon} />
                <TextInput style={s.input} placeholder="Re-enter your password" placeholderTextColor={C.gray}
                  value={form.confirmPassword} onChangeText={t => updateField('confirmPassword', t)}
                  secureTextEntry={!showConfirm} autoCapitalize="none" />
                <TouchableOpacity onPress={() => setShowConfirm(!showConfirm)} style={s.eyeBtn}>
                  <Ionicons name={showConfirm ? 'eye-outline' : 'eye-off-outline'} size={18} color={C.gray} />
                </TouchableOpacity>
              </View>
              {errors.confirmPassword && <Text style={s.errorText}>{errors.confirmPassword}</Text>}
              {/* Match indicator */}
              {form.confirmPassword.length > 0 && !errors.confirmPassword && (
                <Text style={{ color: form.password === form.confirmPassword ? C.green : C.red, fontSize: 12, marginTop: 5 }}>
                  {form.password === form.confirmPassword ? '✓ Passwords match' : '✗ Passwords do not match'}
                </Text>
              )}
            </View>

            {/* ── SUBMIT ── */}
            <TouchableOpacity
              style={[s.submitBtn, loading && { opacity: 0.7 }]}
              onPress={handleSignUp}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading
                ? <ActivityIndicator color={C.white} />
                : <Text style={s.submitBtnText}>
                    CREATE ACCOUNT
                  </Text>
              }
            </TouchableOpacity>
          </View>

          <View style={s.loginRow}>
            <Text style={s.loginText}>Already have an account? </Text>
            <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
              <Text style={s.loginLink}>Log In</Text>
            </TouchableOpacity>
          </View>

        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const mk__s = () => StyleSheet.create({
  safe:   { flex: 1, backgroundColor: C.bg },
  scroll: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 20, paddingBottom: 40 },

  header:  { flexDirection: 'row', alignItems: 'center', marginBottom: 28 },
  backBtn: { width: 42, height: 42, borderRadius: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, justifyContent: 'center', alignItems: 'center', marginRight: 14 },
  appName: { fontSize: 14, fontWeight: '800', color: C.red, letterSpacing: 3, marginBottom: 2 },
  pageTitle: { fontSize: 22, fontWeight: '900', color: C.white },
  pageSub:   { fontSize: 13, color: C.gray, marginTop: 1 },

  card: { backgroundColor: C.card, borderRadius: 20, padding: 24, borderWidth: 1, borderColor: C.border },

  errorBox:     { flexDirection: 'row', alignItems: 'center', backgroundColor: C.errorBg, borderRadius: 10, borderWidth: 1, borderColor: C.red, padding: 12, marginBottom: 16, gap: 8 },
  errorBoxText: { color: C.red, fontSize: 13, flex: 1 },
  errorText:    { color: C.red, fontSize: 12, marginTop: 5, marginLeft: 2 },
  hintTextSmall:{ color: C.gray, fontSize: 11, marginTop: 5, marginLeft: 2 },

  // Account type toggle
  accountTypeRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  accountTypeBtn: { flex: 1, height: 46, borderRadius: 12, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.inputBg, justifyContent: 'center', alignItems: 'center' },
  accountTypeBtnActive: { borderColor: C.red + '88', backgroundColor: C.red + '18' },
  accountTypeBtnText:   { fontSize: 14, fontWeight: '700', color: C.gray },
  accountTypeBtnTextActive: { color: C.red },

  // Coach notice
  coachNotice: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: C.blue + '11', borderRadius: 12, borderWidth: 1, borderColor: C.blue + '33', padding: 12, marginBottom: 16 },
  coachNoticeText: { flex: 1, fontSize: 12, color: C.blue, lineHeight: 18 },

  // Coach credentials
  credHeader:     { marginBottom: 12, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 14 },
  credHeaderText: { fontSize: 14, fontWeight: '800', color: C.blue },
  inputRowMulti:  { backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, paddingVertical: 10, minHeight: 72 },
  inputMulti:     { textAlignVertical: 'top', minHeight: 48, fontSize: 14 },

  nameRow:    { flexDirection: 'row' },
  fieldGroup: { marginBottom: 16 },
  label:      { fontSize: 13, fontWeight: '600', color: C.lightGray, marginBottom: 8, letterSpacing: 0.5 },
  inputRow:   { flexDirection: 'row', alignItems: 'center', backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, height: 52 },
  inputError: { borderColor: C.red },
  icon:       { marginRight: 10 },
  input:      { flex: 1, color: C.white, fontSize: 15 },
  eyeBtn:     { padding: 4 },

  // DOB
  dobRow:      { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dobField:    { flex: 1, backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, height: 52, justifyContent: 'center' },
  dobFieldWide:{ flex: 1.6, backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, height: 52, justifyContent: 'center' },
  dobInput:    { color: C.white, fontSize: 16, fontWeight: '700' },
  dobSep:      { fontSize: 20, color: C.gray, fontWeight: '300' },

  // Waiver notice
  waiverNotice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: C.gold + '11', borderRadius: 10, borderWidth: 1, borderColor: C.gold + '44', padding: 10, marginTop: 10 },
  waiverNoticeText: { flex: 1, fontSize: 12, color: C.gold, lineHeight: 18 },

  // Password strength
  strengthWrap:   { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  strengthBarBg:  { flex: 1, height: 6, backgroundColor: C.border, borderRadius: 50, overflow: 'hidden' },
  strengthBarFill:{ height: '100%', borderRadius: 50 },
  strengthLabel:  { fontSize: 12, fontWeight: '800', minWidth: 46 },
  // Password requirements checklist
  reqList: { marginTop: 10, gap: 5 },
  reqRow:  { flexDirection: 'row', alignItems: 'center', gap: 6 },
  reqText: { fontSize: 12, color: C.gray },

  submitBtn:     { backgroundColor: C.red, borderRadius: 12, height: 54, justifyContent: 'center', alignItems: 'center', marginTop: 8, shadowColor: C.red, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.4, shadowRadius: 8, elevation: 6 },
  submitBtnText: { color: C.white, fontSize: 16, fontWeight: '800', letterSpacing: 2 },

  // "Check your email" screen
  vHead:        { alignItems: 'center', marginBottom: 20 },
  vIconWrap:    { width: 68, height: 68, borderRadius: 34, backgroundColor: C.red + '18', borderWidth: 1, borderColor: C.red + '44', justifyContent: 'center', alignItems: 'center', marginBottom: 14 },
  vEyebrow:     { fontSize: 11, fontWeight: '800', color: C.red, letterSpacing: 1.5, marginBottom: 6, textAlign: 'center' },
  vTitle:       { fontSize: 22, fontWeight: '900', color: C.white, marginBottom: 10 },
  vSub:         { fontSize: 13, color: C.gray, textAlign: 'center', lineHeight: 19 },
  vEmail:       { fontSize: 14, fontWeight: '800', color: C.white, marginTop: 3, textAlign: 'center' },
  vSteps:       { gap: 10, marginBottom: 18, marginTop: 4 },
  vStepRow:     { flexDirection: 'row', alignItems: 'center', gap: 12 },
  vStepNum:     { width: 26, height: 26, borderRadius: 13, backgroundColor: C.red + '18', borderWidth: 1, borderColor: C.red + '55', justifyContent: 'center', alignItems: 'center' },
  vStepNumText: { color: C.red, fontSize: 12, fontWeight: '800' },
  vStepText:    { flex: 1, color: C.lightGray, fontSize: 13 },
  vGmailBtn:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: C.inputBg, borderWidth: 1, borderColor: C.border, borderRadius: 12, height: 48, marginBottom: 16 },
  vGmailText:   { color: C.white, fontSize: 14, fontWeight: '700' },
  vTips:        { backgroundColor: C.inputBg, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, marginBottom: 16 },
  vTipsTitle:   { fontSize: 11, fontWeight: '800', color: C.gray, letterSpacing: 1, marginBottom: 6 },
  vTip:         { fontSize: 12, color: C.gray, lineHeight: 20 },
  vResendBtn:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: C.blue + '14', borderWidth: 1, borderColor: C.blue + '44', borderRadius: 12, height: 50 },
  vResendText:  { color: C.blue, fontSize: 14, fontWeight: '700' },

  loginRow:  { flexDirection: 'row', justifyContent: 'center', marginTop: 28 },
  loginText: { color: C.gray, fontSize: 14 },
  loginLink: { color: C.red, fontSize: 14, fontWeight: '700' },
});
let s = mk__s();
registerThemedStyles(() => { s = mk__s(); });