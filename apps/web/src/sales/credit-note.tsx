import {
  Amount,
  Button,
  CheckField,
  Dialog,
  ErrorNotice,
  Quantity,
  SelectField,
  TextAreaField,
} from '@zaki/ui';
import { api, type BodyOf } from '@zaki/contracts';
import { formatDate, parseDecimalInput } from '@zaki/i18n';
import { Fragment, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction } from '../api.js';
import { compare, isPositive, isZero } from '../decimal.js';
import { ReturnedPackaging, returnedOf } from '../packaging/index.js';
import { useNames } from '../shared/names.js';
import { hrefOf, type SalesDocument, type SalesLine } from './documents.js';
import { useT } from './messages.js';

const REASONS = [
  'RETURN',
  'CANCELLATION',
  'QUANTITY_CORRECTION',
  'PRICE_CORRECTION',
  'DISCOUNT',
  'OTHER',
] as const;
type Reason = (typeof REASONS)[number];
type Line = NonNullable<BodyOf<typeof api.salesDocuments.creditNote>['lines']>[number];

/** These give money back on goods that stay: an amount for each line, not a quantity. */
const givesMoney = (reason: Reason) => reason === 'PRICE_CORRECTION' || reason === 'DISCOUNT';
const wholeLine = (line: SalesLine) => compare(line.remainingQuantity, line.baseQuantity) >= 0;

/** An invoice is never edited: an avoir undoes all of it or part of it. */
export function CreditNoteDialog({
  document,
  onClose,
}: {
  document: SalesDocument;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const [, navigate] = useLocation();
  const [reason, setReason] = useState<Reason>('RETURN');
  const [partial, setPartial] = useState(false);
  const [returnsGoods, setReturnsGoods] = useState(true);
  const [note, setNote] = useState('');
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [wrong, setWrong] = useState<ReadonlySet<string>>(new Set());
  const [empty, setEmpty] = useState(false);
  const [countsCrates, setCountsCrates] = useState(false);
  const [typedCrates, setTypedCrates] = useState<Readonly<Record<string, string>>>({});
  const [tried, setTried] = useState(false);
  const make = useAction(api.salesDocuments.creditNote, {
    refresh: [api.salesDocuments.list, api.salesDocuments.get],
    onDone: (avoir) => {
      navigate(hrefOf(avoir));
    },
  });
  const money = givesMoney(reason);
  const billed = document.packagingDeposits ?? [];
  const crates = billed.length > 0 && returnsGoods && !money;
  const byLine = money || partial;
  const lines = document.lines.filter((line) => money || isPositive(line.remainingQuantity));
  // A monthly invoice has the same goods several times: only the BL tells them apart.
  const originOf = ({ source }: SalesLine) =>
    source?.number
      ? t('credit.source', { number: source.number, date: formatDate(source.issueDate) })
      : null;
  const mixed = new Set(document.lines.map(originOf)).size > 1;

  const submit = () => {
    const chosen: Line[] = [];
    const refused = new Set<string>();
    for (const { id: lineId } of byLine ? lines : []) {
      const text = typed[lineId]?.trim() ?? '';
      if (text === '') continue;
      const value = parseDecimalInput(text);
      if (value === null || value.startsWith('-')) refused.add(lineId);
      else if (!isZero(value)) {
        chosen.push(money ? { lineId, amountHt: value } : { lineId, quantity: value });
      }
    }
    const returned = crates && countsCrates ? returnedOf(billed, typedCrates) : undefined;
    setTried(true);
    setWrong(refused);
    setEmpty(byLine && chosen.length === 0 && refused.size === 0);
    if (returned === null || refused.size > 0 || (byLine && chosen.length === 0)) return;
    make.mutate({
      params: { id: document.id },
      body: {
        reason,
        returnsGoods: returnsGoods && !money,
        ...(byLine ? { lines: chosen } : {}),
        ...(returned ? { packagingDeposits: returned } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    });
  };

  return (
    <Dialog
      title={t('credit.make')}
      wide
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={make.isPending}>
            {t('credit.prepare')}
          </Button>
        </>
      }
    >
      {make.error && <ErrorNotice error={make.error} />}
      <p>{t('credit.makeHint')}</p>
      <SelectField
        label={t('field.reason')}
        value={reason}
        options={REASONS.map((value) => ({ value, label: t(`reason.${value}`) }))}
        onChange={(value) => {
          setReason(value);
          setTyped({});
          setWrong(new Set());
          if (value === 'CANCELLATION') setPartial(false);
        }}
      />
      {!money && (
        <CheckField
          label={t('credit.returns')}
          hint={t('credit.returnsHint')}
          checked={returnsGoods}
          onChange={setReturnsGoods}
        />
      )}
      {!money && reason !== 'CANCELLATION' && (
        <CheckField
          label={t('credit.partial')}
          hint={t('credit.partialHint')}
          checked={partial}
          onChange={setPartial}
        />
      )}
      {byLine && (
        <div className="max-h-[38vh] overflow-y-auto border-y border-ink">
          <table className="w-full text-[14px]">
            <thead className="sticky top-0 bg-sheet text-[13px] text-ink2">
              <tr className="border-b border-ink">
                <th className="py-1.5 pe-3 text-start font-medium">{t('column.name')}</th>
                <th className="px-3 text-end font-medium">
                  {t(money ? 'line.amount' : 'credit.invoiced')}
                </th>
                <th className="w-36 ps-3 text-end font-medium">
                  {t(money ? 'credit.amount' : 'credit.quantity')}
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const origin = mixed ? originOf(line) : null;
                const before = lines[index - 1];
                const startsOrigin = origin !== null && (!before || originOf(before) !== origin);
                const product = name(line.description, line.descriptionAr);
                const label = origin === null ? product : `${product}, ${origin}`;
                return (
                  <Fragment key={line.id}>
                    {startsOrigin && (
                      <tr className="border-b border-rule bg-desk">
                        <th
                          colSpan={3}
                          scope="colgroup"
                          className="px-2 py-1 text-start text-[13px] font-semibold"
                        >
                          {origin}
                        </th>
                      </tr>
                    )}
                    <tr className="border-b border-rule last:border-0">
                      <td className="py-1 pe-3">
                        <bdi>{product}</bdi>
                        {!money && !wholeLine(line) && (
                          <span className="block text-[13px] text-ink2">
                            {t('credit.left')} <Quantity value={line.remainingQuantity} />
                          </span>
                        )}
                      </td>
                      <td className="px-3 text-end whitespace-nowrap">
                        {money ? (
                          <Amount value={line.lineHt} />
                        ) : (
                          <>
                            <Quantity value={line.quantity} />{' '}
                            <bdi className="text-ink2">
                              {line.packagingLabel &&
                                name(line.packagingLabel, line.packagingLabelAr)}
                            </bdi>
                          </>
                        )}
                      </td>
                      <td className="py-1 ps-3">
                        <input
                          dir="ltr"
                          inputMode="decimal"
                          autoComplete="off"
                          aria-label={t(money ? 'credit.amountOf' : 'credit.quantityOf', {
                            product: label,
                          })}
                          aria-invalid={wrong.has(line.id) || undefined}
                          className="figure figure-cell h-8 w-full rounded-paper border border-ink3 bg-sheet px-2 aria-invalid:border-stamp"
                          value={typed[line.id] ?? ''}
                          onChange={(event) => {
                            setTyped({ ...typed, [line.id]: event.target.value });
                            setEmpty(false);
                          }}
                        />
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {empty && (
        <p role="alert" className="text-label text-stamp">
          {t(money ? 'credit.noAmount' : 'credit.noQuantity')}
        </p>
      )}
      {crates && (
        <CheckField
          label={t('credit.crates')}
          hint={t('credit.cratesHint')}
          checked={countsCrates}
          onChange={setCountsCrates}
        />
      )}
      {crates && countsCrates && (
        <ReturnedPackaging
          billed={billed}
          typed={typedCrates}
          tried={tried}
          onType={(id, count) => {
            setTypedCrates({ ...typedCrates, [id]: count });
          }}
        />
      )}
      <TextAreaField
        label={t('details.notes')}
        optional
        rows={2}
        maxLength={1000}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </Dialog>
  );
}
