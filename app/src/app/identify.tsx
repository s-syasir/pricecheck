import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Pressy } from '@/components/Pressy';
import { ProductRow } from '@/components/ProductRow';
import { Skeleton } from '@/components/Skeleton';
import type { Product } from '@/lib/api';
import { askOllama, candidatesFor, candidatesFromAi, readLabel } from '@/lib/identify';
import { useSettings } from '@/lib/store';
import { useTheme } from '@/lib/theme';

type Phase =
  | { kind: 'reading' }
  | { kind: 'local'; read: string; items: Product[] }
  | { kind: 'asking'; read: string }
  | { kind: 'ai'; read: string; items: Product[] }
  | { kind: 'error'; msg: string; read: string; canAsk: boolean };

export default function Identify() {
  const { uri } = useLocalSearchParams<{ uri: string }>();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const settings = useSettings();
  const [phase, setPhase] = useState<Phase>({ kind: 'reading' });

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await readLabel(uri);
        const items = await candidatesFor(r);
        if (!alive) return;
        const read = [r.query, r.size?.text].filter(Boolean).join(' · ');
        if (!r.query) setPhase({ kind: 'error', msg: "Couldn't read any text on the label.", read: '', canAsk: true });
        else setPhase({ kind: 'local', read, items });
      } catch (e) {
        if (alive) setPhase({ kind: 'error', msg: (e as Error).message, read: '', canAsk: true });
      }
    })();
    return () => {
      alive = false;
    };
  }, [uri]);

  const aiReady = !!settings?.ollamaUrl;
  const read = phase.kind === 'reading' ? '' : phase.read;

  const ask = async () => {
    if (!aiReady) return router.push('/settings');
    Haptics.selectionAsync();
    setPhase({ kind: 'asking', read });
    try {
      const img = await ImageManipulator.manipulate(uri).renderAsync();
      const out = await img.saveAsync({ compress: 0.75, format: SaveFormat.JPEG, base64: true });
      const id = await askOllama(out.base64!);
      const items = await candidatesFromAi(id);
      const aiRead = [id.brand, id.product, id.variant, id.size_text].filter(Boolean).join(' · ');
      setPhase({ kind: 'ai', read: aiRead, items });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setPhase({ kind: 'error', msg: (e as Error).message, read, canAsk: true });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  const open = (p: Product) => router.replace({ pathname: '/product/[upc]', params: { upc: p.upc } });
  const items = phase.kind === 'local' || phase.kind === 'ai' ? phase.items : [];
  const busy = phase.kind === 'reading' || phase.kind === 'asking';

  return (
    <ScrollView
      style={{ backgroundColor: t.bgElevated }}
      contentContainerStyle={{ padding: 20, paddingTop: 28, paddingBottom: insets.bottom + 40, gap: 14 }}
    >
      <View style={styles.head}>
        <View style={[styles.thumb, { borderColor: t.border }]}>
          <Image source={uri} style={StyleSheet.absoluteFill} contentFit="cover" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.kicker, { color: phase.kind === 'ai' || phase.kind === 'asking' ? t.info : t.textDim }]}>
            {phase.kind === 'asking' ? 'Asking your AI server' : phase.kind === 'ai' ? 'Your AI read' : 'Read on your phone'}
          </Text>
          {phase.kind === 'reading' ? (
            <View style={{ gap: 6, marginTop: 6 }}>
              <Skeleton width="80%" height={18} />
              <Skeleton width="40%" height={14} />
            </View>
          ) : (
            <Animated.Text entering={FadeIn} numberOfLines={3} style={[styles.read, { color: t.text }]}>
              {read || 'Nothing legible'}
            </Animated.Text>
          )}
        </View>
      </View>

      {busy && (
        <View style={{ gap: 10 }}>
          {phase.kind === 'asking' && (
            <View style={styles.wait}>
              <ActivityIndicator color={t.info} />
              <Text style={{ color: t.textDim, fontSize: 13.5 }}>The first photo after a while can take up to a minute.</Text>
            </View>
          )}
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} width="100%" height={76} radius={18} />
          ))}
        </View>
      )}

      {phase.kind === 'error' && (
        <Animated.View entering={FadeIn} style={[styles.err, { backgroundColor: t.warnSoft }]}>
          <Icon name="info" size={16} color={t.warn} />
          <Text style={{ color: t.warn, flex: 1, fontWeight: '600' }}>{phase.msg}</Text>
        </Animated.View>
      )}

      {(phase.kind === 'local' || phase.kind === 'ai') && (
        <>
          <Text style={[styles.section, { color: t.textDim }]}>
            {items.length ? 'Is it one of these?' : 'No matches in the catalog'}
          </Text>
          {items.map((p, i) => (
            <Animated.View key={p.upc} entering={FadeInDown.delay(i * 40).springify().damping(18)}>
              <ProductRow p={p} onPress={() => open(p)} highlight={i === 0} />
            </Animated.View>
          ))}
        </>
      )}

      {!busy && (
        <View style={{ gap: 4, marginTop: 6 }}>
          {phase.kind !== 'ai' && (
            <Pressy onPress={ask} style={[styles.aiBtn, { backgroundColor: t.text }]}>
              <Icon name="sparkle" size={18} color={t.bg} />
              <Text style={[styles.aiText, { color: t.bg }]}>
                {!aiReady ? 'Set up your AI server' : phase.kind === 'local' && items.length ? 'None of these. Ask my AI' : 'Ask my AI'}
              </Text>
            </Pressy>
          )}
          <Pressy haptic={false} onPress={() => router.replace('/search')} style={styles.alt}>
            <Text style={{ color: t.textDim, fontWeight: '600' }}>Search by name instead</Text>
          </Pressy>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  thumb: { width: 72, height: 72, borderRadius: 18, overflow: 'hidden', borderWidth: 1, backgroundColor: '#000' },
  kicker: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  read: { fontSize: 19, fontWeight: '800', letterSpacing: -0.4, marginTop: 3 },
  wait: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 4 },
  err: { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 14, borderRadius: 14 },
  section: { fontSize: 13, fontWeight: '700', marginTop: 4, marginLeft: 4 },
  aiBtn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 16, paddingVertical: 15 },
  aiText: { fontSize: 15.5, fontWeight: '800' },
  alt: { alignItems: 'center', padding: 12 },
});
