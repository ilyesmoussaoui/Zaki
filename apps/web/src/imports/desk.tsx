import {
  Amount,
  Box,
  Button,
  buttonClass,
  Chip,
  DataTable,
  DateText,
  EmptyState,
  Figure,
  GoLink,
  Line,
  Link,
  NetPanel,
  Notice,
  Quantity,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { compare, isNegative, isPositive, isZero, negate, quotient, round } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { useNames } from '../shared/names.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { Fact, SheetHead } from '../shared/sheet.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { ExchangeDialog } from './exchange-dialog.js';
import {
  fileHref,
  FILES,
  inWork,
  isBefore,
  STATUS_TONE,
  useKeepFile,
  type ChargePaper,
  type ImportFile,
  type ImportInvoice,
} from './files.js';
import { useT } from './messages.js';
import { Coefficient, CostStairs, Foreign, Journey, RateText } from './parts.js';

type Open =
  | { kind: 'receive' | 'carry' | 'close' | 'cancel' | 'reopen' }
  | { kind: 'undo'; paper: ChargePaper }
  | { kind: 'exchange'; invoice: ImportInvoice };

/** One import, from the foreign invoice to the cost of each product. */
export function ImportDesk({ file }: { file: ImportFile }) {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<Open | null>(null);
  const here = fileHref(file.id);
  const before = isBefore(file);
  const mayEdit = can(api.importFiles.update) && inWork(file);
  const mayInvoice = before && can(api.importFiles.addInvoice);
  const mayCharge = inWork(file) && can(api.importFiles.addCharges);
  const mayReceive = before && file.invoices.length > 0 && can(api.importFiles.receive);
  const mayCarry = file.needsCarrying && can(api.importFiles.carryCost);
  const mayClose =
    (file.status === 'RECEIVED' || file.status === 'COSTED') &&
    !file.needsCarrying &&
    file.estimateCount === 0 &&
    can(api.importFiles.close);
  const addInvoice = () => {
    navigate(`${here}/invoices/new`);
  };
  const addCharges = (kind: ChargePaper['kind']) => {
    navigate(`${here}/charges/new?kind=${kind}`);
  };
  useShortcuts([
    ...(mayInvoice ? [{ combo: 'F2', label: t('invoice.key'), run: addInvoice }] : []),
    ...(mayCharge
      ? [
          {
            combo: 'F6',
            label: t('paper.CUSTOMS.key'),
            run: () => {
              addCharges('CUSTOMS');
            },
          },
          {
            combo: 'F8',
            label: t('paper.SUPPLIER.key'),
            run: () => {
              addCharges('SUPPLIER');
            },
          },
        ]
      : []),
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(FILES);
      },
    },
  ]);
  const close = () => {
    setOpen(null);
  };
  const showing = file.invoices.length > 0;
  return (
    <>
      <Workspace
        aside={
          showing && (
            <>
              <Box title={t('cost.build')}>
                <CostStairs file={file} />
              </Box>
              {file.needsCarrying && (
                <Notice tone="warn" title={t('carry.title')}>
                  <span className="font-normal">
                    {t('carry.hint')} <Amount value={file.toCarry} unit className="font-semibold" />
                  </span>
                </Notice>
              )}
              <Payments
                file={file}
                onSettle={(invoice) => {
                  setOpen({ kind: 'exchange', invoice });
                }}
              />
              {file.costings.length > 0 && (
                <Box title={t('history.title')}>
                  {file.costings.map((row, index) => (
                    <Line
                      key={row.id}
                      label={
                        <>
                          {t(index === 0 ? 'history.first' : 'history.carried')}{' '}
                          <DateText value={row.costedOn} />
                        </>
                      }
                      note={
                        !isZero(row.soldPart) && (
                          <>
                            {t('history.sold')} <Amount value={row.soldPart} />
                          </>
                        )
                      }
                    >
                      <Amount value={row.stockPart} />
                    </Line>
                  ))}
                </Box>
              )}
              <NetPanel
                label={t('cost.net')}
                below={
                  <>
                    {isPositive(file.goodsForeign) && (
                      <span className="block">
                        {t('cost.oneUnit', { currency: file.currencyCode })}{' '}
                        <Figure className="font-semibold text-sheet">
                          {formatAmount(round(quotient(file.landedDzd, file.goodsForeign), 2))}
                        </Figure>{' '}
                        {t('dza')}
                      </span>
                    )}
                    {t('cost.coefficient')} <Coefficient value={file.coefficient} />
                  </>
                }
              >
                {formatAmount(file.landedDzd)}
              </NetPanel>
            </>
          )
        }
      >
        <SheetHead
          title={t('file.title')}
          state={
            <>
              <Figure className="text-[17px] font-semibold text-ink">{file.number}</Figure>
              <p className="mt-1.5">
                <Chip tone={STATUS_TONE[file.status]}>{t(`status.${file.status}`)}</Chip>
              </p>
            </>
          }
          party={
            <div className="min-w-0">
              <p className="text-[13px] text-ink2">{t('file.supplier')}</p>
              <p className="mt-0.5 text-name leading-tight font-semibold">
                <bdi>{file.supplierName}</bdi>
              </p>
              <p className="text-ink2">
                <Figure>{file.incoterm}</Figure> · {t(`incoterm.${file.incoterm}`)}
              </p>
              {mayEdit && (
                <p className="mt-1.5">
                  <GoLink href={`${here}/edit`}>{t('file.edit')}</GoLink>
                </p>
              )}
            </div>
          }
          facts={
            <div className="grid w-full max-w-[330px] content-start">
              <Fact label={t('file.d10')}>
                {file.d10Number ? <Figure>{file.d10Number}</Figure> : <Missing />}
              </Fact>
              <Fact label={t('file.customsRate')}>
                {file.customsRate ? <RateText value={file.customsRate} /> : <Missing />}
              </Fact>
              {file.containerNumbers.length > 0 && (
                <Fact label={t('file.containers')}>
                  <Figure>{file.containerNumbers.join(', ')}</Figure>
                </Fact>
              )}
              {file.billOfLading && (
                <Fact label={t('file.billShort')}>
                  <Figure>{file.billOfLading}</Figure>
                </Fact>
              )}
            </div>
          }
        />
        <Journey file={file} />
        {file.missingMeasures.length > 0 && (
          <Notice tone="warn">
            {t('measure.missing', { count: file.missingMeasures.length })}
          </Notice>
        )}

        <SectionHead
          title={t('goods.title')}
          action={
            mayInvoice && (
              <Button variant="quiet" className="text-[14px]" onClick={addInvoice}>
                {t('invoice.add')}
              </Button>
            )
          }
        />
        {file.invoices.length === 0 ? (
          <EmptyState
            title={t('goods.none')}
            action={
              mayInvoice && (
                <Link href={`${here}/invoices/new`} className={buttonClass()}>
                  {t('invoice.add')}
                </Link>
              )
            }
          >
            {t('goods.noneHint')}
          </EmptyState>
        ) : (
          file.invoices.map((invoice) => (
            <InvoiceGoods
              key={invoice.id}
              invoice={invoice}
              href={mayInvoice ? `${here}/invoices/${invoice.id}` : null}
            />
          ))
        )}

        <SectionHead
          title={t('charges.title')}
          action={
            mayCharge && (
              <span className="flex flex-wrap gap-x-5">
                {(['CUSTOMS', 'SUPPLIER'] as const).map((kind) => (
                  <Button
                    key={kind}
                    variant="quiet"
                    className="text-[14px]"
                    onClick={() => {
                      addCharges(kind);
                    }}
                  >
                    {t(`paper.${kind}.add`)}
                  </Button>
                ))}
              </span>
            )
          }
        />
        {file.chargeDocuments.length === 0 && (
          <p className="px-5 pt-1 pb-5 text-ink2">{t('charges.none')}</p>
        )}
        {file.chargeDocuments.map((paper) => (
          <PaperBlock
            key={paper.id}
            paper={paper}
            href={mayCharge && paper.status === 'ESTIMATE' ? `${here}/charges/${paper.id}` : null}
            {...(inWork(file) && paper.status === 'POSTED' && can(api.importFiles.cancelCharges)
              ? {
                  onUndo: () => {
                    setOpen({ kind: 'undo', paper });
                  },
                }
              : {})}
          />
        ))}
        {file.notes && (
          <p className="px-5 py-3 whitespace-pre-line">
            <bdi>{file.notes}</bdi>
          </p>
        )}
        <div className="mt-auto px-5 py-2 text-[13px]">
          {before && can(api.importFiles.cancel) && (
            <Button
              variant="quiet"
              className="text-[13px]"
              onClick={() => {
                setOpen({ kind: 'cancel' });
              }}
            >
              {t('cancel.action')}
            </Button>
          )}
          {file.status === 'CLOSED' && can(api.importFiles.reopen) && (
            <Button
              variant="quiet"
              className="text-[13px]"
              onClick={() => {
                setOpen({ kind: 'reopen' });
              }}
            >
              {t('reopen.action')}
            </Button>
          )}
        </div>
      </Workspace>
      {mayInvoice && !showing ? (
        <PrimaryAction onRun={addInvoice}>{t('invoice.add')}</PrimaryAction>
      ) : mayReceive ? (
        <PrimaryAction
          onRun={() => {
            setOpen({ kind: 'receive' });
          }}
        >
          {t('receive.action')}
        </PrimaryAction>
      ) : mayCarry ? (
        <PrimaryAction
          onRun={() => {
            setOpen({ kind: 'carry' });
          }}
        >
          {t('carry.action')}
        </PrimaryAction>
      ) : (
        mayClose && (
          <PrimaryAction
            onRun={() => {
              setOpen({ kind: 'close' });
            }}
          >
            {t('close.action')}
          </PrimaryAction>
        )
      )}
      {open && <DeskDialog file={file} open={open} onClose={close} />}
    </>
  );
}

const Missing = () => <span className="font-normal text-ink3">–</span>;

function SectionHead({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 px-5 pt-5 pb-1.5">
      <h2 className="text-name">{title}</h2>
      {action}
    </div>
  );
}

/** The lines of one foreign invoice, from its price to what each piece costs here. */
function InvoiceGoods({ invoice, href }: { invoice: ImportInvoice; href: string | null }) {
  const t = useT();
  const name = useNames();
  type Row = ImportInvoice['lines'][number];
  const columns: Column<Row>[] = [
    {
      key: 'sku',
      header: t('goods.reference'),
      share: 1.15,
      cell: (row) => <Figure className="text-ink2">{row.sku}</Figure>,
    },
    {
      key: 'name',
      header: t('goods.name'),
      share: 3,
      cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
    },
    {
      key: 'quantity',
      header: t('goods.quantity'),
      share: 1.55,
      figure: true,
      cell: (row) => (
        <>
          <Quantity value={row.packagingQuantity} />{' '}
          {row.packagingNameFr && (
            <span className="text-[13px] text-ink2">
              {name(row.packagingNameFr, row.packagingNameAr)}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'price',
      header: t('goods.price', { currency: invoice.currencyCode }),
      share: 1.05,
      figure: true,
      cell: (row) => <Amount value={row.unitPriceForeign} />,
    },
    {
      key: 'value',
      header: t('goods.value'),
      share: 1.35,
      figure: true,
      cell: (row) => <Amount value={row.amountDzd} />,
    },
    {
      key: 'charges',
      header: t('goods.charges'),
      share: 1.25,
      figure: true,
      cell: (row) =>
        row.chargesDzd === null ? <MissingMeasure /> : <Amount value={row.chargesDzd} />,
    },
    {
      key: 'unit',
      header: t('goods.unitCost'),
      share: 1.25,
      figure: true,
      cell: (row) =>
        row.landedUnitCost && <Amount value={row.landedUnitCost} className="font-semibold" />,
    },
    {
      key: 'coefficient',
      header: t('cost.short'),
      share: 0.95,
      figure: true,
      cell: (row) => <Coefficient value={row.coefficient} />,
    },
  ];
  return (
    <div className="pb-3">
      <p className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-5 pb-1.5">
        <span className="font-medium">
          {t('invoice.title')} <Figure>{invoice.number}</Figure>
        </span>
        <span className="text-ink2">
          <DateText value={invoice.invoiceDate} />
        </span>
        <span className="text-ink2">
          <Foreign value={invoice.amountForeign} code={invoice.currencyCode} /> {t('invoice.at')}{' '}
          <RateText value={invoice.exchangeRate} />
        </span>
        {href && <GoLink href={href}>{t('action.edit')}</GoLink>}
        {invoice.purchaseDocumentId && (
          <GoLink href={`/purchases/invoices/${invoice.purchaseDocumentId}`}>
            <Figure>{invoice.purchaseNumber}</Figure>
          </GoLink>
        )}
      </p>
      <div className="px-5">
        <DataTable
          label={`${t('invoice.title')} ${invoice.number}`}
          columns={columns}
          rows={invoice.lines}
          rowKey={(row) => row.id}
          minWidth={880}
          empty={null}
        />
      </div>
    </div>
  );
}

function MissingMeasure() {
  const t = useT();
  return <span className="text-[13px] font-medium text-warn">{t('measure.short')}</span>;
}

const PAPER_TONE = { ESTIMATE: 'warn', POSTED: 'ok', CANCELLED: 'bad' } as const;

/** One paper: the customs receipt, or the invoice of somebody who moved the goods. */
function PaperBlock({
  paper,
  href,
  onUndo,
}: {
  paper: ChargePaper;
  href: string | null;
  onUndo?: () => void;
}) {
  const t = useT();
  const cancelled = paper.status === 'CANCELLED';
  const foreign = paper.currencyCode !== 'DZD';
  return (
    <section className={cancelled ? 'px-5 pb-4 text-ink3' : 'px-5 pb-4'}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-ink pb-1.5">
        <h3 className="font-semibold">
          {t(`paper.${paper.kind}`)} {paper.number && <Figure>{paper.number}</Figure>}
        </h3>
        {paper.partnerName && <bdi>{paper.partnerName}</bdi>}
        {paper.documentDate && <DateText value={paper.documentDate} className="text-ink2" />}
        <Chip tone={PAPER_TONE[paper.status]}>{t(`paperStatus.${paper.status}`)}</Chip>
        <span className="ms-auto flex gap-x-4">
          {href && <GoLink href={href}>{t('paper.complete')}</GoLink>}
          {paper.purchaseDocumentId && !cancelled && (
            <GoLink href={`/purchases/invoices/${paper.purchaseDocumentId}`}>
              <Figure>{paper.purchaseNumber}</Figure>
            </GoLink>
          )}
          {onUndo && (
            <Button variant="quiet" className="h-auto! text-[14px]" onClick={onUndo}>
              {t('undo.action')}
            </Button>
          )}
        </span>
      </div>
      <table className={cancelled ? 'w-full line-through' : 'w-full'}>
        <thead className="sr-only">
          <tr>
            <th>{t('charge.label')}</th>
            <th>{t('charge.key')}</th>
            <th>{t('charge.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {paper.charges.map((charge) => (
            <tr key={charge.id} className="border-b border-rule2 align-baseline">
              <td className="py-1.5 pe-3">
                <bdi>
                  {charge.kind === 'TVA_NOT_RECOVERED'
                    ? t('charge.TVA_NOT_RECOVERED')
                    : charge.label}
                </bdi>
              </td>
              <td className="w-[34%] py-1.5 pe-3 text-[13px] text-ink2">
                {charge.isCapitalised ? t(`key.by.${charge.allocationKey}`) : t('charge.notCost')}
              </td>
              <td className="w-px py-1.5 ps-6 text-right whitespace-nowrap">
                {foreign && (
                  <span className="me-3 text-[13px] text-ink2">
                    <Foreign value={charge.amountForeign} code={paper.currencyCode} />
                  </span>
                )}
                <Amount value={charge.amountDzd} />
              </td>
            </tr>
          ))}
          {paper.taxes.map((tax) => (
            <tr key={tax.tvaCode} className="border-b border-rule2 align-baseline text-ink2">
              <td className="py-1.5 pe-3">
                {t(paper.kind === 'CUSTOMS' ? 'tax.import' : 'tax.short')}
              </td>
              <td className="py-1.5 pe-3 text-[13px]">
                {t('tax.on')} <Amount value={tax.baseHt} />
              </td>
              <td className="py-1.5 ps-6 text-right whitespace-nowrap">
                <Amount value={tax.tvaAmount} />
              </td>
            </tr>
          ))}
          <tr className="align-baseline font-semibold">
            <td className="pt-1.5" colSpan={2}>
              {t('paper.total')}
            </td>
            <td className="ps-6 pt-1.5 text-right whitespace-nowrap">
              <Amount value={paper.totalTtc} />
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/** What the foreign supplier is still owed, and the difference the bank made. */
function Payments({
  file,
  onSettle,
}: {
  file: ImportFile;
  onSettle: (invoice: ImportInvoice) => void;
}) {
  const t = useT();
  const { can } = useSession();
  const received = file.invoices.filter((invoice) => invoice.payment !== null);
  if (received.length === 0) return null;
  return (
    <Box title={t('payment.title')}>
      {received.map((invoice) => {
        const { payment } = invoice;
        if (!payment) return null;
        const settled = payment.exchangeDifference;
        const paidShort =
          isPositive(payment.remaining) && compare(payment.remaining, invoice.amountDzd) < 0;
        const paidOver = isZero(payment.remaining) && isPositive(payment.unallocated);
        const mayPay = isPositive(payment.remaining) && can(api.payments.paySupplier);
        return (
          <div key={invoice.id} className="border-b border-rule2 py-1 last:border-0">
            <Line label={<Figure>{invoice.number}</Figure>} note={t('payment.left')}>
              <Amount value={payment.remaining} />
            </Line>
            {settled && !isZero(settled) && (
              <Line label={t(isNegative(settled) ? 'exchange.gain' : 'exchange.loss')}>
                <Amount value={isNegative(settled) ? negate(settled) : settled} />
              </Line>
            )}
            <div className="flex flex-wrap gap-x-4 pb-1">
              {mayPay && (
                <GoLink href={`/treasury/payments/new?supplier=${file.supplierId}`}>
                  {t('payment.pay')}
                </GoLink>
              )}
              {settled === null &&
                (paidShort || paidOver) &&
                can(api.importFiles.settleExchange) && (
                  <Button
                    variant="quiet"
                    className="h-auto! text-[14px]"
                    onClick={() => {
                      onSettle(invoice);
                    }}
                  >
                    {t('exchange.action')}
                  </Button>
                )}
            </div>
          </div>
        );
      })}
    </Box>
  );
}

function DeskDialog({
  file,
  open,
  onClose,
}: {
  file: ImportFile;
  open: Open;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const keep = useKeepFile();
  const warehouses = useApi(api.warehouses.list, {}, { enabled: open.kind === 'receive' });
  const done = (text: Parameters<typeof t>[0], touched?: 'stock' | 'debts') => ({
    onDone: (answer: ImportFile) => {
      keep(answer, touched);
      toast(t(text as 'receive.done'));
      onClose();
    },
  });
  const receive = useAction(api.importFiles.receive, done('receive.done', 'stock'));
  const carry = useAction(api.importFiles.carryCost, done('carry.done', 'stock'));
  const finish = useAction(api.importFiles.close, done('close.done'));
  const cancel = useAction(api.importFiles.cancel, done('cancel.done'));
  const reopen = useAction(api.importFiles.reopen, done('reopen.done'));
  const undo = useAction(api.importFiles.cancelCharges, done('undo.done', 'debts'));
  const params = { id: file.id };
  const { version } = file;
  switch (open.kind) {
    case 'receive': {
      const depot = warehouses.data?.items.find(({ id }) => id === file.warehouseId);
      const lines = file.invoices.reduce((count, invoice) => count + invoice.lines.length, 0);
      return (
        <ConfirmDialog
          title={t('receive.title')}
          confirm={t('receive.action')}
          error={receive.error}
          busy={receive.isPending}
          onConfirm={() => {
            receive.mutate({ params, body: { version } });
          }}
          onClose={onClose}
        >
          <Line label={t('receive.lines')}>{lines}</Line>
          {depot && <Line label={t('file.warehouse')}>{name(depot.name, depot.nameAr)}</Line>}
          <Line label={t('cost.net')} strong ruled>
            <Amount value={file.landedDzd} />
          </Line>
          <p className="mt-3 text-ink2">{t('receive.hint')}</p>
          {file.estimateCount > 0 && (
            <Notice tone="warn" className="mt-3">
              {t('receive.estimates', { count: file.estimateCount })}
            </Notice>
          )}
        </ConfirmDialog>
      );
    }
    case 'carry':
      return (
        <ConfirmDialog
          title={t('carry.action')}
          confirm={t('carry.action')}
          error={carry.error}
          busy={carry.isPending}
          onConfirm={() => {
            carry.mutate({ params, body: { version } });
          }}
          onClose={onClose}
        >
          <Line label={t('carry.amount')} strong>
            <Amount value={file.toCarry} />
          </Line>
          <p className="mt-2 text-ink2">{t('carry.text')}</p>
        </ConfirmDialog>
      );
    case 'close':
      return (
        <ConfirmDialog
          title={t('close.action')}
          confirm={t('close.action')}
          error={finish.error}
          busy={finish.isPending}
          onConfirm={() => {
            finish.mutate({ params, body: { version } });
          }}
          onClose={onClose}
        >
          <p>{t('close.text')}</p>
        </ConfirmDialog>
      );
    case 'cancel':
      return (
        <ReasonDialog
          danger
          title={t('cancel.action')}
          confirm={t('cancel.action')}
          error={cancel.error}
          busy={cancel.isPending}
          onConfirm={(reason) => {
            cancel.mutate({ params, body: { version, reason } });
          }}
          onClose={onClose}
        >
          <p>{t('cancel.text')}</p>
        </ReasonDialog>
      );
    case 'reopen':
      return (
        <ReasonDialog
          title={t('reopen.action')}
          confirm={t('reopen.action')}
          error={reopen.error}
          busy={reopen.isPending}
          onConfirm={(reason) => {
            reopen.mutate({ params, body: { version, reason } });
          }}
          onClose={onClose}
        >
          <p>{t('reopen.text')}</p>
        </ReasonDialog>
      );
    case 'undo':
      return (
        <ReasonDialog
          danger
          title={t('undo.title')}
          confirm={t('undo.action')}
          error={undo.error}
          busy={undo.isPending}
          onConfirm={(reason) => {
            undo.mutate({
              params: { ...params, partId: open.paper.id },
              body: { version, reason },
            });
          }}
          onClose={onClose}
        >
          <p>{t('undo.text')}</p>
        </ReasonDialog>
      );
    case 'exchange':
      return <ExchangeDialog file={file} invoice={open.invoice} onClose={onClose} />;
  }
}
