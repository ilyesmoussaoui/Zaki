import {
  api,
  CUSTOM_FIELD_TYPES,
  type CustomField,
  type CustomFieldEntity,
  type CustomFieldType,
  type CustomFieldValue,
} from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import {
  Button,
  CheckField,
  Dialog,
  ErrorNotice,
  Figure,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { useRef, useState } from 'react';
import { useAction } from '../api.js';
import { useNames } from '../shared/names.js';
import { CustomFieldInput } from './form.js';
import { useT } from './messages.js';

interface Choice {
  id: number;
  /** Absent until it is saved. */
  value?: string;
  labelFr: string;
  labelAr: string;
}
/** An empty line at the end is only an invitation to type. */
const isFilled = ({ labelFr, labelAr }: Choice) => labelFr.trim() !== '' || labelAr.trim() !== '';
const number = (typed: string) =>
  typed.trim() === '' ? null : (parseDecimalInput(typed) ?? typed);

export function EditFieldDialog({
  entity,
  field,
  onClose,
}: {
  entity: CustomFieldEntity;
  /** Null for a new one. */
  field: CustomField | null;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const [type, setType] = useState<CustomFieldType>(field?.type ?? 'TEXT');
  const [labelFr, setLabelFr] = useState(field?.labelFr ?? '');
  const [labelAr, setLabelAr] = useState(field?.labelAr ?? '');
  const nextId = useRef(field?.options.length ?? 0);
  const blank = (): Choice => ({ id: nextId.current++, labelFr: '', labelAr: '' });
  const [choices, setChoices] = useState<readonly Choice[]>(() =>
    field?.options.length
      ? field.options.map((option, id) => ({ ...option, id }))
      : [blank(), blank()],
  );
  const [min, setMin] = useState(field?.rules.min?.replace('.', ',') ?? '');
  const [max, setMax] = useState(field?.rules.max?.replace('.', ',') ?? '');
  const [maxLength, setMaxLength] = useState(field?.rules.maxLength?.toString() ?? '');
  const [proposed, setProposed] = useState<CustomFieldValue>(field?.defaultValue ?? null);
  const [isRequired, setRequired] = useState(field?.isRequired ?? false);
  const [showOnPrint, setShowOnPrint] = useState(field?.showOnPrint ?? false);

  const isChoice = type === 'SELECT' || type === 'MULTI_SELECT';
  const isNumber = type === 'INTEGER' || type === 'DECIMAL';
  const isText = type === 'TEXT' || type === 'LONG_TEXT';
  const filled = isChoice ? choices.filter(isFilled) : [];
  const body = {
    labelFr,
    labelAr,
    options: filled.map(({ value, labelFr: fr, labelAr: ar }) => ({
      ...(value === undefined ? {} : { value }),
      labelFr: fr,
      labelAr: ar,
    })),
    rules: {
      min: isNumber ? number(min) : null,
      max: isNumber ? number(max) : null,
      maxLength:
        isText && maxLength.trim() !== ''
          ? Number(maxLength.replace(/\D/g, '') || Number.NaN)
          : null,
    },
    defaultValue:
      isNumber && typeof proposed === 'string'
        ? number(proposed)
        : proposed === ''
          ? null
          : proposed,
    isRequired,
    showOnPrint,
  };
  const createForm = useFormCheck(api.customFields.create.body, { ...body, entity, type });
  const editForm = useFormCheck(api.customFields.update.body, {
    ...body,
    version: field?.version ?? 1,
  });
  const [isTried, setTried] = useState(false);

  const refresh = [api.customFields.list];
  const done = (message: 'fields.saved' | 'fields.retired') => () => {
    onClose();
    toast(t(message));
  };
  const create = useAction(api.customFields.create, { refresh, onDone: done('fields.saved') });
  const update = useAction(api.customFields.update, { refresh, onDone: done('fields.saved') });
  const retire = useAction(api.customFields.archive, { refresh, onDone: done('fields.retired') });
  const failure = create.error ?? update.error ?? retire.error;
  const errors = { ...useServerFieldErrors(failure), ...(field ? editForm : createForm).errors };

  const submit = () => {
    setTried(true);
    if (isChoice && filled.length === 0) return;
    if (field) {
      const checked = editForm.check();
      if (checked) update.mutate({ params: { id: field.id }, body: checked });
    } else {
      const checked = createForm.check();
      if (checked) create.mutate({ body: checked });
    }
  };
  const setChoice = (id: number, change: Partial<Choice>) => {
    setChoices(choices.map((choice) => (choice.id === id ? { ...choice, ...change } : choice)));
  };
  const arabic = { dir: 'rtl', lang: 'ar' } as const;

  return (
    <Dialog
      wide
      title={field ? name(field.labelFr, field.labelAr) : t('fields.new')}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          {field && (
            <Button
              variant="danger"
              className="me-auto"
              busy={retire.isPending}
              onClick={() => {
                retire.mutate({ params: { id: field.id }, body: { version: field.version } });
              }}
            >
              {t('edit.retire')}
            </Button>
          )}
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('edit.labelFr')}
          dir="ltr"
          lang="fr"
          autoFocus
          maxLength={160}
          value={labelFr}
          error={errors.labelFr}
          onChange={(event) => {
            setLabelFr(event.target.value);
          }}
        />
        <TextField
          label={t('edit.labelAr')}
          {...arabic}
          maxLength={160}
          value={labelAr}
          error={errors.labelAr}
          onChange={(event) => {
            setLabelAr(event.target.value);
          }}
        />
        <SelectField
          className="sm:col-span-2"
          label={t('edit.type')}
          disabled={field !== null}
          hint={field ? t('edit.typeFixed') : undefined}
          value={type}
          options={CUSTOM_FIELD_TYPES.map((value) => ({ value, label: t(`type.${value}`) }))}
          onChange={(next) => {
            setType(next);
            setProposed(null);
          }}
        />
      </div>

      {isChoice && (
        <fieldset>
          <legend className="w-full border-b border-ink pb-1.5 font-semibold">
            {t('edit.choices')}
          </legend>
          <ul className="max-h-[34vh] overflow-y-auto">
            {choices.map((choice, index) => {
              const n = index + 1;
              const at = filled.indexOf(choice);
              return (
                <li
                  key={choice.id}
                  className="grid grid-cols-[1fr_1fr_auto] items-start gap-2 border-b border-rule2 px-0.5 py-1.5"
                >
                  <ChoiceInput
                    label={t('edit.choiceFr', { n })}
                    value={choice.labelFr}
                    dir="ltr"
                    invalid={errors[`options.${at}.labelFr`]}
                    onChange={(value) => {
                      setChoice(choice.id, { labelFr: value });
                    }}
                  />
                  <ChoiceInput
                    label={t('edit.choiceAr', { n })}
                    value={choice.labelAr}
                    dir="rtl"
                    invalid={errors[`options.${at}.labelAr`]}
                    onChange={(value) => {
                      setChoice(choice.id, { labelAr: value });
                    }}
                  />
                  <Button
                    variant="quiet"
                    aria-label={t('edit.removeChoice', { n })}
                    onClick={() => {
                      setChoices(choices.filter((item) => item !== choice));
                    }}
                  >
                    {t('action.remove')}
                  </Button>
                </li>
              );
            })}
          </ul>
          {isTried && filled.length === 0 && (
            <p role="alert" className="mt-1.5 text-label text-stamp">
              {t('edit.noChoices')}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <Button
              onClick={() => {
                setChoices([...choices, blank()]);
              }}
            >
              {t('edit.addChoice')}
            </Button>
            {field && <p className="text-label text-ink2">{t('edit.choicesHint')}</p>}
          </div>
        </fieldset>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {isNumber &&
          (
            [
              ['min', min, setMin],
              ['max', max, setMax],
            ] as const
          ).map(([key, value, set]) => (
            <TextField
              key={key}
              label={t(`edit.${key}`)}
              optional
              code
              inputMode="decimal"
              autoComplete="off"
              value={value}
              error={errors[`rules.${key}`]}
              onChange={(event) => {
                set(event.target.value);
              }}
            />
          ))}
        {isText && (
          <TextField
            label={t('edit.maxLength')}
            optional
            code
            inputMode="numeric"
            autoComplete="off"
            value={maxLength}
            error={errors['rules.maxLength']}
            onChange={(event) => {
              setMaxLength(event.target.value);
            }}
          />
        )}
        {/* New choices have no value yet, so none of them can be proposed before they are saved. */}
        {(!isChoice || field) && (
          <CustomFieldInput
            className={isNumber || type === 'MULTI_SELECT' ? 'sm:col-span-2' : undefined}
            label={t('edit.default')}
            hint={t('edit.defaultHint')}
            error={errors.defaultValue}
            field={{
              ...(field ?? NEW),
              type,
              options: filled.flatMap(({ value, labelFr: fr, labelAr: ar }) =>
                value === undefined ? [] : [{ value, labelFr: fr, labelAr: ar }],
              ),
            }}
            value={proposed}
            onChange={setProposed}
          />
        )}
      </div>

      <div className="grid gap-x-4 border-t border-rule2 pt-2 sm:grid-cols-2">
        <CheckField
          label={t('edit.required')}
          hint={t(`edit.requiredHint.${entity}`)}
          checked={isRequired}
          onChange={setRequired}
        />
        <CheckField
          label={t('edit.print')}
          hint={t(`edit.printHint.${entity}`)}
          checked={showOnPrint}
          onChange={setShowOnPrint}
        />
      </div>
      {field && (
        <p className="text-label text-ink2">
          {t('edit.key')} <Figure>{`{{custom.${field.key}}}`}</Figure>
        </p>
      )}
    </Dialog>
  );
}

const NEW: CustomField = {
  ...{ id: '', entity: 'PRODUCT', key: '', type: 'TEXT', labelFr: '', labelAr: '', version: 1 },
  ...{ options: [], rules: { min: null, max: null, maxLength: null }, defaultValue: null },
  ...{ isRequired: false, showOnPrint: false, isArchived: false },
};

function ChoiceInput({
  label,
  value,
  dir,
  invalid,
  onChange,
}: {
  label: string;
  value: string;
  dir: 'ltr' | 'rtl';
  invalid: string | undefined;
  onChange: (value: string) => void;
}) {
  const t = useT();
  return (
    <TextField
      aria-label={label}
      label={<span className="sr-only">{label}</span>}
      dir={dir}
      lang={dir === 'rtl' ? 'ar' : 'fr'}
      placeholder={t(dir === 'rtl' ? 'language.ar' : 'language.fr')}
      maxLength={160}
      value={value}
      error={invalid}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}
