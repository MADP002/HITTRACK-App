import { View, Text, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native';
import { C, registerThemedStyles } from '../../lib/theme';

export default function BoxingTrainingScreen() {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.center}>
        <Text style={styles.emoji}>🥊</Text>
        <Text style={styles.text}>Boxing Training</Text>
        <Text style={styles.sub}>Coming soon</Text>
      </View>
    </SafeAreaView>
  );
}

const mk__styles = () => StyleSheet.create({
  safe:   { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 8 },
  emoji:  { fontSize: 48 },
  text:   { fontSize: 24, fontWeight: '900', color: '#FFFFFF' },
  sub:    { fontSize: 14, color: '#888888' },
});
let styles = mk__styles();
registerThemedStyles(() => { styles = mk__styles(); });