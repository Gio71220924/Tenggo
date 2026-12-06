// Auto-lock (spec "Client storage, locking"; decision 44): after the chosen idle time, or when the tab is hidden
// for "Immediately". Closing the tab always locks: the keys only ever live in memory.

export const DEFAULT_AUTO_LOCK_MINUTES = 5;
export const AUTO_LOCK_CHOICES = [0, 1, 5, 15] as const;

const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'focus'] as const;

/** Starts watching; returns a stop function. `minutes` 0 means "Immediately" (lock when hidden). */
export function startAutoLock(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  isHidden: () => boolean,
  minutes: number,
  onLock: () => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    clearTimeout(timer);
    if (minutes > 0) timer = setTimeout(onLock, minutes * 60_000);
  };
  const visibility = () => {
    if (minutes === 0 && isHidden()) onLock();
  };
  for (const e of ACTIVITY) target.addEventListener(e, reset);
  target.addEventListener('visibilitychange', visibility);
  reset();
  return () => {
    clearTimeout(timer);
    for (const e of ACTIVITY) target.removeEventListener(e, reset);
    target.removeEventListener('visibilitychange', visibility);
  };
}

/** Local passphrase tries: 5 free, then a 1-minute wait that doubles with each further miss. Unix ms, or null. */
export const lockedUntil = (failures: number, lastFailure: number): number | null =>
  failures < 5 ? null : lastFailure + 60_000 * 2 ** (failures - 5);

export const triesLeft = (failures: number) => Math.max(0, 5 - failures);
