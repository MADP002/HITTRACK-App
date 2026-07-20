import React from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { PLANS, peso } from '../../lib/plans';
import { C, registerThemedStyles } from '../../lib/theme';

// A function, not an object literal: a module-scope object would capture the
// palette at import time and keep dark-theme accents after a theme switch.
const discColor = (d) => ({ Boxing: C.red, 'Muay Thai': C.gold, Private: C.purple })[d];

export default function PlansScreen() {
  const router = useRouter();
  const cats = [...new Set(PLANS.map(p => p.category))];

  return (
    <SafeAreaView edges={['top']} style={s.safe}>
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={20} color={C.white} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>💳 Membership Plans</Text>
          <Text style={s.headerSub}>Wild Bout Boxing Gym · Makati</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        <View style={s.note}>
          <Ionicons name="cash-outline" size={16} color={C.green} />
          <Text style={s.noteText}>Cash only — pay at the gym front desk and an admin activates your plan on the spot.</Text>
        </View>

        {cats.map(cat => (
          <View key={cat} style={{ gap: 10 }}>
            <Text style={s.catTitle}>{cat}</Text>
            {PLANS.filter(p => p.category === cat).map(p => {
              const col = discColor(p.discipline) || C.gold;
              return (
                <View key={p.id} style={[s.planCard, { borderColor: col + '33' }]}>
                  <View style={[s.planAccent, { backgroundColor: col }]} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={s.planTop}>
                      <View style={[s.discChip, { backgroundColor: col + '22', borderColor: col + '44' }]}>
                        <Text style={[s.discChipText, { color: col }]}>{p.discipline}</Text>
                      </View>
                      <Text style={s.planLabel}>{p.label}</Text>
                    </View>
                    <Text style={s.planMeta}>
                      {p.durationDays > 0 ? `${p.durationDays} days access` : 'Single session'}
                      {p.sessions ? ` · ${p.sessions} sessions` : ''}
                    </Text>
                  </View>
                  <Text style={[s.planPrice, { color: col }]}>{peso(p.amount)}</Text>
                </View>
              );
            })}
          </View>
        ))}

        <Text style={s.footer}>Wild Bout rate card. Rates may change — confirm at the front desk.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const mk__s = () => StyleSheet.create({
  safe:   { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  backBtn:{ width: 38, height: 38, borderRadius: 10, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '900', color: C.white },
  headerSub:   { fontSize: 11, color: C.gray, marginTop: 2 },

  scroll: { padding: 16, paddingBottom: 40, gap: 18 },
  note:   { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.green + '12', borderWidth: 1, borderColor: C.green + '33', borderRadius: 12, padding: 12 },
  noteText: { flex: 1, fontSize: 12, color: C.lightGray, lineHeight: 17 },

  catTitle: { fontSize: 13, fontWeight: '900', color: C.white, letterSpacing: 0.4, textTransform: 'uppercase' },
  planCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 16, borderWidth: 1, padding: 14, paddingLeft: 16, overflow: 'hidden', position: 'relative' },
  planAccent: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  planTop:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
  discChip: { borderRadius: 50, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
  discChipText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },
  planLabel: { fontSize: 15, fontWeight: '800', color: C.white },
  planMeta:  { fontSize: 11, color: C.gray },
  planPrice: { fontSize: 18, fontWeight: '900' },

  footer: { fontSize: 10, color: C.gray, textAlign: 'center', marginTop: 4 },
});
let s = mk__s();
registerThemedStyles(() => { s = mk__s(); });
