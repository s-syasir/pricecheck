import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import '@/lib/alerts';
import { useTheme } from '@/lib/theme';

// deep links into a product still get the scanner underneath, so back goes somewhere useful
export const unstable_settings = { anchor: 'index' };

export default function RootLayout() {
  const t = useTheme();
  const tapped = Notifications.useLastNotificationResponse();

  useEffect(() => {
    const upc = tapped?.notification.request.content.data?.upc;
    if (typeof upc === 'string') router.push({ pathname: '/product/[upc]', params: { upc } });
  }, [tapped]);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: t.bg }}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: t.bg },
          animation: 'default',
        }}
      >
        <Stack.Screen name="index" options={{ contentStyle: { backgroundColor: '#000' } }} />
        <Stack.Screen name="product/[upc]" />
        <Stack.Screen name="search" options={{ animation: 'fade_from_bottom' }} />
        <Stack.Screen
          name="add-price"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: [0.72, 1.0],
            sheetGrabberVisible: true,
            sheetCornerRadius: 28,
            contentStyle: { backgroundColor: t.bgElevated },
          }}
        />
        <Stack.Screen
          name="identify"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: [0.85, 1.0],
            sheetGrabberVisible: true,
            sheetCornerRadius: 28,
            contentStyle: { backgroundColor: t.bgElevated },
          }}
        />
        <Stack.Screen name="settings" options={{ presentation: 'modal' }} />
        <Stack.Screen name="list" />
        <Stack.Screen name="receipt" />
      </Stack>
    </GestureHandlerRootView>
  );
}
