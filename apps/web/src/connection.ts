import { useSyncExternalStore } from 'react';

/**
 * Whether the server answers. `navigator.onLine` only knows about the cable, and a local
 * server can be down while the Internet works, so real answers decide.
 */
let reachable = true;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (next === reachable) return;
  reachable = next;
  for (const listener of listeners) listener();
}

/** Goes under the API client, so every call reports what it learned. */
export const watchedFetch: typeof fetch = async (input, init) => {
  try {
    const response = await fetch(input, init);
    set(true);
    return response;
  } catch (error) {
    // A call the screen itself dropped says nothing about the server.
    if (!(error instanceof DOMException && error.name === 'AbortError')) set(false);
    throw error;
  }
};

window.addEventListener('offline', () => {
  set(false);
});

export const useReachable = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => reachable,
  );
