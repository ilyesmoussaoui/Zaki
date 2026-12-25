import { Button, cx, DateField, DateText, Dialog, Figure, Quantity, TextField } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useState } from 'react';
import { useApi } from '../api.js';
import type { LotFields } from '../lots/columns.js';
import { useSession } from '../session.js';
import type { PurchaseDraftLine } from './draft.js';
import { useT } from './messages.js';

const isDate = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text);

/** The lot of one line: one that is already in stock, or a new number with its dates. */
export function LotDialog({
  line,
  onSave,
  onSplit,
  onClose,
}: {
  line: PurchaseDraftLine;
  onSave: (fields: LotFields) => void;
  /** Part of these goods came in another lot. */
  onSplit: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const { can } = useSession();
  const [number, setNumber] = useState(line.lotNumber ?? '');
  const [made, setMade] = useState(line.productionDate ?? '');
  const [ends, setEnds] = useState(line.expiryDate ?? '');
  const [tried, setTried] = useState(false);
  const known = useApi(
    api.lots.list,
    { query: { productId: line.productId ?? '', limit: 8 } },
    { enabled: line.productId !== null && can(api.lots.list) },
  );
  const lotNumber = number.trim().toUpperCase();
  const invalid = (text: string) =>
    tried && text !== '' && !isDate(text) ? t('field.invalid') : undefined;
  const backwards = isDate(made) && isDate(ends) && ends < made;
  const alone = lotNumber === '' && (made !== '' || ends !== '');
  return (
    <Dialog
      title={t('lot.title', { product: line.sku ?? line.name })}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (backwards || alone) return;
        if ([made, ends].some((text) => text !== '' && !isDate(text))) return;
        onSave({
          lotNumber: lotNumber || null,
          productionDate: made || null,
          expiryDate: ends || null,
        });
      }}
      footer={
        <>
          <Button variant="quiet" className="me-auto" onClick={onSplit}>
            {t('lot.split')}
          </Button>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary">
            {t('action.save')}
          </Button>
        </>
      }
    >
      <TextField
        autoFocus
        code
        autoComplete="off"
        maxLength={80}
        label={t('lot.number')}
        value={number}
        error={tried && alone ? t('lot.needsNumber') : undefined}
        onChange={(event) => {
          setNumber(event.target.value);
        }}
      />
      <div className="grid grid-cols-2 gap-4">
        <DateField
          optional
          label={t('lot.production')}
          value={made}
          error={invalid(made)}
          onChange={setMade}
        />
        <DateField
          label={t('lot.expiry')}
          hint={t('lot.expiryHint')}
          value={ends}
          error={backwards ? t('lot.backwards') : invalid(ends)}
          onChange={setEnds}
        />
      </div>
      {(known.data?.items.length ?? 0) > 0 && (
        <div>
          <p className="mb-1 text-label text-ink2">{t('lot.known')}</p>
          <div className="max-h-[220px] overflow-y-auto border-t border-rule">
            {known.data?.items.map((lot) => (
              <button
                key={lot.id}
                type="button"
                aria-pressed={lot.lotNumber === lotNumber}
                className={cx(
                  'grid min-h-10 w-full grid-cols-[1fr_1fr_80px] items-center gap-3 border-b border-rule2 px-2 text-start hover:bg-well focus-visible:bg-carbon-wash -outline-offset-2!',
                  lot.lotNumber === lotNumber && 'bg-carbon-wash font-semibold',
                )}
                onClick={() => {
                  setNumber(lot.lotNumber);
                  setMade(lot.productionDate ?? '');
                  setEnds(lot.expiryDate ?? '');
                }}
              >
                <span>
                  <Figure>{lot.lotNumber}</Figure>
                </span>
                <span>{lot.expiryDate && <DateText value={lot.expiryDate} />}</span>
                <Quantity value={lot.onHand} className="figure-cell" />
              </button>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
