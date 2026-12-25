import { platform } from '@zaki/contracts';
import { WILAYAS } from '@zaki/i18n';
import { SelectField, TextField, useLocale } from '@zaki/ui';
import type { z } from 'zod';
import { useT } from './messages.js';

export type DossierInput = z.input<typeof platform.dossierInput>;
export type DossierDraft = {
  [
    Key in
      | 'code'
      | 'legalName'
      | 'legalNameAr'
      | 'rc'
      | 'nif'
      | 'nis'
      | 'ai'
      | 'address'
      | 'wilayaCode'
      | 'phone'
  ]: string;
} & {
  legalForm: DossierInput['legalForm'] | '';
  taxRegime: NonNullable<DossierInput['taxRegime']>;
};

export const EMPTY_DOSSIER: DossierDraft = {
  code: 'SIEGE',
  legalName: '',
  legalNameAr: '',
  legalForm: '',
  taxRegime: 'REEL',
  rc: '',
  nif: '',
  nis: '',
  ai: '',
  address: '',
  wilayaCode: '',
  phone: '',
};

export const dossierBody = (draft: DossierDraft) => ({
  ...draft,
  legalNameAr: draft.legalNameAr.trim() || null,
  phone: draft.phone.trim() || null,
});

export function useWilayaOptions() {
  const { locale } = useLocale();
  return Object.entries(WILAYAS)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, name]) => ({
      value,
      label: `${value} ${name[locale === 'ar' ? 'ar' : 'fr']}`,
    }));
}

const digits = (value: string) => value.replace(/\D/g, '').length;

/** The identity printed on every document of the company: decree 05-468. */
export function DossierFields({
  value,
  onChange,
  errors,
  prefix = '',
}: {
  value: DossierDraft;
  onChange: (value: DossierDraft) => void;
  errors: Record<string, string>;
  prefix?: string;
}) {
  const t = useT();
  const wilayas = useWilayaOptions();
  const text = (key: Exclude<keyof DossierDraft, 'legalForm' | 'taxRegime'>) => ({
    value: value[key],
    error: errors[`${prefix}${key}`],
    onChange: (event: { target: { value: string } }) => {
      onChange({ ...value, [key]: event.target.value });
    },
  });
  // Official formats have exceptions, so an unusual length warns and never blocks.
  const nifLength = digits(value.nif);
  const nisLength = digits(value.nis);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <TextField label={t('legal.name')} {...text('legalName')} />
      <TextField label={t('legal.nameAr')} optional dir="rtl" lang="ar" {...text('legalNameAr')} />
      <SelectField
        label={t('legal.form')}
        value={value.legalForm}
        placeholder={t('form.choose')}
        error={errors[`${prefix}legalForm`]}
        options={platform.legalForm.options.map((item) => ({
          value: item,
          label: t(`form.${item}`),
        }))}
        onChange={(legalForm) => {
          onChange({ ...value, legalForm });
        }}
      />
      <SelectField
        label={t('legal.regime')}
        value={value.taxRegime}
        options={platform.taxRegime.options.map((item) => ({
          value: item,
          label: t(`regime.${item}`),
        }))}
        onChange={(taxRegime) => {
          onChange({ ...value, taxRegime });
        }}
      />
      <TextField code label={t('legal.rc')} {...text('rc')} />
      <TextField
        code
        label={t('legal.nif')}
        inputMode="numeric"
        warning={
          nifLength > 0 && nifLength !== 15 && nifLength !== 20
            ? t('dossier.nifLength', { count: nifLength })
            : undefined
        }
        {...text('nif')}
      />
      <TextField
        code
        label={t('legal.nis')}
        inputMode="numeric"
        warning={
          nisLength > 0 && nisLength !== 15
            ? t('dossier.nisLength', { count: nisLength })
            : undefined
        }
        {...text('nis')}
      />
      <TextField code label={t('legal.ai')} {...text('ai')} />
      <TextField
        className="sm:col-span-2"
        label={t('legal.address')}
        dir="auto"
        {...text('address')}
      />
      <SelectField
        label={t('legal.wilaya')}
        value={value.wilayaCode}
        placeholder={t('form.choose')}
        error={errors[`${prefix}wilayaCode`]}
        options={wilayas}
        onChange={(wilayaCode) => {
          onChange({ ...value, wilayaCode });
        }}
      />
      <TextField code type="tel" label={t('contact.phone')} optional {...text('phone')} />
    </div>
  );
}
