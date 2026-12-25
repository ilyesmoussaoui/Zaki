import { useSyncExternalStore } from 'react';
import type { DocumentType } from './documents.js';

/** The papers left open on this desk, as tabs above the sheet. They last as long as the window. */
export interface OpenDocument {
  readonly id: string;
  readonly type: DocumentType;
  /** Null while it is a draft. */
  readonly number: string | null;
}

const MOST = 6;
const listeners = new Set<() => void>();
let current: { key: string; items: readonly OpenDocument[] } = { key: '', items: [] };

function read(key: string): readonly OpenDocument[] {
  if (current.key !== key) {
    const stored = sessionStorage.getItem(key);
    current = { key, items: stored ? (JSON.parse(stored) as OpenDocument[]) : [] };
  }
  return current.items;
}
function write(key: string, items: readonly OpenDocument[]) {
  current = { key, items };
  sessionStorage.setItem(key, JSON.stringify(items));
  for (const listener of listeners) listener();
}

/** Each company has its own desk. */
export function useOpenDocuments(dossierId: string | undefined) {
  const key = `zaki.open.${dossierId ?? ''}`;
  const items = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => read(key),
  );
  return {
    items,
    open: (item: OpenDocument) => {
      const known = read(key);
      const at = known.findIndex(({ id }) => id === item.id);
      if (at >= 0 && known[at]?.number === item.number) return;
      write(
        key,
        at >= 0
          ? known.map((other, index) => (index === at ? item : other))
          : [...known, item].slice(-MOST),
      );
    },
    close: (id: string) => {
      write(
        key,
        read(key).filter((item) => item.id !== id),
      );
    },
  };
}
