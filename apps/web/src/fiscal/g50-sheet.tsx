import { formatAmount } from '@zaki/i18n';
import { Amount, cx, Figure, GoLink } from '@zaki/ui';
import type { ReactNode } from 'react';
import { add, isZero } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { sentence } from './months.js';
import { useT } from './messages.js';
import type { TypedLine } from './typed-amount.js';
import type { G50Return } from './types.js';

type G50Line = G50Return['lines'][number];

const isTyped = (key: string): key is TypedLine =>
  key === 'OTHER_MANUAL' || key === 'CREDIT_BROUGHT_FORWARD';

/** The month as a ledger: what was collected, what is taken back, what is left to pay. */
export function G50Sheet({
  detail,
  name,
  onType,
}: {
  detail: G50Return;
  name: string;
  /** Opens the two figures Zaki cannot know. Absent once the return is ready. */
  onType?: ((line: TypedLine) => void) | undefined;
}) {
  const t = useT();
  const pick = useNames();
  const { lines, refused, totals } = detail;
  const mayType = (key: string): key is TypedLine =>
    onType !== undefined && isTyped(key) && (key === 'OTHER_MANUAL' || detail.creditIsManual);
  // A line with nothing on it only takes room, except the rates of the month and what is typed.
  const shown = (line: G50Line) =>
    line.hasEntries || !isZero(line.base) || !isZero(line.amount) || mayType(line.key);
  const collected = lines.filter(
    (line) => line.key.startsWith('SALES_') || (line.key === 'TVA_REGULARISATION' && shown(line)),
  );
  const deductible = lines.filter((line) => line.key.startsWith('DEDUCTIBLE_') && shown(line));
  const settled = lines.filter(
    (line) =>
      !collected.includes(line) &&
      !line.key.startsWith('DEDUCTIBLE_') &&
      line.key !== 'TVA_REGULARISATION' &&
      line.key !== 'TOTAL_PAYABLE' &&
      (shown(line) || line.key === 'TVA_DUE'),
  );
  const hasRegularisation = !isZero(totals.regularisation);

  const row = (line: G50Line) => (
    <Row
      key={line.key}
      label={pick(line.labelFr, line.labelAr)}
      code={line.officialCode}
      note={
        <>
          {line.key === 'CREDIT_BROUGHT_FORWARD' && !isZero(line.amount) && t('g50.deducted')}
          {line.documents > 0 && t('g50.documents', { count: line.documents })}
          {line.avoirs && line.avoirs.documents > 0 && (
            <>
              {t.locale === 'ar' ? '، ' : ', '}
              {t('g50.avoirs', {
                count: line.avoirs.documents,
                amount: formatAmount(line.avoirs.amount),
              })}
            </>
          )}
        </>
      }
      base={line.key.startsWith('CREDIT_') || isZero(line.base) ? null : line.base}
      amount={line.amount}
      action={
        mayType(line.key) ? (
          <button
            type="button"
            className="font-medium text-carbon underline underline-offset-3"
            onClick={() => {
              if (isTyped(line.key)) onType?.(line.key);
            }}
          >
            {t('action.edit')}
            <span className="sr-only">, {pick(line.labelFr, line.labelAr)}</span>
          </button>
        ) : (
          line.hasEntries && (
            <GoLink href={`/fiscal/g50/${detail.month}/${line.key}`}>
              {t('g50.pieces')}
              <span className="sr-only">, {pick(line.labelFr, line.labelAr)}</span>
            </GoLink>
          )
        )
      }
    />
  );
  return (
    <div className="overflow-x-auto px-6 pb-8">
      <table
        aria-label={`G50, ${name}`}
        className="w-full min-w-[640px] table-fixed border-separate border-spacing-0"
      >
        <colgroup>
          <col />
          <col className="w-[150px]" />
          <col className="w-[150px]" />
          <col className="w-[88px]" />
        </colgroup>
        <thead>
          <tr className="text-label text-ink2 *:h-[30px] *:border-b *:border-ink *:font-medium">
            <th scope="col" className="ps-2 text-start">
              {sentence(name)}
            </th>
            <th scope="col" className="figure-cell">
              {t('g50.base')}
            </th>
            <th scope="col" className="figure-cell">
              {t('g50.amount')}
            </th>
            <th scope="col">
              <span className="sr-only">{t('g50.pieces')}</span>
            </th>
          </tr>
        </thead>
        <Part title={t('g50.collected')}>
          {collected.map(row)}
          <Total
            label={t(hasRegularisation ? 'g50.totalWithRegularisation' : 'g50.totalCollected')}
            value={add(totals.collected, totals.regularisation)}
          />
        </Part>
        <Part title={t('g50.deductible')}>
          {deductible.map(row)}
          {deductible.length === 0 && (
            <tr>
              <td colSpan={4} className="h-[35px] border-b border-rule2 ps-2 text-ink2">
                {t('g50.noPurchases')}
              </td>
            </tr>
          )}
          {refused.map((item) => (
            <Row
              key={item.reason}
              bad
              label={t('g50.refused')}
              note={t(`refused.${item.reason}`)}
              base={item.base}
              amount={item.amount}
              struck
              action={
                <GoLink href={`/fiscal/g50/${detail.month}/REFUSED`}>
                  {t('g50.pieces')}
                  <span className="sr-only">, {t(`refused.${item.reason}`)}</span>
                </GoLink>
              }
            />
          ))}
          <Total
            label={t('g50.totalDeductible')}
            value={add(totals.deductible, totals.deductibleLate)}
          />
        </Part>
        <Part title={t('g50.toSettle')}>{settled.map(row)}</Part>
      </table>
      <p className="mt-4 text-label text-ink2">
        {t('g50.rules', { code: detail.ruleset.code, version: detail.ruleset.version })}
      </p>
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <tbody>
    <tr>
      <th
        scope="rowgroup"
        colSpan={4}
        className="h-[38px] border-b border-ink ps-2 pb-1.5 text-start align-bottom text-[15px] font-semibold"
      >
        {title}
      </th>
    </tr>
    {children}
  </tbody>
);

function Row({
  label,
  code,
  note,
  base,
  amount,
  action,
  bad = false,
  struck = false,
}: {
  label: string;
  code?: string | null;
  note?: ReactNode;
  base: string | null;
  amount: string;
  action?: ReactNode;
  bad?: boolean;
  /** Shown for information: it counts for nothing in the total. */
  struck?: boolean;
}) {
  return (
    <tr
      className={cx(
        '*:h-[35px] *:border-b *:border-rule2 has-focus-visible:bg-carbon-wash',
        bad ? 'bg-stamp-wash' : 'hover:bg-well',
      )}
    >
      <th scope="row" className="truncate ps-2 pe-3 text-start font-normal">
        {code && <Figure className="me-2 text-ink2">{code}</Figure>}
        {label} <span className="ms-1.5 text-label text-ink2">{note}</span>
      </th>
      <td className="figure-cell text-figure">{base !== null && <Amount value={base} />}</td>
      <td className="figure-cell text-figure">
        {struck ? (
          <s>
            <Amount value={amount} />
          </s>
        ) : (
          <Amount value={amount} />
        )}
      </td>
      <td className="pe-2 text-end">{action}</td>
    </tr>
  );
}

const Total = ({ label, value }: { label: string; value: string }) => (
  <tr className="font-semibold *:h-[35px] *:border-b *:border-ink">
    <th scope="row" className="ps-2 text-start">
      {label}
    </th>
    <td />
    <td className="figure-cell text-figure">
      <Amount value={value} />
    </td>
    <td />
  </tr>
);
