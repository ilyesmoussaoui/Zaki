import { useSyncExternalStore } from 'react';

/**
 * The offline copy of the app. A new version waits until the driver installs it from the
 * settings: a page that reloads itself in the middle of a sale would be worse than an old one.
 */
let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();
const ready = (worker: ServiceWorker | null) => {
  if (!worker || !navigator.serviceWorker.controller) return;
  waiting = worker;
  for (const listener of listeners) listener();
};

export function registerOfflineApp(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  void navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
    .then((registration) => {
      ready(registration.waiting);
      registration.addEventListener('updatefound', () => {
        const next = registration.installing;
        next?.addEventListener('statechange', () => {
          if (next.state === 'installed') ready(next);
        });
      });
    });
}

export function applyUpdate(): void {
  navigator.serviceWorker.addEventListener(
    'controllerchange',
    () => {
      location.reload();
    },
    { once: true },
  );
  waiting?.postMessage({ type: 'SKIP_WAITING' });
}

export const useUpdateReady = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => waiting !== null,
  );
