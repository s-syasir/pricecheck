import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  interpolate,
  LinearTransition,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { OfferCard } from '@/components/OfferCard';
import { Pressy } from '@/components/Pressy';
import { Segmented } from '@/components/Segmented';
import { Skeleton } from '@/components/Skeleton';
import { bestUnitOf, betterDeals, dealKey, type Alt } from '@/lib/alternatives';
import { api, ApiError, SOURCE_DEFS, type Offer, type Product, type SourceInfo, type SourceResult } from '@/lib/api';
import { money, offerKey, perUnit, prettyName, rank, type Mode } from '@/lib/format';
import { enableAlerts } from '@/lib/alerts';
import { addListItem, addWatch, isWatched, onList, removeFromList, removeWatch } from '@/lib/db';
import { pushHistory } from '@/lib/store';
import { useTheme } from '@/lib/theme';

const OFFER_SOURCES = SOURCE_DEFS.map((d) => d.id);
type SourceState = { status: 'loading' } | { status: 'done'; result: SourceResult } | { status: 'failed'; error: string };

export default function ProductScreen() {
  const { upc } = useLocalSearchParams<{ upc: string }>();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [product, setProduct] = useState<Product | null>(null);
  const [productErr, setProductErr] = useState<ApiError | null>(null);
  const [infos, setInfos] = useState<SourceInfo[]>([]);
  const [states, setStates] = useState<Record<string, SourceState>>({});
  const [mode, setMode] = useState<Mode>('total');
  const [refreshing, setRefreshing] = useState(false);
  const firstFocus = useRef(true);
  const [watched, setWatched] = useState(() => isWatched(upc));
  const [listed, setListed] = useState(() => onList(upc));
  const [alts, setAlts] = useState<Alt[]>([]);
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  const headerBg = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.get(), [40, 110], [0, 1], 'clamp') }));
  const headerTitle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.get(), [90, 140], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(scrollY.get(), [90, 140], [6, 0], 'clamp') }],
  }));

  const loadOffers = useCallback(
    async (only?: string[]) => {
      let srcs = infos;
      if (!srcs.length) {
        try {
          srcs = await api.sources();
          setInfos(srcs);
        } catch {
          srcs = OFFER_SOURCES.map((id) => ({ id, label: id, enabled: true, reason: null }));
        }
      }
      const ids = srcs.filter((s) => s.enabled && OFFER_SOURCES.includes(s.id)).map((s) => s.id);
      const targets = only ? ids.filter((i) => only.includes(i)) : ids;
      setStates((prev) => ({ ...prev, ...Object.fromEntries(targets.map((i) => [i, { status: 'loading' as const }])) }));
      await Promise.all(
        targets.map(async (id) => {
          try {
            const result = await api.offers(id, upc);
            setStates((prev) => ({ ...prev, [id]: { status: 'done', result } }));
          } catch (e) {
            setStates((prev) => ({ ...prev, [id]: { status: 'failed', error: (e as Error).message } }));
          }
        }),
      );
      // a retailer may have corrected the package size while checking; show it
      api
        .product(upc)
        .then((p) => setProduct((cur) => (cur && cur.size_text !== p.size_text ? p : cur)))
        .catch(() => {});
      if (!only) api.alternatives(upc).then(setAlts).catch(() => {});
    },
    [infos, upc],
  );

  useEffect(() => {
    let alive = true;
    api
      .product(upc)
      .then((p) => {
        if (!alive) return;
        setProduct(p);
        if (p.quantity) setMode('unit');
        loadOffers();
      })
      .catch((e: ApiError) => alive && setProductErr(e));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upc]);

  // coming back from "add a price" should show the new entry without a full reload
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      if (product) loadOffers(['manual']);
    }, [product, loadOffers]),
  );

  const offers = useMemo(
    () =>
      Object.values(states).flatMap((s) => (s.status === 'done' ? s.result.offers : [])) as Offer[],
    [states],
  );
  const ranked = useMemo(() => rank(offers, mode), [offers, mode]);
  const metric = (o: Offer) => (mode === 'unit' ? o.unit_price : o.price);
  const comparable = ranked.filter((o) => metric(o) != null && !o.note);
  const best = comparable[0];
  // savings vs the next real option is what you'd act on; the priciest is often a stale outlier
  const runnerUp = comparable.find((o) => o.retailer !== best?.retailer);
  const loading = Object.values(states).some((s) => s.status === 'loading');
  // the point is the best deal, not just this exact box: cheaper per unit by 3%+ within the size window
  const bestUnit = comparable.length ? bestUnitOf(ranked) : null;
  const { better, top: topBetter } = betterDeals(alts, bestUnit);
  const unit = product?.quantity?.unit ?? 'unit';

  useEffect(() => {
    if (!product || loading) return;
    // history headlines the lowest shelf price regardless of which mode is on screen
    const cheapest = rank(offers, 'total').find((o) => !o.note);
    pushHistory({
      upc: product.upc,
      name: product.name,
      image_url: product.image_url,
      bestPrice: cheapest?.price ?? null,
      bestRetailer: cheapest?.retailer ?? null,
      at: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product, loading]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadOffers();
    setRefreshing(false);
  };

  const toggleWatch = async () => {
    if (!product) return;
    if (watched) {
      removeWatch(product.upc);
      setWatched(false);
      Haptics.selectionAsync();
      return;
    }
    if (!(await enableAlerts())) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    const cheapest = rank(offers, 'total').find((o) => !o.note);
    addWatch({
      upc: product.upc,
      name: prettyName(product.name),
      image_url: product.image_url,
      best_price: cheapest?.price ?? null,
      best_retailer: cheapest?.retailer ?? null,
      // a deal already on screen isn't news, so only later ones alert
      alt_key: topBetter?.relation === 'size' ? dealKey(topBetter) : null,
    });
    setWatched(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const toggleList = () => {
    if (!product) return;
    if (listed) removeFromList(product.upc);
    else addListItem({ upc: product.upc, name: prettyName(product.name), image_url: product.image_url });
    setListed(!listed);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  if (productErr) return <NotFound err={productErr} upc={upc} />;

  const issues = [
    // sources the user switched off on purpose aren't problems worth listing
    ...infos.filter((s) => !s.enabled && s.reason !== 'Turned off').map((s) => ({ label: s.label, msg: s.reason ?? 'Off' })),
    ...Object.entries(states).flatMap(([id, s]) => {
      const label = infos.find((i) => i.id === id)?.label ?? id;
      if (s.status === 'failed') return [{ label, msg: s.error }];
      if (s.status === 'done' && s.result.error) return [{ label, msg: s.result.error }];
      return [];
    }),
  ];

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingTop: insets.top + 64, paddingBottom: insets.bottom + 120, paddingHorizontal: 20 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.textDim} />}
      >
        {/* Product hero */}
        <View style={styles.hero}>
          <View style={[styles.imgCard, { borderColor: t.border }]}>
            {product?.image_url ? (
              <Image source={product.image_url} style={styles.img} contentFit="contain" transition={250} />
            ) : product ? (
              <Icon name="barcode" size={36} color="#999" />
            ) : (
              <Skeleton width={96} height={96} radius={18} />
            )}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            {product ? (
              <Animated.View entering={FadeIn.duration(250)}>
                {product.brand && <Text style={[styles.brand, { color: t.textDim }]}>{product.brand}</Text>}
                <Text style={[styles.name, { color: t.text }]} numberOfLines={3}>
                  {prettyName(product.name)}
                </Text>
                <View style={styles.chips}>
                  {product.quantity ? (
                    <Chip text={product.quantity.text} />
                  ) : (
                    <Chip text="Size unknown" warn />
                  )}
                  <Chip text={`UPC ${product.upc.replace(/^0/, '')}`} faint />
                </View>
              </Animated.View>
            ) : (
              <View style={{ gap: 8 }}>
                <Skeleton width={80} height={12} />
                <Skeleton width="90%" height={22} />
                <Skeleton width="60%" height={22} />
              </View>
            )}
          </View>
        </View>

        {/* The answer */}
        <View style={[styles.answer, { backgroundColor: t.card, borderColor: t.border }]}>
          <Text style={[styles.answerLabel, { color: t.textDim }]}>
            {mode === 'unit' ? `Best price per ${unit}` : 'Best price'}
          </Text>
          {best ? (
            <Animated.View key={`${mode}:${offerKey(best)}`} entering={FadeInDown.springify().damping(16)}>
              <Text style={[styles.big, t.font.num, { color: t.accent }]}>
                {mode === 'unit' && best.unit_price != null ? perUnit(best.unit_price, unit) : money(best.price)}
              </Text>
              <Text style={[styles.answerAt, { color: t.text }]}>
                at {best.retailer}
                {mode === 'unit' && <Text style={{ color: t.textDim }}> · {money(best.price)} total</Text>}
              </Text>
              {runnerUp && metric(runnerUp)! - metric(best)! > 0.005 && (
                <View style={[styles.savePill, { backgroundColor: t.accentSoft }]}>
                  <Icon name="down" size={14} color={t.accent} />
                  <Text style={[styles.saveText, t.font.num, { color: t.accent }]}>
                    {mode === 'unit'
                      ? `${Math.round((1 - metric(best)! / metric(runnerUp)!) * 100)}% less per ${unit} than ${runnerUp.retailer}`
                      : `${money(runnerUp.price - best.price)} less than ${runnerUp.retailer}`}
                  </Text>
                </View>
              )}
              {topBetter && (
                <View style={[styles.savePill, { backgroundColor: t.infoSoft }]}>
                  <Icon name="sparkle" size={14} color={t.info} />
                  <Text style={[styles.saveText, t.font.num, { color: t.info }]} numberOfLines={2}>
                    {topBetter.relation === 'size' ? 'Better deal' : 'Similar item'}: {topBetter.quantity?.text} at {topBetter.retailer},{' '}
                    {Math.round((1 - topBetter.unit_price! / bestUnit!) * 100)}% less per {unit}
                  </Text>
                </View>
              )}
            </Animated.View>
          ) : loading || !product ? (
            <View style={{ gap: 10, marginTop: 6 }}>
              <Skeleton width={160} height={48} radius={12} />
              <Skeleton width={120} height={16} />
            </View>
          ) : (
            <View style={{ marginTop: 6 }}>
              <Text style={[styles.empty, { color: t.text }]}>No prices yet</Text>
              <Text style={[styles.emptySub, { color: t.textDim }]}>
                Add the price on the shelf and PriceCheck remembers it for next time.
              </Text>
            </View>
          )}

          {product?.quantity && (
            <View style={{ marginTop: 18 }}>
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'total', label: 'Price' },
                  { value: 'unit', label: `Per ${unit}` },
                ]}
              />
            </View>
          )}
        </View>

        {/* Ranked offers */}
        {(ranked.length > 0 || loading) && (
          <Text style={[styles.section, { color: t.textDim }]}>
            {ranked.length} {ranked.length === 1 ? 'price' : 'prices'}
            {loading ? ' · checking…' : ''}
          </Text>
        )}
        <View style={{ gap: 10 }}>
          {ranked.map((o, i) => (
            <Animated.View
              key={offerKey(o)}
              entering={FadeInDown.delay(i * 40).springify().damping(18)}
              layout={LinearTransition.springify().damping(20)}
            >
              <OfferCard
                offer={o}
                mode={mode}
                best={o === best}
                delta={best && metric(o) != null && !o.note ? metric(o)! - metric(best)! : null}
              />
            </Animated.View>
          ))}
          {loading &&
            Object.values(states)
              .filter((s) => s.status === 'loading')
              .map((_, i) => <OfferSkeleton key={`sk${i}`} />)}
        </View>

        {better.length > 0 && !loading && (
          <>
            <Text style={[styles.section, { color: t.textDim }]}>Better deals nearby</Text>
            <View style={{ gap: 10 }}>
              {better.map((a, i) => {
                const pct = bestUnit ? Math.round((1 - a.unit_price! / bestUnit) * 100) : null;
                const upfront = best ? a.price - best.price : null;
                const label = a.relation === 'size' ? (a.quantity!.value > (product?.quantity?.value ?? 0) ? 'Bigger size' : 'Smaller size') : 'Similar';
                return (
                  <Animated.View key={`alt${i}:${a.retailer}:${a.price}`} entering={FadeInDown.delay(i * 40).springify().damping(18)}>
                    <OfferCard
                      offer={a}
                      mode="unit"
                      best={false}
                      delta={null}
                      tagline={[
                        label,
                        pct != null && pct > 0 ? `${pct}% less per ${unit}` : null,
                        upfront != null && upfront > 0.005 ? `${money(upfront)} more up front` : upfront != null && upfront < -0.005 ? `${money(-upfront)} less up front` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                  </Animated.View>
                );
              })}
            </View>
          </>
        )}

        {issues.length > 0 && !loading && (
          <View style={[styles.issues, { borderColor: t.border }]}>
            {issues.map((s, i) => (
              <View key={i} style={styles.issueRow}>
                <Icon name="offline" size={14} color={t.textFaint} />
                <Text style={[styles.issueText, { color: t.textFaint }]} numberOfLines={2}>
                  <Text style={{ fontWeight: '700' }}>{s.label}</Text> · {s.msg}
                </Text>
              </View>
            ))}
          </View>
        )}
      </Animated.ScrollView>

      {/* floating chrome */}
      <Animated.View
        pointerEvents="none"
        style={[styles.headerBg, { height: insets.top + 60, borderColor: t.border }, headerBg]}
      >
        <BlurView intensity={60} tint={t.dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, opacity: Platform.OS === 'ios' ? 0.55 : 0.94 }]} />
      </Animated.View>
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        <Animated.Text
          numberOfLines={1}
          style={[styles.headerTitle, { color: t.text, top: insets.top + 18 }, headerTitle]}
        >
          {product ? prettyName(product.name) : ''}
        </Animated.Text>
        <GlassIcon onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        <View style={{ flex: 1 }} />
        {product && (
          <Pressy onPress={toggleList} accessibilityLabel={listed ? 'Remove from list' : 'Add to list'} style={[styles.glass, { borderColor: listed ? t.accent : t.border, marginRight: 8 }]}>
            <BlurView intensity={50} tint={t.dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
            {listed && <View style={[StyleSheet.absoluteFill, { backgroundColor: t.accentSoft }]} />}
            <Icon name={listed ? 'check' : 'cart'} size={19} color={listed ? t.accent : t.text} />
          </Pressy>
        )}
        {product && (
          <Pressy onPress={toggleWatch} style={[styles.watch, { borderColor: watched ? t.accent : t.border }]}>
            <BlurView intensity={50} tint={t.dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
            {watched && <View style={[StyleSheet.absoluteFill, { backgroundColor: t.accentSoft }]} />}
            <Icon name={watched ? 'bell' : 'bellOff'} size={17} color={watched ? t.accent : t.text} />
            <Text style={[styles.watchText, { color: watched ? t.accent : t.text }]}>{watched ? 'Watching' : 'Watch price'}</Text>
          </Pressy>
        )}
      </View>
      {product && (
        <Animated.View entering={FadeInDown.delay(200)} style={[styles.cta, { bottom: insets.bottom + 16 }]}>
          <Pressy
            onPress={() =>
              router.push({
                pathname: '/add-price',
                params: { upc: product.upc, name: product.name, size: product.size_text ?? '' },
              })
            }
            style={[styles.ctaBtn, { backgroundColor: t.text }]}
          >
            <Icon name="add" size={18} color={t.bg} />
            <Text style={[styles.ctaText, { color: t.bg }]}>Add a price you saw</Text>
          </Pressy>
        </Animated.View>
      )}
    </View>
  );
}

function Chip({ text, warn, faint }: { text: string; warn?: boolean; faint?: boolean }) {
  const t = useTheme();
  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: warn ? t.warnSoft : t.dark ? 'rgba(255,255,255,0.07)' : 'rgba(10,10,20,0.05)' },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[styles.chipText, { color: warn ? t.warn : faint ? t.textFaint : t.textDim }]}
      >
        {text}
      </Text>
    </View>
  );
}

function OfferSkeleton() {
  const t = useTheme();
  return (
    <View style={[styles.skelCard, { backgroundColor: t.card, borderColor: t.border }]}>
      <Skeleton width={40} height={40} radius={12} />
      <View style={{ flex: 1, gap: 8 }}>
        <Skeleton width="50%" height={14} />
        <Skeleton width="35%" height={10} />
      </View>
      <Skeleton width={64} height={22} radius={8} />
    </View>
  );
}

function GlassIcon({ onPress }: { onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressy onPress={onPress} accessibilityLabel="Back" style={[styles.glass, { borderColor: t.border }]}>
      <BlurView intensity={50} tint={t.dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
      <Icon name="back" size={20} color={t.text} />
    </Pressy>
  );
}

function NotFound({ err, upc }: { err: ApiError; upc: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const missing = err.status === 404;
  return (
    <View style={[styles.nf, { backgroundColor: t.bg, paddingTop: insets.top + 64 }]}>
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <GlassIcon onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      </View>
      <View style={[styles.nfIcon, { backgroundColor: missing ? t.warnSoft : t.infoSoft }]}>
        <Icon name={missing ? 'barcode' : 'offline'} size={40} color={missing ? t.warn : t.info} />
      </View>
      <Text style={[styles.nfTitle, { color: t.text }]}>{missing ? "Don't know this one yet" : "Couldn't check"}</Text>
      <Text style={[styles.nfBody, { color: t.textDim }]}>
        {missing
          ? `No catalog has barcode ${upc}. Try searching for it by name.`
          : err.message}
      </Text>
      <Pressy onPress={() => router.replace(missing ? '/search' : '/')} style={[styles.nfBtn, { backgroundColor: t.accent }]}>
        <Icon name={missing ? 'search' : 'barcode'} size={18} color={t.accentInk} />
        <Text style={[styles.nfBtnText, { color: t.accentInk }]}>{missing ? 'Search by name' : 'Back to scanner'}</Text>
      </Pressy>
      {missing && (
        <Pressy haptic={false} onPress={() => router.replace('/')} style={{ padding: 12 }}>
          <Text style={{ color: t.textDim, fontWeight: '600' }}>Back to scanner</Text>
        </Pressy>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', gap: 16, alignItems: 'center' },
  imgCard: {
    width: 112,
    height: 112,
    borderRadius: 24,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
  },
  img: { width: 100, height: 100 },
  brand: { fontSize: 13, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase', marginBottom: 2 },
  name: { fontSize: 22, fontWeight: '800', letterSpacing: -0.6, lineHeight: 26 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, maxWidth: '100%' },
  chipText: { fontSize: 12, fontWeight: '600' },
  answer: { marginTop: 24, borderRadius: 28, padding: 20, borderWidth: 1 },
  answerLabel: { fontSize: 13, fontWeight: '600' },
  big: { fontSize: 56, fontWeight: '900', letterSpacing: -2.5, marginTop: 2 },
  answerAt: { fontSize: 17, fontWeight: '700', letterSpacing: -0.3, marginTop: -2 },
  savePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 12,
  },
  saveText: { fontSize: 13, fontWeight: '700' },
  empty: { fontSize: 24, fontWeight: '800', letterSpacing: -0.6 },
  emptySub: { fontSize: 14, lineHeight: 20, marginTop: 4 },
  section: { fontSize: 13, fontWeight: '700', marginTop: 28, marginBottom: 10, marginLeft: 4 },
  skelCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 20, borderWidth: 1 },
  issues: { marginTop: 20, borderTopWidth: 1, paddingTop: 14, gap: 8 },
  issueRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  issueText: { fontSize: 12.5, flex: 1 },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 16, flexDirection: 'row' },
  headerBg: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden', borderBottomWidth: StyleSheet.hairlineWidth },
  watch: {
    height: 44,
    borderRadius: 22,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
    borderWidth: 1,
  },
  watchText: { fontSize: 14, fontWeight: '700' },
  headerTitle: { position: 'absolute', left: 72, right: 208, textAlign: 'left', fontSize: 17, fontWeight: '700', letterSpacing: -0.3 },
  glass: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
  },
  cta: { position: 'absolute', left: 20, right: 20 },
  ctaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 18,
    paddingVertical: 16,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  ctaText: { fontSize: 16, fontWeight: '800', letterSpacing: -0.2 },
  nf: { flex: 1, alignItems: 'center', paddingHorizontal: 32, gap: 14 },
  nfIcon: { width: 88, height: 88, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginTop: 60 },
  nfTitle: { fontSize: 28, fontWeight: '800', letterSpacing: -0.9, textAlign: 'center' },
  nfBody: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  nfBtn: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    borderRadius: 16,
    paddingVertical: 16,
    marginTop: 10,
  },
  nfBtnText: { fontSize: 16, fontWeight: '800' },
});
