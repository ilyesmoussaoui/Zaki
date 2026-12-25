import {
  isOpen,
  type CustomFieldEntity,
  type CustomFieldValues,
  type EntitlementSnapshot,
} from '@zaki/contracts';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';
import { mergeValues } from './domain/fields.js';
import { freezeValues, frozenField } from './domain/printed-value.js';
import { activeFields } from './repository.js';

/** What the modules that own the records call. None of it needs wiring: pass your transaction. */
interface Caller {
  readonly tenantId: string;
  readonly entitlements: EntitlementSnapshot;
}

const stored = z.record(z.string(), z.unknown());
const value = z.union([z.string(), z.boolean(), z.array(z.string()), z.null()]);
/** Next to the values, in the same column. No field can have this key. */
const FROZEN = '_printed';
const frozen = z.object({
  document: z.array(frozenField),
  client: z.array(frozenField),
  /** By line number. */
  lines: z.record(z.string(), z.array(frozenField)),
});

const isOn = (caller: Caller) =>
  isOpen({ module: 'wholesale_core', flag: 'enable_custom_fields' }, caller.entitlements);

/** The column as the API answers it, for `customFieldsOutput`. */
export function readCustomFields(column: unknown): CustomFieldValues {
  const values: CustomFieldValues = {};
  for (const [key, raw] of Object.entries(stored.safeParse(column).data ?? {})) {
    const parsed = value.safeParse(raw);
    if (key !== FROZEN && parsed.success) values[key] = parsed.data;
  }
  return values;
}

/**
 * Checks what a form sent and returns the whole column to save. Throws `request.invalid` with a
 * path for each field. `input` is undefined when the caller sent none: an existing record then
 * keeps its values, and a new one must still have the required fields.
 */
export async function customFieldsToSave(
  tx: TenantTx,
  caller: Caller,
  request: {
    readonly entity: CustomFieldEntity;
    readonly input: CustomFieldValues | undefined;
    /** The column today. Null for a new record. */
    readonly previous: unknown;
    /** A draft may be saved before it is complete. */
    readonly isDraft?: boolean;
  },
): Promise<CustomFieldValues> {
  const { entity, input, previous, isDraft = false } = request;
  const before = readCustomFields(previous);
  const isNew = previous === null || previous === undefined;
  if (!isOn(caller) || (input === undefined && !isNew)) return before;
  const definitions = await activeFields(tx, caller.tenantId, entity);
  const { values, problems } = mergeValues(definitions, isNew ? null : before, input ?? {}, {
    allowMissing: isDraft,
  });
  if (problems.length) {
    throw new AppError('request.invalid', {
      fields: problems.map(({ key, problem }) => ({ path: `customFields.${key}`, code: problem })),
    });
  }
  return values;
}

/**
 * Call it when a sales document is validated, and save the result in its column: it checks the
 * required fields, and freezes the labels and values that will be printed, so that a reprint
 * shows them as they were. Leave `client` and `lines` out to print none of theirs.
 */
export async function freezeCustomFields(
  tx: TenantTx,
  caller: Caller,
  document: {
    /** `custom_fields` of the document, its client, and the product of each line. */
    readonly column: unknown;
    readonly client?: unknown;
    readonly lines?: readonly { readonly lineNo: number; readonly product: unknown }[];
    /** For a document nobody fills in, such as an avoir or a sale synced from a van. */
    readonly allowMissing?: boolean;
  },
): Promise<Prisma.InputJsonObject> {
  const values = await customFieldsToSave(tx, caller, {
    entity: 'SALES_DOCUMENT',
    input: {},
    previous: readCustomFields(document.column),
    isDraft: document.allowMissing ?? false,
  });
  if (!isOn(caller)) return values;
  const printed = async (entity: CustomFieldEntity) =>
    (await activeFields(tx, caller.tenantId, entity)).filter((field) => field.showOnPrint);
  const [own, ofClient, ofProduct] = [
    await printed('SALES_DOCUMENT'),
    document.client === undefined ? [] : await printed('PARTNER'),
    document.lines?.length ? await printed('PRODUCT') : [],
  ];
  const lines = (document.lines ?? []).flatMap(({ lineNo, product }) => {
    const fields = freezeValues(ofProduct, readCustomFields(product));
    return fields.length ? [[lineNo.toString(), fields] as const] : [];
  });
  const result: z.infer<typeof frozen> = {
    document: freezeValues(own, values),
    client: freezeValues(ofClient, readCustomFields(document.client)),
    lines: Object.fromEntries(lines),
  };
  return { ...values, [FROZEN]: result };
}

type PrintedField = { key: string; labelFr: string; labelAr: string; value: string };

/**
 * What a sales document prints: as frozen, even after the feature was closed, or as it stands
 * for a draft.
 */
export async function customFieldsToPrint(
  tx: TenantTx,
  caller: Caller,
  column: unknown,
  locale: 'fr' | 'ar',
): Promise<{ document: PrintedField[]; line: (lineNo: number) => PrintedField[] }> {
  const read = (fields: readonly z.infer<typeof frozenField>[]) =>
    fields.map(({ key, labelFr, labelAr, ...text }) => ({
      key,
      labelFr,
      labelAr,
      value: text[locale],
    }));
  const kept = frozen.safeParse(stored.safeParse(column).data?.[FROZEN]).data;
  if (kept) {
    // A client and a document may use the same key, and a template can place only one.
    const own = new Set(kept.document.map((field) => field.key));
    const client = kept.client.filter((field) => !own.has(field.key));
    return {
      document: read([...client, ...kept.document]),
      line: (lineNo) => read(kept.lines[lineNo.toString()] ?? []),
    };
  }
  const values = readCustomFields(column);
  if (!isOn(caller) || Object.keys(values).length === 0) return { document: [], line: () => [] };
  const fields = await activeFields(tx, caller.tenantId, 'SALES_DOCUMENT');
  return {
    document: read(
      freezeValues(
        fields.filter((field) => field.showOnPrint),
        values,
      ),
    ),
    line: () => [],
  };
}
