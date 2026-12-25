import {
  api,
  MAX_CUSTOM_FIELDS,
  type CustomField,
  type CustomFieldEntity,
  type EntitlementSnapshot,
} from '@zaki/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { customFieldsToSave, freezeCustomFields, readCustomFields } from '../index.js';
import { customFieldsToPrint } from '../values.js';
import { codeOf, createHarness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
}, 60_000);
afterAll(() => h.close());
beforeEach(async () => {
  h.reset();
  await h.t.sql('DELETE FROM custom_field_definitions');
});

const create = (body: Record<string, unknown> = {}) =>
  h.call(api.customFields.create, {
    body: {
      ...{ entity: 'PRODUCT', type: 'TEXT', labelFr: 'Rayon', labelAr: 'الجناح' },
      ...body,
    } as never,
  });
const list = async (query: { entity?: CustomFieldEntity; archived?: 'true' } = {}) =>
  (await h.call(api.customFields.list, { query })).items;
const update = (field: CustomField, body: Record<string, unknown>) =>
  h.call(api.customFields.update, {
    params: { id: field.id },
    body: { version: field.version, ...body },
  });
const problems = (work: Promise<unknown>) =>
  work.then(
    () => [],
    (error: { problem?: { fields?: unknown }; details?: { fields?: unknown } }) =>
      error.problem?.fields ?? error.details?.fields,
  );

describe('defining fields', () => {
  it('makes a key once, and never takes one again', async () => {
    const first = await create();
    expect(first).toMatchObject({
      key: 'rayon',
      version: 1,
      isArchived: false,
      defaultValue: null,
    });
    expect((await create()).key).toBe('rayon_2');
    expect((await create({ entity: 'PARTNER' })).key).toBe('rayon');
    await h.call(api.customFields.archive, {
      params: { id: first.id },
      body: { version: first.version },
    });
    // The records still hold values under the retired key.
    expect(await codeOf(create({ key: 'rayon' }))).toBe('custom_fields.key_taken');
  });

  it('refuses settings that make no sense', async () => {
    const at = async (body: Record<string, unknown>) => problems(create(body));
    expect(await at({ type: 'SELECT' })).toEqual([{ path: 'options', code: 'required' }]);
    expect(await at({ rules: { min: '1' } })).toEqual([{ path: 'rules.min', code: 'unsupported' }]);
    expect(await at({ type: 'INTEGER', rules: { min: '5', max: '1' } })).toEqual([
      { path: 'rules.max', code: 'too_small' },
    ]);
    expect(await at({ type: 'DATE', defaultValue: 'demain' })).toEqual([
      { path: 'defaultValue', code: 'invalid' },
    ]);
  });

  it('keeps the value of a choice when its label changes', async () => {
    const field = await create({
      type: 'SELECT',
      options: [
        { labelFr: 'Frais', labelAr: 'طازج' },
        { labelFr: 'Frais', labelAr: 'بارد' },
      ],
    });
    expect(field.options.map((option) => option.value)).toEqual(['frais', 'frais_2']);
    const renamed = await update(field, {
      options: [{ value: 'frais_2', labelFr: 'Froid', labelAr: 'بارد' }],
    });
    expect(renamed.options).toEqual([{ value: 'frais_2', labelFr: 'Froid', labelAr: 'بارد' }]);
    expect(renamed).toMatchObject({ type: 'SELECT', labelFr: 'Rayon', version: 2 });
    expect(await codeOf(update(field, { labelFr: 'X' }))).toBe('resource.version_conflict');
  });

  it('orders, retires and restores', async () => {
    const [a, b, c] = [
      await create({ key: 'a' }),
      await create({ key: 'b' }),
      await create({ key: 'c' }),
    ];
    const order = (ids: string[]) =>
      h.call(api.customFields.reorder, { body: { entity: 'PRODUCT', ids } });
    expect((await order([c.id, a.id, b.id])).items.map((item) => item.key)).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(await codeOf(order([c.id, a.id]))).toBe('resource.version_conflict');
    expect(await codeOf(order([c.id, a.id, a.id]))).toBe('resource.version_conflict');

    const at = { params: { id: c.id } };
    await h.call(api.customFields.archive, { ...at, body: { version: 1 } });
    expect((await list()).map((item) => item.key)).toEqual(['a', 'b']);
    expect((await list({ archived: 'true' })).map((item) => item.key)).toEqual(['a', 'b', 'c']);
    await h.call(api.customFields.restore, { ...at, body: { version: 2 } });
    expect((await list()).map((item) => item.key)).toEqual(['c', 'a', 'b']);
  });

  it('stops at the limit, even when requests race', async () => {
    const results = await Promise.all(
      Array.from({ length: MAX_CUSTOM_FIELDS + 3 }, () => codeOf(create())),
    );
    expect(results.filter((code) => code === 'custom_fields.too_many')).toHaveLength(3);
    expect(new Set((await list()).map((item) => item.key)).size).toBe(MAX_CUSTOM_FIELDS);
  });

  it('does not exist while the flag is off, and needs its permission', async () => {
    const field = await create();
    h.caller.permissions.delete('custom_fields.field.manage');
    expect(await codeOf(create())).toBe('auth.forbidden');
    // Everyone who fills in a form needs the list.
    expect(await list()).toHaveLength(1);
    h.caller.flags.delete('enable_custom_fields');
    const params = { id: field.id };
    const calls = [
      list(),
      h.call(api.customFields.create, { body: { nope: 1 } as never }),
      update(field, {}),
      h.call(api.customFields.reorder, { body: {} as never }),
      h.call(api.customFields.archive, { params, body: { version: 1 } }),
      h.call(api.customFields.restore, { params, body: { version: 1 } }),
    ];
    for (const work of calls) expect(await codeOf(work)).toBe('resource.not_found');
  });

  it('is invisible to another customer', async () => {
    const field = await create();
    h.caller.tenant = h.tenants[1];
    expect(await list({ archived: 'true' })).toEqual([]);
    expect(await codeOf(update(field, { labelFr: 'X' }))).toBe('resource.not_found');
    expect((await create()).key).toBe('rayon');
  });
});

describe('values on a record', () => {
  const caller = (isOn = true) => ({
    tenantId: h.tenants[0].tenantId,
    entitlements: {
      lifecycle: 'ACTIVE',
      modules: { wholesale_core: true },
      flags: { enable_custom_fields: isOn },
    } as unknown as EntitlementSnapshot,
  });
  const inTenant = <T>(work: Parameters<typeof h.t.db.withTenant<T>>[1]) =>
    h.t.db.withTenant({ tenantId: h.tenants[0].tenantId } as never, work);
  const save = (
    input: Parameters<typeof customFieldsToSave>[2]['input'],
    previous: unknown,
    more = {},
    isOn = true,
  ) =>
    inTenant((tx) =>
      customFieldsToSave(tx, caller(isOn), { entity: 'PRODUCT', input, previous, ...more }),
    );

  it('checks a new record, and leaves an old one alone when nothing was sent', async () => {
    await create({ isRequired: true });
    const required = [{ path: 'customFields.rayon', code: 'required' }];
    expect(await problems(save(undefined, null))).toEqual(required);
    expect(await problems(save({}, {}))).toEqual(required);
    expect(await save({}, null, { isDraft: true })).toEqual({});
    // Products made before the field became required can still change price or status.
    expect(await save(undefined, { old: 'x' })).toEqual({ old: 'x' });
    expect(await save({ rayon: 'Frais' }, null)).toEqual({ rayon: 'Frais' });
    expect(await save({ rayon: 'Frais' }, { old: 'x' }, {}, false)).toEqual({ old: 'x' });
  });

  it('freezes what a document prints', async () => {
    const own = await create({ entity: 'SALES_DOCUMENT', labelFr: 'Quai', showOnPrint: true });
    await create({ entity: 'PARTNER', labelFr: 'Secteur', showOnPrint: true });
    await create({ entity: 'PARTNER', labelFr: 'Humeur' });
    await create({ showOnPrint: true });
    const column = await inTenant((tx) =>
      freezeCustomFields(tx, caller(), {
        column: { quai: 'A' },
        client: { secteur: 'Blida', humeur: 'difficile' },
        lines: [
          { lineNo: 1, product: { rayon: 'Frais' } },
          { lineNo: 2, product: {} },
        ],
      }),
    );
    expect(readCustomFields(column)).toEqual({ quai: 'A' });
    await update(own, { labelFr: 'Porte', showOnPrint: false });

    // As it was, whatever changed since.
    for (const isOn of [true, false]) {
      const printed = await inTenant((tx) => customFieldsToPrint(tx, caller(isOn), column, 'fr'));
      expect(printed.document.map((item) => [item.labelFr, item.value])).toEqual([
        ['Secteur', 'Blida'],
        ['Quai', 'A'],
      ]);
      expect(printed.line(1).map((item) => item.value)).toEqual(['Frais']);
      expect(printed.line(2)).toEqual([]);
    }
  });

  it('stops a document without its required fields, unless nobody fills it in', async () => {
    await create({ entity: 'SALES_DOCUMENT', labelFr: 'Quai', isRequired: true });
    const freeze = (allowMissing: boolean) =>
      inTenant((tx) => freezeCustomFields(tx, caller(), { column: {}, allowMissing }));
    expect(await problems(freeze(false))).toEqual([
      { path: 'customFields.quai', code: 'required' },
    ]);
    expect(readCustomFields(await freeze(true))).toEqual({});
  });
});
