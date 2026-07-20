import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput,
  StyleSheet,  ActivityIndicator, Alert, Modal,
  RefreshControl, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { auth, db, createAuthUserDetached } from '../../firebase';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  collection, getDocs, doc, getDoc, updateDoc, deleteDoc,
  addDoc, setDoc, serverTimestamp, onSnapshot, query,
  where, writeBatch,
} from 'firebase/firestore';
import { logActivity } from '../../lib/activityLog';
import {
  computeMembershipState, daysRemaining, fmtExpiry, fmtRemaining,
  isExpiringSoon, getStatusColor, getStatusLabel, getStatusIcon, STATUS,
} from '../../lib/membership';

import { C, registerThemedStyles } from '../../lib/theme';
import { EXTEND_PLANS } from '../../lib/plans';
let LEVEL_COLORS = mk__LEVEL_COLORS();
function mk__LEVEL_COLORS() { return { Beginner: C.orange, Intermediate: C.gold, Advanced: C.green }; }
const LEVEL_ICONS  = { Beginner: '🥊', Intermediate: '⚡', Advanced: '🔥' };
const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

export default function AdminUsersScreen() {
  const router = useRouter();
  const [subTab,       setSubTab]       = useState('members');
  const [members,      setMembers]      = useState([]);
  const [coaches,      setCoaches]      = useState([]);
  const [pending,      setPending]      = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [refreshing,   setRefreshing]   = useState(false);
  const [searchQ,      setSearchQ]      = useState('');
  const [adminProfile, setAdminProfile] = useState({ name: 'Admin' });

  // Modals
  const [selectedMember, setSelectedMember] = useState(null);
  const [showLevel,      setShowLevel]      = useState(false);
  const [showMsg,        setShowMsg]        = useState(false);
  const [showDelete,     setShowDelete]     = useState(false);
  const [deleteTyped,    setDeleteTyped]    = useState('');
  const [deleting,       setDeleting]       = useState(false);
  const [msgText,        setMsgText]        = useState('');
  const [msgThread,      setMsgThread]      = useState([]);
  const [sendingMsg,     setSendingMsg]     = useState(false);
  const [msgTarget,      setMsgTarget]      = useState(null);  // member OR coach being messaged
  const msgScrollRef = useRef(null);

  // Membership / subscription management (cash-only gym)
  const [extendTarget,  setExtendTarget]  = useState(null);
  const [extendDays,    setExtendDays]    = useState('30');
  const [extendSaving,  setExtendSaving]  = useState(false);
  const [pauseSaving,   setPauseSaving]   = useState(false);
  const [remindedThisCycle, setRemindedThisCycle] = useState({});
  const [subFilter,     setSubFilter]     = useState('all'); // subscription status filter
  const [extendPlan,    setExtendPlan]    = useState('Monthly'); // named plan for the Extend modal

  // Admin-created coach accounts — coaches are NOT created via public signup
  const [showAddCoach,    setShowAddCoach]    = useState(false);
  const [coachSaving,     setCoachSaving]     = useState(false);
  const [coachFormErrors, setCoachFormErrors] = useState({});
  const [coachForm,       setCoachForm]       = useState({
    name: '', email: '', phone: '', password: '',
    experienceYears: '', specialization: '', certifications: '', bio: '',
  });

  // Load admin profile
  useEffect(() => {
    const user = auth.currentUser;
    if (!user) return;
    getDoc(doc(db, 'users', user.uid))
      .then(s => { if (s.exists()) setAdminProfile(s.data()); })
      .catch(console.error);
  }, []);

  const loadUsers = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, 'users'));
      const mems = [], coachs = [], pends = [];
      for (const d of snap.docs) {
        const data = d.data();
        if (data.role === 'member') {
          let stats = {};
          try { const ss = await getDoc(doc(db, 'stats', d.id)); if (ss.exists()) stats = ss.data(); } catch (_) {}
          // data (users doc) spread LAST so it wins on key collisions —
          // it's unconditionally updated every session by training-complete.jsx
          mems.push({ uid: d.id, ...stats, ...data });
        } else if (data.role === 'coach') {
          coachs.push({ uid: d.id, ...data });
        } else if (data.role === 'coach_pending') {
          pends.push({ uid: d.id, ...data });
        }
      }
      setMembers(mems);
      setCoaches(coachs);
      setPending(pends);
    } catch (e) { console.error(e); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  // Refetches every time this screen comes back into focus, not just on
  // first mount — so member stats and class data stay current.
  useFocusEffect(
    useCallback(() => {
      loadUsers();
    }, [loadUsers])
  );

  // Live messages for whoever is being messaged (member or coach)
  useEffect(() => {
    if (!msgTarget || !showMsg) return;
    const adminUid = auth.currentUser?.uid;
    if (!adminUid) return;
    const q = query(collection(db, 'messages'), where('participants', 'array-contains', adminUid));
    const unsub = onSnapshot(q, snap => {
      const all    = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const thread = all
        .filter(m => m.participants?.includes(msgTarget.uid))
        .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
      setMsgThread(thread);
    }, console.error);
    return () => unsub();
  }, [msgTarget, showMsg]);

  // Keep the latest message in view (so long threads/messages are readable)
  useEffect(() => {
    if (showMsg && msgThread.length) {
      const t = setTimeout(() => msgScrollRef.current?.scrollToEnd({ animated: true }), 120);
      return () => clearTimeout(t);
    }
  }, [showMsg, msgThread.length]);

  // ── MEMBER ACTIONS ────────────────────────────────────────────
  const toggleMemberStatus = async (member) => {
    const next = member.status === 'inactive' ? 'active' : 'inactive';
    const isDeactivating = next === 'inactive';
    Alert.alert(
      isDeactivating ? 'Deactivate Member?' : 'Activate Member?',
      isDeactivating
        ? `Block ${member.name} from logging in until reactivated.`
        : `Restore full access for ${member.name}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: isDeactivating ? 'Deactivate' : 'Activate',
          style: isDeactivating ? 'destructive' : 'default',
          onPress: async () => {
            try {
              await updateDoc(doc(db, 'users', member.uid), { status: next });
              logActivity({
                type: next === 'inactive' ? 'member_deactivated' : 'member_reactivated',
                actorId: auth.currentUser?.uid || '', actorName: adminProfile.name || 'Admin', actorRole: 'admin',
                payload: { memberId: member.uid, memberName: member.name || 'Member' },
              });
              setMembers(prev => prev.map(m => m.uid === member.uid ? { ...m, status: next } : m));
              if (selectedMember?.uid === member.uid) setSelectedMember(p => ({ ...p, status: next }));
            } catch (e) { Alert.alert('Error', e.message); }
          },
        },
      ]
    );
  };

  const changeLevel = async (member, newLevel) => {
    const oldLevel = member.experience || 'Beginner';
    if (oldLevel === newLevel) return;
    try {
      const me = auth.currentUser;
      await updateDoc(doc(db, 'users', member.uid), { experience: newLevel });
      try { await setDoc(doc(db, 'stats', member.uid), { experience: newLevel }, { merge: true }); } catch (_) {}
      await addDoc(collection(db, 'notifications'), {
        title: `🎚 Level Updated: ${newLevel}`,
        message: `Admin ${adminProfile.name || 'Admin'} ${LEVELS.indexOf(newLevel) > LEVELS.indexOf(oldLevel) ? 'promoted' : 'moved'} you to ${newLevel}.`,
        audience: 'member', targetUserId: member.uid,
        type: 'level_change', oldLevel, newLevel,
        from: adminProfile.name || 'Admin', createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, 'levelChanges'), {
        memberId: member.uid, memberName: member.name || 'Member',
        oldLevel, newLevel,
        changedBy: me?.uid || '', changedByName: adminProfile.name || 'Admin', changedByRole: 'admin',
        createdAt: serverTimestamp(),
      });
      logActivity({
        type: 'level_change', actorId: me?.uid || '', actorName: adminProfile.name || 'Admin', actorRole: 'admin',
        payload: { memberId: member.uid, memberName: member.name, oldLevel, newLevel, isPromote: LEVELS.indexOf(newLevel) > LEVELS.indexOf(oldLevel) },
      });
      setMembers(prev => prev.map(m => m.uid === member.uid ? { ...m, experience: newLevel } : m));
      setSelectedMember(p => ({ ...p, experience: newLevel }));
      setShowLevel(false);
    } catch (e) { Alert.alert('Error', e.message); }
  };

  const sendMessage = async () => {
    if (!msgText.trim() || !msgTarget || sendingMsg) return;
    setSendingMsg(true);
    const adminUid = auth.currentUser?.uid;
    try {
      await addDoc(collection(db, 'messages'), {
        participants: [adminUid, msgTarget.uid],
        from: adminUid, fromName: adminProfile.name || 'Admin', fromRole: 'admin',
        to: msgTarget.uid, toName: msgTarget.name || 'User', toRole: msgTarget.role || 'member',
        text: msgText.trim(), createdAt: serverTimestamp(),
      });
      setMsgText('');
    } catch (e) { Alert.alert('Error', 'Could not send message.'); }
    setSendingMsg(false);
  };

  const permanentlyDelete = async () => {
    if (!selectedMember) return;
    const uid    = selectedMember.uid;
    const me     = auth.currentUser;
    setDeleting(true);
    try {
      // Audit entry first
      await setDoc(doc(db, 'deletions', uid), {
        memberId: uid, memberName: selectedMember.name || 'Unknown',
        memberEmail: selectedMember.email || '', memberRole: 'member',
        deletedBy: me?.uid || '', deletedByName: adminProfile.name || 'Admin',
        deletedAt: serverTimestamp(), reason: 'Admin permanent deletion',
      });
      // Delete sub-collections
      const collections = [
        query(collection(db, 'bookings'),          where('userId', '==', uid)),
        query(collection(db, 'feedback'),           where('memberId', '==', uid)),
        query(collection(db, 'messages'),           where('participants', 'array-contains', uid)),
        query(collection(db, 'notifications'),      where('targetUserId', '==', uid)),
        query(collection(db, 'adaptiveDecisions'),  where('userId', '==', uid)),
        query(collection(db, 'levelChanges'),       where('memberId', '==', uid)),
      ];
      for (const q of collections) {
        const snap = await getDocs(q);
        if (snap.docs.length > 0) {
          const batch = writeBatch(db);
          snap.docs.forEach(d => batch.delete(d.ref));
          await batch.commit();
        }
      }
      try { await deleteDoc(doc(db, 'stats', uid)); }    catch (_) {}
      try { await deleteDoc(doc(db, 'workouts', uid)); } catch (_) {}
      await deleteDoc(doc(db, 'users', uid));
      logActivity({
        type: 'member_deleted', actorId: me?.uid || '', actorName: adminProfile.name || 'Admin', actorRole: 'admin',
        payload: { memberId: uid, memberName: selectedMember.name || 'Member' },
      });
      setMembers(prev => prev.filter(m => m.uid !== uid));
      setSelectedMember(null);
      setShowDelete(false);
      setDeleteTyped('');
      Alert.alert('Done', `${selectedMember.name} has been permanently deleted.`);
    } catch (e) { Alert.alert('Error', e.message); console.error(e); }
    finally { setDeleting(false); }
  };

  // ── MEMBERSHIP ACTIONS (cash-only Extend + Pause/Resume + Remind) ──
  const extendMembership = async () => {
    if (!extendTarget?.uid) return;
    const days = parseInt(extendDays, 10);
    if (isNaN(days) || days <= 0) { Alert.alert('Pick a duration', 'Enter a valid number of days.'); return; }
    setExtendSaving(true);
    try {
      const m = extendTarget.membership || {};
      const currentExp = m.expiresAt ? (m.expiresAt.toMillis ? m.expiresAt.toMillis() : new Date(m.expiresAt).getTime()) : null;
      const startBase  = (currentExp && currentExp > Date.now()) ? currentExp : Date.now();
      const newExpires = new Date(startBase + days * 86400000);
      await updateDoc(doc(db, 'users', extendTarget.uid), {
        'membership.startedAt':         m.startedAt || new Date(startBase),
        'membership.expiresAt':         newExpires,
        'membership.pausedAt':          null,
        'membership.lastRenewedAt':     serverTimestamp(),
        'membership.lastRenewedBy':     auth.currentUser?.uid || '',
        'membership.lastRenewedByName': adminProfile.name || 'Admin',
        'membership.planLabel':         extendPlan || 'Custom',
      });
      logActivity({
        type: 'membership_extended', actorId: auth.currentUser?.uid || '', actorName: adminProfile.name || 'Admin', actorRole: 'admin',
        payload: { memberId: extendTarget.uid, memberName: extendTarget.name, days, plan: extendPlan, newExpiry: newExpires.toISOString() },
      });
      setMembers(prev => prev.map(x => x.uid === extendTarget.uid
        ? { ...x, membership: { ...(x.membership || {}), startedAt: m.startedAt || new Date(startBase), expiresAt: newExpires, pausedAt: null, planLabel: extendPlan || 'Custom' } }
        : x));
      Alert.alert('Extended', `${extendTarget.name} — ${extendPlan} plan · ${days} day${days === 1 ? '' : 's'}.`);
      setExtendTarget(null); setExtendDays('30'); setExtendPlan('Monthly');
    } catch (e) { Alert.alert('Error', e.message); }
    setExtendSaving(false);
  };

  // Membership pause (freezes expiry + blocks booking). Resume pushes expiry
  // forward by the paused duration. Distinct from account Deactivate (login block).
  const toggleMembershipPause = async (member) => {
    if (pauseSaving) return;
    const m = member.membership || {};
    const isPaused = !!m.pausedAt;
    setPauseSaving(true);
    try {
      if (isPaused) {
        const pausedMs   = m.pausedAt.toMillis ? m.pausedAt.toMillis() : new Date(m.pausedAt).getTime();
        const pausedDays = Math.max(0, Math.floor((Date.now() - pausedMs) / 86400000));
        const curExp     = m.expiresAt ? (m.expiresAt.toMillis ? m.expiresAt.toMillis() : new Date(m.expiresAt).getTime()) : Date.now();
        const newExp     = new Date(curExp + pausedDays * 86400000);
        await updateDoc(doc(db, 'users', member.uid), {
          'membership.pausedAt': null, 'membership.expiresAt': newExp,
          'membership.totalPauseDays': (m.totalPauseDays || 0) + pausedDays,
        });
        setMembers(prev => prev.map(x => x.uid === member.uid ? { ...x, membership: { ...m, pausedAt: null, expiresAt: newExp, totalPauseDays: (m.totalPauseDays || 0) + pausedDays } } : x));
      } else {
        await updateDoc(doc(db, 'users', member.uid), { 'membership.pausedAt': serverTimestamp() });
        setMembers(prev => prev.map(x => x.uid === member.uid ? { ...x, membership: { ...m, pausedAt: new Date() } } : x));
      }
    } catch (e) { Alert.alert('Error', e.message); }
    setPauseSaving(false);
  };

  const sendMembershipReminder = async (member) => {
    if (remindedThisCycle[member.uid]) { Alert.alert('Already reminded', 'You already nudged this member this session.'); return; }
    try {
      const days = daysRemaining(member.membership);
      const dayLabel = days === null ? 'soon'
        : days < 0  ? `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`
        : days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`;
      await addDoc(collection(db, 'notifications'), {
        type: 'membership_reminder',
        title: days < 0 ? '🔒 Membership has expired' : '⚠ Membership renewal reminder',
        message: days < 0
          ? `Your membership expired ${dayLabel}. Speak with the gym admin to renew and unlock class bookings.`
          : `Your membership expires ${dayLabel}. Please coordinate with the gym admin to renew before access is locked.`,
        audience: 'member', targetUserId: member.uid,
        from: adminProfile.name || 'Admin', fromUid: auth.currentUser?.uid || '', createdAt: serverTimestamp(),
      });
      setRemindedThisCycle(prev => ({ ...prev, [member.uid]: true }));
      Alert.alert('Reminder sent', `Nudged ${member.name} to renew.`);
    } catch (e) { Alert.alert('Error', e.message); }
  };

  // ── COACH ACTIONS ─────────────────────────────────────────────
  // ════════════════════════════════════════════════════════
  //  ADMIN-CREATED COACH ACCOUNTS  (mirrors web AdminDashboard)
  //  Coaches are NOT created through public signup — the admin adds
  //  them here. The Auth account is created on a detached secondary
  //  app (see firebase.js) so the admin's own session is never signed
  //  out. The coach is created already-approved and must verify their
  //  email before they can log in.
  // ════════════════════════════════════════════════════════
  const validateCoachForm = () => {
    const f = coachForm, e = {};
    if (!f.name.trim())  e.name  = 'Full name is required.';
    if (!f.email.trim()) e.email = 'Email is required.';
    else if (!/\S+@\S+\.\S+/.test(f.email)) e.email = 'Enter a valid email address.';
    if (!f.password) e.password = 'Set a temporary password.';
    else if (f.password.length < 8) e.password = 'Must be at least 8 characters.';
    const yrs = parseInt(f.experienceYears, 10);
    if (!String(f.experienceYears).trim() || isNaN(yrs) || yrs < 0) e.experienceYears = 'Enter years of experience.';
    if (!f.specialization.trim()) e.specialization = 'Enter a specialization (e.g. Boxing).';
    if (!f.certifications.trim()) e.certifications = 'List at least one certification.';
    setCoachFormErrors(e);
    return Object.keys(e).length === 0;
  };

  const createCoach = async () => {
    if (!validateCoachForm()) return;
    setCoachSaving(true);
    const email = coachForm.email.trim().toLowerCase();
    try {
      // The profile write runs INSIDE the helper so a failure rolls the
      // auth account back instead of orphaning it.
      await createAuthUserDetached(email, coachForm.password, async (uid) => {
        await setDoc(doc(db, 'users', uid), {
          uid, name: coachForm.name.trim(), email,
          role: 'coach', approved: true, status: 'active', programSetupDone: true,
          // Coaches must verify their email before their first login, same
          // as members — only real addresses can be used. If they never get
          // the link, the admin can hit "Resend Setup Email" on the roster.
          requiresEmailVerification: true,
          experienceYears: parseInt(coachForm.experienceYears, 10) || 0,
          specialization:  coachForm.specialization.trim(),
          certifications:  coachForm.certifications.trim(),
          bio:             coachForm.bio.trim(),
          ...(coachForm.phone.trim() ? { phone: coachForm.phone.trim() } : {}),
          createdByAdmin: true,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
      });
      try {
        await logActivity({
          type: 'coach_added',
          // activity rules require actorId == request.auth.uid — without it
          // the write is rejected and the event never lands.
          actorId: auth.currentUser?.uid || '',
          actorName: adminProfile.name || 'Admin', actorRole: 'admin',
          payload: { coachName: coachForm.name.trim(), coachEmail: email, specialization: coachForm.specialization.trim() },
        });
      } catch (_) {}
      setShowAddCoach(false);
      setCoachForm({ name: '', email: '', phone: '', password: '', experienceYears: '', specialization: '', certifications: '', bio: '' });
      setCoachFormErrors({});
      loadUsers();
      Alert.alert('✅ Coach Created', `${coachForm.name.trim()} must open the emailed verification link before their first login. Share the temporary password with them too.`);
    } catch (err) {
      console.error('[addCoach] failed:', err);
      const map = {
        'auth/email-already-in-use': 'That email already has an account.',
        'auth/invalid-email': 'Please enter a valid email address.',
        'auth/weak-password': 'Password is too weak — use 8+ characters.',
        'auth/network-request-failed': 'Network error. Check your connection.',
      };
      // Rules rejection is the most likely non-auth failure — name it plainly.
      const isPerm = err.code === 'permission-denied' || /permission/i.test(err.message || '');
      setCoachFormErrors({
        general: map[err.code]
          || (isPerm
              ? 'Permission denied by Firestore rules. The latest rules need to be published — admins need create access on users/.'
              : `Could not create the coach account: ${err.code || err.message || 'unknown error'}`),
      });
    } finally { setCoachSaving(false); }
  };

  // ════════════════════════════════════════════════════════
  //  RESEND SETUP EMAIL — the admin's escape hatch when a coach
  //  can't get past the email-verification gate.
  //
  //  The client SDK can't call sendEmailVerification for ANOTHER user
  //  (it needs that user's own auth session). But a password-reset email
  //  can be sent to any address, and completing a Firebase password
  //  reset ALSO marks the address as verified. So this one action both
  //  lets the coach set their own password and clears the gate.
  // ════════════════════════════════════════════════════════
  const resendCoachSetup = (coach) => {
    if (!coach?.email) { Alert.alert('No email', 'That coach has no email on file.'); return; }
    Alert.alert(
      'Resend Setup Email?',
      `Send ${coach.name} a setup link at ${coach.email}? Opening it lets them set their own password AND verifies their email, which clears the login gate.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Send', onPress: async () => {
            try {
              await sendPasswordResetEmail(auth, coach.email);
              Alert.alert('📧 Sent', `Setup link sent to ${coach.email}.`);
            } catch (err) {
              const map = {
                'auth/user-not-found': 'No auth account found for that email.',
                'auth/invalid-email': 'That email address looks invalid.',
                'auth/too-many-requests': 'Too many requests — wait a few minutes and try again.',
                'auth/network-request-failed': 'No internet connection.',
              };
              Alert.alert('Could not send', map[err.code] || err.code || 'Please try again.');
            }
          } },
      ]
    );
  };

  const approveCoach = async (coach) => {
    Alert.alert('Approve Coach?', `Approve ${coach.name} as a coach?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Approve', onPress: async () => {
          try {
            await updateDoc(doc(db, 'users', coach.uid), { role: 'coach', approved: true, status: 'active' });
            loadUsers();
          } catch (e) { Alert.alert('Error', e.message); }
        },
      },
    ]);
  };

  const rejectCoach = async (coach) => {
    Alert.alert('Reject Coach?', `Reject ${coach.name}'s application?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Reject', style: 'destructive', onPress: async () => {
          try {
            await updateDoc(doc(db, 'users', coach.uid), { role: 'coach_rejected', approved: false });
            loadUsers();
          } catch (e) { Alert.alert('Error', e.message); }
        },
      },
    ]);
  };

  const toggleCoachStatus = async (coach) => {
    const next = coach.status === 'inactive' ? 'active' : 'inactive';
    Alert.alert(
      next === 'inactive' ? 'Deactivate Coach?' : 'Activate Coach?',
      next === 'inactive' ? `Block ${coach.name} from logging in?` : `Restore ${coach.name}'s coach access?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: next === 'inactive' ? 'Deactivate' : 'Activate',
          style: next === 'inactive' ? 'destructive' : 'default',
          onPress: async () => {
            try {
              await updateDoc(doc(db, 'users', coach.uid), { status: next });
              setCoaches(prev => prev.map(c => c.uid === coach.uid ? { ...c, status: next } : c));
            } catch (e) { Alert.alert('Error', e.message); }
          },
        },
      ]
    );
  };

  const filteredMembers = members.filter(m =>
    !searchQ || m.name?.toLowerCase().includes(searchQ.toLowerCase()) || m.email?.toLowerCase().includes(searchQ.toLowerCase())
  );

  const deleteMatch = deleteTyped.trim().toLowerCase() === (selectedMember?.name || '').trim().toLowerCase()
    && (selectedMember?.name || '').length > 0;

  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={s.safe}>
        <View style={s.center}><ActivityIndicator size="large" color={C.red} /></View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={s.safe}>
      {/* ── LEVEL CONTROL MODAL ── */}
      {/* ── ADD COACH (admin-only coach account creation) ── */}
      <Modal visible={showAddCoach} transparent animationType="slide" onRequestClose={() => !coachSaving && setShowAddCoach(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={s.modalOverlay}>
            <View style={[s.modalCard, { maxHeight: '88%' }]}>
              <View style={s.modalHeader}>
                <Text style={s.modalTitle}>🥊 Add Coach</Text>
                <TouchableOpacity onPress={() => !coachSaving && setShowAddCoach(false)}>
                  <Ionicons name="close" size={22} color={C.gray} />
                </TouchableOpacity>
              </View>
              <Text style={s.modalSub}>
                Coach accounts are created here by an admin — they can't be self-registered. The coach gets a
                verification email and must verify before their first login. Share the temporary password with them.
              </Text>

              <ScrollView style={{ marginTop: 14 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {coachFormErrors.general ? (
                  <View style={s.errorBox}>
                    <Ionicons name="alert-circle-outline" size={16} color={C.red} />
                    <Text style={s.errorBoxText}>{coachFormErrors.general}</Text>
                  </View>
                ) : null}

                {[
                  { k: 'name',            label: 'Full Name',                  ph: 'e.g. Juan Dela Cruz', cap: 'words' },
                  { k: 'email',           label: 'Email Address',              ph: 'coach@email.com',     kb: 'email-address' },
                  { k: 'phone',           label: 'Phone Number (optional)',    ph: '09XXXXXXXXX',         kb: 'phone-pad' },
                  { k: 'password',        label: 'Temporary Password',         ph: '8+ characters' },
                  { k: 'experienceYears', label: 'Years of Experience',        ph: 'e.g. 5',              kb: 'number-pad', numeric: true },
                  { k: 'specialization',  label: 'Specialization / Discipline',ph: 'e.g. Boxing, Muay Thai', cap: 'words' },
                ].map(f => (
                  <View key={f.k} style={s.fieldGroup}>
                    <Text style={s.fieldLabel}>{f.label}</Text>
                    <View style={[s.inputRow, coachFormErrors[f.k] && { borderColor: C.red }]}>
                      <TextInput
                        style={s.input}
                        placeholder={f.ph}
                        placeholderTextColor={C.gray}
                        value={coachForm[f.k]}
                        onChangeText={t => {
                          const v = f.numeric ? t.replace(/\D/g, '').slice(0, 2) : t;
                          setCoachForm(p => ({ ...p, [f.k]: v }));
                          setCoachFormErrors(er => ({ ...er, [f.k]: null, general: null }));
                        }}
                        keyboardType={f.kb || 'default'}
                        autoCapitalize={f.cap || 'none'}
                        autoCorrect={false}
                      />
                    </View>
                    {coachFormErrors[f.k] ? <Text style={s.fieldError}>{coachFormErrors[f.k]}</Text> : null}
                  </View>
                ))}

                {[
                  { k: 'certifications', label: 'Certifications / Credentials', ph: 'e.g. Certified Boxing Instructor (2020); first-aid certified' },
                  { k: 'bio',            label: 'Short Bio (optional)',         ph: 'Coaching style and background' },
                ].map(f => (
                  <View key={f.k} style={s.fieldGroup}>
                    <Text style={s.fieldLabel}>{f.label}</Text>
                    <View style={[s.inputRowMulti, coachFormErrors[f.k] && { borderColor: C.red }]}>
                      <TextInput
                        style={[s.input, { textAlignVertical: 'top', minHeight: 48 }]}
                        placeholder={f.ph}
                        placeholderTextColor={C.gray}
                        value={coachForm[f.k]}
                        onChangeText={t => {
                          setCoachForm(p => ({ ...p, [f.k]: t }));
                          setCoachFormErrors(er => ({ ...er, [f.k]: null, general: null }));
                        }}
                        multiline
                      />
                    </View>
                    {coachFormErrors[f.k] ? <Text style={s.fieldError}>{coachFormErrors[f.k]}</Text> : null}
                  </View>
                ))}

                <TouchableOpacity
                  style={[s.createCoachBtn, coachSaving && { opacity: 0.7 }]}
                  onPress={createCoach}
                  disabled={coachSaving}
                  activeOpacity={0.85}
                >
                  {coachSaving
                    ? <ActivityIndicator color="#fff" />
                    : <Text style={s.createCoachBtnText}>Create Coach Account</Text>}
                </TouchableOpacity>
                <View style={{ height: 20 }} />
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={showLevel} transparent animationType="slide" onRequestClose={() => setShowLevel(false)}>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>🎚 Level Control</Text>
              <TouchableOpacity onPress={() => setShowLevel(false)}>
                <Ionicons name="close" size={22} color={C.gray} />
              </TouchableOpacity>
            </View>
            {selectedMember && (
              <Text style={s.modalSub}>
                Move <Text style={{ color: C.white, fontWeight: '800' }}>{selectedMember.name}</Text> — currently <Text style={{ color: LEVEL_COLORS[selectedMember.experience] || C.gold }}>{selectedMember.experience || 'Beginner'}</Text>
              </Text>
            )}
            <View style={{ gap: 10, marginTop: 16 }}>
              {LEVELS.map(level => {
                const lc       = LEVEL_COLORS[level] || C.gold;
                const isCurrent = level === (selectedMember?.experience || 'Beginner');
                const isPromote = LEVELS.indexOf(level) > LEVELS.indexOf(selectedMember?.experience || 'Beginner');
                return (
                  <TouchableOpacity
                    key={level}
                    style={[s.levelOpt, { borderColor: lc + '44', backgroundColor: lc + '11' }, isCurrent && { opacity: 0.4 }]}
                    onPress={() => selectedMember && !isCurrent && changeLevel(selectedMember, level)}
                    disabled={isCurrent}
                    activeOpacity={0.8}
                  >
                    <Text style={{ fontSize: 22 }}>{LEVEL_ICONS[level]}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.levelOptName, { color: isCurrent ? C.gray : lc }]}>{level}</Text>
                      <Text style={s.levelOptSub}>
                        {isCurrent ? 'Current level' : isPromote ? '⬆ Promote — harder workouts' : '⬇ Move down — lighter workouts'}
                      </Text>
                    </View>
                    {!isCurrent && (
                      <View style={[s.levelArrow, { backgroundColor: lc + '22', borderColor: lc + '44' }]}>
                        <Text style={{ fontSize: 10, fontWeight: '800', color: lc }}>{isPromote ? 'UP →' : 'DOWN →'}</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>
      </Modal>

      {/* ── DELETE CONFIRM MODAL ── */}
      <Modal visible={showDelete} transparent animationType="slide" onRequestClose={() => !deleting && setShowDelete(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <View style={s.modalOverlay}>
            <View style={[s.modalCard, { borderColor: C.red + '44' }]}>
              <View style={s.modalHeader}>
                <Text style={[s.modalTitle, { color: C.red }]}>🗑 Permanent Delete</Text>
                {!deleting && (
                  <TouchableOpacity onPress={() => { setShowDelete(false); setDeleteTyped(''); }}>
                    <Ionicons name="close" size={22} color={C.gray} />
                  </TouchableOpacity>
                )}
              </View>
              <Text style={s.modalSub}>This will permanently erase all data for this member including bookings, feedback, messages, workouts and stats. This cannot be undone.</Text>

              {selectedMember && (
                <View style={[s.deleteMemberCard, { borderColor: C.red + '33' }]}>
                  <View style={[s.deleteAvatar, { backgroundColor: C.red + '22', borderColor: C.red }]}>
                    <Text style={[s.deleteAvatarText, { color: C.red }]}>{(selectedMember.name || '?')[0].toUpperCase()}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.deleteName}>{selectedMember.name}</Text>
                    <Text style={s.deleteEmail}>{selectedMember.email || '—'}</Text>
                  </View>
                </View>
              )}

              <Text style={s.deletePrompt}>
                Type <Text style={{ color: C.gold, fontWeight: '800' }}>{selectedMember?.name}</Text> to confirm:
              </Text>
              <TextInput
                style={[s.deleteInput, deleteMatch && { borderColor: C.green, color: C.green }]}
                value={deleteTyped}
                onChangeText={setDeleteTyped}
                placeholder={`Type "${selectedMember?.name}"`}
                placeholderTextColor={C.gray}
                autoCapitalize="words"
                editable={!deleting}
              />
              {deleteMatch && <Text style={{ color: C.green, fontSize: 11, fontWeight: '700' }}>✓ Name matches — deletion unlocked</Text>}

              <View style={s.deleteActions}>
                <TouchableOpacity
                  style={s.cancelBtn}
                  onPress={() => { setShowDelete(false); setDeleteTyped(''); }}
                  disabled={deleting}
                >
                  <Text style={s.cancelBtnText}>Keep User</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.deleteBtn, !deleteMatch && { opacity: 0.4 }]}
                  onPress={permanentlyDelete}
                  disabled={!deleteMatch || deleting}
                  activeOpacity={0.85}
                >
                  {deleting
                    ? <ActivityIndicator size="small" color={C.white} />
                    : <Text style={s.deleteBtnText}>🗑 Delete Forever</Text>
                  }
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── MESSAGE MODAL ── (tall, keyboard-aware chat panel) */}
      <Modal visible={showMsg} transparent animationType="slide" onRequestClose={() => setShowMsg(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <View style={s.modalOverlay}>
            <View style={[s.modalCard, { height: '85%' }]}>
              <View style={s.modalHeader}>
                <Text style={s.modalTitle}>💬 Message {msgTarget?.name?.split(' ')[0]}</Text>
                <TouchableOpacity onPress={() => setShowMsg(false)}>
                  <Ionicons name="close" size={22} color={C.gray} />
                </TouchableOpacity>
              </View>
              <ScrollView
                ref={msgScrollRef}
                style={{ flex: 1 }}
                contentContainerStyle={msgThread.length === 0 ? s.msgEmptyWrap : s.msgListWrap}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={() => msgScrollRef.current?.scrollToEnd({ animated: false })}
              >
                {msgThread.length === 0 ? (
                  <View style={{ alignItems: 'center' }}>
                    <Text style={{ fontSize: 32 }}>💬</Text>
                    <Text style={{ color: C.gray, fontSize: 13, marginTop: 8 }}>Start a conversation</Text>
                  </View>
                ) : msgThread.map((m, i) => {
                  const isMe = m.from === auth.currentUser?.uid;
                  return (
                    <View key={m.id || i} style={[s.msgRow, { justifyContent: isMe ? 'flex-end' : 'flex-start' }]}>
                      <View style={[s.msgBubble, isMe ? s.msgMe : s.msgThem]}>
                        <Text style={s.msgText}>{m.text}</Text>
                        <Text style={s.msgMeta}>{isMe ? 'You' : m.fromName}</Text>
                      </View>
                    </View>
                  );
                })}
              </ScrollView>
              <View style={s.msgInputRow}>
                <TextInput
                  style={s.msgInput}
                  value={msgText}
                  onChangeText={setMsgText}
                  placeholder="Type a message..."
                  placeholderTextColor={C.gray}
                  multiline
                />
                <TouchableOpacity
                  style={[s.msgSendBtn, (!msgText.trim() || sendingMsg) && { opacity: 0.4 }]}
                  onPress={sendMessage}
                  disabled={!msgText.trim() || sendingMsg}
                >
                  {sendingMsg ? <ActivityIndicator size="small" color={C.white} /> : <Ionicons name="send" size={18} color={C.white} />}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── MEMBER ACTION MODAL ── */}
      {selectedMember && !showLevel && !showDelete && !showMsg && (
        <Modal visible={!!selectedMember} transparent animationType="slide" onRequestClose={() => setSelectedMember(null)}>
          <View style={s.modalOverlay}>
            <View style={s.modalCard}>
              <View style={s.modalHeader}>
                <Text style={s.modalTitle}>{selectedMember.name}</Text>
                <TouchableOpacity onPress={() => setSelectedMember(null)}>
                  <Ionicons name="close" size={22} color={C.gray} />
                </TouchableOpacity>
              </View>

              {/* Member stats strip */}
              {(() => {
                const lc = LEVEL_COLORS[selectedMember.experience] || C.gold;
                const isActive = selectedMember.status !== 'inactive';
                return (
                  <>
                    <View style={[s.memberDetailCard, { borderColor: lc + '33' }]}>
                      <View style={[s.memberDetailAvatar, { borderColor: lc, backgroundColor: lc + '22' }]}>
                        <Text style={[s.memberDetailAvatarText, { color: lc }]}>{(selectedMember.name || '?')[0].toUpperCase()}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                          <View style={[s.chip, { backgroundColor: lc + '22', borderColor: lc + '44' }]}>
                            <Text style={[s.chipText, { color: lc }]}>{LEVEL_ICONS[selectedMember.experience]} {selectedMember.experience || 'Beginner'}</Text>
                          </View>
                          <View style={[s.chip, { backgroundColor: isActive ? C.green + '22' : C.red + '22', borderColor: isActive ? C.green + '44' : C.red + '44' }]}>
                            <Text style={[s.chipText, { color: isActive ? C.green : C.red }]}>{isActive ? 'Active' : 'Inactive'}</Text>
                          </View>
                        </View>
                        <Text style={{ fontSize: 10, color: C.gray }}>{selectedMember.email || '—'}</Text>
                      </View>
                    </View>

                    {/* Quick stats */}
                    <View style={s.statsStrip}>
                      {[
                        { icon: '🥊', val: selectedMember.totalWorkouts || 0, color: C.gold   },
                        { icon: '🔥', val: `${selectedMember.streak || 0}d`, color: C.red    },
                        { icon: '📅', val: `${selectedMember.weeklyPct || 0}%`, color: C.green },
                      ].map((st, i) => (
                        <View key={i} style={[s.statCell, i < 2 && { borderRightWidth: 1, borderRightColor: C.border }]}>
                          <Text style={{ fontSize: 16 }}>{st.icon}</Text>
                          <Text style={[{ fontSize: 16, fontWeight: '800', color: st.color }]}>{st.val}</Text>
                        </View>
                      ))}
                    </View>

                    {/* Action buttons */}
                    <View style={s.actionGrid}>
                      <TouchableOpacity style={[s.actionBtn, { borderColor: C.purple + '44', backgroundColor: C.purple + '18' }]}
                        onPress={() => setShowLevel(true)}>
                        <Ionicons name="bar-chart-outline" size={20} color={C.purple} />
                        <Text style={[s.actionBtnText, { color: C.purple }]}>Level</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[s.actionBtn, { borderColor: (isActive ? C.red : C.green) + '44', backgroundColor: (isActive ? C.red : C.green) + '18' }]}
                        onPress={() => toggleMemberStatus(selectedMember)}
                      >
                        <Ionicons name={isActive ? 'pause-outline' : 'play-outline'} size={20} color={isActive ? C.red : C.green} />
                        <Text style={[s.actionBtnText, { color: isActive ? C.red : C.green }]}>{isActive ? 'Deactivate' : 'Activate'}</Text>
                      </TouchableOpacity>

                      <TouchableOpacity style={[s.actionBtn, { borderColor: C.blue + '44', backgroundColor: C.blue + '18' }]}
                        onPress={() => { setMsgTarget(selectedMember); setMsgText(''); setShowMsg(true); }}>
                        <Ionicons name="chatbubble-outline" size={20} color={C.blue} />
                        <Text style={[s.actionBtnText, { color: C.blue }]}>Message</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[s.actionBtn, { borderColor: C.red + '44', backgroundColor: C.red + '18' }]}
                        onPress={() => { setDeleteTyped(''); setShowDelete(true); }}
                      >
                        <Ionicons name="trash-outline" size={20} color={C.red} />
                        <Text style={[s.actionBtnText, { color: C.red }]}>Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                );
              })()}
            </View>
          </View>
        </Modal>
      )}

      {/* ── HEADER ── */}
      <View style={s.header}>
        <Text style={s.headerTitle}>👥 Users</Text>
        <View style={s.headerCounts}>
          <Text style={s.headerCount}>{members.length} members</Text>
          {pending.length > 0 && (
            <View style={s.pendingBadge}>
              <Text style={s.pendingBadgeText}>⏳ {pending.length} pending</Text>
            </View>
          )}
        </View>
      </View>

      {/* ── SUB-TABS ── */}
      <View style={s.subTabRow}>
        {[
          { id: 'members', label: 'Members', count: members.length },
          { id: 'coaches', label: 'Coaches', count: coaches.length + pending.length },
          { id: 'memberships', label: 'Subs', count: members.length },
        ].map(t => {
          const active = subTab === t.id;
          return (
            <TouchableOpacity
              key={t.id}
              style={[s.subTab, active && s.subTabActive]}
              onPress={() => setSubTab(t.id)}
            >
              <Text style={[s.subTabText, active && s.subTabTextActive]}>{t.label}</Text>
              <View style={[s.subTabCount, active && s.subTabCountActive]}>
                <Text style={[s.subTabCountText, active && { color: C.red }]}>{t.count}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ── MEMBERS TAB ── */}
      {subTab === 'members' && (
        <>
          <View style={s.searchRow}>
            <View style={s.searchBox}>
              <Ionicons name="search-outline" size={16} color={C.gray} />
              <TextInput
                style={s.searchInput}
                placeholder="Search by name or email..."
                placeholderTextColor={C.gray}
                value={searchQ}
                onChangeText={setSearchQ}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {searchQ.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQ('')}>
                  <Ionicons name="close-circle" size={16} color={C.gray} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          <ScrollView
            contentContainerStyle={s.scroll}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadUsers(); }} tintColor={C.red} />}
          >
            {filteredMembers.length === 0 ? (
              <View style={s.emptyBox}>
                <Text style={{ fontSize: 40 }}>👥</Text>
                <Text style={s.emptyTitle}>No members found</Text>
              </View>
            ) : (
              filteredMembers.map(m => {
                const lc       = LEVEL_COLORS[m.experience] || C.gold;
                const li       = LEVEL_ICONS[m.experience]  || '🥊';
                const isActive = m.status !== 'inactive';
                return (
                  <TouchableOpacity
                    key={m.uid}
                    style={[s.memberRow, { borderColor: lc + '22', opacity: isActive ? 1 : 0.6 }]}
                    onPress={() => setSelectedMember(m)}
                    activeOpacity={0.8}
                  >
                    <View style={[s.memberAccent, { backgroundColor: lc }]} />
                    <View style={[s.memberAvatar, { borderColor: lc, backgroundColor: lc + '22' }]}>
                      <Text style={[s.memberAvatarText, { color: lc }]}>{(m.name || '?')[0].toUpperCase()}</Text>
                    </View>
                    <View style={s.memberInfo}>
                      <Text style={s.memberName} numberOfLines={1}>{m.name}</Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <View style={[s.chip, { backgroundColor: lc + '22', borderColor: lc + '44' }]}>
                          <Text style={[s.chipText, { color: lc }]}>{li} {m.experience || 'Beginner'}</Text>
                        </View>
                        <View style={[s.chip, { backgroundColor: isActive ? C.green + '18' : C.red + '18', borderColor: isActive ? C.green + '33' : C.red + '33' }]}>
                          <Text style={[s.chipText, { color: isActive ? C.green : C.red }]}>{isActive ? 'Active' : 'Inactive'}</Text>
                        </View>
                      </View>
                    </View>
                    <View style={s.memberMeta}>
                      <Text style={[s.memberStat, { color: C.gold }]}>{m.totalWorkouts || 0}🥊</Text>
                      <Text style={[s.memberStat, { color: C.red }]}>🔥{m.streak || 0}d</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={14} color={C.gray} />
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </>
      )}

      {/* ── COACHES TAB ── */}
      {subTab === 'coaches' && (
        <ScrollView
          contentContainerStyle={s.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadUsers(); }} tintColor={C.red} />}
        >
          {/* Pending approvals */}
          {pending.length > 0 && (
            <View style={s.card}>
              <Text style={s.cardTitle}>⏳ Pending Approvals ({pending.length})</Text>
              {pending.map(p => (
                <View key={p.uid} style={s.pendingCard}>
                  <View style={s.pendingTop}>
                    <View style={[s.coachAvatar, { backgroundColor: C.gold + '22', borderColor: C.gold }]}>
                      <Text style={[s.coachAvatarText, { color: C.gold }]}>{(p.name || '?')[0].toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.coachName}>{p.name}</Text>
                      <Text style={s.coachEmail}>{p.email || '—'}</Text>
                    </View>
                  </View>

                  {/* Submitted credentials — admin reviews before approving */}
                  <View style={s.credReviewBox}>
                    {(p.experienceYears != null || p.specialization) ? (
                      <Text style={s.credReviewLine}>
                        🥊 {p.experienceYears != null ? `${p.experienceYears} yr${p.experienceYears === 1 ? '' : 's'} exp` : ''}
                        {p.specialization ? `${p.experienceYears != null ? '  ·  ' : ''}${p.specialization}` : ''}
                      </Text>
                    ) : null}
                    {p.certifications ? <Text style={s.credReviewLine}>📜 {p.certifications}</Text> : null}
                    {p.bio ? <Text style={s.credReviewBio}>“{p.bio}”</Text> : null}
                    {!p.experienceYears && !p.specialization && !p.certifications && (
                      <Text style={s.credReviewMuted}>⚠ No credentials provided</Text>
                    )}
                  </View>

                  <View style={s.pendingActionsRow}>
                    <TouchableOpacity style={[s.approveBtn, { flex: 1, alignItems: 'center' }]} onPress={() => approveCoach(p)}>
                      <Text style={s.approveBtnText}>✓ Approve</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.rejectBtn, { paddingHorizontal: 16 }]} onPress={() => rejectCoach(p)}>
                      <Text style={s.rejectBtnText}>✕ Reject</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          )}

          {/* Add coach — coaches are created by admin only, not public signup */}
          <TouchableOpacity style={s.addCoachBtn} onPress={() => { setCoachFormErrors({}); setShowAddCoach(true); }} activeOpacity={0.85}>
            <Ionicons name="person-add-outline" size={18} color={C.blue} />
            <Text style={s.addCoachBtnText}>＋ Add Coach</Text>
          </TouchableOpacity>

          {/* Active coaches */}
          <View style={s.card}>
            <Text style={s.cardTitle}>🥊 Approved Coaches ({coaches.length})</Text>
            {coaches.length === 0 ? (
              <Text style={s.emptyText}>No approved coaches yet</Text>
            ) : coaches.map(c => {
              const isActive = c.status !== 'inactive';
              return (
                <View key={c.uid} style={[s.coachRow, { opacity: isActive ? 1 : 0.6 }]}>
                  <View style={[s.coachAvatar, { backgroundColor: C.blue + '22', borderColor: C.blue }]}>
                    <Text style={[s.coachAvatarText, { color: C.blue }]}>{(c.name || '?')[0].toUpperCase()}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.coachName}>{c.name}</Text>
                    <Text style={s.coachEmail}>{c.email || '—'}</Text>
                  </View>
                  <View style={[s.statusDot, { backgroundColor: isActive ? C.green : C.red }]} />
                  {/* Escape hatch for the email-verification gate — sends a
                      password-reset link, which also verifies the address. */}
                  <TouchableOpacity style={[s.coachActionBtn, { borderColor: C.blue + '44' }]} onPress={() => resendCoachSetup(c)}>
                    <Ionicons name="mail-outline" size={16} color={C.blue} />
                  </TouchableOpacity>
                  <TouchableOpacity style={s.coachActionBtn} onPress={() => toggleCoachStatus(c)}>
                    <Ionicons name={isActive ? 'pause-outline' : 'play-outline'} size={16} color={isActive ? C.red : C.green} />
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.coachActionBtn, { borderColor: C.blue + '44' }]} onPress={() => {
                    setSelectedMember(null);
                    setMsgTarget({ uid: c.uid, name: c.name, role: 'coach' });
                    setMsgText('');
                    setShowMsg(true);
                  }}>
                    <Ionicons name="chatbubble-outline" size={16} color={C.blue} />
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}

      {/* ── MEMBERSHIPS (SUBS) TAB ── */}
      {subTab === 'memberships' && (() => {
        const active   = members.filter(x => computeMembershipState(x.membership) === STATUS.ACTIVE).length;
        const trial    = members.filter(x => computeMembershipState(x.membership) === STATUS.TRIAL).length;
        const expired  = members.filter(x => computeMembershipState(x.membership) === STATUS.EXPIRED).length;
        const paused   = members.filter(x => computeMembershipState(x.membership) === STATUS.PAUSED).length;
        const expiring = members.filter(x => {
          const st = computeMembershipState(x.membership);
          if (st !== STATUS.ACTIVE && st !== STATUS.TRIAL) return false;
          const d = daysRemaining(x.membership);
          return d !== null && d >= 0 && d <= 7;
        }).length;
        const stats = [
          { id: STATUS.ACTIVE,  label: 'Active',   val: active,   color: C.green },
          { id: STATUS.TRIAL,   label: 'Trial',    val: trial,    color: C.blue },
          { id: 'expiring',     label: 'Expiring', val: expiring, color: C.gold },
          { id: STATUS.EXPIRED, label: 'Expired',  val: expired,  color: C.red },
          { id: STATUS.PAUSED,  label: 'Paused',   val: paused,   color: C.gray },
        ];
        const rank = { expired: 0, active: 1, trial: 2, paused: 3, legacy: 4, none: 5 };
        const sorted = [...filteredMembers].sort((a, b) => {
          const ra = rank[computeMembershipState(a.membership)] ?? 9;
          const rb = rank[computeMembershipState(b.membership)] ?? 9;
          if (ra !== rb) return ra - rb;
          return (daysRemaining(a.membership) ?? 9999) - (daysRemaining(b.membership) ?? 9999);
        });
        // Subscription status filter (panel request): tap a status card to filter.
        const visible = sorted.filter(m => {
          if (subFilter === 'all') return true;
          const st = computeMembershipState(m.membership);
          if (subFilter === 'expiring') {
            if (st !== STATUS.ACTIVE && st !== STATUS.TRIAL) return false;
            const d = daysRemaining(m.membership);
            return d !== null && d >= 0 && d <= 7;
          }
          return st === subFilter;
        });
        return (
          <>
            <View style={s.searchRow}>
              <View style={s.searchBox}>
                <Ionicons name="search-outline" size={16} color={C.gray} />
                <TextInput style={s.searchInput} placeholder="Search members..." placeholderTextColor={C.gray}
                  value={searchQ} onChangeText={setSearchQ} autoCapitalize="none" autoCorrect={false} />
                {searchQ.length > 0 && <TouchableOpacity onPress={() => setSearchQ('')}><Ionicons name="close-circle" size={16} color={C.gray} /></TouchableOpacity>}
              </View>
            </View>
            <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadUsers(); }} tintColor={C.red} />}>
              <View style={s.subStatRow}>
                {stats.map((st) => {
                  const on = subFilter === st.id;
                  return (
                    <TouchableOpacity key={st.id} activeOpacity={0.8}
                      onPress={() => setSubFilter(on ? 'all' : st.id)}
                      style={[s.subStatCell, { borderColor: st.color + (on ? 'bb' : '33'), backgroundColor: st.color + (on ? '2e' : '10') }]}>
                      <Text style={[s.subStatVal, { color: st.color }]}>{st.val}</Text>
                      <Text style={[s.subStatLabel, on && { color: st.color }]}>{st.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {subFilter !== 'all' && (
                <TouchableOpacity onPress={() => setSubFilter('all')} style={s.filterClear} activeOpacity={0.8}>
                  <Text style={s.filterClearText}>Showing {stats.find(x => x.id === subFilter)?.label} ({visible.length}) · tap to clear ✕</Text>
                </TouchableOpacity>
              )}

              {visible.length === 0 ? (
                <View style={s.emptyBox}><Text style={{ fontSize: 40 }}>💳</Text><Text style={s.emptyTitle}>No members in this filter</Text></View>
              ) : visible.map(m => {
                const state    = computeMembershipState(m.membership);
                const col      = getStatusColor(state);
                const isPaused = state === STATUS.PAUSED;
                const expiringSoon = isExpiringSoon(m.membership);
                const isExpired = state === STATUS.EXPIRED;
                const reminded = !!remindedThisCycle[m.uid];
                return (
                  <View key={m.uid} style={[s.subRow, { borderColor: col + '33' }]}>
                    <View style={[s.memberAccent, { backgroundColor: col }]} />
                    <View style={{ flex: 1, gap: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Text style={s.memberName} numberOfLines={1}>{m.name}</Text>
                        <View style={[s.chip, { backgroundColor: col + '22', borderColor: col + '44' }]}>
                          <Text style={[s.chipText, { color: col }]}>{getStatusIcon(state)} {getStatusLabel(state)}</Text>
                        </View>
                      </View>
                      <Text style={s.subExpiry}>
                        {m.membership?.planLabel ? <Text style={{ color: C.green, fontWeight: '800' }}>{m.membership.planLabel} plan · </Text> : null}
                        {isPaused ? '⏸ Paused — expiry frozen'
                          : m.membership?.expiresAt ? `${fmtRemaining(m.membership)} · expires ${fmtExpiry(m.membership)}`
                          : 'No active plan'}
                      </Text>
                      <View style={s.subActions}>
                        <TouchableOpacity style={[s.subBtn, { borderColor: C.green + '44', backgroundColor: C.green + '14' }]}
                          onPress={() => { setExtendDays('30'); setExtendPlan('Monthly'); setExtendTarget(m); }}>
                          <Text style={[s.subBtnText, { color: C.green }]}>🗓 Extend</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[s.subBtn, { borderColor: (isPaused ? C.green : C.gold) + '44', backgroundColor: (isPaused ? C.green : C.gold) + '14' }]}
                          onPress={() => toggleMembershipPause(m)} disabled={pauseSaving}>
                          <Text style={[s.subBtnText, { color: isPaused ? C.green : C.gold }]}>{isPaused ? '▶ Resume' : '⏸ Pause'}</Text>
                        </TouchableOpacity>
                        {(isExpired || expiringSoon) && (
                          <TouchableOpacity style={[s.subBtn, { borderColor: C.blue + '44', backgroundColor: reminded ? C.inputBg : C.blue + '14' }]}
                            onPress={() => sendMembershipReminder(m)} disabled={reminded}>
                            <Text style={[s.subBtnText, { color: reminded ? C.gray : C.blue }]}>{reminded ? '✓ Sent' : '📣 Remind'}</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </>
        );
      })()}

      {/* ── EXTEND MEMBERSHIP MODAL ── */}
      <Modal visible={!!extendTarget} transparent animationType="slide" onRequestClose={() => !extendSaving && setExtendTarget(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <View style={s.modalOverlay}>
            <View style={[s.modalCard, { borderColor: C.green + '44' }]}>
              <View style={s.modalHeader}>
                <Text style={[s.modalTitle, { color: C.green }]}>🗓 Extend Membership</Text>
                {!extendSaving && <TouchableOpacity onPress={() => setExtendTarget(null)}><Ionicons name="close" size={22} color={C.gray} /></TouchableOpacity>}
              </View>
              {extendTarget && (() => {
                const m = extendTarget.membership || {};
                const days = parseInt(extendDays, 10);
                const currentExp = m.expiresAt ? (m.expiresAt.toMillis ? m.expiresAt.toMillis() : new Date(m.expiresAt).getTime()) : null;
                const startBase = (currentExp && currentExp > Date.now()) ? currentExp : Date.now();
                const preview = (!isNaN(days) && days > 0) ? new Date(startBase + days * 86400000) : null;
                return (
                  <>
                    <Text style={s.modalSub}>{extendTarget.name} — {m.expiresAt ? `expires ${fmtExpiry(m)}` : 'no active plan yet'}</Text>
                    <Text style={[s.subStatLabel, { marginBottom: 6 }]}>CHOOSE A PLAN</Text>
                    <View style={s.presetRow}>
                      {EXTEND_PLANS.map(p => {
                        const active = extendPlan === p.label;
                        return (
                          <TouchableOpacity key={p.label} style={[s.presetBtn, active && { backgroundColor: C.green + '22', borderColor: C.green + '66' }]}
                            onPress={() => { setExtendPlan(p.label); setExtendDays(String(p.days)); }}>
                            <Text style={[s.presetText, active && { color: C.green }]}>{p.label}</Text>
                            <Text style={s.presetDays}>{p.days}d</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <Text style={[s.subStatLabel, { marginTop: 14, marginBottom: 4 }]}>OR CUSTOM (DAYS)</Text>
                    <TextInput style={s.extendInput} value={extendDays} onChangeText={(t) => { setExtendDays(t); setExtendPlan('Custom'); }} keyboardType="number-pad" placeholder="30" placeholderTextColor={C.gray} />
                    {preview && <Text style={s.previewText}>New expiry: <Text style={{ color: C.green, fontWeight: '800' }}>{preview.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</Text></Text>}
                    <Text style={s.cashNote}>💵 Cash-only — no amount recorded. A note goes to the activity log.</Text>
                    <TouchableOpacity style={[s.extendConfirm, (isNaN(days) || days <= 0 || extendSaving) && { opacity: 0.5 }]} onPress={extendMembership} disabled={isNaN(days) || days <= 0 || extendSaving}>
                      {extendSaving ? <ActivityIndicator size="small" color="#000" /> : <Text style={s.extendConfirmText}>🗓 Extend Membership</Text>}
                    </TouchableOpacity>
                  </>
                );
              })()}
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const mk__s = () => StyleSheet.create({
  safe:   { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scroll: { paddingHorizontal: 16, paddingBottom: 40, gap: 10, paddingTop: 8 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.border },
  headerTitle: { fontSize: 22, fontWeight: '900', color: C.white },
  headerCounts: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerCount: { fontSize: 12, color: C.gray },
  pendingBadge: { backgroundColor: C.gold + '22', borderRadius: 50, borderWidth: 1, borderColor: C.gold + '44', paddingHorizontal: 10, paddingVertical: 3 },
  pendingBadgeText: { fontSize: 10, fontWeight: '800', color: C.gold },
  // Add-coach (admin-created coach accounts)
  addCoachBtn:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: C.blue + '14', borderWidth: 1, borderColor: C.blue + '44', borderRadius: 14, height: 50, marginBottom: 14 },
  addCoachBtnText: { fontSize: 14, fontWeight: '800', color: C.blue },
  errorBox:        { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.errorBg, borderRadius: 10, borderWidth: 1, borderColor: C.red, padding: 12, marginBottom: 14 },
  errorBoxText:    { color: C.red, fontSize: 13, flex: 1, lineHeight: 18 },
  fieldGroup:      { marginBottom: 14 },
  fieldLabel:      { fontSize: 12, fontWeight: '700', color: C.lightGray, marginBottom: 6, letterSpacing: 0.4 },
  inputRow:        { flexDirection: 'row', alignItems: 'center', backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, height: 50 },
  inputRowMulti:   { backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, paddingVertical: 10, minHeight: 72 },
  input:           { flex: 1, color: C.white, fontSize: 15 },
  fieldError:      { color: C.red, fontSize: 12, marginTop: 5, marginLeft: 2 },
  createCoachBtn:  { backgroundColor: C.blue, borderRadius: 12, height: 52, justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  createCoachBtnText: { color: '#fff', fontSize: 15, fontWeight: '800', letterSpacing: 0.6 },

  subTabRow: { flexDirection: 'row', gap: 8, padding: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  subTab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  subTabActive: { backgroundColor: C.red + '18', borderColor: C.red + '44' },
  subTabText: { fontSize: 13, fontWeight: '700', color: C.gray },
  subTabTextActive: { color: C.red },
  subTabCount: { backgroundColor: C.border, borderRadius: 50, paddingHorizontal: 8, paddingVertical: 1 },
  subTabCountActive: { backgroundColor: C.red + '22' },
  subTabCountText: { fontSize: 11, fontWeight: '700', color: C.gray },
  searchRow: { paddingHorizontal: 16, paddingVertical: 10 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, height: 46 },
  searchInput: { flex: 1, color: C.white, fontSize: 14 },
  emptyBox: { alignItems: 'center', gap: 10, paddingTop: 60 },
  emptyTitle: { fontSize: 16, fontWeight: '800', color: C.white },
  emptyText: { fontSize: 12, color: C.gray, textAlign: 'center', paddingVertical: 20 },
  card: { backgroundColor: C.card, borderRadius: 20, padding: 18, borderWidth: 1, borderColor: C.border, gap: 12 },
  cardTitle: { fontSize: 15, fontWeight: '800', color: C.white },

  // Member row
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 16, borderWidth: 1, padding: 14, overflow: 'hidden', position: 'relative' },
  memberAccent: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  memberAvatar: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  memberAvatarText: { fontSize: 18, fontWeight: '900' },
  memberInfo: { flex: 1, gap: 6 },
  memberName: { fontSize: 14, fontWeight: '800', color: C.white },
  memberMeta: { alignItems: 'flex-end', gap: 4 },
  memberStat: { fontSize: 12, fontWeight: '700' },
  chip: { borderRadius: 50, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
  chipText: { fontSize: 9, fontWeight: '700' },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, borderWidth: 1, borderColor: C.border, maxHeight: '85%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  modalTitle: { fontSize: 18, fontWeight: '900', color: C.white },
  modalSub: { fontSize: 13, color: C.gray, lineHeight: 20, marginBottom: 8 },

  // Member detail in modal
  memberDetailCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, borderWidth: 1, padding: 12, marginBottom: 12 },
  memberDetailAvatar: { width: 52, height: 52, borderRadius: 26, borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  memberDetailAvatarText: { fontSize: 22, fontWeight: '900' },
  statsStrip: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.border, borderBottomWidth: 1, borderBottomColor: C.border, marginBottom: 16 },
  statCell: { flex: 1, alignItems: 'center', paddingVertical: 12, gap: 4 },
  actionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  actionBtn: { flex: 1, minWidth: '45%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, borderWidth: 1.5, paddingVertical: 14 },
  actionBtnText: { fontSize: 13, fontWeight: '800' },

  // Level options
  levelOpt: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 14, borderWidth: 1.5, padding: 14 },
  levelOptName: { fontSize: 15, fontWeight: '800' },
  levelOptSub: { fontSize: 11, color: C.gray, marginTop: 2 },
  levelArrow: { borderRadius: 50, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },

  // Delete modal
  deleteMemberCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: 1, backgroundColor: C.red + '08', padding: 12, marginVertical: 12 },
  deleteAvatar: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  deleteAvatarText: { fontSize: 18, fontWeight: '900' },
  deleteName: { fontSize: 14, fontWeight: '800', color: C.white },
  deleteEmail: { fontSize: 11, color: C.gray },
  deletePrompt: { fontSize: 12, color: C.gray, marginBottom: 8 },
  deleteInput: { backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1.5, borderColor: C.red + '44', paddingHorizontal: 14, height: 48, color: C.white, fontSize: 14, fontFamily: 'monospace', marginBottom: 6 },
  deleteActions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  cancelBtn: { flex: 1, backgroundColor: C.inputBg, borderRadius: 14, height: 50, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: C.border },
  cancelBtnText: { fontSize: 13, fontWeight: '700', color: C.gray },
  deleteBtn: { flex: 1.3, backgroundColor: C.red, borderRadius: 14, height: 50, justifyContent: 'center', alignItems: 'center' },
  deleteBtnText: { fontSize: 13, fontWeight: '800', color: C.white },

  // Messaging
  msgListWrap: { paddingVertical: 12, paddingHorizontal: 2, flexGrow: 1, justifyContent: 'flex-end' },
  msgEmptyWrap: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  msgRow: { flexDirection: 'row', marginVertical: 3, paddingHorizontal: 4 },
  msgBubble: { maxWidth: '78%', borderRadius: 14, padding: 10, borderWidth: 1 },
  msgMe: { backgroundColor: C.red + '22', borderColor: C.red + '44' },
  msgThem: { backgroundColor: C.inputBg, borderColor: C.border },
  msgText: { fontSize: 13, color: C.white, lineHeight: 20 },
  msgMeta: { fontSize: 9, color: C.gray, marginTop: 4 },
  msgInputRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: 10 },
  msgInput: { flex: 1, backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, paddingVertical: 10, color: C.white, fontSize: 14, maxHeight: 100 },
  msgSendBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: C.red, justifyContent: 'center', alignItems: 'center' },

  // Coach list
  pendingRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  pendingCard: { backgroundColor: C.inputBg, borderRadius: 14, borderWidth: 1, borderColor: C.gold + '33', padding: 12, gap: 10, marginBottom: 4 },
  pendingTop:  { flexDirection: 'row', alignItems: 'center', gap: 12 },
  credReviewBox:  { backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 10, gap: 4 },
  credReviewLine: { fontSize: 12, color: C.lightGray, fontWeight: '600' },
  credReviewBio:  { fontSize: 12, color: C.gray, fontStyle: 'italic', lineHeight: 17 },
  credReviewMuted:{ fontSize: 12, color: C.gold },
  pendingActionsRow: { flexDirection: 'row', gap: 8 },
  coachRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  coachAvatar: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  coachAvatarText: { fontSize: 16, fontWeight: '900' },
  coachName: { fontSize: 13, fontWeight: '700', color: C.white },
  coachEmail: { fontSize: 10, color: C.gray },
  pendingActions: { flexDirection: 'row', gap: 6 },
  approveBtn: { backgroundColor: C.green + '22', borderRadius: 50, borderWidth: 1, borderColor: C.green + '44', paddingHorizontal: 12, paddingVertical: 6 },
  approveBtnText: { fontSize: 11, fontWeight: '800', color: C.green },
  rejectBtn: { backgroundColor: C.red + '18', borderRadius: 50, borderWidth: 1, borderColor: C.red + '33', paddingHorizontal: 10, paddingVertical: 6 },
  rejectBtnText: { fontSize: 11, fontWeight: '800', color: C.red },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  coachActionBtn: { width: 34, height: 34, borderRadius: 9, backgroundColor: C.inputBg, borderWidth: 1, borderColor: C.border, justifyContent: 'center', alignItems: 'center' },

  // Memberships (Subs) tab
  filterClear:     { alignSelf: 'flex-start', backgroundColor: C.inputBg, borderWidth: 1, borderColor: C.border, borderRadius: 50, paddingHorizontal: 12, paddingVertical: 6, marginTop: 8 },
  filterClearText: { fontSize: 11, fontWeight: '700', color: C.lightGray },
  subStatRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  subStatCell: { flexGrow: 1, flexBasis: '17%', borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  subStatVal: { fontSize: 20, fontWeight: '900' },
  subStatLabel: { fontSize: 8, color: C.gray, fontWeight: '800', letterSpacing: 0.6, marginTop: 2, textTransform: 'uppercase' },
  subRow: { flexDirection: 'row', gap: 10, backgroundColor: C.card, borderRadius: 16, borderWidth: 1, padding: 14, paddingLeft: 16, overflow: 'hidden', position: 'relative' },
  subExpiry: { fontSize: 11, color: C.gray },
  subActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  subBtn: { borderRadius: 50, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  subBtnText: { fontSize: 11, fontWeight: '800' },

  // Extend modal
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  presetBtn: { flexGrow: 1, flexBasis: '22%', alignItems: 'center', backgroundColor: C.inputBg, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingVertical: 10 },
  presetText: { fontSize: 13, fontWeight: '800', color: C.lightGray },
  presetDays: { fontSize: 9, fontWeight: '700', color: C.gray, marginTop: 2 },
  extendInput: { backgroundColor: C.inputBg, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, height: 48, color: C.white, fontSize: 16, fontWeight: '700' },
  previewText: { fontSize: 13, color: C.lightGray, marginTop: 12 },
  cashNote: { fontSize: 10, color: C.gray, lineHeight: 16, marginTop: 8 },
  extendConfirm: { backgroundColor: C.green, borderRadius: 14, height: 50, justifyContent: 'center', alignItems: 'center', marginTop: 16 },
  extendConfirmText: { fontSize: 14, fontWeight: '900', color: C.cardAlt },
});
let s = mk__s();
registerThemedStyles(() => { s = mk__s(); });
// Palette-derived constants: rebuilt on theme change (a plain module-scope
// object would freeze the dark-theme values at import).
registerThemedStyles(() => { LEVEL_COLORS = mk__LEVEL_COLORS(); });
