import { AmountField, Button, Dialog, ErrorNotice, TextField } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useApi } from '../api.js';
import { isNegative, isZero, typing } from '../decimal.js';
import { useNames } from '../shared/names.js';
import type { Purchase } from './documents.js';
import type { PackagingInput } from './draft.js';
import { useT } from './messages.js';

/** Crates are counted at the gate: what was counted replaces what the cartons call for. */
export function PackagingDialog({
  document,
  onSave,
  onClose,
}: {
  document: Purchase;
  /** Null: worked out from the cartons again. */
  onSave: (items: PackagingInput | null) => void;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const kinds = useApi(api.returnables.list, { query: {} });
  const there = document.packagingDeposits ?? [];
  const [typed, setTyped] = useState<
    Readonly<Record<string, { count?: string; unit?: string } | undefined>>
  >({});
  const [tried, setTried] = useState(false);
  const rows = [
    ...there.map(({ returnableId: id, nameFr, nameAr, unitDeposit }) => ({
      ...{ id, nameFr, nameAr },
      depositAmount: unitDeposit,
    })),
    ...(kinds.data?.items ?? []).filter(
      ({ id }) => !there.some(({ returnableId }) => returnableId === id),
    ),
  ].map((kind) => {
    const before = there.find(({ returnableId }) => returnableId === kind.id);
    const count = typed[kind.id]?.count ?? typing(before?.quantity);
    const unit = typed[kind.id]?.unit ?? typing(before?.unitDeposit);
    const quantity = count.trim() === '' ? '0' : parseDecimalInput(count);
    const unitDeposit = unit.trim() === '' ? undefined : parseDecimalInput(unit);
    return {
      ...kind,
      count,
      unit,
      quantity,
      unitDeposit,
      badCount: quantity === null || isNegative(quantity) || /\.\d*[1-9]/.test(quantity),
      badUnit: unitDeposit === null || (unitDeposit !== undefined && isNegative(unitDeposit)),
    };
  });
  const edit = (id: string, change: { count?: string; unit?: string }) => {
    setTyped({ ...typed, [id]: { ...typed[id], ...change } });
  };
  return (
    <Dialog
      title={t('packaging.title')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (rows.some((row) => row.badCount || row.badUnit)) return;
        onSave(
          rows.flatMap(({ id, quantity, unitDeposit }) =>
            quantity === null || isZero(quantity)
              ? []
              : [
                  {
                    returnableId: id,
                    quantity: quantity.replace(/\.0*$/, ''),
                    ...(unitDeposit ? { unitDeposit } : {}),
                  },
                ],
          ),
        );
      }}
      footer={
        <>
          {document.packagingDepositsTyped && (
            <Button
              variant="quiet"
              className="me-auto"
              onClick={() => {
                onSave(null);
              }}
            >
              {t('packaging.compute')}
            </Button>
          )}
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary">
            {t('action.save')}
          </Button>
        </>
      }
    >
      {kinds.error && <ErrorNotice error={kinds.error} />}
      <p className="text-ink2">{t('packaging.text')}</p>
      <div className="grid grid-cols-[1fr_90px_130px] items-start gap-x-3 gap-y-2">
        <span className="text-label text-ink2">{t('packaging.kind')}</span>
        <span className="text-label text-ink2">{t('packaging.count')}</span>
        <span className="text-label text-ink2">{t('packaging.unit')}</span>
        {rows.map((row, seat) => {
          const kind = name(row.nameFr, row.nameAr);
          return (
            <div key={row.id} className="col-span-full grid grid-cols-subgrid items-start">
              <b className="pt-2.5 font-semibold">{kind}</b>
              <TextField
                code
                autoFocus={seat === 0}
                inputMode="numeric"
                autoComplete="off"
                label={<span className="sr-only">{t('packaging.countOf', { kind })}</span>}
                value={row.count}
                error={tried && row.badCount ? t('packaging.whole') : undefined}
                onChange={(event) => {
                  edit(row.id, { count: event.target.value });
                }}
              />
              <AmountField
                label={<span className="sr-only">{t('packaging.unitOf', { kind })}</span>}
                placeholder={typing(row.depositAmount)}
                value={row.unit}
                error={tried && row.badUnit ? t('field.invalid') : undefined}
                onChange={(unit) => {
                  edit(row.id, { unit });
                }}
              />
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
