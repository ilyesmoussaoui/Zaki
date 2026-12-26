import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Kbd } from '../text.js';
import { cx } from '../cx.js';
import { comboOf, isEditingKey, isTextTarget, type Combo } from './combo.js';

export interface Shortcut {
  combo: Combo;
  label: string;
  run: () => void;
  /** Leave out of the printed bar, for example the ten section keys. */
  quiet?: boolean;
  /** Fires even for a key that edits text while the cursor is in a field. */
  whileTyping?: boolean;
}

interface Layer {
  readonly id: number;
  readonly depth: number;
  readonly modalDepth: number;
  shortcuts: readonly Shortcut[];
}

/**
 * Every live key of the page. A deeper or later layer wins a shared key, which keeps its place
 * in the printed bar. While a modal scope is mounted, only layers inside it answer.
 */
class ShortcutStore {
  #layers: Layer[] = [];
  #modals: number[] = [];
  #listeners = new Set<() => void>();
  #live: readonly Shortcut[] = [];
  #nextId = 1;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  live = () => this.#live;

  add(shortcuts: readonly Shortcut[], depth: number, modalDepth: number): Layer {
    const layer: Layer = { id: this.#nextId++, depth, modalDepth, shortcuts };
    this.#layers.push(layer);
    this.#refresh();
    return layer;
  }
  replace(layer: Layer, shortcuts: readonly Shortcut[]) {
    layer.shortcuts = shortcuts;
    this.#refresh();
  }
  remove(layer: Layer) {
    this.#layers = this.#layers.filter((other) => other !== layer);
    this.#refresh();
  }
  openModal(depth: number) {
    this.#modals.push(depth);
    this.#refresh();
    return () => {
      this.#modals.splice(this.#modals.indexOf(depth), 1);
      this.#refresh();
    };
  }

  #refresh() {
    const top = Math.max(0, ...this.#modals);
    const byCombo = new Map<Combo, Shortcut>();
    const ordered = this.#layers
      .filter((layer) => layer.modalDepth >= top)
      .sort((a, b) => a.depth - b.depth || a.id - b.id);
    for (const layer of ordered) {
      for (const shortcut of layer.shortcuts) {
        byCombo.set(shortcut.combo, shortcut);
      }
    }
    this.#live = [...byCombo.values()];
    for (const listener of this.#listeners) listener();
  }
}

interface Scope {
  readonly store: ShortcutStore;
  readonly depth: number;
  readonly modalDepth: number;
}
const ScopeContext = createContext<Scope | null>(null);

function useScope(): Scope {
  const scope = use(ScopeContext);
  if (!scope) throw new Error('Shortcuts need a ShortcutProvider');
  return scope;
}

export function ShortcutProvider({ children }: { children: ReactNode }) {
  const scope = useMemo<Scope>(() => ({ store: new ShortcutStore(), depth: 0, modalDepth: 0 }), []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const combo = comboOf(event);
      const shortcut = scope.store.live().find((candidate) => candidate.combo === combo);
      if (!shortcut) return;
      if (!shortcut.whileTyping && isEditingKey(combo) && isTextTarget(event.target)) return;
      // The browser owns some of these keys (F4, F6, Ctrl+K). They belong to the screen now,
      // even while the key is held down and nothing more should run.
      event.preventDefault();
      if (!event.repeat) shortcut.run();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [scope]);
  return <ScopeContext value={scope}>{children}</ScopeContext>;
}

/** Groups the keys of a panel. `modal` silences everything outside it. */
export function ShortcutScope({
  modal = false,
  children,
}: {
  modal?: boolean;
  children: ReactNode;
}) {
  const parent = useScope();
  const scope = useMemo<Scope>(() => {
    const depth = parent.depth + 1;
    return { store: parent.store, depth, modalDepth: modal ? depth : parent.modalDepth };
  }, [parent, modal]);
  useLayoutEffect(() => (modal ? scope.store.openModal(scope.depth) : undefined), [scope, modal]);
  return <ScopeContext value={scope}>{children}</ScopeContext>;
}

/** Registers keys for as long as the calling component is mounted. */
export function useShortcuts(shortcuts: readonly Shortcut[]): void {
  const { store, depth, modalDepth } = useScope();
  const latest = useRef(shortcuts);
  const layer = useRef<Layer | null>(null);
  // Handlers change on every render; the store only needs to hear when the visible keys do.
  const signature = JSON.stringify(
    shortcuts.map(({ combo, label, quiet, whileTyping }) => [combo, label, quiet, whileTyping]),
  );

  useLayoutEffect(() => {
    latest.current = shortcuts;
  });
  useLayoutEffect(() => {
    const stable = latest.current.map((shortcut, index) => ({
      ...shortcut,
      run: () => latest.current[index]?.run(),
    }));
    if (layer.current) store.replace(layer.current, stable);
    else layer.current = store.add(stable, depth, modalDepth);
  }, [store, depth, modalDepth, signature]);
  useLayoutEffect(
    () => () => {
      if (layer.current) store.remove(layer.current);
      layer.current = null;
    },
    [store],
  );
}

export function useLiveShortcuts(): readonly Shortcut[] {
  const { store } = useScope();
  return useSyncExternalStore(store.subscribe, store.live);
}

/** The keys that work right now, printed along the bottom of the screen. */
export function ShortcutBar({ end, className }: { end?: ReactNode; className?: string }) {
  const shown = useLiveShortcuts().filter((shortcut) => !shortcut.quiet);
  // The document screens have eleven keys, which must stay on one row beside the main button.
  const many = shown.length > 9;
  return (
    <div
      className={cx(
        'flex min-h-[52px] flex-wrap items-center bg-desk px-4',
        many ? 'gap-0' : 'gap-1',
        className,
      )}
    >
      {shown.map((shortcut) => (
        <button
          key={shortcut.combo}
          type="button"
          tabIndex={-1}
          onClick={shortcut.run}
          className={cx(
            'flex h-[38px] items-center gap-[7px] hover:underline',
            many ? 'px-1.25' : 'px-2',
          )}
        >
          <Kbd combo={shortcut.combo} />
          {shortcut.label}
        </button>
      ))}
      {end && <div className="ms-auto">{end}</div>}
    </div>
  );
}
