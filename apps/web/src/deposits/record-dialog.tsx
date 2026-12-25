import {
  AmountField,
  Button,
  cx,
  Dialog,
  ErrorNotice,
  Quantity,
  TextAreaField,
  TextField,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { api, type api as Api, type BodyOf } from '@zaki/contracts';
import { formatQuantity, parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useApi } from '../api.js';
import { compare, isNegative, isPositive, isZero, typing } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { useSureAction } from '../shared/sure.js';
import { useT } from './messages.js';
import { MOVED, sizeOf } from './parts.js';

type Kind = BodyOf<typeof api.packagingDeposits.record>['kind'];
const SHORTEST_NOTE = 5;

/** Packaging that moves without goods, for one partner whose balance is on the screen. */
export function RecordDialog({
  partner,
  onClose,
}: {
  partner: Api.PartnerDeposits;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const kinds = useApi(api.returnables.list, { query: {} });
  const theyHold = partner.items.some((item) => isPositive(item.quantity));
  const weHold = partner.items.some((item) => isNegative(item.quantity));
  const choices: Kind[] = [
    ...(theyHold ? (['CLIENT_RETURN'] as const) : []),
    ...(weHold ? (['SUPPLIER_RETURN'] as const) : []),
    ...(theyHold || weHold ? (['LOSS'] as const) : []),
    'ADJUSTMENT',
  ];
  const [kind, setKind] = useState<Kind>(choices[0] ?? 'ADJUSTMENT');
  const [counts, setCounts] = useState<Readonly<Record<string, string>>>({});
  const [deposits, setDeposits] = useState<Readonly<Record<string, string>>>({});
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const free = kind === 'ADJUSTMENT';
  const needsNote = kind === 'LOSS' || free;
  const record = useSureAction(api.packagingDeposits.record, {
    refresh: MOVED,
    onDone: () => {
      onClose();
      toast(t('record.done'));
    },
  });

  const balanceOf = (id: string) =>
    partner.items.find((item) => item.returnableId === id)?.quantity ?? '0';
  // A return can only concern what is held; a correction may start any balance.
  const rows = [
    ...partner.items.map(({ returnableId: id, nameFr, nameAr }) => ({ id, nameFr, nameAr })),
    ...(free ? (kinds.data?.items ?? []) : []).filter(({ id }) => isZero(balanceOf(id))),
  ].filter(({ id }) => {
    const held = balanceOf(id);
    if (kind === 'CLIENT_RETURN') return isPositive(held);
    if (kind === 'SUPPLIER_RETURN') return isNegative(held);
    return true;
  });
  const lines = rows.flatMap((row, index) => {
    const typed = (counts[row.id] ?? '').trim();
    if (typed === '') return [];
    const quantity = parseDecimalInput(typed);
    const held = sizeOf(balanceOf(row.id));
    const whole = quantity !== null && !/\.\d*[1-9]/.test(quantity) && !isZero(quantity);
    const fault =
      !whole || (!free && isNegative(quantity))
        ? t('record.whole')
        : !free && compare(quantity, held) > 0
          ? t('record.most', { count: formatQuantity(held) })
          : undefined;
    const price = (deposits[row.id] ?? '').trim();
    return [
      {
        id: row.id,
        index,
        quantity: quantity ?? '',
        fault,
        unitDeposit: price === '' ? undefined : parseDecimalInput(price),
      },
    ];
  });
  const errors = useServerFieldErrors(record.error);
  const badNote = needsNote && note.trim().length < SHORTEST_NOTE;
  const run = () => {
    setTried(true);
    if (lines.length === 0 || badNote) return;
    if (lines.some((line) => line.fault !== undefined || line.unitDeposit === null)) return;
    record.mutate({
      body: {
        partnerId: partner.partnerId,
        kind,
        lines: lines.map(({ id, quantity, unitDeposit }) => ({
          returnableId: id,
          quantity: quantity.replace(/\.0*$/, ''),
          ...(free && unitDeposit ? { unitDeposit } : {}),
        })),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    });
  };
  const grid = cx(
    'grid items-start gap-x-3 gap-y-2',
    free ? 'grid-cols-[1fr_70px_110px_120px]' : 'grid-cols-[1fr_90px_130px]',
  );
  return (
    <Dialog
      wide
      title={partner.partnerName}
      onClose={onClose}
      onSubmit={run}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>
            {t('record.run')}
          </Button>
        </>
      }
    >
      {record.error && <ErrorNotice error={record.error} />}
      <div role="radiogroup" aria-label={t('record.what')} className="border-t border-rule2">
        {choices.map((choice) => (
          <label key={choice} className="flex cursor-pointer gap-3 border-b border-rule2 py-2.5">
            <input
              type="radio"
              name="kind"
              className="mt-px size-[18px] shrink-0 accent-carbon"
              checked={kind === choice}
              onChange={() => {
                setKind(choice);
              }}
            />
            <span>
              {t(`record.${choice}`)}
              {kind === choice && (
                <span className="block text-label text-ink2">{t(`record.${choice}.hint`)}</span>
              )}
            </span>
          </label>
        ))}
      </div>
      <div className={grid}>
        <span className="text-label text-ink2">{t('record.packaging')}</span>
        <span className="figure-cell text-label text-ink2">
          {t(theyHold || !weHold ? 'record.held' : 'record.weHold')}
        </span>
        <span className="text-label text-ink2">{t('record.quantity')}</span>
        {free && <span className="text-label text-ink2">{t('record.unit')}</span>}
        {rows.map((row, seat) => {
          const line = lines.find(({ id }) => id === row.id);
          const what = name(row.nameFr, row.nameAr);
          const at = lines.findIndex(({ id }) => id === row.id);
          return (
            <div key={row.id} className="col-span-full grid grid-cols-subgrid items-start">
              <b className="pt-2.5 font-semibold">{what}</b>
              <span className="figure-cell pt-2.5">
                <Quantity
                  value={theyHold || !weHold ? balanceOf(row.id) : sizeOf(balanceOf(row.id))}
                />
              </span>
              <TextField
                code
                autoFocus={seat === 0}
                inputMode={free ? 'text' : 'numeric'}
                autoComplete="off"
                label={<span className="sr-only">{t('record.quantityOf', { kind: what })}</span>}
                value={counts[row.id] ?? ''}
                error={
                  (tried ? line?.fault : undefined) ??
                  (at < 0 ? undefined : errors[`lines.${String(at)}.quantity`])
                }
                onChange={(event) => {
                  setCounts({ ...counts, [row.id]: event.target.value });
                }}
              />
              {free && (
                <AmountField
                  label={<span className="sr-only">{t('record.unitOf', { kind: what })}</span>}
                  placeholder={typing(
                    kinds.data?.items.find(({ id }) => id === row.id)?.depositAmount,
                  )}
                  value={deposits[row.id] ?? ''}
                  error={tried && line?.unitDeposit === null ? t('field.invalid') : undefined}
                  onChange={(typed) => {
                    setDeposits({ ...deposits, [row.id]: typed });
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      {tried && lines.length === 0 && (
        <p role="alert" className="font-medium text-stamp">
          {t('record.nothing')}
        </p>
      )}
      <TextAreaField
        label={t('field.reason')}
        optional={!needsNote}
        maxLength={500}
        value={note}
        error={tried && badNote ? t('field.tooShort', { min: SHORTEST_NOTE }) : undefined}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </Dialog>
  );
}
