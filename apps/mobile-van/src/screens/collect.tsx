import { D } from '@zaki/fiscal-engine';
import { formatAmount, formatDate } from '@zaki/i18n';
import { Figure } from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { rulesetToday, useVan } from '../day.js';
import { collect } from '../engine/index.js';
import { useT } from '../messages.js';
import { LinkBanner } from '../ui/banner.js';
import { useAct, useName, usePrint } from '../ui/helpers.js';
import { Big, Heading, Row, Screen } from '../ui/kit.js';
import { useVisitView } from './client.js';
import { PaySheet } from './pay.js';

/** Recouvrement. The oldest invoice is settled first. */
export function CollectScreen({ id }: { id: string }) {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const { print } = usePrint();
  const [open, setOpen] = useState(false);
  const view = useVisitView(id);
  const ruleset = rulesetToday(van, day);
  if (!view) return null;
  const { client, account } = view;
  const items = client.openItems
    .map((i) => ({ ...i, left: account.remaining[i.entryId] ?? i.remaining }))
    .filter((i) => D(i.left).gt(0))
    .sort((a, b) => a.date.localeCompare(b.date));
  const other = items.reduce((rest, i) => rest.minus(i.left), D(account.owed));
  return (
    <Screen
      title={t('collect.title')}
      below={name(client.legalName, client.legalNameAr)}
      back={`/client/${id}`}
      banner={<LinkBanner />}
      footer={
        <Big
          disabled={!ruleset || D(account.owed).lte(0)}
          onClick={() => {
            setOpen(true);
          }}
        >
          {t('sale.pay')}
        </Big>
      }
    >
      <div className="grid justify-items-center gap-1 border-b border-rule px-4 py-8 text-center">
        <p className="font-semibold text-ink2">{t('collect.owed')}</p>
        <Figure className="text-net leading-none font-semibold">
          {formatAmount(account.owed)}
        </Figure>
      </div>
      <Heading>{t('visit.openItems')}</Heading>
      {items.map((i) => (
        <Row
          key={i.entryId}
          title={<Figure>{i.reference}</Figure>}
          below={t('visit.due', { date: formatDate(i.dueDate ?? i.date) })}
          end={<Figure className="text-[16px]">{formatAmount(i.left)}</Figure>}
        />
      ))}
      {other.gt(0) && (
        <Row
          title={t('collect.advance')}
          end={<Figure className="text-[16px]">{formatAmount(other.toFixed(2))}</Figure>}
        />
      )}
      {open && ruleset && (
        <PaySheet
          due={account.owed}
          ruleset={ruleset}
          checks={Boolean(day.sections.tour?.checkPortfolio)}
          isDebt
          busy={busy}
          onClose={() => {
            setOpen(false);
          }}
          onPay={(payment) =>
            void run(
              () => collect(van.engine, { visitId: id, payment }),
              (result) => {
                void print([result.receiptId]);
                go(`/client/${id}/fait/${result.receiptId}?rendre=${result.change}`, {
                  replace: true,
                });
              },
            )
          }
        />
      )}
    </Screen>
  );
}
