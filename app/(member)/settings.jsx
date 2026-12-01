import React, { useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { signOut } from 'firebase/auth';
import { auth } from '../../firebase';
import { C, getThemeName, setTheme, registerThemedStyles } from '../../lib/theme';

export default function SettingsScreen() {
  const router = useRouter();
  const [theme, setThemeState] = useState(getThemeName());

  const changeTheme = async (name) => {
    if (name === theme) return;
    setThemeState(name);
    // setTheme -> applyTheme rebuilds every registered StyleSheet and then
    // notifies the root layout, which remounts the navigator so the new
    // sheets are picked up. No app reload needed — that used to rebuild the
    // whole JS bundle and re-run auth, which is why switching took seconds.
    await setTheme(name);
  };

  const logout = () => {
    Alert.alert('Log Out?', 'Sign out of your account?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: async () => { await signOut(auth); router.replace('/(auth)/login'); } },
    ]);
  };

  const Row = ({ icon, label, sub, onPress, color = C.white, right }) => (
    <TouchableOpacity style={s.row} onPress={onPress} activeOpacity={0.8} disabled={!onPress}>
      <View style={[s.rowIcon, { backgroundColor: color + '18' }]}><Ionicons name={icon} size={18} color={color} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[s.rowLabel, { color }]}>{label}</Text>
        {sub ? <Text style={s.rowSub}>{sub}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={16} color={C.gray} /> : null)}
    </TouchableOpacity>
  );

  return (
    <SafeAreaView edges={['top']} style={s.safe}>
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={20} color={C.white} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>⚙️ Settings</Text>
        <View style={{ width: 38 }} />
      </View>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        {/* Appearance */}
        <Text style={s.sectionLabel}>APPEARANCE</Text>
        <View style={s.card}>
          <Text style={s.cardHint}>Choose how Wildbout:Hittrack looks. Applies straight away.</Text>
          <View style={s.segRow}>
            {[{ id: 'dark', label: '🌙  Dark' }, { id: 'light', label: '☀️  Light' }].map(t => {
              const on = theme === t.id;
              return (
                <TouchableOpacity key={t.id} style={[s.seg, on && s.segOn]} onPress={() => changeTheme(t.id)} activeOpacity={0.85}>
                  <Text style={[s.segText, on && s.segTextOn]}>{t.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Account */}
        <Text style={s.sectionLabel}>ACCOUNT</Text>
        <View style={s.card}>
          <Row icon="person-outline" label="Edit Profile" color={C.blue} onPress={() => router.push('/(member)/profile')} />
          <View style={s.divider} />
          <Row icon="card-outline" label="Membership Plans" sub="View pricing & durations" color={C.gold} onPress={() => router.push('/(member)/plans')} />
          <View style={s.divider} />
          <Row icon="medkit-outline" label="Medical Certificate" color={C.green} onPress={() => router.push('/(member)/medical-certificate')} />
        </View>

        {/* About */}
        <Text style={s.sectionLabel}>ABOUT</Text>
        <View style={s.card}>
          <Row icon="information-circle-outline" label="About Wildbout:Hittrack" color={C.purple} onPress={() => router.push('/(member)/about')} />
          <View style={s.divider} />
          <Row icon="phone-portrait-outline" label="Version" color={C.gray} right={<Text style={s.versionText}>1.0.0</Text>} />
        </View>

        <TouchableOpacity style={s.logoutBtn} onPress={logout} activeOpacity={0.85}>
          <Ionicons name="log-out-outline" size={18} color={C.red} />
          <Text style={s.logoutText}>Log Out</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const mk__s = () => StyleSheet.create({
  safe:   { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  backBtn:{ width: 38, height: 38, borderRadius: 10, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '900', color: C.white },

  scroll: { padding: 16, paddingBottom: 40, gap: 8 },
  sectionLabel: { fontSize: 10, fontWeight: '800', color: C.gray, letterSpacing: 1.2, marginTop: 12, marginBottom: 6, marginLeft: 4 },
  card: { backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 6 },
  cardHint: { fontSize: 11, color: C.gray, lineHeight: 16, padding: 10, paddingBottom: 4 },

  segRow: { flexDirection: 'row', gap: 8, padding: 8 },
  seg:    { flex: 1, alignItems: 'center', paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: C.border, backgroundColor: C.inputBg },
  segOn:  { borderColor: C.red + '88', backgroundColor: C.red + '1a' },
  segText:   { fontSize: 14, fontWeight: '800', color: C.gray },
  segTextOn: { color: C.red },

  row:      { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 10 },
  rowIcon:  { width: 34, height: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  rowLabel: { fontSize: 14, fontWeight: '700' },
  rowSub:   { fontSize: 11, color: C.gray, marginTop: 2 },
  divider:  { height: 1, backgroundColor: C.border, marginLeft: 56 },
  versionText: { fontSize: 13, fontWeight: '700', color: C.gray },

  logoutBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: C.red + '14', borderWidth: 1, borderColor: C.red + '44', borderRadius: 14, height: 50, marginTop: 20 },
  logoutText: { fontSize: 14, fontWeight: '800', color: C.red },
});
let s = mk__s();
registerThemedStyles(() => { s = mk__s(); });
