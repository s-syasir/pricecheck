import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Pressy } from '@/components/Pressy';
import { RetailerBadge } from '@/components/RetailerBadge';
import { Segmented } from '@/components/Segmented';
import { Skeleton } from '@/components/Skeleton';
import * as db from '@/lib/db';
import { money, prettyName } from '@/lib/format';
import { requestPick } from '@/lib/pick';
import { planTrips, priceList, type ListPrices, type Plan } from '@/lib/plan';
import { useTheme } from '@/lib/theme';

type Which = 'one' | 'two';
type Section = { title: string | null; sub: string | null; rows: { item: db.ListItem; price: number | null }[] };

export default function ShoppingList() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<db.ListItem[]>(() => db.listItems());
  const [text, setText] = useState('');
  const [prices, setPrices] = useState<ListPrices>(new Map());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [which, setWhich] = useState<Which>('two');
  const cache = useRef<ListPrices>(new Map());
  const busy = useRef(false);

  const reload = useCallback(() => {
    const next = db.listItems();
    setItems(next);
    const upcs = next.filter((i) => i.upc && !i.done).map((i) => i.upc!);
    if (busy.current || upcs.every((u) => cache.current.has(u))) {
      setPrices(new Map(cache.current));
      return;
    }
    busy.current = true;
    setProgress({ done: 0, total: upcs.filter((u) => !cache.current.has(u)).length });
    priceList(upcs, cache.current, (done, total) => {
      setProgress({ done, total });
      setPrices(new Map(cache.current));
    })
      .catch(() => {})
      .finally(() => {
        busy.current = false;
        setProgress(null);
        setPrices(new Map(cache.current));
      });
  }, []);

  useFocusEffect(reload);

  const open = useMemo(() => items.filter((i) => !i.done), [items]);
  const done = useMemo(() => items.filter((i) => i.done), [items]);
  const trips = useMemo(() => planTrips(open, prices), [open, prices]);
  const plan: Plan | null = trips ? (which === 'two' && trips.two) || trips.one : null;

  const add = () => {
    const name = text.trim();
    if (!name) return;
    db.addListItem({ name });
    setText('');
    Haptics.selectionAsync();
    reload();
  };

  const findProduct = (item?: db.ListItem) => {
    requestPick((p) => {
      if (item) db.linkListItem(item.id, { upc: p.upc, name: p.name, image_url: p.image_url });
      else db.addListItem({ upc: p.upc, name: p.name, image_url: p.image_url });
    });
    router.push({ pathname: '/search', params: { pick: '1', q: item?.name ?? '' } });
  };

  const qty = (item: db.ListItem, d: number) => {
    db.setListQty(item.id, item.qty + d);
    Haptics.selectionAsync();
    reload();
  };

  const toggleDone = (item: db.ListItem) => {
    db.setListDone(item.id, !item.done);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    reload();
  };

  const clearDone = () => {
    db.clearDoneItems();
    reload();
  };

  // shop store by store: the plan's stores in order, then what nothing prices
  const sections = useMemo((): Section[] => {
    if (!plan) return [{ title: null, sub: null, rows: open.map((i) => ({ item: i, price: null })) }];
    const out: Section[] = plan.stores
      .map((s) => {
        const picks = plan.picks.filter((p) => p.retailer === s);
        return {
          title: s,
          sub: `${picks.length} ${picks.length === 1 ? 'item' : 'items'} · ${money(picks.reduce((n, p) => n + p.price * p.item.qty, 0))}`,
          rows: picks.map((p) => ({ item: p.item, price: p.price })),
        };
      })
      .filter((s) => s.rows.length);
    const rest = open.filter((i) => !plan.picks.some((p) => p.item.id === i.id));
    if (rest.length) out.push({ title: 'No price found', sub: null, rows: rest.map((i) => ({ item: i, price: null })) });
    return out;
  }, [plan, open]);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 40, paddingHorizontal: 20 }}
      >
        <View style={styles.head}>
          <Pressy onPress={() => router.back()} accessibilityLabel="Back" style={[styles.glass, { borderColor: t.border, backgroundColor: t.card }]}>
            <Icon name="back" size={20} color={t.text} />
          </Pressy>
          <Text style={[styles.title, { color: t.text }]}>Shopping list</Text>
          <Pressy onPress={() => router.push('/receipt')} accessibilityLabel="Scan a receipt" style={[styles.glass, { borderColor: t.border, backgroundColor: t.card }]}>
            <Icon name="receipt" size={19} color={t.text} />
          </Pressy>
        </View>

        <View style={styles.addRow}>
          <View style={[styles.field, { backgroundColor: t.card, borderColor: t.border }]}>
            <TextInput
              value={text}
              onChangeText={setText}
              onSubmitEditing={add}
              placeholder="Add an item"
              placeholderTextColor={t.textFaint}
              returnKeyType="done"
              blurOnSubmit={false}
              style={[styles.input, { color: t.text }]}
            />
            {text.trim().length > 0 && (
              <Pressy onPress={add} style={[styles.addBtn, { backgroundColor: t.accent }]}>
                <Icon name="add" size={18} color={t.accentInk} />
              </Pressy>
            )}
          </View>
          <Pressy onPress={() => findProduct()} accessibilityLabel="Find a product to add" style={[styles.glass, styles.big, { borderColor: t.border, backgroundColor: t.card }]}>
            <Icon name="search" size={19} color={t.text} />
          </Pressy>
        </View>

        {open.length > 0 && (
          <PlanCard trips={trips} plan={plan} which={which} setWhich={setWhich} progress={progress} count={open.length} />
        )}

        {open.length === 0 && done.length === 0 && (
          <Animated.View entering={FadeIn} style={styles.emptyWrap}>
            <View style={[styles.emptyIcon, { backgroundColor: t.accentSoft }]}>
              <Icon name="cart" size={34} color={t.accent} />
            </View>
            <Text style={[styles.emptyTitle, { color: t.text }]}>Nothing on the list</Text>
            <Text style={[styles.emptyBody, { color: t.textDim }]}>
              Add products from any price screen, or search here. PriceCheck works out the cheapest store, or the cheapest two, for the whole trip.
            </Text>
          </Animated.View>
        )}

        {open.length > 0 &&
          sections.map((s, si) => (
            <Animated.View key={s.title ?? 'all'} layout={LinearTransition.springify().damping(20)} entering={FadeInDown.delay(si * 40)}>
              {s.title && (
                <View style={styles.sectionHead}>
                  {s.title !== 'No price found' && <RetailerBadge name={s.title} size={22} />}
                  <Text style={[styles.sectionTitle, { color: t.text }]}>{s.title}</Text>
                  {s.sub && <Text style={[styles.sectionSub, t.font.num, { color: t.textDim }]}>{s.sub}</Text>}
                </View>
              )}
              <View style={[styles.group, { backgroundColor: t.card, borderColor: t.border, marginTop: s.title ? 0 : 20 }]}>
                {s.rows.map((r, i) => (
                  <Row
                    key={r.item.id}
                    item={r.item}
                    price={r.price}
                    first={i === 0}
                    loading={!!progress && !!r.item.upc && !prices.has(r.item.upc)}
                    onToggle={() => toggleDone(r.item)}
                    onQty={(d) => qty(r.item, d)}
                    onFind={() => findProduct(r.item)}
                  />
                ))}
              </View>
            </Animated.View>
          ))}

        {done.length > 0 && (
          <>
            <View style={styles.sectionHead}>
              <Text style={[styles.sectionTitle, { color: t.textDim }]}>In the cart</Text>
              <Pressy haptic={false} onPress={clearDone} style={{ paddingVertical: 4, paddingLeft: 8 }}>
                <Text style={{ color: t.accent, fontWeight: '700' }}>Clear</Text>
              </Pressy>
            </View>
            <View style={[styles.group, { backgroundColor: t.card, borderColor: t.border }]}>
              {done.map((item, i) => (
                <Row key={item.id} item={item} price={null} first={i === 0} onToggle={() => toggleDone(item)} onQty={(d) => qty(item, d)} />
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function PlanCard({
  trips,
  plan,
  which,
  setWhich,
  progress,
  count,
}: {
  trips: ReturnType<typeof planTrips>;
  plan: Plan | null;
  which: Which;
  setWhich: (w: Which) => void;
  progress: { done: number; total: number } | null;
  count: number;
}) {
  const t = useTheme();
  const loading = !!progress;
  if (!plan || !trips) {
    return (
      <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
        <Text style={[styles.cardLabel, { color: t.textDim }]}>Cheapest trip</Text>
        {loading ? (
          <View style={{ gap: 10, marginTop: 8 }}>
            <Skeleton width={150} height={40} radius={10} />
            <Text style={[styles.cardSub, { color: t.textDim }]}>
              Checking prices · {progress!.done} of {progress!.total}
            </Text>
          </View>
        ) : (
          <Text style={[styles.cardSub, { color: t.textDim, marginTop: 6 }]}>
            No prices yet. Items typed by name need a product: tap Find on each.
          </Text>
        )}
      </View>
    );
  }
  const covered = plan.picks.length;
  const saves = trips.two && which === 'two' ? trips.one.total - trips.two.total : 0;
  const floorSaves = plan.total - trips.floor.total;
  return (
    <Animated.View entering={FadeInDown.springify().damping(18)} style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
      <Text style={[styles.cardLabel, { color: t.textDim }]}>{plan.stores.length > 1 ? 'Cheapest two-store trip' : 'Cheapest single store'}</Text>
      <Animated.View key={`${which}:${plan.total}`} entering={FadeIn.duration(200)}>
        <Text style={[styles.cardBig, t.font.num, { color: t.accent }]}>{money(plan.total)}</Text>
        <Text style={[styles.cardAt, { color: t.text }]}>at {plan.stores.join(' + ')}</Text>
      </Animated.View>
      <View style={styles.pills}>
        {saves > 0.005 && (
          <View style={[styles.pill, { backgroundColor: t.accentSoft }]}>
            <Icon name="down" size={14} color={t.accent} />
            <Text style={[styles.pillText, t.font.num, { color: t.accent }]}>
              {money(saves)} less than {trips.one.stores[0]} alone
            </Text>
          </View>
        )}
        {covered < count && (
          <View style={[styles.pill, { backgroundColor: t.warnSoft }]}>
            <Icon name="info" size={14} color={t.warn} />
            <Text style={[styles.pillText, { color: t.warn }]}>
              Covers {covered} of {count} items
            </Text>
          </View>
        )}
      </View>
      {trips.floor.stores.length > plan.stores.length && floorSaves > 0.5 && (
        <Text style={[styles.cardSub, t.font.num, { color: t.textDim }]}>
          Every item at its cheapest: {money(trips.floor.total)} across {trips.floor.stores.length} stores
        </Text>
      )}
      {loading && (
        <Text style={[styles.cardSub, { color: t.textDim }]}>
          Checking prices · {progress!.done} of {progress!.total}
        </Text>
      )}
      {trips.two && (
        <View style={{ marginTop: 16 }}>
          <Segmented
            value={which}
            onChange={setWhich}
            options={[
              { value: 'one', label: 'One store' },
              { value: 'two', label: 'Two stores' },
            ]}
          />
        </View>
      )}
    </Animated.View>
  );
}

function Row({
  item,
  price,
  first,
  loading,
  onToggle,
  onQty,
  onFind,
}: {
  item: db.ListItem;
  price: number | null;
  first: boolean;
  loading?: boolean;
  onToggle: () => void;
  onQty: (d: number) => void;
  onFind?: () => void;
}) {
  const t = useTheme();
  const isDone = !!item.done;
  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.borderStrong }]}>
      <Pressy haptic={false} onPress={onToggle} style={{ padding: 4 }}>
        <Icon name={isDone ? 'boxChecked' : 'box'} size={22} color={isDone ? t.accent : t.textFaint} />
      </Pressy>
      <Pressy
        haptic={false}
        scaleTo={0.98}
        onPress={() => (item.upc ? router.push({ pathname: '/product/[upc]', params: { upc: item.upc } }) : onFind?.())}
        style={styles.rowMain}
      >
        <View style={styles.thumb}>
          {item.image_url ? (
            <Image source={item.image_url} style={{ width: 34, height: 34 }} contentFit="contain" />
          ) : (
            <Icon name={item.upc ? 'barcode' : 'edit'} size={16} color="#999" />
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={2}
            style={[styles.rowName, { color: isDone ? t.textFaint : t.text, textDecorationLine: isDone ? 'line-through' : 'none' }]}
          >
            {prettyName(item.name)}
          </Text>
          {!item.upc && !isDone && <Text style={[styles.rowHint, { color: t.accent }]}>Find the product to price it</Text>}
        </View>
      </Pressy>
      {!isDone && (
        <View style={styles.right}>
          {loading ? (
            <Skeleton width={46} height={16} />
          ) : price != null ? (
            <Text style={[styles.price, t.font.num, { color: t.text }]}>{money(price * item.qty)}</Text>
          ) : null}
          <View style={[styles.stepper, { backgroundColor: t.dark ? 'rgba(255,255,255,0.06)' : 'rgba(10,10,20,0.05)' }]}>
            <Pressy haptic={false} onPress={() => onQty(-1)} style={styles.step}>
              <Icon name={item.qty === 1 ? 'trash' : 'minus'} size={14} color={t.textDim} />
            </Pressy>
            <Text style={[styles.qty, t.font.num, { color: t.text }]}>{item.qty}</Text>
            <Pressy haptic={false} onPress={() => onQty(1)} style={styles.step}>
              <Icon name="add" size={14} color={t.textDim} />
            </Pressy>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, fontSize: 28, fontWeight: '800', letterSpacing: -1 },
  glass: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  big: { width: 50, height: 50, borderRadius: 16 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 18 },
  field: { flex: 1, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 16, paddingLeft: 14, paddingRight: 6, height: 50 },
  input: { flex: 1, fontSize: 16 },
  addBtn: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  card: { marginTop: 18, borderRadius: 28, padding: 20, borderWidth: 1 },
  cardLabel: { fontSize: 13, fontWeight: '600' },
  cardBig: { fontSize: 48, fontWeight: '900', letterSpacing: -2, marginTop: 2 },
  cardAt: { fontSize: 17, fontWeight: '700', letterSpacing: -0.3, marginTop: -2 },
  cardSub: { fontSize: 13, marginTop: 10, lineHeight: 18 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  pillText: { fontSize: 13, fontWeight: '700' },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 24, marginBottom: 10, marginLeft: 4 },
  sectionTitle: { fontSize: 15, fontWeight: '800', letterSpacing: -0.2, flex: 1 },
  sectionSub: { fontSize: 13, fontWeight: '600' },
  group: { borderRadius: 20, borderWidth: 1, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 10, paddingRight: 12, paddingVertical: 10 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  thumb: { width: 40, height: 40, borderRadius: 10, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  rowName: { fontSize: 14.5, fontWeight: '600', lineHeight: 18 },
  rowHint: { fontSize: 12, fontWeight: '700', marginTop: 2 },
  right: { alignItems: 'flex-end', gap: 6 },
  price: { fontSize: 15, fontWeight: '800' },
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: 999 },
  step: { width: 28, height: 26, alignItems: 'center', justifyContent: 'center' },
  qty: { fontSize: 13, fontWeight: '700', minWidth: 14, textAlign: 'center' },
  emptyWrap: { alignItems: 'center', marginTop: 60, paddingHorizontal: 20, gap: 12 },
  emptyIcon: { width: 80, height: 80, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 22, fontWeight: '800', letterSpacing: -0.6 },
  emptyBody: { fontSize: 14.5, lineHeight: 20, textAlign: 'center' },
});
