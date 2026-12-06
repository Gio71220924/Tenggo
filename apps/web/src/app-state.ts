// App-wide state, read by screens through useApp(). Decrypted data lives here only while unlocked.
import { useSyncExternalStore } from 'react';
import { DevicesResponse } from '@tenggo/core';
import { request } from './lib/api';
import { TenggoDb, getDevice, getMeta, type DeviceRecord } from './lib/db';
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
  deviceCount: number | null;
}

let state: AppState = { phase: 'loading', device: null, diary: null, online: true, syncedAt: null, deviceCount: null };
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
  set({ device, phase: !device ? 'setup' : currentSession() ? 'unlocked' : 'locked' });
}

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
        set({ online: outcome !== 'offline' });
        await refresh();
        if (outcome === 'synced') void countDevices();
      } while (again);
    } catch {
      set({ online: true });
    } finally {
      running = null;
    }
  })();
  return running;
}

async function countDevices() {
  try {
    const { devices } = await request(DevicesResponse, 'GET', '/v1/devices', { token: await accessToken() });
    set({ deviceCount: devices.filter((d) => d.status === 'active').length });
  } catch {
    // The count is informational; it stays as it was.
  }
}

export async function enterUnlocked() {
  set({ phase: 'unlocked', device: currentSession()?.device ?? state.device });
  await refresh();
  void sync();
}

/** Drops the keys and every decrypted value, then shows the lock screen. */
export function lockApp() {
  lock();
  set({ phase: state.device ? 'locked' : 'setup', diary: null });
}
