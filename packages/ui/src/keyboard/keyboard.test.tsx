import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../locale.js';
import { comboOf } from './combo.js';
import { ScanDetector, useScanner } from './scanner.js';
import {
  ShortcutBar,
  ShortcutProvider,
  ShortcutScope,
  useShortcuts,
  type Shortcut,
} from './shortcuts.js';

afterEach(cleanup);

const press = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) =>
  fireEvent.keyDown(target, { key, code: key, ...init });

describe('comboOf', () => {
  const event = (key: string, code: string, modifiers = {}) =>
    comboOf({
      key,
      code,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      ...modifiers,
    });

  it('reads letters where the keyboard prints them', () => {
    expect(event('a', 'KeyQ', { ctrlKey: true })).toBe('Ctrl+A'); // AZERTY
    expect(event('ن', 'KeyK', { ctrlKey: true })).toBe('Ctrl+K'); // Arabic layout
  });
  it('reads digits from the physical key', () => {
    expect(event('&', 'Digit1', { altKey: true })).toBe('Alt+1'); // AZERTY, no Shift
  });
  it('leaves function keys alone', () => {
    expect(event('F9', 'F9')).toBe('F9');
  });
});

function Keys({ keys }: { keys: Shortcut[] }) {
  useShortcuts(keys);
  return null;
}
const Page = ({ children }: { children: ReactNode }) => (
  <LocaleProvider locale="fr" onChange={() => undefined}>
    <ShortcutProvider>
      {children}
      <ShortcutBar />
    </ShortcutProvider>
  </LocaleProvider>
);

describe('shortcuts', () => {
  it('runs once, stops the browser and ignores a held key', () => {
    const run = vi.fn();
    render(
      <Page>
        <Keys keys={[{ combo: 'F4', label: 'Client', run }]} />
      </Page>,
    );
    expect(press('F4')).toBe(false); // false: default prevented
    expect(press('F4', { repeat: true })).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('silences the page while a modal scope is open, and prints only live keys', () => {
    const page = vi.fn();
    const modal = vi.fn();
    const tree = (open: boolean) => (
      <Page>
        <Keys
          keys={[
            { combo: 'F9', label: 'Valider', run: page },
            { combo: 'F2', label: 'Article', run: page },
          ]}
        />
        {open && (
          <ShortcutScope modal>
            <Keys keys={[{ combo: 'F9', label: 'Confirmer', run: modal }]} />
          </ShortcutScope>
        )}
      </Page>
    );
    const view = render(tree(true));
    press('F9');
    press('F2');
    expect(modal).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();
    expect(screen.queryByText('Article')).toBeNull();

    view.rerender(tree(false));
    press('F2');
    expect(page).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Article')).toBeTruthy();
  });

  it('never steals a key that edits text from a field, but F-keys work inside one', () => {
    const remove = vi.fn();
    const find = vi.fn();
    render(
      <Page>
        <input aria-label="cell" />
        <Keys
          keys={[
            { combo: 'Delete', label: 'Retirer', run: remove },
            { combo: 'F2', label: 'Article', run: find },
          ]}
        />
      </Page>,
    );
    const cell = screen.getByLabelText('cell');
    press('Delete', {}, cell);
    press('F2', {}, cell);
    expect(remove).not.toHaveBeenCalled();
    expect(find).toHaveBeenCalledTimes(1);
    press('Delete');
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('always calls the latest handler', () => {
    const seen: number[] = [];
    function Counter() {
      const [count, setCount] = useState(0);
      useShortcuts([
        {
          combo: 'F2',
          label: 'x',
          run: () => {
            seen.push(count);
            setCount(count + 1);
          },
        },
      ]);
      return null;
    }
    render(
      <Page>
        <Counter />
      </Page>,
    );
    act(() => void press('F2'));
    act(() => void press('F2'));
    expect(seen).toEqual([0, 1]);
  });
});

describe('scanner', () => {
  const type = (detector: ScanDetector, strokes: [string, string][], gap: number) => {
    let time = 1000;
    for (const [key, code] of strokes) detector.push({ key, code, time: (time += gap) });
    return detector.push({ key: 'Enter', code: 'Enter', time: time + gap });
  };
  const AZERTY_ROW: Record<string, string> = {
    6: '-',
    1: '&',
    3: '"',
    0: 'à',
    2: 'é',
    4: "'",
    5: '(',
  };
  const ean = '6130241500123';
  const azerty = [...ean].map((digit): [string, string] => [
    AZERTY_ROW[digit] ?? digit,
    `Digit${digit}`,
  ]);

  it('reads an EAN code on a French keyboard layout', () => {
    expect(type(new ScanDetector(), azerty, 12)).toBe(ean);
  });
  it('does not mistake typing for a scan', () => {
    expect(type(new ScanDetector(), azerty, 90)).toBeNull();
    expect(type(new ScanDetector(), azerty.slice(0, 4), 12)).toBeNull();
  });
  it('keeps letters of an alphanumeric code', () => {
    const strokes = [...'TOM-0800'].map((key): [string, string] => [key, `Key${key}`]);
    expect(type(new ScanDetector(), strokes, 12)).toBe('TOM-0800');
  });

  it('takes the characters back out of the field that had focus', () => {
    const onScan = vi.fn();
    const submit = vi.fn((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    function Cell() {
      const [value, setValue] = useState('12');
      useScanner(onScan);
      return (
        <form onSubmit={submit}>
          <input
            aria-label="qty"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
        </form>
      );
    }
    render(<Cell />);
    const field = screen.getByLabelText<HTMLInputElement>('qty');
    field.focus();
    for (const digit of ean) {
      press(digit, { code: `Digit${digit}` }, field);
      fireEvent.change(field, { target: { value: field.value + digit } });
    }
    expect(press('Enter', {}, field)).toBe(false);
    expect(onScan).toHaveBeenCalledWith(ean);
    expect(field.value).toBe('12');
  });

  it('leaves a PIN typed at full speed alone', () => {
    const onScan = vi.fn();
    function Pin() {
      useScanner(onScan);
      return <input aria-label="pin" type="password" />;
    }
    render(<Pin />);
    const field = screen.getByLabelText<HTMLInputElement>('pin');
    field.focus();
    for (const digit of '482913') press(digit, { code: `Digit${digit}` }, field);
    expect(press('Enter', {}, field)).toBe(true);
    expect(onScan).not.toHaveBeenCalled();
  });
});
