import * as WebBrowser from 'expo-web-browser';
import { StyleSheet, Text, View } from 'react-native';

import type { Offer } from '@/lib/api';
import { ago, money, perUnit, type Mode } from '@/lib/format';
import { useTheme } from '@/lib/theme';

import { Icon } from './Icon';
import { Pressy } from './Pressy';
import { RetailerBadge } from './RetailerBadge';

const KIND = {
  live: { label: 'Live', icon: 'live' },
  ad: { label: 'Weekly ad', icon: 'tag' },
  manual: { label: 'You', icon: 'edit' },
  reference: { label: 'Snapshot', icon: 'clock' },
} as const;

export function OfferCard({
  offer,
  mode,
  best,
  delta,
  tagline,
}: {
  offer: Offer;
  mode: Mode;
  best: boolean;
  delta: number | null;
  tagline?: string;
}) {
  const t = useTheme();
  const k = KIND[offer.kind];
  const kindColor =
    offer.kind === 'live' ? t.accent : offer.kind === 'ad' ? t.warn : offer.kind === 'manual' ? t.info : t.textFaint;
  const unit = offer.quantity?.unit ?? 'unit';
  const primary =
    mode === 'unit' ? (offer.unit_price != null ? perUnit(offer.unit_price, unit) : '—') : money(offer.price);
  const secondary =
    mode === 'unit'
      ? money(offer.price) + (offer.quantity ? ` · ${trimNum(offer.quantity.value)} ${unit}` : '')
      : offer.unit_price != null
        ? perUnit(offer.unit_price, unit)
        : offer.quantity
          ? `${trimNum(offer.quantity.value)} ${unit}`
          : 'size unknown';

  return (
    <Pressy
      disabled={!offer.url}
      onPress={() => offer.url && WebBrowser.openBrowserAsync(offer.url)}
      scaleTo={0.98}
      style={[
        styles.card,
        {
          backgroundColor: best ? t.accentSoft : t.card,
          borderColor: best ? t.accent : t.border,
        },
      ]}
    >
      <RetailerBadge name={offer.retailer} />
      <View style={styles.mid}>
        <View style={styles.row}>
          <Text numberOfLines={1} style={[styles.name, { color: t.text }]}>
            {offer.retailer}
          </Text>
          {best && (
            <View style={[styles.bestTag, { backgroundColor: t.accent }]}>
              <Text style={[styles.bestText, { color: t.accentInk }]}>BEST</Text>
            </View>
          )}
        </View>
        <View style={[styles.row, { marginTop: 4, gap: 4 }]}>
          <Icon name={k.icon} size={12} color={kindColor} />
          <Text numberOfLines={1} style={[styles.meta, { color: t.textDim }]}>
            <Text style={{ color: kindColor, fontWeight: '600' }}>{k.label}</Text>
            {' · '}
            {ago(offer.observed_at)}
            {offer.store && offer.store !== offer.retailer ? ` · ${offer.store}` : ''}
            {offer.distance_mi != null ? ` · ${offer.distance_mi < 10 ? offer.distance_mi.toFixed(1) : Math.round(offer.distance_mi)} mi` : ''}
          </Text>
        </View>
        {tagline ? (
          <Text numberOfLines={2} style={[styles.tagline, { color: t.info }]}>
            {tagline}
          </Text>
        ) : null}
        {offer.title && (
          <Text numberOfLines={2} style={[styles.title, { color: t.textFaint }]}>
            {offer.title}
          </Text>
        )}
        {offer.note && (
          <View style={[styles.flag, { backgroundColor: t.warnSoft }]}>
            <Text style={[styles.flagText, { color: t.warn }]}>{offer.note}</Text>
          </View>
        )}
      </View>
      <View style={styles.right}>
        {offer.regular_price != null && mode === 'total' && (
          <Text style={[styles.was, { color: t.textFaint }]}>{money(offer.regular_price)}</Text>
        )}
        <Text style={[styles.price, t.font.num, { color: best ? t.accent : t.text }]}>{primary}</Text>
        <Text style={[styles.sub, t.font.num, { color: t.textDim }]}>
          {delta != null && delta > 0.005 && (
            <Text style={{ color: t.danger }}>+{mode === 'unit' ? perUnit(delta, unit) : money(delta)}  </Text>
          )}
          {secondary}
        </Text>
      </View>
    </Pressy>
  );
}

function trimNum(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
  },
  mid: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3, flexShrink: 1 },
  bestTag: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  bestText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  meta: { fontSize: 12.5, flexShrink: 1 },
  title: { fontSize: 12, marginTop: 3, lineHeight: 16 },
  tagline: { fontSize: 12.5, fontWeight: '700', marginTop: 4 },
  flag: { alignSelf: 'flex-start', marginTop: 6, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  flagText: { fontSize: 11.5, fontWeight: '600' },
  right: { alignItems: 'flex-end' },
  was: { fontSize: 12, textDecorationLine: 'line-through' },
  price: { fontSize: 20, fontWeight: '800', letterSpacing: -0.6 },
  sub: { fontSize: 12, marginTop: 2 },
});
