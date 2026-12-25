import {
  Button,
  DateField,
  Dialog,
  ErrorNotice,
  Figure,
  TextField,
  useServerFieldErrors,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { useRef, useState } from 'react';
import { useAction } from '../api.js';
import { isPositive } from '../decimal.js';
import { useT as useLotT } from '../lots/messages.js';
import { ProductPicker } from '../pickers/index.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';

/** Goods on the shelf under a lot nobody expected there. */
export function FoundLotDialog({ countId, onClose }: { countId: string; onClose: () => void }) {
  const t = useT();
  const lot = useLotT();
  const name = useNames();
  const search = useRef<HTMLInputElement>(null);
  const [product, setProduct] = useState<Api.ProductHit | null>(null);
  const [number, setNumber] = useState('');
  const [expiryDate, setExpiry] = useState('');
  const [typed, setTyped] = useState('');
  const [tried, setTried] = useState(false);
  const save = useAction(api.inventoryCounts.saveLines, {
    refresh: [api.inventoryCounts.get, api.inventoryCounts.lines],
    onDone: onClose,
  });
  const errors = useServerFieldErrors(save.error);
  const quantity = parseDecimalInput(typed);
  const base = product?.packagings[0];
  const dateOk = expiryDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(expiryDate);
  const required = tried ? t('field.required') : undefined;
  return (
    <Dialog
      wide
      title={t('count.newLot')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!product || !base) {
          search.current?.focus();
          return;
        }
        if (number.trim() === '' || !dateOk || quantity === null || !isPositive(quantity)) return;
        save.mutate({
          params: { id: countId },
          body: {
            lines: [
              {
                productId: product.id,
                newLot: { lotNumber: number, expiryDate: expiryDate || null },
                counted: [{ packagingId: base.id, quantity }],
              },
            ],
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            {t('count.newLotAdd')}
          </Button>
        </>
      }
    >
      {save.error && <ErrorNotice error={save.error} />}
      <p className="text-ink2">{t('count.newLotHint')}</p>
      {product ? (
        <p className="flex items-baseline gap-3 border-b border-rule pb-2">
          <b className="font-semibold">
            <bdi>{name(product.nameFr, product.nameAr)}</bdi>
          </b>
          <Figure className="text-ink2">{product.sku}</Figure>
          <Button
            variant="quiet"
            className="ms-auto"
            onClick={() => {
              setProduct(null);
            }}
          >
            {t('count.otherProduct')}
          </Button>
        </p>
      ) : (
        <div className="min-h-[60px] border-b-2 border-carbon">
          <ProductPicker clientId={undefined} inputRef={search} onChoose={setProduct} />
        </div>
      )}
      <div className="grid grid-cols-3 gap-4">
        <TextField
          key={product?.id ?? 'none'}
          autoFocus={product !== null}
          code
          autoComplete="off"
          maxLength={80}
          label={lot('field.lot')}
          value={number}
          error={number.trim() === '' ? required : errors['lines.0.newLot.lotNumber']}
          onChange={(event) => {
            setNumber(event.target.value);
          }}
        />
        <DateField
          label={lot('field.expiry')}
          value={expiryDate}
          error={tried && !dateOk ? t('field.invalid') : errors['lines.0.newLot.expiryDate']}
          onChange={setExpiry}
        />
        <TextField
          code
          inputMode="decimal"
          autoComplete="off"
          label={base ? name(base.nameFr, base.nameAr) : t('column.quantity')}
          value={typed}
          error={quantity === null || !isPositive(quantity) ? required : undefined}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      </div>
    </Dialog>
  );
}
