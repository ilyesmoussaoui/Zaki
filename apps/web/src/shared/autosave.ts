import { ApiError } from '@zaki/contracts';
import { useEffect, useSyncExternalStore } from 'react';

const SAVE_AFTER_MS = 200;
const RETRY_AFTER_MS = 5000;

export interface Saved<Doc> {
  /** The last answer of the server. */
  readonly document: Doc | null;
  /** Changes not yet confirmed by the server: the figures on screen are the previous ones. */
  readonly pending: boolean;
  readonly error: unknown;
}

/**
 * A document that saves itself. It is sent whole, a moment after each change, one save at a
 * time; what is typed during a save goes with the next one, under the new version.
 */
export abstract class AutosaveStore<Doc, State extends Saved<Doc>> {
  #state: State;
  readonly #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | null = null;
  /** Counts changes, so an answer to an older text does not pass for the current one. */
  #revision = 0;
  #closed = false;

  constructor(start: State) {
    this.#state = start;
  }

  /** Enough is known for the server to accept it as a draft. */
  protected abstract ready(state: State): boolean;
  protected abstract send(state: State): Promise<Doc>;
  /** What the answer changes besides `document`. `current`: nothing newer was typed. */
  protected abstract absorb(answer: Doc, sent: State, current: boolean): Partial<State>;
  protected abstract saved(document: Doc): void;
  /**
   * What to change after a refusal so that the rest can be saved at once. Null: the person has
   * to see the error.
   */
  protected mend?(error: unknown, sent: State): Partial<State> | null;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  snapshot = (): State => this.#state;

  #set(change: Partial<State>) {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
  protected touch(change: Partial<State>) {
    this.#revision += 1;
    this.#set({ ...change, pending: true, error: null });
    this.#schedule(SAVE_AFTER_MS);
  }
  #schedule(delay: number) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      // Its error is in the state, where the screen shows it.
      void this.flush().catch(() => undefined);
    }, delay);
  }

  /** Sends what is not saved yet and returns the document as the server has it. */
  async flush(): Promise<Doc | null> {
    clearTimeout(this.#timer);
    while (this.#state.pending && this.ready(this.#state)) {
      this.#running ??= this.#save().finally(() => {
        this.#running = null;
      });
      await this.#running;
    }
    return this.#state.document;
  }

  async #save(): Promise<void> {
    const sent = this.#state;
    const revision = this.#revision;
    try {
      const document = await this.send(sent);
      const current = this.#revision === revision;
      this.#set({
        ...this.absorb(document, sent, current),
        document,
        pending: !current,
        error: null,
      } as Partial<State>);
      this.saved(document);
    } catch (error) {
      const mended = this.mend?.(error, sent);
      if (mended) {
        this.#set(mended);
        return;
      }
      this.#set({ error } as Partial<State>);
      const reachable = error instanceof ApiError && error.problem.code !== 'server.unavailable';
      if (!reachable && !this.#closed) this.#schedule(RETRY_AFTER_MS);
      throw error;
    }
  }

  /** The screen is leaving: send the last keystrokes, then stop. */
  close() {
    this.#closed = true;
    if (this.#state.pending) void this.flush().catch(() => undefined);
    clearTimeout(this.#timer);
  }
}

/** Follows a store for as long as the screen is open. */
export function useAutosave<Doc, State extends Saved<Doc>>(
  store: AutosaveStore<Doc, State>,
): State {
  useEffect(
    () => () => {
      store.close();
    },
    [store],
  );
  return useSyncExternalStore(store.subscribe, store.snapshot);
}
