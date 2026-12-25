import {
  api,
  CUSTOM_FIELD_ENTITIES,
  MAX_CUSTOM_FIELDS,
  type CustomField,
  type CustomFieldEntity,
} from '@zaki/contracts';
import {
  Button,
  Chip,
  EmptyState,
  ErrorNotice,
  LoadingLine,
  Section,
  Segmented,
  useLocale,
  useShortcuts,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { SettingsSheet } from '../screens/settings-tabs.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { EditFieldDialog } from './edit-dialog.js';
import { CustomFieldsInputs, useFieldsForm } from './form.js';
import { useT } from './messages.js';

export function CustomFieldsScreen() {
  const t = useT();
  const { can } = useSession();
  const [entity, setEntity] = useState<CustomFieldEntity>('PRODUCT');
  const [editing, setEditing] = useState<CustomField | 'new' | null>(null);
  const list = useApi(api.customFields.list, { query: { entity, archived: 'true' } });
  const mayEdit = can(api.customFields.create);
  const active = list.data?.items.filter((field) => !field.isArchived) ?? [];
  const retired = list.data?.items.filter((field) => field.isArchived) ?? [];
  const isFull = active.length >= MAX_CUSTOM_FIELDS;
  const add = () => {
    setEditing('new');
  };
  useShortcuts(mayEdit && !isFull ? [{ combo: 'F3', label: t('fields.new'), run: add }] : []);

  return (
    <SettingsSheet>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Segmented
          label={t('fields.for')}
          value={entity}
          options={CUSTOM_FIELD_ENTITIES.map((value) => ({ value, label: t(`entity.${value}`) }))}
          onChange={setEntity}
        />
        {mayEdit && (
          <span className="flex items-center gap-3">
            {isFull && (
              <span className="text-label text-ink2">
                {t('fields.full', { max: MAX_CUSTOM_FIELDS })}
              </span>
            )}
            <Button combo="F3" disabled={isFull} onClick={add}>
              {t('fields.new')}
            </Button>
          </span>
        )}
      </div>
      <p className="mb-4 max-w-[70ch] text-ink2">{t('fields.intro')}</p>
      <LoadingLine active={list.isFetching} />
      {list.error && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && active.length === 0 && (
        <EmptyState title={t(`fields.none.${entity}`)}>{t(`fields.example.${entity}`)}</EmptyState>
      )}
      {active.length > 0 && (
        <div className="grid items-start gap-x-10 gap-y-8 min-[1100px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <FieldList entity={entity} fields={active} mayEdit={mayEdit} onEdit={setEditing} />
          <FormPreview key={entity} fields={active} />
        </div>
      )}
      {retired.length > 0 && <RetiredFields fields={retired} mayEdit={mayEdit && !isFull} />}
      {editing && (
        <EditFieldDialog
          entity={entity}
          field={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </SettingsSheet>
  );
}

function FieldList({
  entity,
  fields,
  mayEdit,
  onEdit,
}: {
  entity: CustomFieldEntity;
  fields: readonly CustomField[];
  mayEdit: boolean;
  onEdit: (field: CustomField) => void;
}) {
  const t = useT();
  const name = useNames();
  const { locale } = useLocale();
  const reorder = useAction(api.customFields.reorder, { refresh: [api.customFields.list] });
  // The new order shows at once, and gives way to what the server answers.
  const ids = reorder.isPending ? reorder.variables.body.ids : null;
  const shown = ids ? ids.flatMap((id) => fields.find((field) => field.id === id) ?? []) : fields;
  const move = (index: number, step: -1 | 1) => {
    const next = shown.map((field) => field.id);
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(index + step, 0, moved);
    reorder.mutate({ body: { entity, ids: next } });
  };
  return (
    <div>
      {reorder.error && <ErrorNotice className="mb-3" error={reorder.error} />}
      <ol className="border-t border-ink">
        {shown.map((field, index) => {
          const label = name(field.labelFr, field.labelAr);
          const other = locale === 'ar' ? field.labelFr : field.labelAr;
          return (
            <li
              key={field.id}
              className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule2 py-1.5 hover:bg-well"
            >
              <div className="min-w-0 flex-1 basis-[220px]">
                <p className="flex flex-wrap items-baseline gap-x-2.5">
                  <bdi className="font-semibold">{label}</bdi>
                  {other !== label && (
                    <bdi className="text-ink2" lang={locale === 'ar' ? 'fr' : 'ar'}>
                      {other}
                    </bdi>
                  )}
                </p>
                <p className="text-label text-ink2">{t(`type.${field.type}`)}</p>
              </div>
              <span className="flex gap-1.5">
                {field.isRequired && <Chip tone="warn">{t('fields.required')}</Chip>}
                {field.showOnPrint && <Chip>{t('fields.printed')}</Chip>}
              </span>
              {mayEdit && (
                <span className="flex items-center gap-1">
                  <MoveButton
                    label={t('fields.up', { name: label })}
                    disabled={index === 0 || reorder.isPending}
                    onClick={() => {
                      move(index, -1);
                    }}
                    path="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                  />
                  <MoveButton
                    label={t('fields.down', { name: label })}
                    disabled={index === shown.length - 1 || reorder.isPending}
                    onClick={() => {
                      move(index, 1);
                    }}
                    path="M8 3v10M3.5 8.5 8 13l4.5-4.5"
                  />
                  <Button
                    variant="quiet"
                    className="ms-1"
                    aria-label={t('fields.edit', { name: label })}
                    onClick={() => {
                      onEdit(field);
                    }}
                  >
                    {t('action.edit')}
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function MoveButton({
  label,
  disabled,
  onClick,
  path,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  path: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      className="grid size-9 place-items-center rounded-paper text-ink2 hover:bg-rule2 hover:text-ink disabled:invisible"
      onClick={onClick}
    >
      <svg viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-[1.6]" aria-hidden>
        <path d={path} />
      </svg>
    </button>
  );
}

/** The very inputs of the real forms, so what is seen here is what the team gets. */
function FormPreview({ fields }: { fields: readonly CustomField[] }) {
  const t = useT();
  const form = useFieldsForm(fields, null);
  return (
    <section className="bg-well px-5 py-4">
      <h2 className="font-semibold">{t('fields.preview')}</h2>
      <p className="mb-4 text-label text-ink2">{t('fields.previewHint')}</p>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <CustomFieldsInputs form={form} full="sm:col-span-2" />
      </div>
    </section>
  );
}

function RetiredFields({ fields, mayEdit }: { fields: readonly CustomField[]; mayEdit: boolean }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const restore = useAction(api.customFields.restore, {
    refresh: [api.customFields.list],
    onDone: () => {
      toast(t('fields.restored'));
    },
  });
  return (
    <Section className="mt-8" title={t('fields.retiredList')} hint={t('fields.retiredHint')}>
      {restore.error && <ErrorNotice error={restore.error} />}
      <ul>
        {fields.map((field) => (
          <li
            key={field.id}
            className="flex min-h-11 items-center justify-between gap-4 border-b border-rule2"
          >
            <span className="min-w-0">
              <bdi>{name(field.labelFr, field.labelAr)}</bdi>{' '}
              <span className="text-label text-ink2">{t(`type.${field.type}`)}</span>
            </span>
            {mayEdit && (
              <Button
                variant="quiet"
                busy={restore.isPending}
                onClick={() => {
                  restore.mutate({ params: { id: field.id }, body: { version: field.version } });
                }}
              >
                {t('fields.restore')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
