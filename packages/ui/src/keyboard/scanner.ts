import { useEffect, useRef } from 'react';

/** Slower than any wedge scanner, faster than any typist can keep up for six keys. */
const MAX_GAP_MS = 50;
const MIN_LENGTH = 6;

interface KeyStroke {
  key: string;
  code: string;
  time: number;
}

/**
 * Tells a barcode scanner from a person by speed: a run of at least six characters with no
 * gap over 50 ms, closed by Enter.
 *
 * A scanner behaves like a US keyboard. On a French layout its `123` arrives as `&é"`, and
 * on an Arabic one its letters arrive in Arabic. When every key is a digit key, the digits
 * are read from the physical keys, which makes EAN codes safe on any layout.
 */
export class ScanDetector {
  #run: KeyStroke[] = [];

  /** Returns the code when this stroke completes a scan. */
  push(stroke: KeyStroke): string | null {
    const last = this.#run.at(-1);
    if (last && stroke.time - last.time > MAX_GAP_MS) this.#run = [];
    if (stroke.key === 'Enter') {
      const run = this.#run;
      this.#run = [];
      return run.length >= MIN_LENGTH ? decode(run) : null;
    }
    if (stroke.key === 'Shift') return null;
    if ([...stroke.key].length !== 1) this.#run = [];
    else this.#run.push(stroke);
    return null;
  }

  /** True on the first character of a possible scan. */
  get isStarting(): boolean {
    return this.#run.length === 1;
  }
}

function decode(run: readonly KeyStroke[]): string {
  const digits = run.map(({ code }) => /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1]);
  return digits.every((digit) => digit !== undefined)
    ? digits.join('')
    : run.map(({ key }) => key).join('');
}

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Sets the value the way typing does, so React hears about it. */
function restore(field: Field, value: string) {
  const prototype =
    field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** For a scanner that does not type, such as one the desktop application reads by itself. */
const SCAN = 'zaki:scan';
export const announceScan = (code: string): void => {
  window.dispatchEvent(new CustomEvent(SCAN, { detail: code }));
};

/**
 * Calls `onScan` for a scan anywhere on the page. The characters it had already typed into
 * the focused field are taken back out, and its Enter does not submit anything.
 */
export function useScanner(onScan: (code: string) => void): void {
  const latest = useRef(onScan);
  useEffect(() => {
    latest.current = onScan;
  });
  useEffect(() => {
    const detector = new ScanDetector();
    let touched: { field: Field; value: string } | null = null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      // Nobody scans into a password. A PIN typed quickly would leave as a barcode search.
      const focused = document.activeElement;
      if (focused instanceof HTMLInputElement && focused.type === 'password') return;
      const code = detector.push({ key: event.key, code: event.code, time: event.timeStamp });
      if (detector.isStarting) {
        const field = document.activeElement;
        touched =
          field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
            ? { field, value: field.value }
            : null;
      }
      if (code === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (touched) restore(touched.field, touched.value);
      touched = null;
      latest.current(code);
    };
    // Capture, so a scan is recognised before any field or shortcut sees its Enter.
    window.addEventListener('keydown', onKeyDown, { capture: true });
    const onAnnounced = (event: Event) => {
      latest.current(String((event as CustomEvent<unknown>).detail));
    };
    window.addEventListener(SCAN, onAnnounced);
    return () => {
      window.removeEventListener(SCAN, onAnnounced);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, []);
}
