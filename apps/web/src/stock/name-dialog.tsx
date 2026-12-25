import {
  Button,
  Dialog,
  ErrorNotice,
  TextField,
  useFormCheck,
  useServerFieldErrors,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useState } from 'react';
import { useAction } from '../api.js';
import { useT } from './messages.js';

/** `ÉPICERIE SÈCHE` → `EPICERIE-SECHE`: a code nobody has to think about. */
export const codeFrom = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);

/** Creates a family or a brand without leaving the product. */
export function NameDialog({
  what,
  onCreated,
  onClose,
}: {
  what: 'family' | 'brand';
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [nameFr, setNameFr] = useState('');
  const [nameAr, setNameAr] = useState('');
  const isFamily = what === 'family';
  const familyForm = useFormCheck(api.productFamilies.create.body, {
    code: codeFrom(nameFr),
    nameFr,
    nameAr: nameAr.trim() || null,
  });
  const brandForm = useFormCheck(api.brands.create.body, { name: nameFr });
  const done = (created: { id: string }) => {
    onCreated(created.id);
  };
  const family = useAction(api.productFamilies.create, {
    refresh: [api.productFamilies.list],
    onDone: done,
  });
  const brand = useAction(api.brands.create, { refresh: [api.brands.list], onDone: done });
  const failure = family.error ?? brand.error;
  const errors = {
    ...useServerFieldErrors(failure),
    ...(isFamily ? familyForm.errors : brandForm.errors),
  };
  return (
    <Dialog
      title={t(isFamily ? 'product.newFamily' : 'product.newBrand')}
      onClose={onClose}
      onSubmit={() => {
        if (isFamily) {
          const body = familyForm.check();
          if (body) family.mutate({ body });
        } else {
          const body = brandForm.check();
          if (body) brand.mutate({ body });
        }
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={family.isPending || brand.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <TextField
        autoFocus
        label={t(isFamily ? 'pack.nameFr' : 'field.name')}
        value={nameFr}
        error={errors.nameFr ?? errors.name ?? errors.code}
        onChange={(event) => {
          setNameFr(event.target.value);
        }}
      />
      {isFamily && (
        <TextField
          label={t('pack.nameAr')}
          optional
          dir="rtl"
          lang="ar"
          value={nameAr}
          onChange={(event) => {
            setNameAr(event.target.value);
          }}
        />
      )}
    </Dialog>
  );
}
