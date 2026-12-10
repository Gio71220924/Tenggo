// App-wide state, read by screens through useApp(). Decrypted data lives here only while unlocked.
import { useSyncExternalStore } from 'react';
import { DevicesResponse, type DeviceInfoBody } from '@tenggo/core';
import { DEFAULT_AUTO_LOCK_MINUTES } from './lib/autolock';
import { request, whenDeviceRemoved } from './lib/api';
import { TenggoDb, getDevice, getMeta, setMeta, wipeLocal, type DeviceRecord } from './lib/db';
import { loadDiary, mergeDuplicateDays, type Diary } from './lib/diary';
import { clearPrintFrame } from './lib/export';
import { dropPushSubscription } from './lib/reminders';
import { ensureRoster, listSelf } from './lib/roster';
import { accessToken, currentSession, detachSession, zeroSession } from './lib/session';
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
  /** Ids in the verified roster (decision 95); null until one is known. */
  rosterIds: string[] | null;
  autoLockMinutes: number;
}

let state: AppState = { phase: 'loading', device: null, diary: null, online: true, syncedAt: null, devices: null, rosterIds: null, autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES };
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

/**
 * Work that uses a session's keys or writes the store. Lock and wipe wait for it before zeroing keys or emptying the
 * database, so nothing is encrypted with a zeroed key or written into a wiped store (decision 90).
 */
const inflight = new Set<Promise<unknown>>();
export function track<T>(work: Promise<T>): Promise<T> {
  inflight.add(work);
  void work.then(
    () => inflight.delete(work),
    () => inflight.delete(work),
  );
  return work;
}
// Capped: a request that hangs must not keep the keys alive. Work still running then fails at its next network step,
// which checks the session it started with (lib/sync.ts).
const settled = () => Promise.race([Promise.allSettled([...inflight]), new Promise((done) => setTimeout(done, 10_000))]);

/** Rebuilds the decrypted diary from local storage, merging same-day duplicates first (decision 10). */
export function refresh() {
  const x = currentSession();
  if (!x) return Promise.resolve();
  return track(
    (async () => {
      let diary = await loadDiary(db, x);
      if (currentSession() === x && (await mergeDuplicateDays(db, x, diary))) {
        diary = await loadDiary(db, x);
        queueSync();
      }
      const syncedAt = (await getMeta<number>(db, 'syncedAt')) ?? null;
      // Locked meanwhile: the decrypted diary must not come back into state.
      if (currentSession() === x) set({ diary, syncedAt });
    })(),
  );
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
  running = track(
    (async () => {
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
    })(),
  );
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
  const x = currentSession();
  if (!x) return;
  try {
    const { trusted } = await ensureRoster(db, x);
    if (currentSession() === x) set({ rosterIds: trusted?.devices.map((d) => d.id) ?? null });
  } catch {
    // Offline or refused: the last list stays.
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
  // Decision 95: a new account makes its first roster; a recovered browser adds itself.
  const x = currentSession();
  if (x) void track(listSelf(db, x).catch(() => null)).then(() => loadDevices());
}

/**
 * Decision 63: this device was removed, or the account deleted. Keys, decrypted data and IndexedDB go; Setup opens.
 * Running syncs finish first, so none writes into the emptied store (decision 90); push reminders stop too.
 */
export async function wipeDevice() {
  const x = detachSession();
  clearPrintFrame();
  set({ diary: null, devices: null });
  await settled();
  await wipeLocal(db);
  // Phase last, as before: a caller that navigated first (Delete all data) lands before the guard sees `setup`.
  set({ phase: 'setup', device: null, syncedAt: null, rosterIds: null });
  if (x) zeroSession(x);
  void dropPushSubscription();
}
whenDeviceRemoved(() => void wipeDevice());

/** Drops the keys and every decrypted value, then shows the lock screen. */
export function lockApp() {
  const x = detachSession();
  clearPrintFrame();
  set({ phase: state.device ? 'locked' : 'setup', diary: null, devices: null, rosterIds: null });
  // Keys are overwritten once the work that holds them is done (decision 90).
  if (x) void settled().then(() => zeroSession(x));
}
