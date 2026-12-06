// Install hint (decision 50). Chrome and Edge fire `beforeinstallprompt` once, early, so it is caught at startup and
// kept for the Settings button. iPhone Safari has no prompt; only it defines `navigator.standalone`.
import { useSyncExternalStore } from 'react';

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
}

let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function listenForInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** 'prompt' on Chrome and Edge, 'ios' in iPhone Safari, null when installed or the browser can't install. */
function mode(): 'prompt' | 'ios' | null {
  if (installed()) return null;
  if (deferred) return 'prompt';
  return 'standalone' in navigator ? 'ios' : null;
}

export const useInstall = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    mode,
  );

export async function install() {
  const prompt = deferred;
  deferred = null;
  notify();
  await prompt?.prompt();
}
