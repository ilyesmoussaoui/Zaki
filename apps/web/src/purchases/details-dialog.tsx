import { AmountField, Button, Dialog, Rate, SelectField, TextAreaField } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { isNegative, typing } from '../decimal.js';
import type { Purchase, PurchaseType } from './documents.js';
import type { PurchaseHeader } from './draft.js';
import { useT } from './messages.js';

/** What is rarely needed on a purchase: a discount on the whole paper, the payment, a note. */
export function DetailsDialog({
  type,
  header,
  onSave,
  onClose,
}: {
  type: PurchaseType;
  header: PurchaseHeader;
  onSave: (change: PurchaseHeader) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [discount, setDiscount] = useState(typing(header.discountAmount).replace(/^0$/, ''));
  const [mode, setMode] = useState<NonNullable<PurchaseHeader['paymentMode']> | ''>(
    header.paymentMode ?? '',
  );
  const [notes, setNotes] = useState(header.notes ?? '');
  const amount = discount.trim() === '' ? '0' : parseDecimalInput(discount);
  const wrong = amount === null || isNegative(amount);
  return (
    <Dialog
      title={t('details.title')}
      onClose={onClose}
      onSubmit={() => {
        if (wrong) return;
        onSave({
          ...(amount === (header.discountAmount ?? '0') ? {} : { discountAmount: amount }),
          paymentMode: mode || null,
          notes: notes.trim() || null,
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary">
            {t('action.save')}
          </Button>
        </>
      }
    >
      <AmountField
        autoFocus
        label={t('details.discount')}
        optional
        value={discount}
        error={wrong ? t('field.invalid') : undefined}
        onChange={setDiscount}
      />
      {type === 'FACTURE_FOURNISSEUR' && (
        <SelectField
          label={t('details.payment')}
          value={mode}
          options={[
            { value: '', label: t('details.unknown') },
            ...api.purchasePaymentMode.options.map((value) => ({
              value,
              label: t(`mode.${value}`),
            })),
          ]}
          onChange={setMode}
        />
      )}
      <TextAreaField
        label={t('details.notes')}
        optional
        rows={3}
        maxLength={2000}
        value={notes}
        onChange={(event) => {
          setNotes(event.target.value);
        }}
      />
    </Dialog>
  );
}

/** Suppliers round differently: what counts for the State is the TVA on their paper. */
export function PrintedTvaDialog({
  taxes,
  onSave,
  onClose,
}: {
  taxes: Purchase['taxes'];
  onSave: (tva: { tvaCode: string; tvaAmount: string }[]) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [typed, setTyped] = useState(() =>
    taxes.map(({ tvaCode, tvaRate, tvaAmount }) => ({
      tvaCode,
      tvaRate,
      text: typing(tvaAmount),
    })),
  );
  const parsed = typed.map((item) => parseDecimalInput(item.text));
  const wrong = (index: number) => {
    const value = parsed[index];
    return value == null || isNegative(value);
  };
  return (
    <Dialog
      title={t('tva.title')}
      onClose={onClose}
      onSubmit={() => {
        if (typed.some((_item, index) => wrong(index))) return;
        onSave(typed.map(({ tvaCode }, index) => ({ tvaCode, tvaAmount: parsed[index] ?? '0' })));
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary">
            {t('action.save')}
          </Button>
        </>
      }
    >
      <p>{t('tva.text')}</p>
      {typed.map((item, index) => (
        <AmountField
          key={item.tvaCode}
          autoFocus={index === 0}
          label={
            <>
              {t('column.vat')} <Rate value={item.tvaRate} />
            </>
          }
          value={item.text}
          error={wrong(index) ? t('field.invalid') : undefined}
          onChange={(text) => {
            setTyped(typed.map((other, at) => (at === index ? { ...other, text } : other)));
          }}
        />
      ))}
    </Dialog>
  );
}
