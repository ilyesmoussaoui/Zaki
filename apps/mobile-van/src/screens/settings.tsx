import { formatInstant } from '@zaki/i18n';
import { Chip, Figure, useToast } from '@zaki/ui';
import { useState } from 'react';
import { useLink, useVan } from '../day.js';
import { LanguageChoice } from '../language.js';
import { useT } from '../messages.js';
import { pairPrinter, printerSettings, savePrinter, type PrinterSettings } from '../print/print.js';
import { available, type PrinterKind } from '../print/transport.js';
import { usePrint } from '../ui/helpers.js';
import { Big, Choice, Heading, Row, Screen } from '../ui/kit.js';
import { applyUpdate, useUpdateReady } from '../update.js';
import { APP_VERSION } from '../van.js';

const KINDS: readonly PrinterKind[] = ['SERIAL', 'BLE', 'SYSTEM'];

export function SettingsScreen({ onLock }: { onLock: () => void }) {
  const { van, day } = useVan();
  const t = useT();
  const toast = useToast();
  const link = useLink(van);
  const updateReady = useUpdateReady();
  const [settings, setSettings] = useState(printerSettings);
  const { print, printing } = usePrint();
  const can = available();
  const change = (next: Partial<PrinterSettings>) => {
    const all = { ...settings, ...next };
    setSettings(all);
    savePrinter(all);
  };
  const pair = async (kind: 'SERIAL' | 'BLE') => {
    try {
      change({ kind, name: await pairPrinter(kind) });
    } catch {
      toast(t('set.pairFailed'), 'bad');
    }
  };
  const last = day.journal.find((j) => j.print !== null);
  return (
    <Screen
      title={t('set.title')}
      below={van.identity.companyName}
      back="/"
      end={<LanguageChoice />}
    >
      {updateReady && (
        <div className="flex items-center gap-3 bg-carbon-wash px-4 py-3 font-medium text-carbon-deep">
          <span className="flex-1">{t('set.update')}</span>
          <Big narrow onClick={applyUpdate}>
            {t('set.updateGo')}
          </Big>
        </div>
      )}
      <Heading>{t('set.printer')}</Heading>
      <div role="radiogroup" aria-label={t('set.printer')}>
        {KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={settings.kind === kind}
            disabled={!can[kind]}
            className="flex min-h-[58px] w-full items-center gap-3 border-b border-rule2 px-4 py-2 text-start active:bg-well disabled:text-ink3"
            onClick={() => {
              if (kind === 'SYSTEM') change({ kind, name: '' });
              else void pair(kind);
            }}
          >
            <span
              aria-hidden
              className={`grid size-6 shrink-0 place-items-center rounded-full border-[1.5px] ${settings.kind === kind ? 'border-carbon' : 'border-ink3'}`}
            >
              {settings.kind === kind && <span className="size-3 rounded-full bg-carbon" />}
            </span>
            <span className="flex-1">
              <b className="block font-semibold">{t(`set.${kind}`)}</b>
              {!can[kind] && <small className="text-[13px]">{t('set.notHere')}</small>}
              {settings.kind === kind && settings.name !== '' && (
                <small className="text-[13px] text-ink2">
                  {t('set.paired', { name: settings.name })}
                </small>
              )}
            </span>
          </button>
        ))}
      </div>
      <div className="grid gap-4 px-4 py-4">
        <div>
          <p className="mb-2 font-semibold">{t('set.paper')}</p>
          <Choice
            label={t('set.paper')}
            value={settings.paper}
            options={[
              { value: 'THERMAL_80', label: '\u206680 mm\u2069' },
              { value: 'THERMAL_58', label: '\u206658 mm\u2069' },
            ]}
            onChange={(paper) => {
              change({ paper });
            }}
          />
        </div>
        <div>
          <p className="mb-2 font-semibold">{t('set.ticketLanguage')}</p>
          <Choice
            label={t('set.ticketLanguage')}
            value={settings.locale}
            options={[
              { value: 'fr', label: 'Français' },
              { value: 'ar', label: 'العربية' },
            ]}
            onChange={(locale) => {
              change({ locale });
            }}
          />
        </div>
        {last && (
          <Big tone="outline" busy={printing} onClick={() => void print([last.id])}>
            {t('set.test')}
          </Big>
        )}
      </div>
      <Heading>{t('set.sync')}</Heading>
      <Row
        title={t('set.lastSync')}
        end={<Figure>{link.lastSyncAt ? formatInstant(link.lastSyncAt) : t('set.never')}</Figure>}
      />
      <Row
        title={
          link.sync.pending > 0
            ? t('link.pending', { count: link.sync.pending })
            : t('set.upToDate')
        }
        end={!link.online && <Chip tone="warn">{t('link.offline')}</Chip>}
      />
      <div className="px-4 py-4">
        <Big tone="outline" className="w-full" busy={link.pulling} onClick={() => void van.pull()}>
          {t('set.syncNow')}
        </Big>
      </div>
      <Heading>{t('set.device')}</Heading>
      <Row
        title={van.identity.code}
        end={<Figure>{`${t('set.version')} ${APP_VERSION}`}</Figure>}
      />
      <div className="px-4 py-4">
        <Big tone="outline" className="w-full" onClick={onLock}>
          {t('set.lock')}
        </Big>
      </div>
    </Screen>
  );
}
