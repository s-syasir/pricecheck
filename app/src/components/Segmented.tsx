import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';

import { useTheme } from '@/lib/theme';

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const segW = w / options.length;
  const thumb = useAnimatedStyle(() => ({
    width: segW - 4,
    transform: [{ translateX: withSpring(idx * segW + 2, { damping: 22, stiffness: 260 }) }],
  }));

  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={[styles.track, { backgroundColor: t.dark ? 'rgba(255,255,255,0.06)' : 'rgba(10,10,20,0.06)' }]}
    >
      {w > 0 && (
        <Animated.View
          style={[
            styles.thumb,
            { backgroundColor: t.dark ? '#2A2A32' : '#FFFFFF', shadowOpacity: t.dark ? 0 : 0.08 },
            thumb,
          ]}
        />
      )}
      {options.map((o) => (
        <Pressable
          key={o.value}
          style={styles.seg}
          onPress={() => {
            if (o.value !== value) {
              Haptics.selectionAsync();
              onChange(o.value);
            }
          }}
        >
          <Text style={[styles.label, { color: o.value === value ? t.text : t.textDim }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: 12, height: 40, padding: 2 },
  thumb: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    borderRadius: 10,
    shadowColor: '#000',
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  seg: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 14, fontWeight: '600', letterSpacing: -0.1 },
});
