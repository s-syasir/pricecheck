import { BlurView } from 'expo-blur';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { Icon } from '@/components/Icon';
import { Pressy } from '@/components/Pressy';
import { money, prettyName } from '@/lib/format';
import { listCount } from '@/lib/db';
import { useHistory } from '@/lib/store';

const RETICLE_W = 270;
const RETICLE_H = 170;
const ACCENT = '#34E89E';

export default function Scan() {
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const [perm, requestPerm] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [hit, setHit] = useState(false);
  const locked = useRef(false);
  const cam = useRef<CameraView>(null);
  const [snapping, setSnapping] = useState(false);
  const history = useHistory();
  const [onList, setOnList] = useState(0);

  useFocusEffect(
    useCallback(() => {
      locked.current = false;
      setHit(false);
      setSnapping(false);
      setOnList(listCount());
    }, []),
  );

  const onScan = useCallback((r: BarcodeScanningResult) => {
    if (locked.current) return;
    const code = r.data.replace(/\D/g, '');
    if (code.length < 8) return;
    locked.current = true;
    setHit(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    // let the reticle's success state land before the push animation starts
    setTimeout(() => router.push({ pathname: '/product/[upc]', params: { upc: code } }), 220);
  }, []);

  const snap = async () => {
    if (snapping) return;
    setSnapping(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const shot = await cam.current?.takePictureAsync({ quality: 0.85 });
      if (!shot) return setSnapping(false);
      // full-res photos are 10+ MB; label text stays legible at 1600px
      const img = await ImageManipulator.manipulate(shot.uri).resize({ width: 1600 }).renderAsync();
      const out = await img.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
      router.push({ pathname: '/identify', params: { uri: out.uri } });
    } catch {
      setSnapping(false);
    }
  };

  if (!perm) return <View style={styles.fill} />;
  if (!perm.granted) return <PermissionGate onAllow={requestPerm} canAsk={perm.canAskAgain} />;

  return (
    <View style={styles.fill}>
      {focused && (
        <CameraView
          ref={cam}
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e'] }}
          onBarcodeScanned={focused ? onScan : undefined}
        />
      )}

      <LinearGradient colors={['rgba(0,0,0,0.65)', 'transparent']} style={[styles.topFade, { height: insets.top + 120 }]} />
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.85)']}
        style={[styles.bottomFade, { height: 340 + insets.bottom }]}
      />

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.wordmark}>
          Price<Text style={{ color: ACCENT }}>Check</Text>
        </Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <GlassButton icon="receipt" label="Scan a receipt" onPress={() => router.push('/receipt')} />
          <View>
            <GlassButton icon="cart" label="Shopping list" onPress={() => router.push('/list')} />
            {onList > 0 && (
              <View style={styles.badge} pointerEvents="none">
                <Text style={styles.badgeText}>{onList > 99 ? '99+' : onList}</Text>
              </View>
            )}
          </View>
          <GlassButton icon="settings" label="Settings" onPress={() => router.push('/settings')} />
        </View>
      </View>

      <View style={styles.center} pointerEvents="none">
        <Reticle hit={hit} />
        <Animated.View entering={FadeIn.delay(300)} style={styles.hintPill}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <Text style={styles.hint}>{hit ? 'Got it' : 'Point at a barcode, or snap the box'}</Text>
        </Animated.View>
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
        {history.length > 0 && (
          <Animated.View entering={FadeInDown.springify().damping(18)}>
            <Text style={styles.recentLabel}>Recent</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }}
              style={{ marginHorizontal: -20 }}
            >
              {history.slice(0, 12).map((h) => (
                <Pressy
                  key={h.upc}
                  onPress={() => router.push({ pathname: '/product/[upc]', params: { upc: h.upc } })}
                  style={styles.recent}
                >
                  <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
                  <View style={styles.recentImgWrap}>
                    {h.image_url ? (
                      <Image source={h.image_url} style={styles.recentImg} contentFit="contain" />
                    ) : (
                      <Icon name="barcode" size={22} color="rgba(255,255,255,0.5)" />
                    )}
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={2} style={styles.recentName}>
                      {prettyName(h.name)}
                    </Text>
                    {h.bestPrice != null && (
                      <Text numberOfLines={1} style={styles.recentPrice}>
                        {money(h.bestPrice)}
                        <Text style={styles.recentAt}> {h.bestRetailer}</Text>
                      </Text>
                    )}
                  </View>
                </Pressy>
              ))}
            </ScrollView>
          </Animated.View>
        )}

        <View style={styles.controls}>
          <GlassButton icon={torch ? 'torchOn' : 'torchOff'} label="Flashlight" active={torch} onPress={() => setTorch((v) => !v)} />
          <Pressy onPress={() => router.push('/search')} style={styles.searchBar} scaleTo={0.97}>
            <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
            <Icon name="search" size={19} color="#fff" />
            <Text style={styles.searchText}>Search products</Text>
          </Pressy>
          <Pressy onPress={snap} accessibilityLabel="Identify from a photo" style={styles.glass}>
            <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
            {snapping ? <ActivityIndicator color="#fff" /> : <Icon name="camera" size={21} color="#fff" />}
          </Pressy>
        </View>
      </View>
    </View>
  );
}

function GlassButton({ icon, onPress, active, label }: { icon: 'settings' | 'torchOn' | 'torchOff' | 'cart' | 'receipt'; onPress: () => void; active?: boolean; label: string }) {
  return (
    <Pressy onPress={onPress} accessibilityLabel={label} style={[styles.glass, active && { backgroundColor: 'rgba(255,255,255,0.9)' }]}>
      {!active && <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />}
      <Icon name={icon} size={20} color={active ? '#000' : '#fff'} />
    </Pressy>
  );
}

function Reticle({ hit }: { hit: boolean }) {
  const breathe = useSharedValue(1);
  const pop = useSharedValue(1);
  const scan = useSharedValue(0);

  useEffect(() => {
    breathe.set(withRepeat(withTiming(1.035, { duration: 1400, easing: Easing.inOut(Easing.sin) }), -1, true));
    scan.set(withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.cubic) }), -1, true));
  }, [breathe, scan]);

  useEffect(() => {
    pop.set(hit ? withSequence(withSpring(0.9, { damping: 10 }), withSpring(0.94)) : withSpring(1));
  }, [hit, pop]);

  const frame = useAnimatedStyle(() => ({ transform: [{ scale: breathe.get() * pop.get() }] }));
  const line = useAnimatedStyle(() => ({
    opacity: hit ? 0 : 0.9,
    transform: [{ translateY: scan.get() * (RETICLE_H - 40) + 20 }],
  }));
  const c = hit ? ACCENT : '#fff';

  return (
    <Animated.View style={[{ width: RETICLE_W, height: RETICLE_H }, frame]}>
      <Svg width={RETICLE_W} height={RETICLE_H} style={StyleSheet.absoluteFill}>
        {CORNER_PATHS.map((d) => (
          <Path key={`h${d}`} d={d} stroke="rgba(0,0,0,0.35)" strokeWidth={8} strokeLinecap="round" fill="none" />
        ))}
        {CORNER_PATHS.map((d) => (
          <Path key={d} d={d} stroke={c} strokeWidth={4} strokeLinecap="round" fill="none" />
        ))}
      </Svg>
      <Animated.View style={[styles.scanLine, line]}>
        <LinearGradient
          colors={['transparent', ACCENT, 'transparent']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </Animated.View>
  );
}

function PermissionGate({ onAllow, canAsk }: { onAllow: () => void; canAsk: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.fill, styles.gate, { paddingTop: insets.top, paddingBottom: insets.bottom + 24 }]}>
      <View style={styles.gateIcon}>
        <Icon name="barcode" size={44} color={ACCENT} />
      </View>
      <Text style={styles.gateTitle}>Scan anything.{'\n'}Pay the least.</Text>
      <Text style={styles.gateBody}>
        PriceCheck needs the camera to read barcodes and labels. Photos are read on your phone and only go to your own AI server if you ask.
      </Text>
      <Pressy onPress={canAsk ? onAllow : () => Linking.openSettings()} style={styles.gateBtn}>
        <Text style={styles.gateBtnText}>{canAsk ? 'Allow camera' : 'Open settings to allow'}</Text>
      </Pressy>
      <Pressy haptic={false} onPress={() => router.push('/search')} style={{ padding: 12 }}>
        <Text style={styles.gateAlt}>Search by name instead</Text>
      </Pressy>
    </View>
  );
}

// partial borders with a radius render broken on Android, so the corners are drawn as paths
const CORNER_PATHS = (() => {
  const W = RETICLE_W, H = RETICLE_H, L = 36, r = 20, i = 4;
  return [
    `M${i} ${L} V${i + r} A${r} ${r} 0 0 1 ${i + r} ${i} H${L}`,
    `M${W - L} ${i} H${W - i - r} A${r} ${r} 0 0 1 ${W - i} ${i + r} V${L}`,
    `M${W - i} ${H - L} V${H - i - r} A${r} ${r} 0 0 1 ${W - i - r} ${H - i} H${W - L}`,
    `M${L} ${H - i} H${i + r} A${r} ${r} 0 0 1 ${i} ${H - i - r} V${H - L}`,
  ];
})();

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  topFade: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottomFade: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: ACCENT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#04130C', fontSize: 11.5, fontWeight: '800' },
  wordmark: { color: '#fff', fontSize: 24, fontWeight: '800', letterSpacing: -0.8 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', marginTop: -90 },
  scanLine: { position: 'absolute', left: 18, right: 18, height: 2, top: 0 },
  hintPill: {
    marginTop: 22,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    overflow: 'hidden',
  },
  hint: { color: '#fff', fontSize: 13.5, fontWeight: '600' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, gap: 14 },
  recentLabel: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  recent: {
    width: 210,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  recentImgWrap: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  recentImg: { width: 40, height: 40 },
  recentName: { color: '#fff', fontSize: 13, fontWeight: '600', lineHeight: 16 },
  recentPrice: { color: ACCENT, fontSize: 13, fontWeight: '800', marginTop: 2 },
  recentAt: { color: 'rgba(255,255,255,0.55)', fontWeight: '500' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 },
  glass: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  searchBar: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  searchText: { color: 'rgba(255,255,255,0.85)', fontSize: 16, fontWeight: '600' },
  gate: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 16 },
  gateIcon: {
    width: 96,
    height: 96,
    borderRadius: 30,
    backgroundColor: 'rgba(52,232,158,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  gateTitle: { color: '#fff', fontSize: 34, fontWeight: '800', letterSpacing: -1.2, textAlign: 'center', lineHeight: 38 },
  gateBody: { color: 'rgba(255,255,255,0.6)', fontSize: 15, lineHeight: 21, textAlign: 'center' },
  gateBtn: {
    marginTop: 12,
    alignSelf: 'stretch',
    backgroundColor: ACCENT,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
  },
  gateBtnText: { color: '#04130C', fontSize: 16, fontWeight: '800' },
  gateAlt: { color: 'rgba(255,255,255,0.7)', fontSize: 14, fontWeight: '600' },
});
