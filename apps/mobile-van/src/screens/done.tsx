import { D } from '@zaki/fiscal-engine';
import { formatAmount } from '@zaki/i18n';
import { Figure, Notice } from '@zaki/ui';
import { useLocation, useSearch } from 'wouter';
import { useVan } from '../day.js';
import { leave } from '../engine/index.js';
import { useT } from '../messages.js';
import { useAct, useName, usePrint } from '../ui/helpers.js';
import { Big, Row, Screen } from '../ui/kit.js';
import { useVisitView } from './client.js';

/** After the sale: the change to give back, large, because the client is waiting for it. */
export function DoneScreen({ id, documentId }: { id: string; documentId: string }) {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const [, go] = useLocation();
  const change = new URLSearchParams(useSearch()).get('rendre') ?? '0';
  const { run, busy } = useAct();
  const { print, printing } = usePrint();
  const view = useVisitView(id);
  const main = day.journal.find((j) => j.id === documentId);
  if (!view || !main) return null;
  const papers = day.journal.filter((j) => j.nodeSeq === main.nodeSeq);
  const paid = papers.some((p) => p.kind === 'RECEIPT');
  const isSale = main.kind === 'BL' || main.kind === 'FACTURE';
  const owed = view.account.owed;
  return (
    <Screen
      title={name(view.client.legalName, view.client.legalNameAr)}
      back={`/client/${id}`}
      footer={
        <>
          <Big
            tone="outline"
            narrow
            busy={printing}
            onClick={() => void print(papers.map((p) => p.id))}
          >
            {t('sale.reprint')}
          </Big>
          <Big
            busy={busy}
            onClick={() =>
              void run(
                () => leave(van.engine, { visitId: id }),
                () => {
                  go('/');
                },
              )
            }
          >
            {t('sale.nextClient')}
          </Big>
        </>
      }
    >
      <Notice tone="ok">
        {t(isSale ? 'sale.done' : main.kind === 'RETURN' ? 'back.done' : 'collect.done')}
      </Notice>
      <div className="grid flex-1 content-center justify-items-center gap-1 px-4 py-10 text-center">
        {paid && D(change).gt(0) ? (
          <>
            <p className="text-van-lg font-semibold">{t('sale.change')}</p>
            <Figure className="text-[56px] leading-none font-semibold">
              {formatAmount(change)}
            </Figure>
            <p className="text-ink2">{t('dza')}</p>
          </>
        ) : paid ? (
          <p className="text-van-title font-semibold">{t('sale.exact')}</p>
        ) : null}
        {D(owed).gt(0) && (
          <p className="mt-5 text-ink2">
            {t('sale.leftToPay')} :{' '}
            <Figure className="font-semibold text-ink">{formatAmount(owed)}</Figure> {t('dza')}
          </p>
        )}
      </div>
      <div className="border-t border-rule">
        {papers.map((p) => (
          <Row
            key={p.id}
            title={t(`journal.${p.kind}`)}
            below={p.number && <Figure>{p.number}</Figure>}
            href={`/documents/${p.id}`}
            end={
              D(p.amount).gt(0) && <Figure className="text-[16px]">{formatAmount(p.amount)}</Figure>
            }
          />
        ))}
      </div>
    </Screen>
  );
}
