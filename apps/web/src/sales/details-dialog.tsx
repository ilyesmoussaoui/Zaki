import { Button, Dialog, TextAreaField, TextField } from '@zaki/ui';
import { formatQuantity, parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { CustomFieldsInputs, useCustomFields } from '../custom-fields/form.js';
import { compare, isZero } from '../decimal.js';
import type { DocumentType, SalesDocument } from './documents.js';
import type { HeaderChange } from './draft.js';
import { useT } from './messages.js';

/** What a paper may also carry: the client's order, the truck, a discount on everything. */
export function DetailsDialog({
  type,
  document,
  header,
  error,
  onSave,
  onClose,
}: {
  type: DocumentType;
  document: SalesDocument | null;
  header: HeaderChange;
  /** Why the paper could not be validated, when a field here is the reason. */
  error?: unknown;
  onSave: (change: HeaderChange) => void;
  onClose: () => void;
}) {
  const t = useT();
  const start = (
    key:
      | 'customerOrderRef'
      | 'deliveryAddress'
      | 'vehiclePlate'
      | 'driverName'
      | 'driverIdNumber'
      | 'notes'
      | 'internalNotes',
  ) => (key in header ? header[key] : document?.[key]) ?? '';
  const [discount, setDiscount] = useState(() => {
    if (document && !isZero(document.globalDiscountRate))
      return `${formatQuantity(document.globalDiscountRate)} %`;
    if (document && !isZero(document.totals.globalDiscount))
      return formatQuantity(document.totals.globalDiscount);
    return '';
  });
  const known = document ?? (header.customFields ? {} : null);
  const custom = useCustomFields(
    'SALES_DOCUMENT',
    known && { customFields: { ...document?.customFields, ...header.customFields } },
    { isDraft: true },
  );
  const [wrong, setWrong] = useState(false);
  const [texts, setTexts] = useState({
    customerOrderRef: start('customerOrderRef'),
    deliveryAddress: start('deliveryAddress'),
    vehiclePlate: start('vehiclePlate'),
    driverName: start('driverName'),
    driverIdNumber: start('driverIdNumber'),
    notes: start('notes'),
    internalNotes: start('internalNotes'),
  });
  const field = (key: keyof typeof texts) => ({
    value: texts[key],
    onChange: (event: { target: { value: string } }) => {
      setTexts({ ...texts, [key]: event.target.value });
    },
  });
  const moves = type === 'BL' || type === 'FACTURE';

  const submit = () => {
    const isRate = discount.includes('%');
    const value =
      discount.trim() === '' ? '0' : parseDecimalInput(discount.replace('%', '').trim());
    if (value === null || value.startsWith('-') || (isRate && compare(value, '100') > 0)) {
      setWrong(true);
      return;
    }
    if (!custom.check()) return;
    const kept = Object.fromEntries(
      Object.entries(texts).map(([key, text]) => [key, text.trim() || null]),
    );
    onSave({
      ...kept,
      ...(custom.body.customFields
        ? { customFields: { ...header.customFields, ...custom.body.customFields } }
        : {}),
      ...(isRate ? { globalDiscountRate: value } : { globalDiscountAmount: value }),
    });
  };
  return (
    <Dialog
      wide
      title={t('details.title')}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary">
            {t('action.confirm')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('details.discount')}
          hint={t('details.discountHint')}
          code
          value={discount}
          error={wrong ? t('field.invalid') : undefined}
          onChange={(event) => {
            setDiscount(event.target.value);
            setWrong(false);
          }}
        />
        <TextField
          label={t('details.orderRef')}
          code
          maxLength={80}
          {...field('customerOrderRef')}
        />
        {moves && (
          <>
            <TextField label={t('details.plate')} code maxLength={30} {...field('vehiclePlate')} />
            <TextField label={t('details.driver')} maxLength={160} {...field('driverName')} />
            {type === 'BL' && (
              <TextField
                label={t('details.driverId')}
                hint={t('details.driverIdHint')}
                code
                maxLength={40}
                {...field('driverIdNumber')}
              />
            )}
          </>
        )}
        <TextField label={t('details.address')} maxLength={1000} {...field('deliveryAddress')} />
        <CustomFieldsInputs form={custom} error={error} isDraft full="sm:col-span-2" />
      </div>
      <TextAreaField label={t('details.notes')} maxLength={4000} {...field('notes')} />
      <TextAreaField
        label={t('details.internal')}
        hint={t('details.internalHint')}
        maxLength={4000}
        rows={2}
        {...field('internalNotes')}
      />
    </Dialog>
  );
}
