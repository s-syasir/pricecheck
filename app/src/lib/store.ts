import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

export type Settings = {
  zip: string;
  ollamaUrl: string;
  ollamaModel: string;
  disabledSources: string[];
  /** retailers you actually shop at; empty means all */
  myStores: string[];
  /** 0 means no limit */
  maxMiles: number;
  krogerId: string;
  krogerSecret: string;
  canopyKey: string;
};
export type HistoryItem = {
  upc: string;
  name: string;
  image_url: string | null;
  bestPrice: number | null;
  bestRetailer: string | null;
  at: number;
};

const SETTINGS_KEY = 'pc.settings.v1';
const HISTORY_KEY = 'pc.history.v1';
export const DEFAULT_MODEL = 'qwen3-vl:8b';
const DEFAULTS: Settings = { zip: '', ollamaUrl: '', ollamaModel: DEFAULT_MODEL, disabledSources: [], myStores: [], maxMiles: 0, krogerId: '', krogerSecret: '', canopyKey: '' };

let cache: Settings | null = null;
const listeners = new Set<() => void>();

export async function getSettings(): Promise<Settings> {
  if (cache) return cache;
  const raw = await AsyncStorage.getItem(SETTINGS_KEY);
  const { zip, ollamaUrl, ollamaModel, disabledSources, myStores, maxMiles, krogerId, krogerSecret, canopyKey } = raw ? JSON.parse(raw) : ({} as Partial<Settings>);
  cache = {
    ...DEFAULTS,
    ...(zip && { zip }),
    ...(ollamaUrl && { ollamaUrl }),
    ...(ollamaModel && { ollamaModel }),
    ...(Array.isArray(disabledSources) && { disabledSources }),
    ...(Array.isArray(myStores) && { myStores }),
    ...(typeof maxMiles === 'number' && { maxMiles }),
    ...(krogerId && { krogerId }),
    ...(krogerSecret && { krogerSecret }),
    ...(canopyKey && { canopyKey }),
  };
  return cache!;
}

export async function saveSettings(patch: Partial<Settings>) {
  cache = { ...(await getSettings()), ...patch };
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(cache));
  listeners.forEach((l) => l());
}

export function useSettings() {
  const [s, setS] = useState<Settings | null>(cache);
  useEffect(() => {
    const load = () => getSettings().then((v) => setS({ ...v }));
    load();
    listeners.add(load);
    return () => {
      listeners.delete(load);
    };
  }, []);
  return s;
}

export async function getHistory(): Promise<HistoryItem[]> {
  const raw = await AsyncStorage.getItem(HISTORY_KEY);
  return raw ? JSON.parse(raw) : [];
}

export async function pushHistory(item: HistoryItem) {
  const list = (await getHistory()).filter((h) => h.upc !== item.upc);
  list.unshift(item);
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 40)));
  listeners.forEach((l) => l());
}

export function useHistory() {
  const [h, setH] = useState<HistoryItem[]>([]);
  const load = useCallback(() => {
    getHistory().then(setH);
  }, []);
  useEffect(() => {
    load();
    listeners.add(load);
    return () => {
      listeners.delete(load);
    };
  }, [load]);
  return h;
}
