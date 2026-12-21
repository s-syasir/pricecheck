import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/Icon';
import { Pressy } from '@/components/Pressy';
import { RetailerBadge } from '@/components/RetailerBadge';
import { api } from '@/lib/api';
import { prettyName } from '@/lib/format';
import { COMMON_RETAILERS } from '@/lib/retailers';
import { useTheme } from '@/lib/theme';

export default function AddPrice() {
  const { upc, name, size } = useLocalSearchParams<{ upc: string; name: string; size: string }>();
  const t = useTheme();
  const [retailer, setRetailer] = useState('');
  const [custom, setCustom] = useState(false);
  const [price, setPrice] = useState('');
  const [sizeText, setSizeText] = useState(size ?? '');
  const [store, setStore] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const shake = useSharedValue(0);
  const priceRef = useRef<TextInputInstance>(null);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.get() }] }));

  const value = parseFloat(price.replace(',', '.'));
  const valid = retailer.trim().length > 0 && value > 0;

  const fail = (msg: string) => {
    setErr(msg);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    shake.set(withSequence(...[10, -10, 6, -6, 0].map((x) => withTiming(x, { duration: 50 }))));
  };

  const save = async () => {
    if (!valid) return fail(retailer ? 'Enter the price' : 'Pick a store');
    setSaving(true);
    try {
      await api.addManual({
        upc,
        retailer: retailer.trim(),
        price: value,
        store: store.trim() || undefined,
        size_text: sizeText.trim() || undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (e) {
      setSaving(false);
      fail((e as Error).message);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: t.text }]}>Add a price</Text>
        <Text numberOfLines={1} style={[styles.sub, { color: t.textDim }]}>
          {prettyName(name ?? '')}
        </Text>

        <Text style={[styles.label, { color: t.textDim }]}>Where</Text>
        <View style={styles.grid}>
          {COMMON_RETAILERS.map((r) => {
            const on = retailer === r && !custom;
            return (
              <Pressy
                key={r}
                onPress={() => {
                  setCustom(false);
                  setRetailer(r);
                  setErr(null);
                  priceRef.current?.focus();
                }}
                style={[
                  styles.store,
                  { backgroundColor: on ? t.accentSoft : t.card, borderColor: on ? t.accent : t.border },
                ]}
              >
                <RetailerBadge name={r} size={26} />
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.storeText, { color: t.text }]}>
                  {r}
                </Text>
              </Pressy>
            );
          })}
          <Pressy
            onPress={() => {
              setCustom(true);
              setRetailer('');
            }}
            style={[
              styles.store,
              { backgroundColor: custom ? t.accentSoft : t.card, borderColor: custom ? t.accent : t.border },
            ]}
          >
            <View style={[styles.otherIcon, { backgroundColor: t.skeleton }]}>
              <Icon name="edit" size={14} color={t.textDim} />
            </View>
            <Text style={[styles.storeText, { color: t.text }]}>Other</Text>
          </Pressy>
        </View>
        {custom && (
          <Animated.View entering={FadeIn}>
            <TextInput
              autoFocus
              value={retailer}
              onChangeText={setRetailer}
              placeholder="Store name"
              placeholderTextColor={t.textFaint}
              style={[styles.input, { color: t.text, backgroundColor: t.card, borderColor: t.border }]}
            />
          </Animated.View>
        )}

        <Text style={[styles.label, { color: t.textDim }]}>Price</Text>
        <Animated.View style={[styles.priceRow, { backgroundColor: t.card, borderColor: err ? t.danger : t.border }, shakeStyle]}>
          <Text style={[styles.dollar, { color: price ? t.text : t.textFaint }]}>$</Text>
          <TextInput
            ref={priceRef}
            value={price}
            onChangeText={(v) => {
              setPrice(v.replace(/[^0-9.,]/g, ''));
              setErr(null);
            }}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={t.textFaint}
            style={[styles.priceInput, t.font.num, { color: t.text }]}
          />
        </Animated.View>

        <View style={styles.twoCol}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: t.textDim }]}>Size on the tag</Text>
            <TextInput
              value={sizeText}
              onChangeText={setSizeText}
              placeholder="e.g. 2 x 40 oz"
              placeholderTextColor={t.textFaint}
              style={[styles.input, { color: t.text, backgroundColor: t.card, borderColor: t.border }]}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: t.textDim }]}>Location</Text>
            <TextInput
              value={store}
              onChangeText={setStore}
              placeholder="Optional"
              placeholderTextColor={t.textFaint}
              style={[styles.input, { color: t.text, backgroundColor: t.card, borderColor: t.border }]}
            />
          </View>
        </View>
        <Text style={[styles.hint, { color: t.textFaint }]}>
          Costco often sells a bigger pack under the same name. Put its size here so per-ounce math stays honest.
        </Text>

        {err && <Text style={[styles.err, { color: t.danger }]}>{err}</Text>}

        <Pressy
          onPress={save}
          disabled={saving}
          style={[styles.save, { backgroundColor: valid ? t.accent : t.skeleton }]}
        >
          <Icon name="check" size={18} color={valid ? t.accentInk : t.textFaint} />
          <Text style={[styles.saveText, { color: valid ? t.accentInk : t.textFaint }]}>
            {saving ? 'Saving…' : 'Save price'}
          </Text>
        </Pressy>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 22, paddingTop: 28, paddingBottom: 40 },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.9 },
  sub: { fontSize: 15, marginTop: 2 },
  label: { fontSize: 13, fontWeight: '700', marginTop: 20, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  store: {
    width: '31.5%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: 14,
    borderWidth: 1,
  },
  storeText: { fontSize: 13, fontWeight: '600', flexShrink: 1 },
  otherIcon: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, marginTop: 8 },
  priceRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 18, paddingHorizontal: 18 },
  dollar: { fontSize: 36, fontWeight: '800', marginRight: 4 },
  priceInput: { flex: 1, fontSize: 40, fontWeight: '800', letterSpacing: -1.5, paddingVertical: 10 },
  twoCol: { flexDirection: 'row', gap: 12 },
  hint: { fontSize: 12.5, lineHeight: 18, marginTop: 10 },
  err: { marginTop: 12, fontWeight: '600' },
  save: {
    marginTop: 22,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    paddingVertical: 16,
  },
  saveText: { fontSize: 16, fontWeight: '800' },
});
