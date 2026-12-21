import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import type { ColorValue, StyleProp, TextStyle } from 'react-native';

const MAP = {
  back: 'chevron-back',
  settings: 'settings-sharp',
  camera: 'camera',
  search: 'search',
  torchOn: 'flashlight',
  torchOff: 'flashlight-outline',
  barcode: 'barcode-outline',
  add: 'add',
  chevron: 'chevron-forward',
  check: 'checkmark',
  close: 'close',
  history: 'time-outline',
  external: 'open-outline',
  live: 'flash',
  store: 'storefront',
  tag: 'pricetag',
  clock: 'time',
  edit: 'pencil',
  info: 'information-circle',
  offline: 'cloud-offline-outline',
  keyboard: 'keypad',
  down: 'trending-down',
  verified: 'checkmark-circle',
  sparkle: 'sparkles',
  bell: 'notifications',
  bellOff: 'notifications-outline',
  trash: 'trash-outline',
  cart: 'cart-outline',
  receipt: 'receipt-outline',
  minus: 'remove',
  box: 'square-outline',
  boxChecked: 'checkbox',
  images: 'images-outline',
  link: 'link-outline',
  route: 'navigate-outline',
} as const satisfies Record<string, ComponentProps<typeof Ionicons>['name']>;

export type IconName = keyof typeof MAP;

export function Icon({
  name,
  size = 20,
  color,
  style,
}: {
  name: IconName;
  size?: number;
  color: ColorValue;
  style?: StyleProp<TextStyle>;
}) {
  return <Ionicons name={MAP[name]} size={size} color={color as string} style={style} />;
}
