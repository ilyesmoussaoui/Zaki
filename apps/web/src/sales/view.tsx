import {
  Amount,
  Box,
  Button,
  EntryGrid,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Line,
  NetPanel,
  Notice,
  useLocale,
  useShortcuts,
  Workspace,
  type Shortcut,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount, formatMonth } from '@zaki/i18n';
import { useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { useCustomFacts } from '../custom-fields/form.js';
import { isPositive, isZero, subtract } from '../decimal.js';
import { printsWithValidation } from '../desk/print-choice.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { useNames } from '../shared/names.js';
import { SheetHead } from '../shared/sheet.js';
import { dueOf, PrepaidLines, PrepaidNote, TotalsLines } from './aside.js';
import { CreditNoteDialog } from './credit-note.js';
import { hrefOf, NEXT, type SalesDocument } from './documents.js';
import { lineFrom } from './draft.js';
import { ChainStrip, ClientBlock, HeadFacts } from './head.js';
import { useLineColumns, type LineRow } from './lines.js';
import { PrintAction } from '../shared/printing.js';
import { useT } from './messages.js';
import { printableOf, usePrintValidated } from './printing.js';
import { DocumentStatus } from './status.js';
import {
  Blockers,
  DiscardDialog,
  RefusalApproval,
  PortalNotice,
  RefusalNotice,
  useValidation,
  type Receipt,
} from './validation.js';

/**
 * A paper that nobody types in: a validated one, which can only lead to another one, or an avoir
 * or a monthly invoice made from other papers and still to be validated.
 */
export function DocumentView({
  document,
  receipt,
  onLeave,
}: {
  document: SalesDocument;
  /** The money taken a moment ago, while the client is still at the counter. */
  receipt: Receipt | null;
  onLeave: () => void;
}) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const container = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<'credit' | 'close' | 'discard' | null>(null);
  const custom = useCustomFacts('SALES_DOCUMENT', document);
  const warehouses = useApi(api.warehouses.list, {});
  const record = useApi(
    api.clients.get,
    { params: { id: document.clientId } },
    { enabled: can(api.clients.get) },
  );
  const depots = useMemo(
    () => new Map(warehouses.data?.items.map((item) => [item.id, item.code])),
    [warehouses.data],
  );
  const rows = useMemo<LineRow[]>(
    () =>
      document.lines.map((line) => ({ ...lineFrom(line, line.id), figures: line, fresh: true })),
    [document],
  );
  const columns = useLineColumns({
    warehouses: depots,
    movesStock: document.type !== 'DEVIS' && document.type !== 'BC',
    showsRemaining:
      document.type === 'BC' && document.status === 'VALIDATED' && document.chain.length > 1,
  });
  const convert = useAction(api.salesDocuments.convert, {
    refresh: [api.salesDocuments.list, api.salesDocuments.get],
    onDone: (next) => {
      navigate(hrefOf(next));
    },
  });

  const printValidated = usePrintValidated();
  const validation = useValidation(({ document: done }) => {
    printValidated(done);
  });
  const [validating, setValidating] = useState(false);
  const isDraft = document.status === 'DRAFT';
  const isRecap = document.invoiceKind === 'RECAPITULATIVE';
  const { locale } = useLocale();
  const remains =
    !isDraft && document.fulfilmentStatus !== 'COMPLETE' && document.fulfilmentStatus !== 'CLOSED';
  const nexts = can(api.salesDocuments.convert) && remains ? NEXT[document.type] : [];
  const [usual, ...others] = nexts;
  const closable = document.type === 'BC' && remains && can(api.salesDocuments.close);
  const creditable =
    !isDraft &&
    document.type === 'FACTURE' &&
    document.cancellationStatus !== 'CANCELLED' &&
    can(api.salesDocuments.creditNote);
  const left = leftOf(document);
  const owes = !isDraft && document.type === 'FACTURE' && isPositive(left);

  const keys: Shortcut[] = [
    ...(creditable
      ? [
          {
            combo: 'F7',
            label: t('credit.make'),
            run: () => {
              setOpen('credit');
            },
          },
        ]
      : []),
    ...(owes && can(api.payments.receive)
      ? [
          {
            combo: 'F10',
            label: t('payment.take'),
            run: () => {
              navigate(
                `/treasury/payments/new?client=${document.clientId}&document=${document.id}`,
              );
            },
          },
        ]
      : []),
    { combo: 'Escape', label: t('action.close'), run: onLeave },
  ];
  useShortcuts(keys);
  const depot = warehouses.data?.items.find(({ id }) => id === document.warehouseId);

  return (
    <>
      <Workspace
        aside={
          <>
            <Box title={t('total.title')}>
              <TotalsLines document={document} />
              {!isZero(document.totals.stampDuty) && (
                <Line label={t('payment.stamp')}>
                  <Amount value={document.totals.stampDuty} />
                </Line>
              )}
              {document.marginTotal != null && document.type !== 'AVOIR' && (
                <Line label={t('total.margin')}>
                  <Amount value={document.marginTotal} />
                </Line>
              )}
            </Box>
            {isDraft && document.prepayments.length > 0 && (
              <Box title={t('settlement.title')}>
                <PrepaidLines document={document} />
                <Line label={t('settlement.left')} strong ruled>
                  <Amount value={dueOf(document)} />
                </Line>
              </Box>
            )}
            {!isDraft && document.type === 'FACTURE' && (
              <Box title={t('settlement.title')} action={<DocumentStatus document={document} />}>
                <Line
                  label={t(
                    isZero(document.creditedAmount)
                      ? 'settlement.paid'
                      : 'settlement.paidWithCredits',
                  )}
                >
                  <Amount value={document.settledAmount} />
                </Line>
                {document.prepayments.length > 0 && <PrepaidNote document={document} />}
                <Line label={t('settlement.left')} strong ruled>
                  <Amount value={isPositive(left) ? left : '0'} />
                </Line>
              </Box>
            )}
            {(others.length > 0 || creditable || closable) && (
              <Box title={t('next.title')}>
                <div className="grid justify-items-start gap-1">
                  {others.map((to) => (
                    <Button
                      key={to}
                      variant="quiet"
                      onClick={() => {
                        convert.mutate({ params: { id: document.id }, body: { to } });
                      }}
                    >
                      {t(`next.${to}`)}
                    </Button>
                  ))}
                  {creditable && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen('credit');
                      }}
                    >
                      {t('credit.make')}
                    </Button>
                  )}
                  {closable && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen('close');
                      }}
                    >
                      {t('close.title')}
                    </Button>
                  )}
                </div>
              </Box>
            )}
            <NetPanel
              label={t(document.type === 'AVOIR' ? 'net.credit' : 'net.title')}
              below={t(isZero(document.totals.stampDuty) ? 'net.currency' : 'net.withStamp')}
            >
              {formatAmount(document.totals.netPayable)}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t(isRecap ? 'recap.title' : `doc.${document.type}`)}
          state={
            <>
              <Figure className="text-[17px] font-semibold text-ink">
                {document.number ?? document.draftRef}
              </Figure>
              {isRecap && document.periodStart && (
                <p className="mt-0.5">
                  {t('recap.of', { month: formatMonth(document.periodStart.slice(0, 7), locale) })}
                </p>
              )}
              {isDraft && <p className="mt-0.5">{t('view.fixedDraft')}</p>}
              {document.validatedAt && (
                <p className="mt-0.5">
                  {t('view.validated')} <InstantText value={document.validatedAt} />
                  {document.validatedBy && (
                    <>
                      , <bdi>{document.validatedBy}</bdi>
                    </>
                  )}
                </p>
              )}
              {document.cancellationStatus === 'CANCELLED' && (
                <p className="mt-1 w-fit border-2 border-stamp px-2 py-0.5 font-semibold text-stamp">
                  {t('view.cancelled')}
                </p>
              )}
            </>
          }
          party={
            <ClientBlock
              client={record.data}
              fallback={{ name: document.clientName, nameAr: document.clientNameAr }}
            />
          }
          facts={
            <HeadFacts
              type={document.type}
              values={{
                issueDate: document.issueDate,
                dueDate: document.dueDate,
                validUntil: document.validUntil,
                seller: document.createdBy,
                warehouse: depot && depots.size > 1 ? name(depot.name, depot.nameAr) : null,
              }}
            />
          }
          chain={document.chain.length > 1 && <ChainStrip chain={document.chain} />}
        />
        {receipt && (
          <Notice tone="ok" title={t('receipt.done', { number: receipt.number })}>
            {t('receipt.due')} <Amount value={receipt.cashDue} unit />
            {isPositive(receipt.change) && (
              <>
                . {t('payment.change')} <Amount value={receipt.change} unit />
              </>
            )}
          </Notice>
        )}
        <PortalNotice document={document} />
        <RefusalNotice validation={validation} clientId={document.clientId} />
        {isDraft && !validation.refusal && (
          <Blockers blockers={document.blockers} clientId={document.clientId} />
        )}
        {convert.error && <ErrorNotice error={convert.error} />}
        <EntryGrid
          label={t('lines.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          rowTone={(row) => (row.isFreeGoods ? 'ok' : undefined)}
          container={container}
          minWidth={900}
        />
        <div className="mt-auto space-y-1.5 px-5 py-3 text-[13px] text-ink2">
          {custom.map((fact) => (
            <p key={fact.label} className="text-ink">
              <span className="text-ink2">{fact.label}</span> {fact.value}
            </p>
          ))}
          {document.notes && <p className="text-ink">{document.notes}</p>}
          {document.amountInWords && (
            <p className="text-ink">{name(document.amountInWords.fr, document.amountInWords.ar)}</p>
          )}
          {isDraft && can(api.salesDocuments.discard) && (
            <Button
              variant="quiet"
              className="text-[13px]"
              onClick={() => {
                setOpen('discard');
              }}
            >
              {t(document.channel === 'PORTAL' ? 'portalOrder.refuse' : 'draft.discard')}
            </Button>
          )}
          {document.integrity && (
            <p>
              {t('view.proof', { number: document.integrity.sequenceNo })}{' '}
              <Figure>{document.integrity.recordHash.slice(0, 16)}</Figure>{' '}
              <GoLink href="/fiscal/integrity">{t('view.check')}</GoLink>
            </p>
          )}
        </div>
      </Workspace>
      <PrintAction {...printableOf(document)} withValidation />
      {usual && (
        <PrimaryAction
          busy={convert.isPending}
          onRun={() => {
            convert.mutate({ params: { id: document.id }, body: { to: usual } });
          }}
        >
          {t(`next.${usual}`)}
        </PrimaryAction>
      )}
      {isDraft && can(api.salesDocuments.validate) && (
        <PrimaryAction
          busy={validating}
          onRun={() => {
            setValidating(true);
            void validation
              .run(document.id, {
                version: document.version,
                expectedTotalTtc: document.totals.ttc,
              })
              .finally(() => {
                setValidating(false);
              });
          }}
        >
          {t(printsWithValidation() ? 'validate.print' : 'validate.run')}
        </PrimaryAction>
      )}
      <RefusalApproval validation={validation} />
      {open === 'discard' && (
        <DiscardDialog
          current={() => Promise.resolve(document)}
          isFromPortal={document.channel === 'PORTAL'}
          onDone={onLeave}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'credit' && (
        <CreditNoteDialog
          document={document}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'close' && (
        <CloseOrderDialog
          document={document}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function CloseOrderDialog({ document, onClose }: { document: SalesDocument; onClose: () => void }) {
  const t = useT();
  const close = useAction(api.salesDocuments.close, {
    refresh: [api.salesDocuments.list, api.salesDocuments.get, api.products.search],
    onDone: onClose,
  });
  return (
    <ReasonDialog
      title={t('close.title')}
      confirm={t('close.title')}
      error={close.error}
      busy={close.isPending}
      onConfirm={(reason) => {
        close.mutate({ params: { id: document.id }, body: { reason } });
      }}
      onClose={onClose}
    >
      <p>{t('close.text')}</p>
    </ReasonDialog>
  );
}

export type Summary = Api.SalesDocumentSummary;
/** What was settled already counts the avoirs set against the invoice. */
export const leftOf = (document: Summary): string =>
  subtract(document.owedAmount, document.settledAmount);
