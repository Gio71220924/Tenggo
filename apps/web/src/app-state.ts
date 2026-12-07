// App-wide state, read by screens through useApp(). Decrypted data lives here only while unlocked.
import { useSyncExternalStore } from 'react';
import { DevicesResponse, type DeviceInfoBody } from '@tenggo/core';
import { DEFAULT_AUTO_LOCK_MINUTES } from './lib/autolock';
import { request, whenDeviceRemoved } from './lib/api';
import { TenggoDb, getDevice, getMeta, setMeta, wipeLocal, type DeviceRecord } from './lib/db';
import { loadDiary, mergeDuplicateDays, type Diary } from './lib/diary';
import { accessToken, currentSession, lock } from './lib/session';
import { syncNow } from './lib/sync';

export const db = new TenggoDb();

export type Phase = 'loading' | 'setup' | 'locked' | 'unlocked';

export interface AppState {
  phase: Phase;
  device: DeviceRecord | null;
  diary: Diary | null;
  online: boolean;
  syncedAt: number | null;
  /** This account's devices from the last GET /devices; kept while offline. */
  devices: DeviceInfoBody[] | null;
  autoLockMinutes: number;
}

let state: AppState = { phase: 'loading', device: null, diary: null, online: true, syncedAt: null, devices: null, autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES };
const listeners = new Set<() => void>();

function set(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const useApp = () => useSyncExternalStore(subscribe, () => state);
export const appState = () => state;

/** Reads this browser's device: none means Setup, one means the lock screen. */
export async function boot() {
  const device = (await getDevice(db)) ?? null;
  const autoLockMinutes = (await getMeta<number>(db, 'autoLockMinutes')) ?? DEFAULT_AUTO_LOCK_MINUTES;
  set({ device, autoLockMinutes, phase: !device ? 'setup' : currentSession() ? 'unlocked' : 'locked' });
}

// The browser's own signal, so server-only actions disable at once (docs/screens.md, Offline); a sync corrects it.
window.addEventListener('offline', () => set({ online: false }));
window.addEventListener('online', () => {
  set({ online: true });
  if (currentSession()) void sync();
});

/** Rebuilds the decrypted diary from local storage, merging same-day duplicates first (decision 10). */
export async function refresh() {
  const x = currentSession();
  if (!x) return;
  let diary = await loadDiary(db, x);
  if (await mergeDuplicateDays(db, x, diary)) {
    diary = await loadDiary(db, x);
    queueSync();
  }
  set({ diary, syncedAt: (await getMeta<number>(db, 'syncedAt')) ?? null });
}

let queued: ReturnType<typeof setTimeout> | undefined;

/** A sync shortly after local writes stop. */
export function queueSync(ms = 1500) {
  clearTimeout(queued);
  queued = setTimeout(() => void sync(), ms);
}

let running: Promise<void> | null = null;
let again = false;

/** Pull, then push. Calls made while a sync runs fold into one more run afterwards. */
export function sync(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        const outcome = await syncNow(db);
        set({ online: outcome !== 'offline', device: currentSession()?.device ?? state.device });
        await refresh();
        if (outcome === 'synced') void loadDevices();
      } while (again);
    } catch {
      set({ online: true });
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Refreshes the device list. Offline or failing, the last list stays. */
export async function loadDevices() {
  try {
    const { devices } = await request(DevicesResponse, 'GET', '/v1/devices', { token: await accessToken() });
    set({ devices });
  } catch {
    // Informational: the last list stays.
  }
}

/** Auto-Lock is a local, unencrypted setting (decision 44). */
export async function setAutoLockMinutes(minutes: number) {
  await setMeta(db, 'autoLockMinutes', minutes);
  set({ autoLockMinutes: minutes });
}

/** Keeps the app's copy of this browser's device record in step after a local change (passkey on or off). */
export const setDeviceState = (device: DeviceRecord) => set({ device });

export async function enterUnlocked() {
  set({ phase: 'unlocked', device: currentSession()?.device ?? state.device });
  // Ask the browser not to evict this device's ciphertext and keys; installed apps usually get it without a prompt.
  void navigator.storage?.persist?.();
  await refresh();
  void sync();
}

/** Decision 63: this device was removed, or the account deleted. Keys, decrypted data and IndexedDB go; Setup opens. */
export async function wipeDevice() {
  lock();
  await wipeLocal(db);
  set({ phase: 'setup', device: null, diary: null, devices: null, syncedAt: null });
}
whenDeviceRemoved(() => void wipeDevice());

/** Drops the keys and every decrypted value, then shows the lock screen. */
export function lockApp() {
  lock();
  set({ phase: state.device ? 'locked' : 'setup', diary: null, devices: null });
}
