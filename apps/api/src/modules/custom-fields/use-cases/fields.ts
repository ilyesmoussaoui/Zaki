import {
  MAX_CUSTOM_FIELDS,
  type api,
  type CustomField,
  type CustomFieldEntity,
  type CustomFieldOption,
  type CustomFieldType,
  type CustomFieldValue,
} from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type Database, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../platform/kernel/index.js';
import { checkValue, freeKey, keyFrom, type FieldDefinition } from '../domain/fields.js';
import {
  activeFields,
  insertField,
  listFields,
  lockFields,
  readField,
  updateField,
} from '../repository.js';

type Contract = typeof api.customFields;
type Options = NonNullable<z.output<Contract['create']['body']>['options']>;

const invalid = (path: string, code: string) =>
  new AppError('request.invalid', { fields: [{ path, code }] });

const HAS_OPTIONS: ReadonlySet<CustomFieldType> = new Set(['SELECT', 'MULTI_SELECT']);
const IS_NUMBER: ReadonlySet<CustomFieldType> = new Set(['INTEGER', 'DECIMAL']);
const IS_TEXT: ReadonlySet<CustomFieldType> = new Set(['TEXT', 'LONG_TEXT']);

/** New choices get a value. Known ones keep theirs, because records hold it. */
function withValues(options: Options): CustomFieldOption[] {
  const taken = new Set(options.flatMap((option) => option.value ?? []));
  return options.map(({ value, labelFr, labelAr }) => {
    const chosen = value ?? freeKey(keyFrom(labelFr), taken);
    taken.add(chosen);
    return { value: chosen, labelFr, labelAr };
  });
}

/** Refuses settings that contradict each other or the type. */
function checked<T extends FieldDefinition & { defaultValue: CustomFieldValue }>(field: T): T {
  const { type, options, rules, defaultValue } = field;
  if (HAS_OPTIONS.has(type)) {
    if (options.length === 0) throw invalid('options', 'required');
    if (new Set(options.map((option) => option.value)).size !== options.length) {
      throw invalid('options', 'taken');
    }
  } else if (options.length) throw invalid('options', 'unsupported');
  if (!IS_NUMBER.has(type) && (rules.min !== null || rules.max !== null)) {
    throw invalid('rules.min', 'unsupported');
  }
  if (!IS_TEXT.has(type) && rules.maxLength !== null) {
    throw invalid('rules.maxLength', 'unsupported');
  }
  if (rules.min !== null && rules.max !== null && D(rules.min).greaterThan(rules.max)) {
    throw invalid('rules.max', 'too_small');
  }
  const value = checkValue(field, defaultValue);
  if ('problem' in value) throw invalid('defaultValue', value.problem);
  return { ...field, defaultValue: value.value };
}

const NO_RULES = { min: null, max: null, maxLength: null };

export function createFieldUseCases({ db }: { db: Database }) {
  const change = (
    ctx: TenantContext,
    id: string,
    version: number,
    action: string,
    apply: (tx: TenantTx, field: CustomField) => CustomField | Promise<CustomField>,
  ) =>
    db.withTenant(ctx, async (tx) => {
      const entity = (await readField(tx, ctx.tenantId, id)).entity;
      await lockFields(tx, ctx.tenantId, entity);
      const before = await readField(tx, ctx.tenantId, id);
      if (before.version !== version) throw new AppError('resource.version_conflict');
      const after = await apply(tx, before);
      await updateField(tx, ctx.tenantId, after, ctx.now);
      await recordAudit(tx, ctx, {
        action: `custom_fields.field.${action}`,
        entityType: 'custom_field_definition',
        entityId: id,
        before,
        after,
      });
      return readField(tx, ctx.tenantId, id);
    });

  const mustHaveRoom = async (tx: TenantTx, tenantId: string, entity: CustomFieldEntity) => {
    if ((await activeFields(tx, tenantId, entity)).length >= MAX_CUSTOM_FIELDS) {
      throw new AppError('custom_fields.too_many', { params: { max: MAX_CUSTOM_FIELDS } });
    }
  };

  return {
    list: (ctx: TenantContext, query: z.output<Contract['list']['query']>) =>
      db.withTenant(ctx, async (tx) => ({
        items: await listFields(tx, ctx.tenantId, {
          entity: query.entity,
          withArchived: query.archived === 'true',
        }),
      })),

    async create(tx: TenantTx, ctx: TenantContext, body: z.output<Contract['create']['body']>) {
      const { tenantId } = ctx;
      const { entity, type } = body;
      await lockFields(tx, tenantId, entity);
      await mustHaveRoom(tx, tenantId, entity);
      const taken = new Set(
        (await listFields(tx, tenantId, { entity, withArchived: true })).map((field) => field.key),
      );
      if (body.key && taken.has(body.key)) throw new AppError('custom_fields.key_taken');
      const field = checked({
        entity,
        type,
        key: body.key ?? freeKey(keyFrom(body.labelFr), taken),
        labelFr: body.labelFr,
        labelAr: body.labelAr,
        options: withValues(body.options ?? []),
        rules: body.rules ?? NO_RULES,
        defaultValue: body.defaultValue ?? null,
        isRequired: body.isRequired ?? false,
        showInList: body.showInList ?? false,
        showOnPrint: body.showOnPrint ?? false,
      });
      const id = await insertField(tx, tenantId, field);
      await recordAudit(tx, ctx, {
        action: 'custom_fields.field.created',
        entityType: 'custom_field_definition',
        entityId: id,
        after: field,
      });
      return readField(tx, tenantId, id);
    },

    update: (
      ctx: TenantContext,
      id: string,
      { version, ...body }: z.output<Contract['update']['body']>,
    ) =>
      change(ctx, id, version, 'updated', (_tx, field) => {
        const { options, defaultValue } = body;
        return checked<CustomField>({
          ...field,
          labelFr: body.labelFr ?? field.labelFr,
          labelAr: body.labelAr ?? field.labelAr,
          options: options ? withValues(options) : field.options,
          rules: body.rules ?? field.rules,
          // Null empties it.
          defaultValue: defaultValue === undefined ? field.defaultValue : defaultValue,
          isRequired: body.isRequired ?? field.isRequired,
          showInList: body.showInList ?? field.showInList,
          showOnPrint: body.showOnPrint ?? field.showOnPrint,
        });
      }),

    archive: (ctx: TenantContext, id: string, version: number) =>
      change(ctx, id, version, 'archived', (_tx, field) => ({ ...field, isArchived: true })),

    restore: (ctx: TenantContext, id: string, version: number) =>
      change(ctx, id, version, 'restored', async (tx, field) => {
        if (field.isArchived) await mustHaveRoom(tx, ctx.tenantId, field.entity);
        return { ...field, isArchived: false };
      }),

    reorder: (ctx: TenantContext, { entity, ids }: z.output<Contract['reorder']['body']>) =>
      db.withTenant(ctx, async (tx) => {
        const { tenantId } = ctx;
        await lockFields(tx, tenantId, entity);
        const current = await listFields(tx, tenantId, { entity });
        // Someone added or retired a field in the meantime.
        if (
          current.length !== ids.length ||
          !current.every((field) => ids.includes(field.id)) ||
          new Set(ids).size !== ids.length
        ) {
          throw new AppError('resource.version_conflict');
        }
        for (const [position, id] of ids.entries()) {
          await tx.customFieldDefinition.updateMany({
            where: { tenantId, id },
            data: { position },
          });
        }
        return { items: await listFields(tx, tenantId, { entity }) };
      }),
  };
}
