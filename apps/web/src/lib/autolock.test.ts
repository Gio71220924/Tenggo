import { afterEach, describe, expect, it, vi } from 'vitest';
import { lockedUntil, startAutoLock, triesLeft } from './autolock';

afterEach(() => vi.useRealTimers());

describe('auto-lock', () => {
  it('locks after the idle time, and activity starts the clock again', () => {
    vi.useFakeTimers();
    const target = new EventTarget();
    const onLock = vi.fn();
    const stop = startAutoLock(target, () => false, 5, onLock);
    vi.advanceTimersByTime(4 * 60_000);
    target.dispatchEvent(new Event('keydown'));
    vi.advanceTimersByTime(4 * 60_000);
    expect(onLock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(onLock).toHaveBeenCalledOnce();
    stop();
  });

  it('with "Immediately", locks as soon as the tab is hidden', () => {
    const target = new EventTarget();
    let hidden = false;
    const onLock = vi.fn();
    const stop = startAutoLock(target, () => hidden, 0, onLock);
    target.dispatchEvent(new Event('visibilitychange'));
    expect(onLock).not.toHaveBeenCalled();
    hidden = true;
    target.dispatchEvent(new Event('visibilitychange'));
    expect(onLock).toHaveBeenCalledOnce();
    stop();
  });

  it('stops watching when stopped', () => {
    vi.useFakeTimers();
    const onLock = vi.fn();
    startAutoLock(new EventTarget(), () => false, 1, onLock)();
    vi.advanceTimersByTime(10 * 60_000);
    expect(onLock).not.toHaveBeenCalled();
  });
});

describe('passphrase tries', () => {
  it('allows 5, then waits 1 minute, doubling each further miss', () => {
    expect(triesLeft(3)).toBe(2);
    expect(lockedUntil(4, 1_000)).toBeNull();
    expect(lockedUntil(5, 1_000)).toBe(61_000);
    expect(lockedUntil(6, 1_000)).toBe(121_000);
  });
});
