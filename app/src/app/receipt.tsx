import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Pressy } from '@/components/Pressy';
import { RetailerBadge } from '@/components/RetailerBadge';
import { api } from '@/lib/api';
import { markBought } from '@/lib/db';
import { money, prettyName } from '@/lib/format';
import { requestPick } from '@/lib/pick';
import { readReceipt, type Receipt, type ReceiptLine } from '@/lib/receipt';
import { storeChoices } from '@/lib/stores';
import { useTheme } from '@/lib/theme';

type Phase = { kind: 'pick' } | { kind: 'reading'; uri: string } | { kind: 'review'; uri: string } | { kind: 'saved'; count: number; retailer: string };

export default function ReceiptScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [retailer, setRetailer] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [stores] = useState(storeChoices);

  const read = async (uri: string) => {
    setErr(null);
    setPhase({ kind: 'reading', uri });
    try {
      const r: Receipt = await readReceipt(uri);
      if (!r.lines.length) {
        setErr("Couldn't find any items with prices. Try a flatter, closer photo with the whole receipt in frame.");
        setPhase({ kind: 'pick' });
        return;
      }
      setLines(r.lines);
      setRetailer(r.retailer);
      setPhase({ kind: 'review', uri });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      setErr("Couldn't read that photo. Try again.");
      setPhase({ kind: 'pick' });
    }
  };

  const shoot = async (camera: boolean) => {
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
    const res = camera
      ? (await ImagePicker.requestCameraPermissionsAsync()).granted
        ? await ImagePicker.launchCameraAsync(opts)
        : null
      : await ImagePicker.launchImageLibraryAsync(opts);
    if (!res) return setErr('PriceCheck needs the camera for this. Allow it in system settings.');
    if (!res.canceled && res.assets[0]) read(res.assets[0].uri);
  };

  const update = (id: number, patch: Partial<ReceiptLine>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  const find = (l: ReceiptLine) => {
    requestPick((p) => update(l.id, { product: p, include: true }));
    router.push({ pathname: '/search', params: { pick: '1', q: l.text } });
  };

  const chosen = lines.filter((l) => l.include && l.product);

  const save = async () => {
    if (!retailer || !chosen.length) return;
    setSaving(true);
    for (const l of chosen) {
      await api
        .addManual({ upc: l.product!.upc, retailer, price: l.price, size_text: l.product!.size_text ?? undefined })
        .catch(() => {});
    }
    // bought it, so tick it off the list
    markBought(chosen.map((l) => l.product!.upc));
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSaving(false);
    setPhase({ kind: 'saved', count: chosen.length, retailer });
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 120, paddingHorizontal: 20 }}>
        <View style={styles.head}>
          <Pressy onPress={() => router.back()} accessibilityLabel="Back" style={[styles.glass, { borderColor: t.border, backgroundColor: t.card }]}>
            <Icon name="back" size={20} color={t.text} />
          </Pressy>
          <Text style={[styles.title, { color: t.text }]}>Receipt</Text>
          {phase.kind === 'review' && (
            <Pressy haptic={false} onPress={() => setPhase({ kind: 'pick' })} style={{ padding: 8 }}>
              <Text style={{ color: t.accent, fontWeight: '700', fontSize: 15 }}>Retake</Text>
            </Pressy>
          )}
        </View>

        {phase.kind === 'pick' && (
          <Animated.View entering={FadeIn} style={styles.intro}>
            <View style={[styles.introIcon, { backgroundColor: t.accentSoft }]}>
              <Icon name="receipt" size={40} color={t.accent} />
            </View>
            <Text style={[styles.introTitle, { color: t.text }]}>Save a whole trip at once</Text>
            <Text style={[styles.introBody, { color: t.textDim }]}>
              Snap a receipt and every item&apos;s price is saved as your price at that store. Fills in Costco, WinCo and anywhere else no app covers. Read on this
              phone, nothing uploaded.
            </Text>
            {err && <Text style={[styles.err, { color: t.danger }]}>{err}</Text>}
            <Pressy onPress={() => shoot(true)} style={[styles.primary, { backgroundColor: t.accent }]}>
              <Icon name="camera" size={19} color={t.accentInk} />
              <Text style={[styles.primaryText, { color: t.accentInk }]}>Take a photo</Text>
            </Pressy>
            <Pressy onPress={() => shoot(false)} style={[styles.secondary, { backgroundColor: t.card, borderColor: t.border }]}>
              <Icon name="images" size={19} color={t.text} />
              <Text style={[styles.secondaryText, { color: t.text }]}>Choose from photos</Text>
            </Pressy>
            <Text style={[styles.tip, { color: t.textFaint }]}>Flat, well lit, whole receipt in frame. Long receipts read best in two photos.</Text>
          </Animated.View>
        )}

        {phase.kind === 'reading' && (
          <Animated.View entering={FadeIn} style={styles.intro}>
            <Image source={phase.uri} style={[styles.preview, { borderColor: t.border }]} contentFit="cover" />
            <ActivityIndicator color={t.accent} style={{ marginTop: 18 }} />
            <Text style={[styles.introBody, { color: t.textDim }]}>Reading the receipt…</Text>
          </Animated.View>
        )}

        {phase.kind === 'review' && (
          <Animated.View entering={FadeIn}>
            <Text style={[styles.label, { color: t.textDim }]}>{retailer ? 'Store' : 'Which store is this from?'}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}>
              {[...new Set([...(retailer ? [retailer] : []), ...stores])].map((s) => {
                const on = s === retailer;
                return (
                  <Pressy
                    key={s}
                    haptic={false}
                    onPress={() => (setRetailer(s), Haptics.selectionAsync())}
                    style={[styles.storeChip, { backgroundColor: on ? t.accentSoft : t.card, borderColor: on ? t.accent : t.border }]}
                  >
                    <RetailerBadge name={s} size={20} />
                    <Text style={[styles.storeText, { color: on ? t.accent : t.text }]}>{s}</Text>
                  </Pressy>
                );
              })}
            </ScrollView>

            <Text style={[styles.label, { color: t.textDim, marginTop: 22 }]}>
              {lines.length} items · {chosen.length} matched
            </Text>
            <View style={[styles.group, { backgroundColor: t.card, borderColor: t.border }]}>
              {lines.map((l, i) => (
                <Animated.View key={l.id} entering={FadeInDown.delay(Math.min(i, 12) * 25)}>
                  <View style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.borderStrong }]}>
                    <Pressy
                      haptic={false}
                      disabled={!l.product}
                      onPress={() => update(l.id, { include: !l.include })}
                      style={{ padding: 4, opacity: l.product ? 1 : 0.35 }}
                    >
                      <Icon name={l.include && l.product ? 'boxChecked' : 'box'} size={22} color={l.include && l.product ? t.accent : t.textFaint} />
                    </Pressy>
                    <Pressy haptic={false} scaleTo={0.98} onPress={() => find(l)} style={styles.rowMain}>
                      <View style={styles.thumb}>
                        {l.product?.image_url ? (
                          <Image source={l.product.image_url} style={{ width: 32, height: 32 }} contentFit="contain" />
                        ) : (
                          <Icon name={l.product ? 'barcode' : 'search'} size={15} color="#999" />
                        )}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={[styles.raw, { color: t.textFaint }]}>
                          {l.text}
                        </Text>
                        {l.product ? (
                          <Text numberOfLines={2} style={[styles.name, { color: t.text }]}>
                            {prettyName(l.product.name)}
                          </Text>
                        ) : (
                          <Text style={[styles.find, { color: t.accent }]}>Find the product</Text>
                        )}
                      </View>
                    </Pressy>
                    <Text style={[styles.price, t.font.num, { color: l.include && l.product ? t.text : t.textDim }]}>{money(l.price)}</Text>
                  </View>
                </Animated.View>
              ))}
            </View>
            <Text style={[styles.tip, { color: t.textFaint, textAlign: 'left' }]}>
              Tap a line to match or change its product. Only matched, checked lines are saved.
            </Text>
          </Animated.View>
        )}

        {phase.kind === 'saved' && (
          <Animated.View entering={FadeIn} style={styles.intro}>
            <View style={[styles.introIcon, { backgroundColor: t.accentSoft }]}>
              <Icon name="verified" size={44} color={t.accent} />
            </View>
            <Text style={[styles.introTitle, { color: t.text }]}>
              Saved {phase.count} {phase.count === 1 ? 'price' : 'prices'}
            </Text>
            <Text style={[styles.introBody, { color: t.textDim }]}>
              They now show as your prices at {phase.retailer}, and anything on your list was ticked off.
            </Text>
            <Pressy onPress={() => setPhase({ kind: 'pick' })} style={[styles.secondary, { backgroundColor: t.card, borderColor: t.border }]}>
              <Icon name="receipt" size={19} color={t.text} />
              <Text style={[styles.secondaryText, { color: t.text }]}>Scan another</Text>
            </Pressy>
            <Pressy haptic={false} onPress={() => router.back()} style={{ padding: 12 }}>
              <Text style={{ color: t.textDim, fontWeight: '600' }}>Done</Text>
            </Pressy>
          </Animated.View>
        )}
      </ScrollView>

      {phase.kind === 'review' && (
        <Animated.View entering={FadeInDown.delay(150)} style={[styles.cta, { bottom: insets.bottom + 16 }]}>
          <Pressy
            disabled={!retailer || !chosen.length || saving}
            onPress={save}
            style={[styles.ctaBtn, { backgroundColor: t.text, opacity: retailer && chosen.length ? 1 : 0.4 }]}
          >
            {saving ? <ActivityIndicator color={t.bg} /> : <Icon name="check" size={18} color={t.bg} />}
            <Text style={[styles.ctaText, { color: t.bg }]}>
              {!retailer ? 'Pick the store' : chosen.length ? `Save ${chosen.length} ${chosen.length === 1 ? 'price' : 'prices'}` : 'Match a product first'}
            </Text>
          </Pressy>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 },
  title: { flex: 1, fontSize: 28, fontWeight: '800', letterSpacing: -1 },
  glass: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  intro: { alignItems: 'center', paddingTop: 30, gap: 12 },
  introIcon: { width: 88, height: 88, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  introTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.9, textAlign: 'center' },
  introBody: { fontSize: 15, lineHeight: 21, textAlign: 'center', paddingHorizontal: 8 },
  err: { fontSize: 14, lineHeight: 19, textAlign: 'center' },
  primary: { alignSelf: 'stretch', flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 16, paddingVertical: 16, marginTop: 14 },
  primaryText: { fontSize: 16, fontWeight: '800' },
  secondary: { alignSelf: 'stretch', flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 16, paddingVertical: 15, borderWidth: 1 },
  secondaryText: { fontSize: 16, fontWeight: '700' },
  tip: { fontSize: 12.5, lineHeight: 17, textAlign: 'center', marginTop: 10 },
  preview: { width: 180, height: 260, borderRadius: 18, borderWidth: 1 },
  label: { fontSize: 13, fontWeight: '700', marginBottom: 10, marginLeft: 4 },
  storeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingLeft: 6, paddingRight: 12, paddingVertical: 6 },
  storeText: { fontSize: 14, fontWeight: '600' },
  group: { borderRadius: 20, borderWidth: 1, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 10, paddingRight: 14, paddingVertical: 10 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  thumb: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  raw: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.3 },
  name: { fontSize: 14, fontWeight: '600', lineHeight: 18, marginTop: 1 },
  find: { fontSize: 13.5, fontWeight: '700', marginTop: 1 },
  price: { fontSize: 15, fontWeight: '800' },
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
});
