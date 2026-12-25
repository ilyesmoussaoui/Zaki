import { api } from '@zaki/contracts';
import { RendererError, type PdfRenderer } from '@zaki/print/node';
import {
  sampleFacture,
  samplePaymentReceipt,
  sampleStatement,
  sampleZClosing,
} from '@zaki/print/samples';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newId, type TestDatabase, type TestTenant } from '../../../testing/index.js';
import { codeOf, createHarness, type Harness } from './harness.js';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

let h: Harness;
let t: TestDatabase;
let tenants: [TestTenant, TestTenant];
let caller: Harness['caller'];
let call: Harness['call'];
let documentId: string;
let paymentId: string;

/** What the PDF service was asked to print. */
let pages: string[] = [];
let isRendererDown = false;
let isDraft = false;
let customFields: unknown = {};

const renderer: PdfRenderer = {
  pdf: async ({ html }) => {
    if (isRendererDown) throw new RendererError('down');
    pages.push(html);
    return new TextEncoder().encode('%PDF-1.7');
  },
  ticket: async () => ({ width: 8, height: 1, data: new Uint8Array(32) }),
};

beforeAll(async () => {
  h = await createHarness({
    company: async () => ({ party: sampleFacture.seller, logo: PNG }),
    renderer,
    sources: {
      salesDocument: async (_tx, ctx, id) =>
        id === documentId && ctx.dossierId === tenants[0].dossierId
          ? {
              ...sampleFacture,
              customFields,
              ...(isDraft ? { number: null, proof: null } : {}),
            }
          : null,
      payment: async (_tx, _ctx, id) => (id === paymentId ? samplePaymentReceipt : null),
      dailyClosing: async () => ({ ...sampleZClosing, number: 'Z-1' }),
      clientStatement: async (_tx, _ctx, { from, to }) => ({ ...sampleStatement, from, to }),
    },
  });
  ({ t, tenants, caller, call } = h);
  const [{ tenantId, dossierId }] = tenants;
  const partner = await t.insert('partners', {
    id: await newId(t),
    tenant_id: tenantId,
    code: 'C1',
    legal_name: 'El Yasmine',
    is_customer: true,
  });
  documentId = await newId(t);
  paymentId = await newId(t);
  await t.insert('sales_documents', {
    id: documentId,
    tenant_id: tenantId,
    dossier_id: dossierId,
    type: 'FACTURE',
    invoice_kind: 'STANDARD',
    partner_id: partner.id,
    issue_date: '2027-02-10',
  });
}, 60_000);
afterAll(() => h.close());
beforeEach(() => {
  h.reset();
  pages = [];
  isRendererDown = false;
  isDraft = false;
  customFields = {};
});

const print = (body: Record<string, unknown> = {}, id = documentId) =>
  call(api.prints.salesDocument, { params: { id }, body });
const starter = (kind: 'FACTURE' | 'DEVIS' = 'FACTURE') =>
  call(api.printTemplates.starter, { query: { kind, paper: 'A4' } });
const create = async (body: Record<string, unknown> = {}) => {
  const { html, css } = await starter();
  return call(api.printTemplates.create, {
    body: {
      ...{ kind: 'FACTURE', paper: 'A4', name: 'Mon modèle', isDefault: true, html, css },
      ...body,
    } as never,
  });
};

describe('printing a document', () => {
  it('counts copies: a failure counts nothing, then original, then duplicates', async () => {
    isRendererDown = true;
    expect(await codeOf(print())).toBe('printing.renderer_unavailable');
    isRendererDown = false;

    const file = await print();
    expect(file).toMatchObject({ name: 'FAC-2026-004812.pdf', mimeType: 'application/pdf' });
    expect(new TextDecoder().decode(file.bytes)).toBe('%PDF-1.7');
    expect(pages[0]).not.toContain('DUPLICATA');
    expect(pages[0]).toContain(PNG);

    await Promise.all([print(), print()]);
    expect(pages.filter((page) => page.includes('DUPLICATA'))).toHaveLength(2);
    expect(await t.sql('SELECT copy_no, channel FROM document_prints ORDER BY copy_no')).toEqual(
      [1, 2, 3].map((copy_no) => ({ copy_no, channel: 'PRINTER' })),
    );
  });

  it('gives one original when two people print at once', async () => {
    const id = await newId(t);
    const at = (body = {}) => call(api.prints.dailyClosing, { params: { id }, body });
    await Promise.all([at(), at(), at(), at()]);
    // A page thrown away because someone was faster is rendered again as a duplicate.
    const [row] = await t.sql<{ copies: string }>(
      `SELECT string_agg(after->>'copyNo', ',' ORDER BY after->>'copyNo') AS copies
       FROM audit_logs WHERE entity_id = $1`,
      [id],
    );
    expect(row?.copies).toBe('1,2,3,4');
    expect(pages.filter((page) => page.includes('DUPLICATA')).length).toBe(3);
  });

  it('marks a file to send as a copy, without using up the original', async () => {
    await call(api.prints.payment, { params: { id: paymentId }, body: { channel: 'WHATSAPP' } });
    await call(api.prints.payment, { params: { id: paymentId }, body: {} });
    await call(api.prints.payment, { params: { id: paymentId }, body: {} });
    expect(pages.map((page) => /DUPLICATA|COPIE/.exec(page)?.[0] ?? 'original')).toEqual([
      'COPIE',
      'original',
      'DUPLICATA',
    ]);
  });

  it('prints a draft without counting it', async () => {
    const before = await t.sql('SELECT 1 FROM document_prints');
    isDraft = true;
    await print();
    expect(pages[0]).toContain('BROUILLON');
    expect(await t.sql('SELECT 1 FROM document_prints')).toHaveLength(before.length);
  });

  it('answers the page itself, or the bytes for a thermal printer', async () => {
    const page = await print({ format: 'html', locale: 'ar', channel: 'PDF' });
    expect(page.name).toBe('FAC-2026-004812.html');
    expect(new TextDecoder().decode(page.bytes)).toContain('dir="rtl"');
    const ticket = await print({ format: 'escpos', paper: 'THERMAL_80', channel: 'PDF' });
    expect([...ticket.bytes.slice(0, 2)]).toEqual([0x1b, 0x40]);
    expect(await codeOf(print({ format: 'escpos' }))).toBe('request.invalid');
  });

  it('prints a statement for the days asked, uncounted', async () => {
    const { from, to } = sampleStatement;
    const params = { id: documentId };
    await call(api.prints.clientStatement, { params, body: { from, to } });
    expect(pages[0]).toContain('Relevé client');
    expect(
      await codeOf(call(api.prints.clientStatement, { params, body: { from: to, to: from } })),
    ).toBe('request.invalid');
  });

  it('refuses what does not exist, belongs to others, or is not connected yet', async () => {
    expect(await codeOf(print({}, await newId(t)))).toBe('resource.not_found');
    caller.tenant = tenants[1];
    expect(await codeOf(print())).toBe('resource.not_found');
    expect(
      await codeOf(call(api.prints.stockTransfer, { params: { id: documentId }, body: {} })),
    ).toBe('resource.not_found');
  });

  it('needs the right to read the document, and works for a read-only customer', async () => {
    caller.lifecycle = 'READ_ONLY';
    expect(await codeOf(print())).toBe('accepted');
    caller.permissions.delete('sales.document.read');
    expect(await codeOf(print())).toBe('auth.forbidden');
  });

  it('prints the custom fields chosen for print, with readable values', async () => {
    const { tenantId } = tenants[0];
    const define = async (key: string, type: string, position: number, more = {}) =>
      t.insert('custom_field_definitions', {
        ...{
          id: await newId(t),
          tenant_id: tenantId,
          entity: 'SALES_DOCUMENT',
          key,
          type,
          position,
        },
        ...{ label_fr: `Libellé ${key}`, label_ar: `عنوان ${key}`, show_on_print: true, ...more },
      });
    await define('livre_le', 'DATE', 2);
    await define('fragile', 'BOOLEAN', 1);
    await define('interne', 'TEXT', 3, { show_on_print: false });
    customFields = { livre_le: '2027-02-11', fragile: true, interne: 'secret', inconnu: 'x' };
    await print();
    expect(pages[0]).toMatch(/Libellé fragile.*Oui.*Libellé livre_le.*11\/02\/2027/s);
    expect(pages[0]).not.toContain('secret');
    caller.flags.delete('enable_custom_fields');
    await print();
    expect(pages[1]).not.toContain('Libellé');
  });
});

describe('templates', () => {
  it('do not exist while the flag is off', async () => {
    caller.flags.delete('enable_custom_print_templates');
    const params = { id: documentId };
    const calls = [
      call(api.printTemplates.list, {}),
      starter(),
      call(api.printTemplates.get, { params }),
      call(api.printTemplates.archive, { params, body: { version: 1 } }),
      // Even malformed input must not reveal the address.
      call(api.printTemplates.create, { body: { nope: 1 } as never }),
      call(api.printTemplates.preview, { body: {} as never }),
    ];
    for (const work of calls) expect(await codeOf(work)).toBe('resource.not_found');
  });

  it('need their own permission', async () => {
    caller.permissions.delete('printing.template.manage');
    expect(await codeOf(call(api.printTemplates.list, {}))).toBe('auth.forbidden');
  });

  it('show the reasons in the preview, and are refused on save', async () => {
    const { html, css, fields } = await starter();
    expect(fields).toContainEqual({
      path: 'buyer.nif',
      use: 'text',
      example: sampleFacture.buyer.nif,
      isLegal: true,
    });
    const preview = (source: { html: string; css: string }) =>
      call(api.printTemplates.preview, { body: { kind: 'FACTURE', paper: 'A4', ...source } });
    expect((await preview({ html, css })).page).toContain('SARL Tell Négoce');
    const bad = await preview({ html: `${html}\n<script>x</script>`, css: 'p{position:fixed}' });
    expect(bad.page).toBeNull();
    expect(bad.issues.map((issue) => issue.code).sort()).toEqual([
      'CSS_PROPERTY_NOT_ALLOWED',
      'TAG_NOT_ALLOWED',
    ]);
    expect(await codeOf(create({ html: '<p>{{number}}</p>' }))).toBe('printing.template_rejected');
    expect(await codeOf(create({ kind: 'CUSTOMER_STATEMENT', paper: 'THERMAL_58' }))).toBe(
      'request.invalid',
    );
  });

  it('go from first version to archive, one default at a time', async () => {
    const first = await create({ name: 'Un' });
    const shared = await create({ name: 'Partagé', isShared: true });
    const second = await create({ name: 'Deux' });
    const all = async () =>
      Object.fromEntries(
        (await call(api.printTemplates.list, {})).items.map((item) => [item.name, item]),
      );
    expect(await all()).toMatchObject({
      Un: { isDefault: false, dossierId: tenants[0].dossierId },
      Partagé: { isDefault: true, dossierId: null },
      Deux: { isDefault: true },
    });

    const params = { id: second.id };
    const { html, css } = second;
    const published = await call(api.printTemplates.publish, {
      params,
      body: { html: `${html}<p>v2</p>`, css, version: second.version },
    });
    expect(published).toMatchObject({ versionNo: 2 });
    expect(published.html).toContain('v2');
    expect(
      await codeOf(
        call(api.printTemplates.publish, { params, body: { html, css, version: second.version } }),
      ),
    ).toBe('resource.version_conflict');

    const renamed = await call(api.printTemplates.update, {
      params: { id: first.id },
      body: { name: 'Premier', isDefault: true, version: (await all()).Un?.version ?? 0 },
    });
    expect(renamed).toMatchObject({ name: 'Premier', isDefault: true });
    expect((await all()).Deux).toMatchObject({ isDefault: false });

    for (const { id } of [first, second, shared]) {
      const { version } = await call(api.printTemplates.get, { params: { id } });
      await call(api.printTemplates.archive, { params: { id }, body: { version } });
      expect(await codeOf(call(api.printTemplates.get, { params: { id } }))).toBe(
        'resource.not_found',
      );
    }
    expect(await all()).toEqual({});
  });

  it('are invisible to another customer', async () => {
    const mine = await create();
    caller.tenant = tenants[1];
    expect((await call(api.printTemplates.list, {})).items).toEqual([]);
    expect(await codeOf(call(api.printTemplates.get, { params: { id: mine.id } }))).toBe(
      'resource.not_found',
    );
    caller.tenant = tenants[0];
    await call(api.printTemplates.archive, {
      params: { id: mine.id },
      body: { version: mine.version },
    });
  });

  it('shape new prints, while a reprint keeps the layout of the first one', async () => {
    const { tenantId, dossierId } = tenants[0];
    const [old] = await t.sql('SELECT partner_id FROM sales_documents WHERE id = $1', [documentId]);
    const previous = documentId;
    documentId = await newId(t);
    await t.insert('sales_documents', {
      ...{
        id: documentId,
        tenant_id: tenantId,
        dossier_id: dossierId,
        partner_id: old?.partner_id,
      },
      ...{ type: 'FACTURE', invoice_kind: 'STANDARD', issue_date: '2027-02-10' },
    });
    const { html, css } = await starter();
    const mine = await create({ html: `${html}<p>Merci de votre confiance</p>` });
    await print();
    await call(api.printTemplates.publish, {
      params: { id: mine.id },
      body: { html: `${html}<p>Nouvelle adresse</p>`, css, version: mine.version },
    });
    await print();
    // Even after the feature is closed.
    caller.flags.delete('enable_custom_print_templates');
    await print();
    for (const page of pages) expect(page).toContain('Merci de votre confiance');
    // The first document began with the standard layout, and keeps it.
    documentId = previous;
    caller.flags.add('enable_custom_print_templates');
    await print();
    expect(pages.at(-1)).not.toContain('Nouvelle adresse');
  });
});
