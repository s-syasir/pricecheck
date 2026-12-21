import { StyleSheet, Text, View } from 'react-native';

import { retailerColor, retailerInitials } from '@/lib/retailers';

export function RetailerBadge({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <View style={[styles.b, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: retailerColor(name) }]}>
      <Text style={[styles.t, { fontSize: size * 0.36 }]}>{retailerInitials(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  b: { alignItems: 'center', justifyContent: 'center' },
  t: { color: '#fff', fontWeight: '800', letterSpacing: -0.3 },
});
