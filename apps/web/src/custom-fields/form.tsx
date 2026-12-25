import {
  api,
  type CustomField,
  type CustomFieldEntity,
  type CustomFieldValue,
  type CustomFieldValues,
} from '@zaki/contracts';
import { formatDate, formatQuantity, parseDecimalInput } from '@zaki/i18n';
import {
  allows,
  CheckField,
  CUSTOM_FIELDS,
  DateField,
  problemOf,
  SelectField,
  TextAreaField,
  TextField,
} from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useApi } from '../api.js';
import { compare } from '../decimal.js';
import { useSession } from '../session.js';
import { FULL, HALF, Part } from '../shared/form.js';
import { useNames } from '../shared/names.js';
import { useT, type T } from './messages.js';

/**
 * The fields a customer added, for any form:
 *
 *     const custom = useCustomFields('PARTNER', client);
 *     <CustomFieldsPart form={custom} error={update.error} readOnly={!mayEdit} />
 *     if (form.check() && custom.check()) update.mutate({ body: { ...changes, ...custom.body } });
 *
 * With no field, or without the feature, it shows nothing and sends nothing.
 */
export interface CustomFieldsForm {
  readonly fields: readonly CustomField[];
  readonly value: (field: CustomField) => CustomFieldValue;
  readonly set: (key: string, value: CustomFieldValue) => void;
  /** Spread it in the request. Empty when nothing was typed. */
  readonly body: { customFields?: CustomFieldValues };
  readonly isDirty: boolean;
  /** Shows what is wrong. False when the form must not be sent. */
  readonly check: () => boolean;
  readonly isChecked: boolean;
}

export function useCustomFields(
  entity: CustomFieldEntity,
  /** The saved record. Undefined for a new one, which starts with the proposed values. */
  record: { readonly customFields?: CustomFieldValues | undefined } | null | undefined,
  /** A draft may be saved without its required fields. */
  { isDraft = false }: { isDraft?: boolean } = {},
): CustomFieldsForm {
  const { access } = useSession();
  const list = useApi(
    api.customFields.list,
    { query: { entity } },
    { enabled: allows(CUSTOM_FIELDS, access) },
  );
  const fields = allows(CUSTOM_FIELDS, access) ? (list.data?.items ?? []) : [];
  return useFieldsForm(fields, record ? (record.customFields ?? {}) : null, isDraft);
}

/** The same form over fields that are already at hand. */
export function useFieldsForm(
  fields: readonly CustomField[],
  saved: CustomFieldValues | null,
  isDraft = false,
): CustomFieldsForm {
  const t = useT();
  const [typed, setTyped] = useState<CustomFieldValues>({});
  const [isChecked, setChecked] = useState(false);
  const value = (field: CustomField): CustomFieldValue =>
    typed[field.key] ?? (field.key in typed ? null : start(field));
  const start = (field: CustomField) => (saved ? (saved[field.key] ?? null) : field.defaultValue);

  const changed = fields.filter((field) => {
    // On a new record, an emptied field must be sent: left out, it takes the proposed value.
    if (!saved && field.key in typed) return true;
    const now = JSON.stringify(toWire(field, value(field)));
    return now !== JSON.stringify(saved?.[field.key] ?? null);
  });
  return {
    fields,
    value,
    set: (key, next) => {
      setTyped((current) => ({ ...current, [key]: next }));
    },
    body: changed.length
      ? {
          customFields: Object.fromEntries(
            changed.map((field) => [field.key, toWire(field, value(field))]),
          ),
        }
      : {},
    // A value that was only proposed is no work to lose.
    isDirty: changed.some((field) => field.key in typed),
    check: () => {
      // An old record without a field that became required can still change its price.
      if (saved && changed.length === 0) return true;
      setChecked(true);
      const isRight = fields.every((field) => problemIn(t, field, value(field), isDraft) === null);
      if (!isRight) focusFirstProblem();
      return isRight;
    },
    isChecked,
  };
}

const focusFirstProblem = () =>
  setTimeout(() => {
    const scope = document.querySelector('dialog[open]') ?? document;
    scope.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });

const isNumber = ({ type }: CustomField) => type === 'INTEGER' || type === 'DECIMAL';

/** Numbers stay as typed while they are typed. What cannot be read is sent as it is. */
function toWire(field: CustomField, value: CustomFieldValue): CustomFieldValue {
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '') return null;
    return isNumber(field) ? (parseDecimalInput(text) ?? text) : text;
  }
  return Array.isArray(value) && value.length === 0 ? null : value;
}

function problemIn(
  t: T,
  field: CustomField,
  value: CustomFieldValue,
  isDraft: boolean,
): string | null {
  const wire = toWire(field, value);
  if (wire === null) return field.isRequired && !isDraft ? t('field.required') : null;
  if (typeof wire !== 'string') return null;
  if (isNumber(field)) {
    const number = parseDecimalInput(wire);
    if (number === null || (field.type === 'INTEGER' && number.includes('.'))) {
      return t('field.invalid');
    }
    const { min, max } = field.rules;
    if ((min && compare(number, min) < 0) || (max && compare(number, max) > 0)) {
      return boundsOf(t, field) ?? null;
    }
  }
  if (field.type === 'DATE' && !/^\d{4}-\d\d-\d\d$/.test(wire)) return t('field.invalid');
  return null;
}

function boundsOf(t: T, { rules: { min, max } }: CustomField): string | undefined {
  if (min !== null && max !== null) {
    return t('form.range', { min: formatQuantity(min), max: formatQuantity(max) });
  }
  if (min !== null) return t('form.min', { min: formatQuantity(min) });
  if (max !== null) return t('form.max', { max: formatQuantity(max) });
  return undefined;
}

/** What the server found, for rules that changed since the form was opened. */
function serverProblem(t: T, field: CustomField, error: unknown): string | null {
  const code = problemOf(error).fields?.find(
    ({ path }) => path === `customFields.${field.key}`,
  )?.code;
  switch (code) {
    case undefined:
      return null;
    case 'required':
      return t('field.required');
    case 'too_long':
      return t('field.tooLong', { max: field.rules.maxLength ?? LENGTH[field.type] ?? 0 });
    case 'too_small':
    case 'too_large':
      return boundsOf(t, field) ?? t('field.invalid');
    case 'unknown_choice':
      return t('form.choice');
    default:
      return t('field.invalid');
  }
}
const LENGTH: Partial<Record<CustomField['type'], number>> = { TEXT: 240, LONG_TEXT: 2000 };

/** The inputs alone, for the grid of the form around them. */
export function CustomFieldsInputs({
  form,
  error,
  readOnly = false,
  isDraft = false,
  half,
  full,
}: {
  form: CustomFieldsForm;
  /** Of the request that saves the record. */
  error?: unknown;
  readOnly?: boolean;
  isDraft?: boolean;
  /** Classes of a short and of a long field in the grid. */
  half?: string;
  full?: string;
}) {
  const t = useT();
  return form.fields.map((field) => {
    const isWide = field.type === 'LONG_TEXT' || field.type === 'MULTI_SELECT';
    const problem =
      (error ? serverProblem(t, field, error) : null) ??
      (form.isChecked ? problemIn(t, field, form.value(field), isDraft) : null);
    return (
      <CustomFieldInput
        key={field.key}
        field={field}
        value={form.value(field)}
        readOnly={readOnly}
        className={isWide ? full : half}
        error={problem ?? undefined}
        onChange={(value) => {
          form.set(field.key, value);
        }}
      />
    );
  });
}

/** A part of a full-page form, or nothing at all. */
export function CustomFieldsPart(
  inputs: Pick<Parameters<typeof CustomFieldsInputs>[0], 'form' | 'error' | 'readOnly'>,
) {
  const t = useT();
  if (inputs.form.fields.length === 0) return null;
  return (
    <Part title={t('form.title')}>
      <CustomFieldsInputs {...inputs} half={HALF} full={FULL} />
    </Part>
  );
}

export function CustomFieldInput({
  field,
  value,
  onChange,
  readOnly = false,
  error,
  hint,
  label,
  className,
}: {
  field: CustomField;
  value: CustomFieldValue;
  onChange: (value: CustomFieldValue) => void;
  readOnly?: boolean;
  error?: string | undefined;
  hint?: string;
  /** Instead of the field's own name. */
  label?: string;
  className?: string | undefined;
}) {
  const t = useT();
  const name = useNames();
  const shell = {
    label: label ?? name(field.labelFr, field.labelAr),
    optional: !field.isRequired && !readOnly && label === undefined,
    error,
    className,
    hint: hint ?? boundsOf(t, field),
  };
  const text = typeof value === 'string' ? value : '';
  const typing = {
    value: text,
    readOnly,
    onChange: (event: { target: { value: string } }) => {
      onChange(event.target.value);
    },
  };
  switch (field.type) {
    case 'TEXT':
      return (
        <TextField
          {...shell}
          {...typing}
          dir="auto"
          autoComplete="off"
          maxLength={field.rules.maxLength ?? LENGTH.TEXT}
        />
      );
    case 'LONG_TEXT':
      return (
        <TextAreaField
          {...shell}
          {...typing}
          dir="auto"
          maxLength={field.rules.maxLength ?? LENGTH.LONG_TEXT}
        />
      );
    case 'INTEGER':
    case 'DECIMAL':
      return (
        <TextField
          {...shell}
          {...typing}
          // A saved `12.5` is shown the way it is typed: `12,5`.
          value={text.replace('.', ',')}
          code
          autoComplete="off"
          inputMode={field.type === 'INTEGER' ? 'numeric' : 'decimal'}
        />
      );
    case 'DATE':
      return <DateField {...shell} value={text} readOnly={readOnly} onChange={onChange} />;
    case 'BOOLEAN':
      return (
        <SelectField
          {...shell}
          disabled={readOnly}
          value={value === null ? '' : value ? 'yes' : 'no'}
          options={[
            // Empty and "no" are not the same answer.
            { value: '', label: readOnly ? '' : t('form.choose') },
            { value: 'yes', label: t('state.yes') },
            { value: 'no', label: t('state.no') },
          ]}
          onChange={(next) => {
            onChange(next === '' ? null : next === 'yes');
          }}
        />
      );
    case 'SELECT':
      return (
        <SelectField
          {...shell}
          disabled={readOnly}
          value={text}
          options={[
            { value: '', label: readOnly ? '' : t('form.choose') },
            ...choicesOf(field, text === '' ? [] : [text]).map((option) => ({
              value: option.value,
              label: name(option.labelFr, option.labelAr),
            })),
          ]}
          onChange={(next) => {
            onChange(next === '' ? null : next);
          }}
        />
      );
    case 'MULTI_SELECT': {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <fieldset
          className={className}
          aria-invalid={error ? true : undefined}
          tabIndex={error ? -1 : undefined}
        >
          <legend className="mb-1 text-label text-ink2">
            {shell.label}
            {shell.optional && <span className="text-ink3"> ({t('field.optional')})</span>}
          </legend>
          <div className="flex flex-wrap gap-x-6">
            {choicesOf(field, chosen).map((option) => (
              <CheckField
                key={option.value}
                label={name(option.labelFr, option.labelAr)}
                disabled={readOnly}
                checked={chosen.includes(option.value)}
                onChange={(on) => {
                  onChange(
                    on ? [...chosen, option.value] : chosen.filter((item) => item !== option.value),
                  );
                }}
              />
            ))}
          </div>
          {(error ?? hint) && (
            <p
              role={error ? 'alert' : undefined}
              className={error ? 'mt-1 text-label text-stamp' : 'mt-1 text-label text-ink2'}
            >
              {error ?? hint}
            </p>
          )}
        </fieldset>
      );
    }
  }
}

/** The choices, and those a record still holds after they were removed. */
const choicesOf = (field: CustomField, held: readonly string[]) => [
  ...field.options,
  ...held
    .filter((value) => !field.options.some((option) => option.value === value))
    .map((value) => ({ value, labelFr: value, labelAr: value })),
];

/** The filled ones, as label and text, for a page nobody edits. */
export function useCustomFacts(
  entity: CustomFieldEntity,
  record: { readonly customFields?: CustomFieldValues | undefined } | null | undefined,
): { label: string; value: ReactNode }[] {
  const t = useT();
  const name = useNames();
  const form = useCustomFields(entity, record ?? {});
  return form.fields.flatMap((field) => {
    const value = form.value(field);
    if (value === null || value === '') return [];
    const read = (item: string): string => {
      const option = field.options.find((choice) => choice.value === item);
      if (option) return name(option.labelFr, option.labelAr);
      if (field.type === 'DATE') return formatDate(item);
      return isNumber(field) ? formatQuantity(item) : item;
    };
    const text =
      typeof value === 'boolean'
        ? t(value ? 'state.yes' : 'state.no')
        : Array.isArray(value)
          ? value.map(read).join(' · ')
          : read(value);
    return [{ label: name(field.labelFr, field.labelAr), value: <bdi key="v">{text}</bdi> }];
  });
}
