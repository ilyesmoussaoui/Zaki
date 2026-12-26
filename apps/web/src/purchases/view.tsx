import {
  Amount,
  Box,
  Button,
  EntryGrid,
  ErrorNotice,
  Figure,
  InstantText,
  DateText,
  Line,
  NetPanel,
  useShortcuts,
  Workspace,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useRef } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isPositive, subtract } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { Fact, SheetHead } from '../shared/sheet.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { hrefOf, NEXT, type Purchase } from './documents.js';
import { lineFrom } from './draft.js';
import { usePurchaseColumns, type PurchaseRow } from './lines.js';
import { PrintAction } from '../shared/printing.js';
import { useT } from './messages.js';
import { LinkStrip, PurchaseStatus, PurchaseTotals, SupplierBlock, useNetLabel } from './parts.js';

/** A validated purchase. Nothing on it changes; it can only lead to the next paper. */
export function PurchaseView({ document, onLeave }: { document: Purchase; onLeave: () => void }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const container = useRef<HTMLDivElement>(null);
  const warehouses = useApi(api.warehouses.list, {});
  const supplier = useApi(api.suppliers.get, { params: { id: document.supplierId } });
  const columns = usePurchaseColumns(document.type);
  const rows = document.lines.map((line): PurchaseRow => ({
    ...lineFrom(line, line.id),
    figures: line,
    warnings: [],
    fresh: true,
  }));
  const convert = useAction(api.purchaseDocuments.convert, {
    refresh: [api.purchaseDocuments.list, api.purchaseDocuments.get],
    onDone: (next) => {
      navigate(hrefOf(next));
    },
  });
  const invoice = document.type === 'FACTURE_FOURNISSEUR';
  const netLabel = useNetLabel();
  const live = document.status === 'VALIDATED';
  const mayConvert = live && can(api.purchaseDocuments.convert);
  const remains = document.fulfilmentStatus === 'OPEN' || document.fulfilmentStatus === 'PARTIAL';
  const [usual, ...others] = mayConvert && remains ? NEXT[document.type] : [];
  const creditable = mayConvert && invoice && document.cancellationStatus !== 'CANCELLED';
  const left = subtract(document.netPayable, document.settledAmount);
  const payable = live && invoice && isPositive(left) && can(api.payments.paySupplier);
  const pay = () => {
    navigate(`/treasury/payments/new?supplier=${document.supplierId}&document=${document.id}`);
  };
  useShortcuts([
    ...(payable ? [{ combo: 'F10', label: t('settlement.pay'), run: pay }] : []),
    { combo: 'Escape', label: t('action.close'), run: onLeave },
  ]);
  const depot = warehouses.data?.items.find(({ id }) => id === document.warehouseId);
  return (
    <>
      <Workspace
        aside={
          <>
            <Box title={t('total.title')}>
              <PurchaseTotals document={document} />
            </Box>
            {invoice && (
              <Box title={t('settlement.title')} action={<PurchaseStatus document={document} />}>
                <Line label={t('settlement.paid')}>
                  <Amount value={document.settledAmount} />
                </Line>
                <Line label={t('settlement.left')} strong ruled>
                  <Amount value={left} />
                </Line>
              </Box>
            )}
            {(others.length > 0 || creditable) && (
              <Box title={t('next.title')}>
                <div className="grid justify-items-start gap-1">
                  {[...others, ...(creditable ? (['AVOIR_FOURNISSEUR'] as const) : [])].map(
                    (to) => (
                      <Button
                        key={to}
                        variant="quiet"
                        onClick={() => {
                          convert.mutate({ body: { sourceIds: [document.id], to } });
                        }}
                      >
                        {t(`next.${to}`)}
                      </Button>
                    ),
                  )}
                </div>
              </Box>
            )}
            <NetPanel label={netLabel(document)} below={t('dza')}>
              {formatAmount(document.netPayable)}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t(`paper.${document.type}`)}
          state={
            <>
              <Figure className="text-[17px] font-semibold text-ink">{document.number}</Figure>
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
              {!invoice && (
                <p className="mt-1.5">
                  <PurchaseStatus document={document} />
                </p>
              )}
            </>
          }
          party={<SupplierBlock supplier={supplier.data} fallback={document.supplierName} />}
          facts={
            <div className="grid w-full max-w-[330px] content-start">
              {document.supplierNumber && (
                <Fact label={t('head.supplierNumber')}>
                  <Figure>{document.supplierNumber}</Figure>
                </Fact>
              )}
              {document.supplierDate && (
                <Fact label={t('head.supplierDate')}>
                  <DateText value={document.supplierDate} />
                </Fact>
              )}
              {document.expectedOn && (
                <Fact label={t('head.expectedOn')}>
                  <DateText value={document.expectedOn} />
                </Fact>
              )}
              {document.dueDate && invoice && (
                <Fact label={t('head.due')}>
                  <DateText value={document.dueDate} />
                </Fact>
              )}
              {depot && (warehouses.data?.items.length ?? 0) > 1 && (
                <Fact label={t('column.warehouse')}>{name(depot.name, depot.nameAr)}</Fact>
              )}
            </div>
          }
          chain={<LinkStrip document={document} />}
        />
        {convert.error && <ErrorNotice error={convert.error} />}
        <EntryGrid
          label={t('lines.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          container={container}
          minWidth={document.lines.some(({ lotNumber }) => lotNumber) ? 1000 : 860}
        />
        {document.notes && (
          <p className="mt-auto px-5 py-3">
            <bdi>{document.notes}</bdi>
          </p>
        )}
      </Workspace>
      {(document.type === 'BON_COMMANDE' || document.type === 'BON_RECEPTION') && (
        <PrintAction
          endpoint={api.prints.purchaseDocument}
          id={document.id}
          papers={['A4', 'A5']}
        />
      )}
      {usual ? (
        <PrimaryAction
          busy={convert.isPending}
          onRun={() => {
            convert.mutate({ body: { sourceIds: [document.id], to: usual } });
          }}
        >
          {t(`next.${usual}`)}
        </PrimaryAction>
      ) : (
        payable && (
          <PrimaryAction combo="F10" onRun={pay}>
            {t('settlement.pay')}
          </PrimaryAction>
        )
      )}
    </>
  );
}
