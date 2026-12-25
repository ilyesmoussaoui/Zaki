import { z } from 'zod';
import { endpoint } from './endpoint.js';
import type { Gate } from './entitlements.js';
import { gated } from './gating.js';
import { decimalString, idParams, uuid, version } from './primitives.js';

/** Fields a customer adds to its own files and documents. */

export const CUSTOM_FIELD_ENTITIES = ['PRODUCT', 'PARTNER', 'SALES_DOCUMENT'] as const;
export const customFieldEntity = z.enum(CUSTOM_FIELD_ENTITIES);
export type CustomFieldEntity = z.infer<typeof customFieldEntity>;

export const CUSTOM_FIELD_TYPES = [
  'TEXT',
  'LONG_TEXT',
  'INTEGER',
  'DECIMAL',
  'BOOLEAN',
  'DATE',
  'SELECT',
  'MULTI_SELECT',
] as const;
export const customFieldType = z.enum(CUSTOM_FIELD_TYPES);
export type CustomFieldType = z.infer<typeof customFieldType>;

/** For one entity. A form with more is no longer a form. */
export const MAX_CUSTOM_FIELDS = 40;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/, 'key');
const gate = { module: 'wholesale_core', flag: 'enable_custom_fields' } as const satisfies Gate;

/**
 * Numbers and dates are strings, like everywhere else: `"12.5"`, `"2027-02-10"`. A choice is its
 * `value`, several choices are a list of them. Null means empty.
 */
export const customFieldValue = z.union([
  z.string().max(4000),
  z.boolean(),
  z.array(z.string().max(80)).max(50),
  z.null(),
]);
export type CustomFieldValue = z.infer<typeof customFieldValue>;
export type CustomFieldValues = Record<string, CustomFieldValue>;

/**
 * Put these on the record that carries the fields. In a request, a key that is left out keeps its
 * value and null empties it. An error has the path `customFields.<key>`.
 */
export const customFieldsInput = gated(z.record(key, customFieldValue).optional(), gate);
export const customFieldsOutput = gated(z.record(key, customFieldValue), gate);

const label = z.string().trim().min(1).max(160);
export const customFieldOption = z.object({
  /** Stored in the records. Left out, the server makes one from the French label. */
  value: key,
  labelFr: label,
  labelAr: label,
});
export type CustomFieldOption = z.infer<typeof customFieldOption>;

/** `min` and `max` are for numbers, `maxLength` for texts. */
export const customFieldRules = z.object({
  min: decimalString.nullable().default(null),
  max: decimalString.nullable().default(null),
  maxLength: z.int().min(1).max(4000).nullable().default(null),
});

export const customField = z.object({
  id: uuid,
  entity: customFieldEntity,
  /** Name in templates and in the stored values. Never changes. */
  key: z.string(),
  type: customFieldType,
  labelFr: z.string(),
  labelAr: z.string(),
  options: z.array(customFieldOption),
  rules: customFieldRules,
  /** Fills a new form. */
  defaultValue: customFieldValue,
  isRequired: z.boolean(),
  showInList: z.boolean(),
  showOnPrint: z.boolean(),
  isArchived: z.boolean(),
  version,
});
export type CustomField = z.infer<typeof customField>;

const settings = z.object({
  labelFr: label,
  labelAr: label,
  options: z
    .array(customFieldOption.partial({ value: true }))
    .max(200)
    .optional(),
  rules: customFieldRules.optional(),
  defaultValue: customFieldValue.optional(),
  isRequired: z.boolean().optional(),
  showInList: z.boolean().optional(),
  showOnPrint: z.boolean().optional(),
});

const manage = { audience: 'tenant', permission: 'custom_fields.field.manage', gate } as const;
const path = '/api/v1/custom-fields';
const list = z.object({ items: z.array(customField) });

export const customFields = {
  /** In the order of the forms. Every signed-in user needs them to show a form. */
  list: endpoint({
    id: 'customFields.list',
    method: 'GET',
    path,
    access: { audience: 'tenant', gate },
    query: z.strictObject({
      entity: customFieldEntity.optional(),
      /** Retired fields come last. */
      archived: z.enum(['true']).optional(),
    }),
    response: list,
  }),
  create: endpoint({
    id: 'customFields.create',
    method: 'POST',
    path,
    access: manage,
    body: settings.extend({
      entity: customFieldEntity,
      type: customFieldType,
      /** Left out, the server makes one from the French label. */
      key: key.optional(),
    }),
    response: customField,
    status: 201,
    idempotent: true,
  }),
  /** The type, the entity and the key stay: records already use them. */
  update: endpoint({
    id: 'customFields.update',
    method: 'PATCH',
    path: `${path}/:id`,
    access: manage,
    params: idParams,
    body: settings.partial().extend({ version }),
    response: customField,
  }),
  /** Every active field of the entity, in the new order. */
  reorder: endpoint({
    id: 'customFields.reorder',
    method: 'POST',
    path: `${path}/order`,
    access: manage,
    body: z.object({ entity: customFieldEntity, ids: z.array(uuid).max(MAX_CUSTOM_FIELDS) }),
    response: list,
  }),
  /** Hides the field. Stored values stay, and come back when it is restored. */
  archive: endpoint({
    id: 'customFields.archive',
    method: 'POST',
    path: `${path}/:id/archive`,
    access: manage,
    params: idParams,
    body: z.object({ version }),
    response: customField,
  }),
  restore: endpoint({
    id: 'customFields.restore',
    method: 'POST',
    path: `${path}/:id/restore`,
    access: manage,
    params: idParams,
    body: z.object({ version }),
    response: customField,
  }),
};
