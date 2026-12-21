import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import type { Product } from '@/lib/api';
import { prettyName } from '@/lib/format';
import { useTheme } from '@/lib/theme';

import { Icon } from './Icon';
import { Pressy } from './Pressy';

export function ProductRow({ p, onPress, highlight }: { p: Product; onPress: () => void; highlight?: boolean }) {
  const t = useTheme();
  return (
    <Pressy
      onPress={onPress}
      scaleTo={0.98}
      style={[
        styles.row,
        { backgroundColor: highlight ? t.accentSoft : t.card, borderColor: highlight ? t.accent : t.border },
      ]}
    >
      <View style={styles.img}>
        {p.image_url ? (
          <Image source={p.image_url} style={{ width: 48, height: 48 }} contentFit="contain" />
        ) : (
          <Icon name="barcode" size={22} color="#999" />
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        {p.brand && (
          <Text numberOfLines={1} style={[styles.brand, { color: t.textDim }]}>
            {p.brand}
          </Text>
        )}
        <Text numberOfLines={2} style={[styles.name, { color: t.text }]}>
          {prettyName(p.name)}
        </Text>
        {p.size_text && (
          <Text numberOfLines={1} style={[styles.size, { color: t.textFaint }]}>
            {p.size_text}
          </Text>
        )}
      </View>
      <Icon name="chevron" size={16} color={t.textFaint} />
    </Pressy>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 18, borderWidth: 1 },
  img: {
    width: 56,
    height: 56,
    borderRadius: 14,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  brand: { fontSize: 11.5, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  name: { fontSize: 15, fontWeight: '700', letterSpacing: -0.2 },
  size: { fontSize: 12.5, marginTop: 2 },
});
