// ════════════════════════════════════════════════════════════════
//  DAILY REPORT (admin) — mobile counterpart of the web
//  AdminDashboard "Daily Report" print sheet.
//
//  Web uses window.print() to produce a PDF. React Native has no print
//  primitive without a native module (expo-print), which would require
//  a new dev build — so here the report is rendered on screen and can be
//  EXPORTED via the OS share sheet as text (RN core Share, no extra
//  dependency). From the share sheet it can go to Mail / Notes / Files,
//  and on iOS to Print.
//
//  Same sections and same derived numbers as the web report so the two
//  always agree.
// ════════════════════════════════════════════════════════════════
import React, { useState, useEffect, useMemo } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  ActivityIndicator, Share, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { auth, db } from '../../firebase';
import { collection, getDocs, doc, getDoc } from 'firebase/firestore';
import { ACTIVITY_TYPES } from '../../lib/activityLog';
import {
  computeMembershipState, daysRemaining, getStatusLabel, STATUS,
} from '../../lib/membership';
import { C, registerThemedStyles } from '../../lib/theme';

const ymd = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const tsMs = (v) => (v?.seconds ? v.seconds * 1000 : (typeof v?.toMillis === 'function' ? v.toMillis() : 0));

export default function DailyReportScreen() {
  const router = useRouter();
  const [loading, setLoading]   = useState(true);
  const [members, setMembers]   = useState([]);
  const [coaches, setCoaches]   = useState([]);
  const [classes, setClasses]   = useState([]);
  const [activity, setActivity] = useState([]);
  const [adminName, setAdminName] = useState('Admin');
  const [dateStr, setDateStr]   = useState(ymd(new Date()));

  useEffect(() => {
    (async () => {
      try {
        const [usersSnap, clsSnap, actSnap] = await Promise.all([
          getDocs(collection(db, 'users')),
          getDocs(collection(db, 'classes')),
          getDocs(collection(db, 'activity')),
        ]);
        const all = usersSnap.docs.map(d => ({ uid: d.id, ...d.data() }));
        setMembers(all.filter(u => u.role === 'member'));
        setCoaches(all.filter(u => u.role === 'coach'));
        setClasses(clsSnap.docs.map(d => ({ id: d.id, ...d.data() })));
        setActivity(
          actSnap.docs.map(d => ({ id: d.id, ...d.data() }))
            .sort((a, b) => tsMs(b.createdAt) - tsMs(a.createdAt))
        );
        const u = auth.currentUser;
        if (u) {
          const s = await getDoc(doc(db, 'users', u.uid));
          if (s.exists()) setAdminName(s.data().name || 'Admin');
        }
      } catch (e) {
        console.warn('Daily report load failed:', e.message);
      } finally { setLoading(false); }
    })();
  }, []);

  // ── Derived report data for the selected day ──
  const report = useMemo(() => {
    const dayStart = new Date(dateStr + 'T00:00:00').getTime();
    const dayEnd   = dayStart + 86400000;
    const onDay = (v) => { const t = tsMs(v); return t >= dayStart && t < dayEnd; };

    const matches = (m, f) => {
      const st = computeMembershipState(m.membership);
      if (f === 'expiring') {
        if (st !== STATUS.ACTIVE && st !== STATUS.TRIAL) return false;
        const d = daysRemaining(m.membership);
        return d !== null && d >= 0 && d <= 7;
      }
      return st === f;
    };

    const dayEvents = activity.filter(e => onDay(e.createdAt));
    const byType = (t) => dayEvents.filter(e => e.type === t);
    const weekday = new Date(dayStart).toLocaleDateString('en-PH', { weekday: 'long' });

    return {
      dayStart, weekday,
      prettyDate: new Date(dayStart).toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
      counts: {
        total:    members.length,
        active:   members.filter(m => matches(m, 'active')).length,
        trial:    members.filter(m => matches(m, 'trial')).length,
        expiring: members.filter(m => matches(m, 'expiring')).length,
        expired:  members.filter(m => matches(m, 'expired')).length,
        paused:   members.filter(m => matches(m, 'paused')).length,
        coaches:  coaches.length,
      },
      newMembers: members.filter(m => onDay(m.createdAt)),
      extended:   byType('membership_extended'),
      booked:     byType('booking_created'),
      cancelled:  byType('booking_cancelled'),
      todaysClasses: classes.filter(c => c.day === weekday),
      dayEvents,
    };
  }, [dateStr, members, coaches, classes, activity]);

  const shiftDay = (delta) => {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + delta);
    if (d.getTime() > Date.now()) return;   // no future reports
    setDateStr(ymd(d));
  };

  const isToday = dateStr === ymd(new Date());

  // Export the report through the OS share sheet as plain text.
  const shareReport = async () => {
    const r = report;
    const time = (v) => new Date(tsMs(v)).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' });
    const L = [];
    L.push('WILDBOUT:HITTRACK — DAILY REPORT');
    L.push('Wild Bout Boxing Gym · Makati');
    L.push(r.prettyDate);
    L.push(`Generated ${new Date().toLocaleString('en-PH')} by ${adminName}`);
    L.push('');
    L.push('MEMBERSHIP SNAPSHOT');
    L.push(`  Total members: ${r.counts.total}`);
    L.push(`  Active: ${r.counts.active}`);
    L.push(`  On trial: ${r.counts.trial}`);
    L.push(`  Expiring within 7 days: ${r.counts.expiring}`);
    L.push(`  Expired: ${r.counts.expired}`);
    L.push(`  Paused: ${r.counts.paused}`);
    L.push(`  Coaches: ${r.counts.coaches}`);
    L.push('');
    L.push(`NEW SIGN-UPS (${r.newMembers.length})`);
    if (!r.newMembers.length) L.push('  None on this date.');
    else r.newMembers.forEach(m => L.push(`  ${m.name || 'Unknown'} · ${m.email || ''} — ${getStatusLabel(computeMembershipState(m.membership))}`));
    L.push('');
    L.push(`MEMBERSHIPS EXTENDED (${r.extended.length})`);
    if (!r.extended.length) L.push('  None recorded.');
    else r.extended.forEach(e => L.push(`  ${time(e.createdAt)} — ${e.description || 'Membership extended'}`));
    L.push('');
    L.push(`CLASS BOOKINGS (${r.booked.length} booked · ${r.cancelled.length} cancelled)`);
    const bk = [...r.booked, ...r.cancelled].sort((a, b) => tsMs(a.createdAt) - tsMs(b.createdAt));
    if (!bk.length) L.push('  No booking activity.');
    else bk.forEach(e => L.push(`  ${time(e.createdAt)} — ${e.description || e.type}`));
    L.push('');
    L.push(`CLASSES SCHEDULED — ${r.weekday} (${r.todaysClasses.length})`);
    if (!r.todaysClasses.length) L.push('  None scheduled.');
    else r.todaysClasses.forEach(c => L.push(`  ${c.name} · ${c.time} · Coach ${c.coach || '—'} — ${c.enrolled || 0}/${c.spots} booked`));
    L.push('');
    L.push(`ALL RECORDED ACTIVITY (${r.dayEvents.length})`);
    if (!r.dayEvents.length) L.push('  No activity recorded.');
    else r.dayEvents.forEach(e => L.push(`  ${time(e.createdAt)} — ${ACTIVITY_TYPES[e.type]?.label || e.type}: ${e.description || ''}`));
    L.push('');
    L.push('Wildbout:Hittrack Gym Management System');
    L.push('Signature: ____________________');

    try {
      await Share.share({ message: L.join('\n'), title: `Wildbout:Hittrack Daily Report — ${dateStr}` });
    } catch (e) {
      Alert.alert('Could not share', 'Please try again.');
    }
  };

  const Section = ({ title, children }) => (
    <View style={s.section}>
      <Text style={s.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
  const Row = ({ l, r }) => (
    <View style={s.row}>
      <Text style={s.rowL} numberOfLines={2}>{l}</Text>
      <Text style={s.rowR}>{r}</Text>
    </View>
  );
  const Empty = ({ t }) => <Text style={s.empty}>{t}</Text>;
  const time = (v) => new Date(tsMs(v)).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' });

  if (loading) {
    return (
      <SafeAreaView style={s.safe} edges={['top']}>
        <View style={s.center}><ActivityIndicator size="large" color={C.red} /></View>
      </SafeAreaView>
    );
  }

  const r = report;

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={20} color={C.white} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>📋 Daily Report</Text>
          <Text style={s.headerSub}>Wild Bout Boxing Gym</Text>
        </View>
        <TouchableOpacity style={s.shareBtn} onPress={shareReport}>
          <Ionicons name="share-outline" size={18} color={C.green} />
        </TouchableOpacity>
      </View>

      {/* Date picker strip */}
      <View style={s.dateBar}>
        <TouchableOpacity style={s.dateArrow} onPress={() => shiftDay(-1)}>
          <Ionicons name="chevron-back" size={18} color={C.white} />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={s.dateText}>{r.prettyDate}</Text>
          {!isToday && (
            <TouchableOpacity onPress={() => setDateStr(ymd(new Date()))}>
              <Text style={s.todayLink}>Jump to today</Text>
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity style={[s.dateArrow, isToday && { opacity: 0.3 }]} onPress={() => shiftDay(1)} disabled={isToday}>
          <Ionicons name="chevron-forward" size={18} color={C.white} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        <Text style={s.generated}>Generated {new Date().toLocaleString('en-PH')} · by {adminName}</Text>

        <Section title="Membership Snapshot">
          <Row l="Total members"           r={r.counts.total} />
          <Row l="Active"                  r={r.counts.active} />
          <Row l="On trial"                r={r.counts.trial} />
          <Row l="Expiring within 7 days"  r={r.counts.expiring} />
          <Row l="Expired"                 r={r.counts.expired} />
          <Row l="Paused"                  r={r.counts.paused} />
          <Row l="Coaches"                 r={r.counts.coaches} />
        </Section>

        <Section title={`New Sign-ups (${r.newMembers.length})`}>
          {r.newMembers.length === 0
            ? <Empty t="No new sign-ups on this date." />
            : r.newMembers.map(m => (
                <Row key={m.uid} l={`${m.name || 'Unknown'}\n${m.email || ''}`} r={getStatusLabel(computeMembershipState(m.membership))} />
              ))}
        </Section>

        <Section title={`Memberships Extended (${r.extended.length})`}>
          {r.extended.length === 0
            ? <Empty t="No membership extensions recorded." />
            : r.extended.map(e => <Row key={e.id} l={e.description || 'Membership extended'} r={time(e.createdAt)} />)}
        </Section>

        <Section title={`Class Bookings (${r.booked.length} booked · ${r.cancelled.length} cancelled)`}>
          {[...r.booked, ...r.cancelled].length === 0
            ? <Empty t="No booking activity recorded." />
            : [...r.booked, ...r.cancelled]
                .sort((a, b) => tsMs(a.createdAt) - tsMs(b.createdAt))
                .map(e => <Row key={e.id} l={e.description || e.type} r={time(e.createdAt)} />)}
        </Section>

        <Section title={`Classes Scheduled — ${r.weekday} (${r.todaysClasses.length})`}>
          {r.todaysClasses.length === 0
            ? <Empty t="No classes scheduled for this weekday." />
            : r.todaysClasses.map(c => (
                <Row key={c.id} l={`${c.name} · ${c.time}\nCoach ${c.coach || '—'}`} r={`${c.enrolled || 0}/${c.spots}`} />
              ))}
        </Section>

        <Section title={`All Recorded Activity (${r.dayEvents.length})`}>
          {r.dayEvents.length === 0
            ? <Empty t="No activity recorded on this date." />
            : r.dayEvents.map(e => (
                <Row key={e.id} l={`${ACTIVITY_TYPES[e.type]?.label || e.type}\n${e.description || ''}`} r={time(e.createdAt)} />
              ))}
        </Section>

        <TouchableOpacity style={s.exportBtn} onPress={shareReport} activeOpacity={0.85}>
          <Ionicons name="share-outline" size={18} color="#fff" />
          <Text style={s.exportBtnText}>Export / Share Report</Text>
        </TouchableOpacity>

        <Text style={s.footer}>Wildbout:Hittrack Gym Management System</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const mk__s = () => StyleSheet.create({
  safe:   { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  header:  { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  backBtn: { width: 38, height: 38, borderRadius: 10, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, justifyContent: 'center', alignItems: 'center' },
  shareBtn:{ width: 38, height: 38, borderRadius: 10, backgroundColor: C.green + '14', borderWidth: 1, borderColor: C.green + '44', justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '900', color: C.white },
  headerSub:   { fontSize: 11, color: C.gray, marginTop: 2 },

  dateBar:   { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.border },
  dateArrow: { width: 34, height: 34, borderRadius: 9, backgroundColor: C.inputBg, borderWidth: 1, borderColor: C.border, justifyContent: 'center', alignItems: 'center' },
  dateText:  { fontSize: 13, fontWeight: '800', color: C.white },
  todayLink: { fontSize: 11, color: C.red, fontWeight: '700', marginTop: 2 },

  scroll:    { padding: 16, paddingBottom: 40 },
  generated: { fontSize: 10, color: C.gray, marginBottom: 14 },

  section:      { marginBottom: 18 },
  sectionTitle: { fontSize: 12, fontWeight: '900', color: C.white, letterSpacing: 0.8, textTransform: 'uppercase', borderBottomWidth: 2, borderBottomColor: C.borderStrong, paddingBottom: 5, marginBottom: 6 },

  row:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: C.border },
  rowL: { flex: 1, fontSize: 12, color: C.lightGray, lineHeight: 17 },
  rowR: { fontSize: 12, fontWeight: '800', color: C.white },
  empty:{ fontSize: 12, color: C.gray, paddingVertical: 8, fontStyle: 'italic' },

  exportBtn:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: C.green, borderRadius: 14, height: 52, marginTop: 8 },
  exportBtnText: { color: '#fff', fontSize: 15, fontWeight: '800', letterSpacing: 0.5 },
  footer:        { fontSize: 10, color: C.gray, textAlign: 'center', marginTop: 18 },
});
let s = mk__s();
registerThemedStyles(() => { s = mk__s(); });
