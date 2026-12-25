import type { PrintSnapshotInput } from '@zaki/print';
import { D } from '@zaki/fiscal-engine';
import { formatAmount } from '@zaki/i18n';
import { Chip, EmptyState, Figure, useLocale } from '@zaki/ui';
import { useEffect, useRef, useState } from 'react';
import { useVan } from '../day.js';
import { useT } from '../messages.js';
import { ticketHtml } from '../print/print.js';
import { timeOf, useName, usePrint } from '../ui/helpers.js';
import { Big, Row, Screen } from '../ui/kit.js';

export function JournalScreen() {
  const { day } = useVan();
  const t = useT();
  const name = useName();
  return (
    <Screen title={t('journal.title')} below={day.sections.tour?.number} back="/">
      {day.journal.length === 0 && (
        <div className="p-4">
          <EmptyState title={t('journal.empty')} />
        </div>
      )}
      {day.journal.map((j) => {
        const client = j.clientId ? day.clients.get(j.clientId) : undefined;
        const sent = BigInt(j.nodeSeq) <= BigInt(day.state?.acknowledged ?? '0');
        return (
          <Row
            key={j.id}
            href={`/documents/${j.id}`}
            title={client ? name(client.legalName, client.legalNameAr) : t(`journal.${j.kind}`)}
            below={
              <>
                {client && `${t(`journal.${j.kind}`)} · `}
                {j.number && (
                  <>
                    <Figure>{j.number}</Figure> ·{' '}
                  </>
                )}
                <Figure>{timeOf(j.at)}</Figure>
              </>
            }
            end={
              <span className="grid justify-items-end gap-1">
                {D(j.amount).gt(0) && (
                  <Figure className="text-[16px]">{formatAmount(j.amount)}</Figure>
                )}
                <span
                  className={sent ? 'text-ok' : 'text-ink3'}
                  title={t(sent ? 'journal.sent' : 'journal.waiting')}
                >
                  <span className="sr-only">{t(sent ? 'journal.sent' : 'journal.waiting')}</span>
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden>
                    {sent ? (
                      <path d="m4 12.5 5 5L20 6.5" stroke="currentColor" strokeWidth="2.6" />
                    ) : (
                      <path
                        d="M12 3a9 9 0 1 0 .01 0M12 7.5V12l3 2"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                    )}
                  </svg>
                </span>
              </span>
            }
          />
        );
      })}
    </Screen>
  );
}

export function DocumentScreen({ id }: { id: string }) {
  const { day } = useVan();
  const t = useT();
  const { print, printing } = usePrint();
  const row = day.journal.find((j) => j.id === id);
  if (!row) return null;
  const sent = BigInt(row.nodeSeq) <= BigInt(day.state?.acknowledged ?? '0');
  return (
    <Screen
      title={t(`journal.${row.kind}`)}
      below={row.number ?? timeOf(row.at)}
      back="/documents"
      footer={
        row.print !== null && (
          <Big busy={printing} onClick={() => void print([row.id])}>
            {t(row.printed > 0 ? 'journal.printCopy' : 'journal.print')}
          </Big>
        )
      }
    >
      <div className="flex justify-between gap-3 border-b border-rule px-4 py-3">
        <Chip tone={sent ? 'ok' : 'mute'}>{t(sent ? 'journal.sent' : 'journal.waiting')}</Chip>
        <Figure className="text-ink2">{timeOf(row.at)}</Figure>
      </div>
      {row.print === null ? (
        <p className="p-4">
          <Figure className="text-van-total font-semibold">{formatAmount(row.amount)}</Figure>{' '}
          {t('dza')}
        </p>
      ) : (
        <Ticket snapshot={row.print as PrintSnapshotInput} duplicate={row.printed > 0} />
      )}
    </Screen>
  );
}

/** The ticket exactly as it will come out, laid on the desk. */
function Ticket({ snapshot, duplicate }: { snapshot: PrintSnapshotInput; duplicate: boolean }) {
  const { locale } = useLocale();
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string>();
  const [height, setHeight] = useState(400);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    let active = true;
    void ticketHtml(snapshot, duplicate ? 'DUPLICATA' : 'ORIGINAL', {
      locale: locale === 'ar' ? 'ar' : 'fr',
      paper: 'THERMAL_80',
    }).then((made) => {
      if (active) setHtml(made);
    });
    return () => {
      active = false;
    };
  }, [snapshot, duplicate, locale]);
  useEffect(() => {
    const width = box.current?.clientWidth;
    if (width) setScale(Math.min(1, width / 576));
  }, []);
  return (
    <div className="flex-1 bg-desk p-5">
      <div className="bg-sheet p-3 shadow-list">
        <div ref={box} dir="ltr" className="overflow-hidden" style={{ blockSize: height * scale }}>
          {html && (
            <iframe
              ref={frame}
              title={t('journal.title')}
              sandbox="allow-same-origin"
              srcDoc={html}
              className="origin-top-left border-0"
              style={{
                inlineSize: 576,
                blockSize: height,
                transform: `scale(${scale.toString()})`,
              }}
              onLoad={() => {
                const body = frame.current?.contentDocument?.body;
                if (body) setHeight(Math.ceil(body.getBoundingClientRect().height) + 8);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
