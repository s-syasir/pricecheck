import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Pressy } from '@/components/Pressy';
import { ProductRow } from '@/components/ProductRow';
import { Skeleton } from '@/components/Skeleton';
import { api, type Product } from '@/lib/api';
import { prettyName } from '@/lib/format';
import { cancelPick, deliverPick } from '@/lib/pick';
import { useHistory } from '@/lib/store';
import { useTheme } from '@/lib/theme';

export default function Search() {
  const params = useLocalSearchParams<{ q?: string; pick?: string }>();
  const picking = params.pick === '1';
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState(params.q ?? '');
  const [found, setFound] = useState<{ q: string; items: Product[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const history = useHistory();
  const seq = useRef(0);

  const digits = q.replace(/\s/g, '');
  const isCode = /^\d{8,14}$/.test(digits);

  const query = q.trim();
  const active = !isCode && query.length >= 2;
  const results = active && found ? found.items : null;
  const loading = active && found?.q !== query;

  useEffect(() => {
    if (!active) return;
    const id = ++seq.current;
    // debounce typing so each keystroke doesn't hit the catalog
    const h = setTimeout(() => {
      api
        .search(query)
        .then((items) => id === seq.current && (setFound({ q: query, items }), setErr(null)))
        .catch((e) => id === seq.current && (setFound({ q: query, items: [] }), setErr((e as Error).message)));
    }, 350);
    return () => clearTimeout(h);
  }, [query, active]);

  const open = (upc: string) => router.push({ pathname: '/product/[upc]', params: { upc } });
  const choose = (p: Product) => {
    if (picking && deliverPick(p)) router.back();
    else open(p.upc);
  };
  useEffect(() => () => void (picking && cancelPick()), [picking]);
  const openCode = () => (picking ? api.product(digits).then(choose, (e) => setErr((e as Error).message)) : open(digits));

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top + 8 }}>
      <View style={styles.bar}>
        <View style={[styles.field, { backgroundColor: t.card, borderColor: t.border }]}>
          <Icon name="search" size={18} color={t.textDim} />
          <TextInput
            autoFocus
            value={q}
            onChangeText={setQ}
            placeholder={picking ? 'Find the product' : 'Product name or barcode'}
            placeholderTextColor={t.textFaint}
            returnKeyType="search"
            onSubmitEditing={() => isCode && openCode()}
            style={[styles.input, { color: t.text }]}
          />
          {q.length > 0 && (
            <Pressy haptic={false} onPress={() => setQ('')} style={[styles.clear, { backgroundColor: t.skeleton }]}>
              <Icon name="close" size={12} color={t.textDim} />
            </Pressy>
          )}
        </View>
        <Pressy haptic={false} onPress={() => router.back()} style={{ paddingVertical: 10, paddingLeft: 4 }}>
          <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Cancel</Text>
        </Pressy>
      </View>

      {isCode ? (
        <Animated.View entering={FadeIn} style={{ padding: 20 }}>
          <Pressy onPress={openCode} style={[styles.codeBtn, { backgroundColor: t.accent }]}>
            <Icon name="barcode" size={20} color={t.accentInk} />
            <Text style={[styles.codeText, { color: t.accentInk }]}>Look up {digits}</Text>
          </Pressy>
          {err && picking && <Text style={[styles.empty, { color: t.danger }]}>{err}</Text>}
        </Animated.View>
      ) : loading && !found ? (
        <View style={{ padding: 20, gap: 10 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width="100%" height={76} radius={18} />
          ))}
        </View>
      ) : results && !err ? (
        <FlatList
          data={results}
          keyExtractor={(p) => p.upc}
          contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: insets.bottom + 40 }}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={[styles.empty, { color: t.textDim }]}>Nothing matched “{q}”.</Text>}
          renderItem={({ item, index }) => (
            <Animated.View entering={FadeInDown.delay(index * 30).springify().damping(18)}>
              <ProductRow p={item} onPress={() => choose(item)} />
            </Animated.View>
          )}
        />
      ) : (
        <View style={{ padding: 20 }}>
          {err && <Text style={[styles.empty, { color: t.danger }]}>{err}</Text>}
          {history.length > 0 && (
            <>
              <Text style={[styles.section, { color: t.textDim }]}>Recently checked</Text>
              {history.slice(0, 8).map((h) => (
                <Pressy key={h.upc} haptic={false} onPress={() => open(h.upc)} style={styles.recentRow}>
                  <Icon name="history" size={16} color={t.textFaint} />
                  <Text numberOfLines={1} style={[styles.recentText, { color: t.text }]}>
                    {prettyName(h.name)}
                  </Text>
                </Pressy>
              ))}
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
  },
  input: { flex: 1, fontSize: 16, paddingVertical: 12 },
  clear: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  codeBtn: { flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 16, paddingVertical: 16 },
  codeText: { fontSize: 16, fontWeight: '800' },
  empty: { textAlign: 'center', marginTop: 30, fontSize: 15 },
  section: { fontSize: 13, fontWeight: '700', marginBottom: 6, marginLeft: 4 },
  recentRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 4 },
  recentText: { fontSize: 15, flex: 1 },
});
