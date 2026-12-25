import { Chip, comboOf, Kbd, Section, useScanner } from '@zaki/ui';
import { useEffect, useState } from 'react';
import { isDesktop } from '../desk/desktop.js';
import { DeviceSettings } from '../desk/device-settings.js';
import { useT } from '../messages.js';
import { SettingsSheet } from './settings-tabs.js';

const KEYS = ['F2', 'F4', 'F6', 'F7', 'F8', 'F9'] as const;

/** Checks the keyboard and the scanner of this computer before the first working day. */
export function WorkstationScreen() {
  const t = useT();
  const [pressed, setPressed] = useState<ReadonlySet<string>>(new Set());
  const [scans, setScans] = useState<readonly string[]>([]);
  useScanner((code) => {
    setScans((current) => [code, ...current].slice(0, 5));
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const combo = comboOf(event);
      if (!KEYS.some((key) => key === combo)) return;
      event.preventDefault();
      setPressed((current) => new Set([...current, combo]));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  return (
    <SettingsSheet>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(360px,100%),1fr))] gap-x-12">
        <Section title={t('station.keys')} hint={t('station.keysHint')}>
          {KEYS.map((key) => (
            <div key={key} className="flex h-11 items-center justify-between border-b border-rule2">
              <span className="flex items-center gap-3">
                <Kbd combo={key} />
                {t(`station.${key}`)}
              </span>
              <Chip tone={pressed.has(key) ? 'ok' : 'mute'}>
                {t(pressed.has(key) ? 'station.received' : 'station.press')}
              </Chip>
            </div>
          ))}
        </Section>
        <Section title={t('station.scanner')} hint={t('station.scannerHint')}>
          {scans.length === 0 ? (
            <p className="py-3 text-ink2">{t('station.noScan')}</p>
          ) : (
            <ul aria-live="polite">
              {scans.map((code, index) => (
                <li
                  key={scans.length - index}
                  className="flex h-11 items-center justify-between border-b border-rule2"
                >
                  <span className="figure text-figure font-semibold">{code}</span>
                  <Chip tone="ok">{t('station.received')}</Chip>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      {isDesktop() && <DeviceSettings />}
    </SettingsSheet>
  );
}
