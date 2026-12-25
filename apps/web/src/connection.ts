import { useSyncExternalStore } from 'react';

/**
 * Whether the server answers. `navigator.onLine` only knows about the cable, and a local
 * server can be down while the Internet works, so real answers decide.
 */
let reachable = true;
/** Seconds since 1970 of the copy on screen, when the desktop application shows one. */
let copyOf: number | null = null;
const listeners = new Set<() => void>();

function set(next: boolean, copy: number | null = null) {
  if (next === reachable && copy === copyOf) return;
  reachable = next;
  copyOf = copy;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Goes under the API client, so every call reports what it learned. */
export const watchedFetch: typeof fetch = async (input, init) => {
  try {
    const response = await fetch(input, init);
    // The desktop application answers itself when the server is away: apps/desktop/README.md.
    const copy = response.headers.get('x-zaki-copy-of');
    if (copy !== null) set(false, Number(copy));
    else if (response.headers.has('x-zaki-server-away')) set(false, copyOf);
    else set(true);
    return response;
  } catch (error) {
    // A call the screen itself dropped says nothing about the server.
    if (!(error instanceof DOMException && error.name === 'AbortError')) set(false, copyOf);
    throw error;
  }
};

window.addEventListener('offline', () => {
  set(false, copyOf);
});

export const useReachable = (): boolean => useSyncExternalStore(subscribe, () => reachable);

/** When the lists on screen were copied, if they come from this computer and not the server. */
export const useCopyDate = (): Date | null => {
  const seconds = useSyncExternalStore(subscribe, () => copyOf);
  return seconds === null ? null : new Date(seconds * 1000);
};
