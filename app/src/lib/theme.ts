import { useColorScheme } from 'react-native';

const shared = {
  radius: { sm: 10, md: 16, lg: 24, xl: 32, pill: 999 },
  space: (n: number) => n * 4,
  font: {
    // tabular figures keep prices from jittering as they stream in
    num: { fontVariant: ['tabular-nums'] as const },
  },
};

const dark = {
  ...shared,
  dark: true,
  bg: '#0A0A0C',
  bgElevated: '#141418',
  card: '#17171C',
  cardPressed: '#1F1F26',
  border: 'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(255,255,255,0.14)',
  text: '#F5F5F7',
  textDim: 'rgba(245,245,247,0.62)',
  textFaint: 'rgba(245,245,247,0.38)',
  accent: '#34E89E',
  accentInk: '#04130C',
  accentSoft: 'rgba(52,232,158,0.12)',
  warn: '#FFB547',
  warnSoft: 'rgba(255,181,71,0.12)',
  danger: '#FF6B6B',
  info: '#7AA7FF',
  infoSoft: 'rgba(122,167,255,0.12)',
  skeleton: 'rgba(255,255,255,0.06)',
};

export type Theme = typeof dark;

const light: Theme = {
  ...shared,
  dark: false,
  bg: '#F4F4F6',
  bgElevated: '#FFFFFF',
  card: '#FFFFFF',
  cardPressed: '#F0F0F3',
  border: 'rgba(10,10,20,0.06)',
  borderStrong: 'rgba(10,10,20,0.12)',
  text: '#0B0B10',
  textDim: 'rgba(11,11,16,0.6)',
  textFaint: 'rgba(11,11,16,0.38)',
  accent: '#0FAF6B',
  accentInk: '#FFFFFF',
  accentSoft: 'rgba(15,175,107,0.10)',
  warn: '#C77700',
  warnSoft: 'rgba(199,119,0,0.10)',
  danger: '#D93636',
  info: '#2F6BE0',
  infoSoft: 'rgba(47,107,224,0.10)',
  skeleton: 'rgba(10,10,20,0.06)',
};

export function useTheme(): Theme {
  return useColorScheme() === 'light' ? light : dark;
}
