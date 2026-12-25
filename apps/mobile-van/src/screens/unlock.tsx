import { cx } from '@zaki/ui';
import { useCallback, useEffect, useState } from 'react';
import type { IdentityRow } from '../engine/index.js';
import { LanguageChoice } from '../language.js';
import { useT } from '../messages.js';
import { checkPin, PIN_LENGTH } from '../sync/pin.js';
import { Screen } from '../ui/kit.js';

const TRIES = 'zaki.van.tries';
/** Five free tries, then each one costs twice the last, up to five minutes. */
const waitAfter = (tries: number) => (tries < 5 ? 0 : Math.min(300, 15 * 2 ** (tries - 5)));

/** Kept on disk, or closing the app would reset the count. */
function readTries(): { count: number; until: number } {
  try {
    const { count, until } = JSON.parse(localStorage.getItem(TRIES) ?? '{}') as Record<
      string,
      number | undefined
    >;
    return { count: count ?? 0, until: until ?? 0 };
  } catch {
    return { count: 0, until: 0 };
  }
}

export function UnlockScreen({
  identity,
  onUnlock,
}: {
  identity: IdentityRow;
  onUnlock: () => void;
}) {
  const t = useT();
  const [pin, setPin] = useState('');
  const [wrong, setWrong] = useState(false);
  const [checking, setChecking] = useState(false);
  const [wait, setWait] = useState(() =>
    Math.max(0, Math.ceil((readTries().until - Date.now()) / 1000)),
  );

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => {
      setWait(Math.max(0, Math.ceil((readTries().until - Date.now()) / 1000)));
    }, 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [wait]);

  const press = useCallback(
    async (digit: string) => {
      if (checking || wait > 0) return;
      setWrong(false);
      const next = (pin + digit).slice(0, PIN_LENGTH);
      setPin(next);
      if (next.length < PIN_LENGTH) return;
      setChecking(true);
      const ok = await checkPin(next, identity.pin);
      setChecking(false);
      if (ok) {
        localStorage.removeItem(TRIES);
        onUnlock();
        return;
      }
      const count = readTries().count + 1;
      const seconds = waitAfter(count);
      localStorage.setItem(TRIES, JSON.stringify({ count, until: Date.now() + seconds * 1000 }));
      setPin('');
      setWrong(true);
      setWait(seconds);
    },
    [checking, identity.pin, onUnlock, pin, wait],
  );
  const erase = () => {
    setPin((p) => p.slice(0, -1));
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) void press(event.key);
      if (event.key === 'Backspace') erase();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [press]);

  return (
    <Screen
      title={t('unlock.title')}
      below={`${identity.companyName} · ${identity.code}`}
      end={<LanguageChoice />}
    >
      <div className="flex flex-1 flex-col justify-end gap-7 px-6 pb-8">
        <div className="grid justify-items-center gap-4 text-center">
          <p className="text-van-lg font-semibold">{t('unlock.hint')}</p>
          <div
            dir="ltr"
            className="flex gap-3.5"
            role="status"
            aria-label={`${pin.length.toString()} / ${PIN_LENGTH.toString()}`}
          >
            {Array.from({ length: PIN_LENGTH }, (_, i) => (
              <span
                key={i}
                className={cx(
                  'size-4 rounded-full border-[1.5px]',
                  wrong ? 'border-stamp' : 'border-ink',
                  i < pin.length && 'bg-ink',
                )}
              />
            ))}
          </div>
          <p role="alert" className="min-h-5 font-medium text-stamp">
            {wait > 0 ? t('unlock.wait', { count: wait }) : wrong ? t('unlock.wrong') : ''}
          </p>
        </div>
        <div dir="ltr" className="grid grid-cols-3 border-s border-t border-rule">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <Key key={digit} onPress={() => void press(digit)}>
              {digit}
            </Key>
          ))}
          <span className="border-e border-b border-rule" />
          <Key onPress={() => void press('0')}>0</Key>
          <Key onPress={erase} label={t('unlock.erase')}>
            ⌫
          </Key>
        </div>
      </div>
    </Screen>
  );
}

const Key = ({
  children,
  label,
  onPress,
}: {
  children: string;
  label?: string;
  onPress: () => void;
}) => (
  <button
    type="button"
    aria-label={label}
    className="h-[68px] border-e border-b border-rule font-figure text-van-title font-semibold tabular-nums active:bg-carbon-wash"
    onClick={onPress}
  >
    {children}
  </button>
);
