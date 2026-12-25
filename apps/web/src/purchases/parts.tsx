import {
  Amount,
  Chip,
  cx,
  Figure,
  GoLink,
  Kbd,
  Line,
  Link,
  PAPER_CLASS,
  Quantity,
  Rate,
  type Tone,
} from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import type { ReactNode } from 'react';
import { isZero } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { hrefOf, KINDS, SUPPLIERS, type Purchase, type PurchaseSummary } from './documents.js';
import { useT } from './messages.js';

/** Draft, then what is still expected from the paper. */
export function PurchaseStatus({ document }: { document: PurchaseSummary }) {
  const t = useT();
  const chip = (tone: Tone, text: ReactNode) => <Chip tone={tone}>{text}</Chip>;
  if (document.status !== 'VALIDATED') return chip('mute', t(`status.${document.status}`));
  if (document.cancellationStatus === 'CANCELLED') return chip('bad', t('status.CANCELLED'));
  if (document.type === 'FACTURE_FOURNISSEUR') {
    if (document.settlementStatus === 'PAID') return chip('ok', t('status.PAID'));
    if (document.dueDate !== null && document.dueDate < algiersDate(new Date()))
      return chip('bad', t('status.late'));
    return chip(
      document.settlementStatus === 'PARTIAL' ? 'warn' : 'sel',
      t(`status.${document.settlementStatus}`),
    );
  }
  if (document.type === 'AVOIR_FOURNISSEUR') return chip('ok', t('status.VALIDATED'));
  const order = document.type === 'BON_COMMANDE';
  switch (document.fulfilmentStatus) {
    case 'COMPLETE':
      return chip('ok', t(order ? 'status.received' : 'status.invoiced'));
    case 'PARTIAL':
      return chip('warn', t(order ? 'status.partReceived' : 'status.partInvoiced'));
    case 'CLOSED':
      return chip('mute', t('status.closed'));
    default:
      return chip('sel', t(order ? 'status.toReceive' : 'status.toInvoice'));
  }
}

/** Who the goods come from, and whether the TVA of the invoice can be taken back. */
export function SupplierBlock({
  supplier,
  fallback,
  withKey = false,
}: {
  supplier: api.Supplier | undefined;
  fallback: string;
  withKey?: boolean;
}) {
  const t = useT();
  const name = useNames();
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-2 text-[13px] text-ink2">
        {withKey && <Kbd combo="F4" />}
        {t('supplier.key')}
      </p>
      <p className="mt-0.5 truncate text-name font-semibold">
        <bdi>{supplier ? name(supplier.legalName, supplier.legalNameAr) : fallback}</bdi>
      </p>
      <p className="truncate text-ink2">
        <bdi>{supplier?.address}</bdi>&nbsp;
      </p>
      <p className="mt-1.5 flex min-h-[22px] flex-wrap items-center gap-1.5">
        {supplier?.isBlocked && <Chip tone="bad">{t('supplier.blocked')}</Chip>}
        {supplier && supplier.missingForTva.length > 0 && (
          <Chip tone="warn">{t('supplier.incomplete')}</Chip>
        )}
        {supplier && <GoLink href={`${SUPPLIERS}/${supplier.id}`}>{t('supplier.open')}</GoLink>}
      </p>
    </div>
  );
}

/** Crates that came with the goods. Their deposit is owed, outside the HT and the TVA. */
function PackagingLines({ document }: { document: Purchase }) {
  const name = useNames();
  return document.packagingDeposits?.map((item) => (
    <Line
      key={item.returnableId}
      label={name(item.nameFr, item.nameAr)}
      note={
        <>
          <Quantity value={item.quantity} /> × <Amount value={item.unitDeposit} />
        </>
      }
    >
      <Amount value={item.amount} />
    </Line>
  ));
}

/** What the big figure under the totals is. */
export function useNetLabel() {
  const t = useT();
  return ({ type, packagingDeposits = [] }: Purchase): string => {
    if (type === 'AVOIR_FOURNISSEUR') return t('net.credit');
    if (type === 'FACTURE_FOURNISSEUR') return t('net.title');
    return t(packagingDeposits.length > 0 ? 'net.withPackaging' : 'total.ttc');
  };
}

export function PurchaseTotals({ document }: { document: Purchase }) {
  const t = useT();
  return (
    <>
      {!isZero(document.discountAmount) && (
        <Line label={t('total.discount')}>
          <span>−</span>
          <Amount value={document.discountAmount} />
        </Line>
      )}
      <Line label={t('total.ht')}>
        <Amount value={document.totalHt} />
      </Line>
      {document.taxes.map((tax) => (
        <Line
          key={`${tax.tvaCode}-${tax.isDeductible}`}
          label={
            <>
              {t('column.vat')} <Rate value={tax.tvaRate} />
            </>
          }
          note={!tax.isDeductible && !isZero(tax.tvaAmount) && t('total.notDeductible')}
        >
          <Amount value={tax.tvaAmount} />
        </Line>
      ))}
      <Line label={t('total.ttc')} strong ruled>
        <Amount value={document.totalTtc} />
      </Line>
      <PackagingLines document={document} />
    </>
  );
}

/** The papers before and after this one. */
export function LinkStrip({ document }: { document: Purchase }) {
  const t = useT();
  if (document.links.length === 0) return null;
  const step = (item: { type: Purchase['type']; number: string | null }) => {
    const short = item.number?.replace(/^\D+-\d+-0*/, '');
    return (
      <>
        {t(`paper.short.${item.type}`)} {short ? <Figure>{short}</Figure> : t('doc.draft')}
      </>
    );
  };
  const look = (type: Purchase['type']) =>
    cx(
      'flex h-[26px] items-center gap-1 border border-ink px-2.5 text-[13px] -ms-px first:ms-0',
      PAPER_CLASS[KINDS[type].paper],
    );
  const side = (direction: 'SOURCE' | 'TARGET') =>
    document.links
      .filter((item) => item.direction === direction)
      .map((item) => (
        <Link key={item.id} href={hrefOf(item)} className={cx(look(item.type), 'hover:underline')}>
          {step(item)}
        </Link>
      ));
  return (
    <nav aria-label={t('chain.label')} className="flex flex-wrap">
      {side('SOURCE')}
      <span aria-current="page" className={cx(look(document.type), 'border-2 font-semibold')}>
        {step(document)}
      </span>
      {side('TARGET')}
    </nav>
  );
}
