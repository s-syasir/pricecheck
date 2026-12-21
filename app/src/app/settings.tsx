import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Pressy } from '@/components/Pressy';
import { Segmented } from '@/components/Segmented';
import { alertsAllowed, checkWatches, enableAlerts } from '@/lib/alerts';
import { listWatches, removeWatch, type Watch } from '@/lib/db';
import { ago, money } from '@/lib/format';
import { testOllama } from '@/lib/identify';
import { DEFAULT_MODEL, saveSettings, useSettings, type Settings } from '@/lib/store';
import { AMAZON_MONTHLY_CAP, amazonLookupsUsed } from '@/lib/sources/amazon';
import { storeChoices } from '@/lib/stores';
import { useTheme } from '@/lib/theme';

export default function SettingsScreen() {
  const s = useSettings();
  const t = useTheme();
  if (!s) return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  return <SettingsForm initial={s} />;
}

const SOURCES: { id: string; label: string; why: string }[] = [
  { id: 'target', label: 'Target', why: 'Live shelf price at the Target nearest your ZIP, by barcode.' },
  { id: 'kroger', label: 'Fred Meyer & QFC', why: 'Live shelf and sale prices at the nearest Fred Meyer and QFC, by barcode. Needs your free Kroger key below.' },
  { id: 'wholefoods', label: 'Whole Foods', why: 'Live price at your nearest store, matched by name and size.' },
  { id: 'flipp', label: 'Weekly ads', why: 'This week\'s flyer deals near you: Costco, Grocery Outlet, Safeway, Fred Meyer, QFC, Walmart, Sprouts and more.' },
  { id: 'amazon', label: 'Amazon', why: 'Matched by name and size through Canopy. Capped at 90 lookups a month, one per product opened. Needs your Canopy key below.' },
  { id: 'openprices', label: 'Open Prices', why: 'Shelf prices other shoppers reported. Sparse in the US.' },
  { id: 'reference', label: 'Web snapshots', why: 'UPCitemdb: past prices from Walmart, Amazon and more. Can be months old.' },
  { id: 'manual', label: 'Your prices', why: 'Prices you add, stored only on this phone.' },
];
const MILES = ['0', '5', '10', '25'] as const;
const NEEDS_SIGNUP = 'Walmart has no free source; scan Walmart receipts to keep its prices current.';

function SettingsForm({ initial }: { initial: Settings }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [url, setUrl] = useState(initial.ollamaUrl);
  const [model, setModel] = useState(initial.ollamaModel);
  const [zip, setZip] = useState(initial.zip);
  const [krogerId, setKrogerId] = useState(initial.krogerId);
  const [krogerSecret, setKrogerSecret] = useState(initial.krogerSecret);
  const [canopyKey, setCanopyKey] = useState(initial.canopyKey);
  const [disabled, setDisabled] = useState<string[]>(initial.disabledSources);
  const [mine, setMine] = useState<string[]>(initial.myStores);
  const [maxMiles, setMaxMiles] = useState(initial.maxMiles);
  const [choices] = useState(storeChoices);
  const [check, setCheck] = useState<{ state: 'idle' | 'busy' | 'ok' | 'fail'; msg?: string }>({ state: 'idle' });
  const [watches, setWatches] = useState<Watch[]>(() => listWatches());
  const [alertsOn, setAlertsOn] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    alertsAllowed().then(setAlertsOn);
  }, []);

  const persist = () =>
    saveSettings({
      ollamaUrl: url.trim(),
      ollamaModel: model.trim() || DEFAULT_MODEL,
      zip: /^\d{5}$/.test(zip.trim()) ? zip.trim() : '',
      disabledSources: disabled,
      myStores: mine,
      maxMiles,
      krogerId: krogerId.trim(),
      krogerSecret: krogerSecret.trim(),
      canopyKey: canopyKey.trim(),
    });

  const toggleStore = (name: string) => {
    const next = mine.includes(name) ? mine.filter((m) => m !== name) : [...mine, name];
    setMine(next);
    saveSettings({ myStores: next });
    Haptics.selectionAsync();
  };

  const pickMiles = (v: (typeof MILES)[number]) => {
    setMaxMiles(+v);
    saveSettings({ maxMiles: +v });
  };

  const toggle = (id: string, on: boolean) => {
    const next = on ? disabled.filter((d) => d !== id) : [...disabled, id];
    setDisabled(next);
    saveSettings({ disabledSources: next });
    Haptics.selectionAsync();
  };

  const test = async () => {
    await persist();
    setCheck({ state: 'busy' });
    try {
      const r = await testOllama();
      const want = model.trim() || DEFAULT_MODEL;
      setCheck(
        r.hasModel
          ? { state: 'ok', msg: `Connected. ${want} is ready.` }
          : { state: 'fail', msg: `Connected, but ${want} isn't downloaded. On the AI server run: ollama pull ${want}` },
      );
      Haptics.notificationAsync(r.hasModel ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
    } catch (e) {
      setCheck({ state: 'fail', msg: (e as Error).message });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  const done = async () => {
    await persist();
    router.back();
  };

  const turnOnAlerts = async () => setAlertsOn(await enableAlerts());

  const checkNow = async () => {
    setChecking(true);
    await checkWatches(5);
    setWatches(listWatches());
    setChecking(false);
  };

  const unwatch = (upc: string) => {
    removeWatch(upc);
    setWatches(listWatches());
    Haptics.selectionAsync();
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: 22, paddingTop: insets.top + 18, paddingBottom: insets.bottom + 40 }}>
        <View style={styles.head}>
          <Text style={[styles.title, { color: t.text }]}>Settings</Text>
          <Pressy onPress={done} style={[styles.done, { backgroundColor: t.text }]}>
            <Text style={{ color: t.bg, fontWeight: '800', fontSize: 15 }}>Done</Text>
          </Pressy>
        </View>

        <Group title="Your area" footer="Picks the nearest stores and local weekly ads. Sent only to the stores being checked.">
          <Field label="ZIP" value={zip} onChange={(v) => setZip(v.replace(/\D/g, '').slice(0, 5))} placeholder="98101" numeric />
        </Group>

        <Group
          title="Your stores"
          footer={
            mine.length
              ? `Only ${mine.length === 1 ? mine[0] : `these ${mine.length} stores`} show up in prices, deals, lists and alerts. Prices you add yourself always count.`
              : 'Tap the stores you actually shop at. With none picked, every store counts.'
          }
        >
          <View style={styles.storeGrid}>
            {choices.map((name) => {
              const on = mine.includes(name);
              return (
                <Pressy
                  key={name}
                  haptic={false}
                  onPress={() => toggleStore(name)}
                  style={[styles.storeChip, { backgroundColor: on ? t.accentSoft : t.bg, borderColor: on ? t.accent : t.border }]}
                >
                  {on && <Icon name="check" size={14} color={t.accent} />}
                  <Text style={[styles.storeChipText, { color: on ? t.accent : t.textDim }]}>{name}</Text>
                </Pressy>
              );
            })}
          </View>
          <Divider />
          <View style={styles.milesRow}>
            <Text style={[styles.fieldLabel, { color: t.text, width: 'auto', marginBottom: 10 }]}>How far you&apos;ll drive</Text>
            <Segmented
              value={String(maxMiles) as (typeof MILES)[number]}
              onChange={pickMiles}
              options={MILES.map((m) => ({ value: m, label: m === '0' ? 'Any' : `${m} mi` }))}
            />
          </View>
        </Group>

        <Group
          title="Kroger key"
          footer="For live Fred Meyer and QFC prices. Free at developer.kroger.com: register an app with the product.compact scope. Stored only on this phone."
        >
          <Field label="Client ID" value={krogerId} onChange={setKrogerId} placeholder="pricecheck-…" />
          <Divider />
          <Field label="Secret" value={krogerSecret} onChange={setKrogerSecret} placeholder="Paste here" secure />
        </Group>

        <Group title="Amazon key" footer={`From canopyapi.co. ${amazonLookupsUsed()} of ${AMAZON_MONTHLY_CAP} lookups used this month; Amazon pauses there so the free 100 is never passed. Stored only on this phone.`}>
          <Field label="API key" value={canopyKey} onChange={setCanopyKey} placeholder="Paste here" secure />
        </Group>

        <Group
          title="Your AI server"
          footer="Only used when your phone can't read a label and you tap Ask my AI. Photos go nowhere else. Use your Tailscale address to reach it from a store."
        >
          <Field label="Address" value={url} onChange={setUrl} placeholder="http://ai-pc:11434" url />
          <Divider />
          <Field label="Model" value={model} onChange={setModel} placeholder={DEFAULT_MODEL} />
        </Group>

        <Pressy onPress={test} style={[styles.testBtn, { backgroundColor: t.card, borderColor: t.border }]}>
          {check.state === 'busy' ? (
            <ActivityIndicator color={t.text} />
          ) : (
            <Icon
              name={check.state === 'ok' ? 'verified' : check.state === 'fail' ? 'offline' : 'sparkle'}
              size={18}
              color={check.state === 'ok' ? t.accent : check.state === 'fail' ? t.danger : t.text}
            />
          )}
          <Text style={[styles.testText, { color: t.text }]}>
            {check.state === 'ok' ? 'Connected' : check.state === 'fail' ? 'Try again' : 'Test AI server'}
          </Text>
        </Pressy>
        {check.msg && (
          <Animated.Text entering={FadeIn} style={[styles.err, { color: check.state === 'ok' ? t.accent : t.danger }]}>
            {check.msg}
          </Animated.Text>
        )}

        <Group
          title="Price alerts"
          footer="Checked in the background about twice a day. You get an alert when the exact item drops, or when a bigger or smaller size of it becomes a better deal per unit."
        >
          {alertsOn === false && (
            <>
              <Pressy haptic={false} onPress={turnOnAlerts} style={styles.row}>
                <Icon name="bellOff" size={18} color={t.warn} />
                <Text style={[styles.rowText, { color: t.text }]}>Notifications are off</Text>
                <Text style={{ color: t.accent, fontWeight: '700' }}>Turn on</Text>
              </Pressy>
              {watches.length > 0 && <Divider />}
            </>
          )}
          {watches.length === 0 ? (
            <View style={styles.row}>
              <Icon name="bell" size={18} color={t.textFaint} />
              <Text style={[styles.rowText, { color: t.textDim }]}>Tap Watch price on any product</Text>
            </View>
          ) : (
            watches.map((w, i) => (
              <View key={w.upc}>
                {i > 0 && <Divider />}
                <Pressy
                  haptic={false}
                  onPress={() => router.push({ pathname: '/product/[upc]', params: { upc: w.upc } })}
                  style={styles.row}
                >
                  <View style={styles.wImg}>
                    {w.image_url ? <Image source={w.image_url} style={{ width: 30, height: 30 }} contentFit="contain" /> : null}
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[styles.srcName, { color: t.text }]}>
                      {w.name}
                    </Text>
                    <Text numberOfLines={1} style={[styles.srcWhy, { color: t.textDim }]}>
                      {w.best_price != null ? `${money(w.best_price)} at ${w.best_retailer}` : 'No price yet'}
                      {w.checked_at ? ` · checked ${ago(new Date(w.checked_at).toISOString())}` : ''}
                    </Text>
                  </View>
                  <Pressy haptic={false} onPress={() => unwatch(w.upc)} style={{ padding: 6 }}>
                    <Icon name="trash" size={18} color={t.textFaint} />
                  </Pressy>
                </Pressy>
              </View>
            ))
          )}
        </Group>
        {watches.length > 0 && (
          <Pressy onPress={checkNow} style={[styles.testBtn, { backgroundColor: t.card, borderColor: t.border }]}>
            {checking ? <ActivityIndicator color={t.text} /> : <Icon name="history" size={18} color={t.text} />}
            <Text style={[styles.testText, { color: t.text }]}>{checking ? 'Checking…' : 'Check now'}</Text>
          </Pressy>
        )}

        <Group title="Price sources" footer={`Everything runs on this phone. No accounts, no tracking, no ads. ${NEEDS_SIGNUP}`}>
          {SOURCES.map((src, i) => {
            const on = !disabled.includes(src.id);
            return (
              <View key={src.id}>
                {i > 0 && <Divider />}
                <View style={styles.srcRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.srcName, { color: on ? t.text : t.textDim }]}>{src.label}</Text>
                    <Text style={[styles.srcWhy, { color: t.textDim }]}>{src.why}</Text>
                  </View>
                  <Switch
                    value={on}
                    onValueChange={(v) => toggle(src.id, v)}
                    trackColor={{ true: t.accent, false: t.borderStrong }}
                    thumbColor="#fff"
                  />
                </View>
              </View>
            );
          })}
        </Group>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Group({ title, footer, children }: { title: string; footer?: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ marginTop: 26 }}>
      <Text style={[styles.groupTitle, { color: t.textDim }]}>{title}</Text>
      <View style={[styles.group, { backgroundColor: t.card, borderColor: t.border }]}>{children}</View>
      {footer && <Text style={[styles.footer, { color: t.textFaint }]}>{footer}</Text>}
    </View>
  );
}

function Divider() {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.borderStrong, marginLeft: 16 }} />;
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  secure,
  url,
  numeric,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  secure?: boolean;
  url?: boolean;
  numeric?: boolean;
}) {
  const t = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: t.text }]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={t.textFaint}
        secureTextEntry={secure}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={url ? 'url' : numeric ? 'number-pad' : 'default'}
        style={[styles.fieldInput, { color: t.text }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 34, fontWeight: '800', letterSpacing: -1.2 },
  done: { borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 },
  groupTitle: { fontSize: 13, fontWeight: '700', marginBottom: 8, marginLeft: 4, textTransform: 'uppercase', letterSpacing: 0.5 },
  group: { borderRadius: 20, borderWidth: 1, overflow: 'hidden' },
  footer: { fontSize: 12.5, lineHeight: 17, marginTop: 8, marginHorizontal: 4 },
  field: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, minHeight: 52 },
  fieldLabel: { width: 82, fontSize: 15, fontWeight: '600' },
  fieldInput: { flex: 1, fontSize: 15, paddingVertical: 14 },
  testBtn: {
    marginTop: 18,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 15,
  },
  testText: { fontSize: 15, fontWeight: '700' },
  err: { marginTop: 10, textAlign: 'center', lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 52 },
  rowText: { flex: 1, fontSize: 15, fontWeight: '600' },
  wImg: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  storeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 14 },
  storeChip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  storeChipText: { fontSize: 13.5, fontWeight: '600' },
  milesRow: { padding: 14 },
  srcRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13 },
  srcName: { fontSize: 15, fontWeight: '600' },
  srcWhy: { fontSize: 12.5, marginTop: 2 },
});
