import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { bestUnitOf, betterDeals, dealKey } from './alternatives';
import { api, type Offer } from './api';
import * as db from './db';
import { money } from './format';

const TASK = 'pricecheck-watch';
const CHANNEL = 'price-drops';
// UPCitemdb's free tier allows ~6 lookups a minute, so a run checks a few, oldest first
const PER_RUN = 12;
const GAP_MS = 11_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cheapest(offers: Offer[]) {
  return offers.filter((o) => !o.note).sort((a, b) => a.price - b.price)[0] ?? null;
}

export async function checkWatches(limit = PER_RUN) {
  const due = db
    .listWatches()
    .sort((a, b) => (a.checked_at ?? 0) - (b.checked_at ?? 0))
    .slice(0, limit);
  for (const [i, w] of due.entries()) {
    if (i > 0) await sleep(GAP_MS);
    try {
      // Amazon's free lookups are too few to spend in the background
      const ids = (await api.sources()).filter((s) => s.enabled && s.id !== 'amazon').map((s) => s.id);
      const results = await Promise.all(ids.map((id) => api.offers(id, w.upc, id !== 'manual').catch(() => null)));
      const best = cheapest(results.flatMap((r) => r?.offers ?? []));
      if (best && w.best_price != null && best.price < w.best_price - 0.009) {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: `${w.name} dropped to ${money(best.price)}`,
            body: `At ${best.retailer}, was ${money(w.best_price)}${w.best_retailer ? ` at ${w.best_retailer}` : ''}.`,
            data: { upc: w.upc },
          },
          trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
        });
      }
      db.updateWatch(w.upc, best?.price ?? w.best_price, best?.retailer ?? w.best_retailer);
      await checkBetterSize(w, results.flatMap((r) => r?.offers ?? []));
    } catch {}
  }
}

/** A bigger or smaller box of the same product that beats the exact one per unit, alerted once per deal. */
async function checkBetterSize(w: db.Watch, offers: Offer[]) {
  const bestUnit = bestUnitOf(offers);
  const alts = await api.alternatives(w.upc, true).catch(() => []);
  const top = betterDeals(alts.filter((a) => a.relation === 'size'), bestUnit).top;
  const key = top ? dealKey(top) : null;
  if (top && bestUnit && key !== w.alt_key) {
    const pct = Math.round((1 - top.unit_price! / bestUnit) * 100);
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `Better deal on ${w.name}`,
        body: `${top.quantity?.text} for ${money(top.price)} at ${top.retailer}, ${pct}% less per ${top.quantity?.unit ?? 'unit'}.`,
        data: { upc: w.upc },
      },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    });
  }
  if (key !== w.alt_key) db.setWatchAlt(w.upc, key);
}

// defined at module scope so the OS can run it without any screen mounted
TaskManager.defineTask(TASK, async () => {
  try {
    await checkWatches();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** Ask for notification permission and schedule the background check; safe to call repeatedly. */
export async function enableAlerts(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Price drops',
      importance: AndroidImportance.HIGH,
    });
  }
  const perm = await Notifications.getPermissionsAsync();
  const granted = perm.granted || (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return false;
  if (!(await TaskManager.isTaskRegisteredAsync(TASK))) {
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 12 * 60 });
  }
  return true;
}

export async function alertsAllowed() {
  return (await Notifications.getPermissionsAsync()).granted;
}
