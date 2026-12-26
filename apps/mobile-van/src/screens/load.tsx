import { D, sum, toAmount } from '@zaki/fiscal-engine';
import { formatAmount, formatDate, parseDecimalInput } from '@zaki/i18n';
import { EmptyState, Figure, TextField } from '@zaki/ui';
import { useState } from 'react';
import { useLink, useVan } from '../day.js';
import { startTour } from '../engine/index.js';
import { useT } from '../messages.js';
import { LinkBanner } from '../ui/banner.js';
import { inPackages, useAct, useName, usePrint } from '../ui/helpers.js';
import { Big, Heading, MoneyInput, Screen, Stepper } from '../ui/kit.js';
import { MenuButton } from './menu.js';

/** Nothing to do yet: the office is preparing the load. */
export function NoTourScreen() {
  const { van } = useVan();
  const { sync } = useLink(van);
  const t = useT();
  const { run, busy } = useAct();
  return (
    <Screen
      title={van.identity.companyName}
      below={van.identity.code}
      banner={<LinkBanner />}
      end={<MenuButton />}
      footer={
        <Big busy={busy} onClick={() => void run(() => van.pull())}>
          {t('none.refresh')}
        </Big>
      }
    >
      <div className="p-4">
        {/* A withdrawn phone never gets a load. The banner says what to do. */}
        {sync.phase !== 'BLOCKED' && (
          <EmptyState title={t('none.title')}>{t('none.text')}</EmptyState>
        )}
      </div>
    </Screen>
  );
}

/** The driver and the storekeeper count together, before the van leaves. */
export function LoadScreen() {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const { run, busy } = useAct();
  const { print } = usePrint();
  const { tour } = day.sections;
  const [found, setFound] = useState<Record<number, number>>({});
  const [cash, setCash] = useState(() => (tour ? formatAmount(tour.cashbox.openingBalance) : ''));
  const [odometer, setOdometer] = useState('');
  if (!tour) return null;

  const lines = tour.load.map((line, index) => {
    const sent = D(line.packagingQuantity);
    const counted = D((found[index] ?? sent.floor()).toString());
    const full = found[index] === undefined || counted.gte(sent);
    const quantity = full
      ? D(line.quantity)
      : counted.times(line.quantity).div(line.packagingQuantity);
    return { line, index, sent, counted, quantity, missing: D(line.quantity).minus(quantity) };
  });
  const isShort = lines.some((l) => l.missing.gt(0));
  const typedCash = parseDecimalInput(cash);
  const go = () =>
    run(
      () => {
        const totals = new Map<
          string,
          { productId: string; lotId: string | null; parts: typeof lines }
        >();
        for (const l of lines) {
          const key = `${l.line.productId}|${l.line.lotId ?? ''}`;
          const entry = totals.get(key);
          if (entry) entry.parts.push(l);
          else totals.set(key, { productId: l.line.productId, lotId: l.line.lotId, parts: [l] });
        }
        return startTour(van.engine, {
          checks: [...totals.values()].map((e) => ({
            productId: e.productId,
            lotId: e.lotId,
            quantity: toAmount(sum(e.parts.map((p) => p.quantity))),
          })),
          openingCash: typedCash ?? '-1',
          odometer: odometer === '' ? null : Number(odometer),
        });
      },
      () => void print([tour.loadingSlip.transferId]),
    );

  return (
    <Screen
      title={t('load.title')}
      below={t('load.slip', {
        number: tour.loadingSlip.number,
        date: formatDate(tour.loadingSlip.date),
      })}
      end={<MenuButton />}
      banner={<LinkBanner />}
      footer={
        <Big
          tone={isShort ? 'danger' : 'primary'}
          busy={busy}
          disabled={typedCash === null}
          onClick={() => void go()}
        >
          {t(isShort ? 'load.startShort' : 'load.start')}
        </Big>
      }
    >
      <p className="border-b border-rule px-4 py-3 text-ink2">{t('load.hint')}</p>
      {lines.map(({ line, index, sent, counted, missing }) => {
        const product = day.products.get(line.productId);
        if (!product) return null;
        const packaging = product.packagings.find((p) => p.id === line.packagingId);
        return (
          <div
            key={index}
            className={`flex items-center gap-3 border-b border-rule2 px-4 py-3 ${missing.gt(0) ? 'bg-stamp-wash' : ''}`}
          >
            <span className="min-w-0 flex-1">
              <b className="block font-semibold">{name(product.nameFr, product.nameAr)}</b>
              <small className="block text-[13px] text-ink2">
                {packaging && name(packaging.labelFr, packaging.labelAr)}
              </small>
              {line.lotNumber && (
                <small className="block text-[13px] text-ink2">
                  {t('load.lot', { lot: line.lotNumber })}
                  {line.expiryDate &&
                    `, ${t('load.expires', { date: formatDate(line.expiryDate) })}`}
                </small>
              )}
              {missing.gt(0) && (
                <small className="block text-[13px] font-semibold text-stamp">
                  {t('load.short', { quantity: inPackages(product, missing, name) })}
                </small>
              )}
            </span>
            <Stepper
              label={`${t('load.packages')}, ${name(product.nameFr, product.nameAr)}`}
              value={Number(counted.toFixed(0))}
              max={Number(sent.floor().toFixed(0))}
              {...(missing.gt(0) ? { tone: 'bad' as const } : {})}
              onChange={(value) => {
                setFound((f) => ({ ...f, [index]: value }));
              }}
            />
          </div>
        );
      })}
      <Heading>{t('close.cash')}</Heading>
      <div className="grid gap-5 px-4 pt-1 pb-6">
        <MoneyInput
          label={t('load.cash')}
          value={cash}
          onChange={setCash}
          hint={t('load.cashPlanned', { amount: formatAmount(tour.cashbox.openingBalance) })}
        />
        <TextField
          label={t('load.odometer')}
          optional
          code
          inputMode="numeric"
          value={odometer}
          end={<Figure className="text-ink2">km</Figure>}
          onChange={(event) => {
            setOdometer(event.target.value.replace(/\D/g, '').slice(0, 7));
          }}
        />
      </div>
    </Screen>
  );
}
