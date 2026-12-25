import type { TourClient } from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import { algiersDate, formatAmount, formatDate } from '@zaki/i18n';
import { Figure, Notice, TextField } from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useVan } from '../day.js';
import { creditLeft, leave, type ClientStateRow, type VisitRow } from '../engine/index.js';
import { useT } from '../messages.js';
import { LinkBanner } from '../ui/banner.js';
import { timeOf, useAct, useName } from '../ui/helpers.js';
import { Big, Heading, Row, Screen, Sheet, signed } from '../ui/kit.js';

export interface VisitView {
  readonly visit: VisitRow;
  readonly client: TourClient;
  readonly account: ClientStateRow;
}
export function useVisitView(visitId: string): VisitView | null {
  const { day } = useVan();
  const visit = day.visits.find((v) => v.id === visitId);
  const client = visit && day.clients.get(visit.clientId);
  const account = visit && day.accounts.get(visit.clientId);
  return visit && client && account ? { visit, client, account } : null;
}

export function ClientScreen({ id }: { id: string }) {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const [asking, setAsking] = useState(false);
  const view = useVisitView(id);
  if (!view) return null;
  const { visit, client, account } = view;
  const open = day.state?.phase === 'OPEN';
  const owes = D(account.owed).gt(0);
  const limit = creditLeft(client, account);
  const today = algiersDate(new Date(van.engine.now()));
  const acted = visit.outcome === 'SALE' || visit.outcome === 'COLLECTION_ONLY';
  const documents = day.journal.filter((j) => j.clientId === client.id);
  const items = client.openItems.filter((i) => D(account.remaining[i.entryId] ?? '0').gt(0));

  const end = () => {
    if (acted) {
      void run(
        () => leave(van.engine, { visitId: visit.id }),
        () => {
          go('/');
        },
      );
    } else {
      setAsking(true);
    }
  };
  return (
    <Screen
      title={name(client.legalName, client.legalNameAr)}
      below={
        visit.arrivedAt ? (
          t('visit.started', { time: timeOf(visit.arrivedAt) })
        ) : (
          <bdi>{client.address}</bdi>
        )
      }
      back="/"
      banner={<LinkBanner end={visit.gps ? t('link.gps') : undefined} />}
      footer={
        open && (
          <>
            <Big tone="outline" narrow className="basis-[136px]!" busy={busy} onClick={end}>
              {t(acted ? 'visit.end' : 'visit.noSale')}
            </Big>
            <Big
              disabled={client.isBlocked && !owes}
              onClick={() => {
                go(client.isBlocked ? `/client/${id}/dette` : `/client/${id}/vente`);
              }}
            >
              {t(client.isBlocked ? 'visit.collect' : 'visit.sell')}
            </Big>
          </>
        )
      }
    >
      {client.isBlocked && <Notice tone="bad">{t('visit.blocked')}</Notice>}
      {client.flaggedForBouncedCheck && <Notice tone="warn">{t('visit.bounced')}</Notice>}
      {client.note && (
        <Notice tone="info">
          <bdi>{client.note}</bdi>
        </Notice>
      )}
      <div className="flex items-start justify-between gap-4 border-b border-rule px-4 py-3">
        <span>
          <small className="block text-[13px] text-ink2">{t('visit.owed')}</small>
          {owes ? (
            <Figure className="text-van-title font-semibold">{formatAmount(account.owed)}</Figure>
          ) : (
            <span className="text-van-lg font-semibold">{t('visit.owedNone')}</span>
          )}
        </span>
        {limit && (
          <span className="text-end">
            <small className="block text-[13px] text-ink2">{t('visit.limit')}</small>
            <Figure className={`text-van-count font-semibold ${limit.lte(0) ? 'text-stamp' : ''}`}>
              {signed(limit.toFixed(2))}
            </Figure>
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 border-b border-rule px-4 py-3">
        {client.phone && (
          <a
            href={`tel:${client.phone.replace(/\s/g, '')}`}
            className="grid min-h-(--touch) place-items-center rounded-paper border-[1.5px] border-ink font-semibold active:bg-well"
          >
            {t('visit.call')}
          </a>
        )}
        <a
          href={`geo:0,0?q=${encodeURIComponent(`${client.legalName}, ${client.address ?? ''}`)}`}
          className="grid min-h-(--touch) place-items-center rounded-paper border-[1.5px] border-ink font-semibold active:bg-well"
        >
          {t('visit.map')}
        </a>
      </div>
      {open && owes && !client.isBlocked && (
        <Row title={t('visit.collect')} href={`/client/${id}/dette`} end={<Chevron />} />
      )}
      {open && !client.isBlocked && (
        <Row title={t('visit.return')} href={`/client/${id}/reprise`} end={<Chevron />} />
      )}
      {documents.length > 0 && (
        <>
          <Heading>{t('visit.today')}</Heading>
          {documents.map((d) => (
            <Row
              key={d.id}
              title={t(`journal.${d.kind}`)}
              below={d.number && <Figure>{d.number}</Figure>}
              href={`/documents/${d.id}`}
              end={D(d.amount).gt(0) && <Figure>{formatAmount(d.amount)}</Figure>}
            />
          ))}
        </>
      )}
      {items.length > 0 && (
        <>
          <Heading>{t('visit.openItems')}</Heading>
          {items.map((item) => {
            const late =
              item.dueDate !== null && item.dueDate < today
                ? Math.round((Date.parse(today) - Date.parse(item.dueDate)) / 86_400_000)
                : 0;
            return (
              <Row
                key={item.entryId}
                title={<Figure>{item.reference}</Figure>}
                below={
                  late > 0 ? (
                    <span className="text-stamp">{t('visit.late', { count: late })}</span>
                  ) : (
                    t('visit.due', { date: formatDate(item.dueDate ?? item.date) })
                  )
                }
                end={
                  <Figure className="text-[16px]">
                    {formatAmount(account.remaining[item.entryId] ?? item.remaining)}
                  </Figure>
                }
              />
            );
          })}
        </>
      )}
      {asking && (
        <NoSaleSheet
          onClose={() => {
            setAsking(false);
          }}
          onChoose={(outcome, reason) =>
            void run(
              () => leave(van.engine, { visitId: visit.id, outcome, reason }),
              () => {
                go('/');
              },
            )
          }
        />
      )}
    </Screen>
  );
}

export const Chevron = () => (
  <svg viewBox="0 0 24 24" className="size-5 text-ink3 rtl:-scale-x-100" fill="none" aria-hidden>
    <path d="m9.5 5 7 7-7 7" stroke="currentColor" strokeWidth="2.2" />
  </svg>
);

function NoSaleSheet({
  onClose,
  onChoose,
}: {
  onClose: () => void;
  onChoose: (outcome: 'NO_SALE' | 'CLOSED_SHOP', reason: string) => void;
}) {
  const t = useT();
  const [other, setOther] = useState<string | null>(null);
  return (
    <Sheet
      title={t('why.title')}
      onClose={onClose}
      footer={
        other !== null && (
          <Big
            disabled={other.trim().length < 3}
            onClick={() => {
              onChoose('NO_SALE', other);
            }}
          >
            {t('visit.end')}
          </Big>
        )
      }
    >
      {other === null ? (
        <div className="pb-[max(12px,env(safe-area-inset-bottom))]">
          <Row
            title={t('why.closed')}
            onClick={() => {
              onChoose('CLOSED_SHOP', t('why.closed'));
            }}
          />
          {(['why.enough', 'why.absent', 'why.money', 'why.price'] as const).map((key) => (
            <Row
              key={key}
              title={t(key)}
              onClick={() => {
                onChoose('NO_SALE', t(key));
              }}
            />
          ))}
          <Row
            title={t('why.other')}
            onClick={() => {
              setOther('');
            }}
          />
        </div>
      ) : (
        <div className="p-4">
          <TextField
            label={t('field.reason')}
            value={other}
            maxLength={200}
            autoFocus
            onChange={(event) => {
              setOther(event.target.value);
            }}
          />
        </div>
      )}
    </Sheet>
  );
}
