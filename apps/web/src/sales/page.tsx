import { cx, ErrorNotice, Figure, Link, LoadingLine, PAPER_CLASS, useShortcuts } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useEffect, useState } from 'react';
import { Redirect, useLocation, useRoute } from 'wouter';
import { useApi } from '../api.js';
import { useSession } from '../session.js';
import { hrefOf, KINDS, type DocumentType } from './documents.js';
import { DraftEditor } from './editor.js';
import { DocumentList } from './list.js';
import { useT } from './messages.js';
import { usePrintValidated } from './printing.js';
import { useOpenDocuments, type OpenDocument } from './open-documents.js';
import type { Receipt } from './validation.js';
import { DocumentView } from './view.js';

/** One kind of paper: its list, and under it each document. */
function SalesScreen({ type }: { type: DocumentType }) {
  const [, params] = useRoute(`${KINDS[type].path}/:id`);
  return params ? <DocumentDesk type={type} id={params.id} /> : <DocumentList type={type} />;
}

export const Quotes = () => <SalesScreen type="DEVIS" />;
export const Orders = () => <SalesScreen type="BC" />;
export const Deliveries = () => <SalesScreen type="BL" />;
export const Invoices = () => <SalesScreen type="FACTURE" />;
export const CreditNotes = () => <SalesScreen type="AVOIR" />;

function DocumentDesk({ type, id }: { type: DocumentType; id: string }) {
  const t = useT();
  const { can, dossier } = useSession();
  const [, navigate] = useLocation();
  const { items, open, close } = useOpenDocuments(dossier?.id);
  const [blank, setBlank] = useState(1);
  // A blank paper gets its address once the client is known. It stays the same paper: the
  // cursor must not leave the line being typed.
  const [born] = useState(() => new Map<string, string>());
  const [receipts, setReceipts] = useState<ReadonlyMap<string, Receipt>>(new Map());

  const isNew = id === 'new';
  const query = useApi(api.salesDocuments.get, { params: { id } }, { enabled: !isNew });
  const document = isNew ? undefined : query.data;
  const seat = isNew ? `new-${blank}` : (born.get(id) ?? id);
  const mayWrite = can(api.salesDocuments.create);

  const known = document && { id: document.id, type: document.type, number: document.number };
  const label = known && `${known.id} ${known.number}`;
  useEffect(() => {
    if (known) open(known);
    // `label` holds all that `known` says.
  }, [label]);

  const leave = () => {
    close(id);
    navigate(KINDS[type].path);
  };
  const newPaper = () => {
    setBlank(blank + 1);
    navigate(`${KINDS[type === 'AVOIR' ? 'FACTURE' : type].path}/new`);
  };
  useShortcuts(mayWrite ? [{ combo: 'F3', label: t('tabs.new'), run: newPaper }] : []);

  // An avoir and a monthly invoice repeat other papers: they are validated or thrown away.
  const fixed = type === 'AVOIR' || document?.invoiceKind === 'RECAPITULATIVE';
  const editable =
    !fixed &&
    (isNew || born.has(id)
      ? document?.status !== 'VALIDATED'
      : document?.status === 'DRAFT' && can(api.salesDocuments.save));
  const printValidated = usePrintValidated();
  if (isNew && type === 'AVOIR') return <Redirect to={KINDS.FACTURE.path} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs items={items} current={id} blank={isNew ? type : null} />
      {query.error && !isNew && !document ? (
        <div className="bg-sheet p-5">
          <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : editable ? (
        <DraftEditor
          key={seat}
          type={type}
          {...(document && !born.has(id) ? { start: document } : {})}
          onCreated={(created) => {
            born.set(created.id, seat);
            navigate(hrefOf(created), { replace: true });
          }}
          onValidated={(done, receipt) => {
            if (receipt) setReceipts(new Map(receipts).set(done.id, receipt));
            printValidated(done, receipt?.mode === 'CASH');
          }}
          onLeave={leave}
        />
      ) : document ? (
        <DocumentView
          key={id}
          document={document}
          receipt={receipts.get(id) ?? null}
          onLeave={leave}
        />
      ) : (
        <div className="flex-1 bg-sheet">
          <LoadingLine active />
        </div>
      )}
    </div>
  );
}

/** The papers on the desk, each a tab in its own colour. */
function Tabs({
  items,
  current,
  blank,
}: {
  items: readonly OpenDocument[];
  current: string;
  blank: DocumentType | null;
}) {
  const t = useT();
  const text = (item: { type: DocumentType; number: string | null }) => (
    <>
      {t(`doc.short.${item.type}`)}{' '}
      {item.number ? <Figure>{item.number.replace(/^\D+-\d+-0*/, '')}</Figure> : t('doc.draft')}
    </>
  );
  const look = (type: DocumentType, active: boolean) =>
    cx(
      'flex items-center gap-1 px-3.5 text-[13.5px] font-medium whitespace-nowrap',
      type === 'FACTURE' ? 'bg-sheet' : PAPER_CLASS[KINDS[type].paper],
      active ? 'h-9 font-semibold' : 'h-[30px] opacity-80 hover:opacity-100',
    );
  return (
    <nav aria-label={t('tabs.label')} className="-mt-2 flex h-9 items-end gap-1 overflow-x-auto">
      {items.map((item) => {
        const active = item.id === current;
        return (
          <Link
            key={item.id}
            href={hrefOf(item)}
            aria-current={active ? 'page' : undefined}
            className={look(item.type, active)}
          >
            {text(item)}
          </Link>
        );
      })}
      {blank && (
        <span aria-current="page" className={look(blank, true)}>
          {text({ type: blank, number: null })}
        </span>
      )}
    </nav>
  );
}
