import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { fileAnswer } from './files.js';
import type { PermissionKey } from './permissions.js';
import { fiscalDate, idParams, noContent, uuid, version } from './primitives.js';

/** `paper_format` in the database. */
export const PAPERS = ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'] as const;
export const paper = z.enum(PAPERS);
export type Paper = z.infer<typeof paper>;

/** Layouts a customer may replace: `print_document_kind`, without the payslip. */
export const TEMPLATE_KINDS = [
  'DEVIS',
  'BC',
  'BL',
  'FACTURE',
  'AVOIR',
  'THERMAL_RECEIPT',
  'LOADING_MANIFEST',
  'TRANSFER_SLIP',
  'PAYMENT_RECEIPT',
  'CUSTOMER_STATEMENT',
  'Z_REPORT',
] as const;
export const templateKind = z.enum(TEMPLATE_KINDS);
export type TemplateKind = z.infer<typeof templateKind>;

/** Papers a tenant can choose for each kind of template. */
export const PAPERS_OF_KIND: Readonly<Record<TemplateKind, readonly Paper[]>> = {
  DEVIS: ['A4', 'A5'],
  BC: ['A4', 'A5'],
  BL: ['A4', 'A5'],
  FACTURE: ['A4', 'A5'],
  AVOIR: ['A4', 'A5'],
  THERMAL_RECEIPT: ['THERMAL_80', 'THERMAL_58'],
  LOADING_MANIFEST: ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'],
  TRANSFER_SLIP: ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'],
  PAYMENT_RECEIPT: ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'],
  CUSTOMER_STATEMENT: ['A4'],
  Z_REPORT: ['A4', 'THERMAL_80', 'THERMAL_58'],
};

export const printLocale = z.enum(['fr', 'ar']);

export const printRequest = z.strictObject({
  paper: paper.default('A4'),
  /** Language of the labels. An invoice shows its amount in words in both. */
  locale: printLocale.default('fr'),
  /**
   * `pdf` opens in a tab or a frame. `html` is the same page for `printPage` of
   * `@zaki/print/thermal`, and works when the PDF service is down. `escpos` is what a thermal
   * printer reads, for thermal papers only.
   */
  format: z.enum(['pdf', 'html', 'escpos']).default('pdf'),
  /**
   * Paper for the client, or a file to send. The server counts the paper ones: the first is the
   * original and the next ones carry DUPLICATA. A file carries COPIE.
   */
  channel: z.enum(['PRINTER', 'PDF', 'WHATSAPP', 'EMAIL']).default('PRINTER'),
});

/**
 * All answer with a file, whose name is ready to use: `FAC-2027-000124.pdf`. They are POST because
 * printing counts copies, so call them with the client and show the bytes, not their address.
 */
const print = <const P extends string, const K extends PermissionKey>(
  id: string,
  path: P,
  permission: K,
) => ({
  id: `prints.${id}`,
  method: 'POST' as const,
  path: `/api/v1/print/${path}/:id` as const,
  access: { audience: 'tenant', permission, allowedUntil: 'READ_ONLY' } as const,
  params: idParams,
  body: printRequest,
  response: fileAnswer,
  download: true as const,
});

export const prints = {
  /** Devis, BC, BL, Facture and avoir. A draft prints as BROUILLON and is not counted. */
  salesDocument: endpoint(print('salesDocument', 'sales-documents', 'sales.document.read')),
  /** Receipt of a client, or of a refund. */
  payment: endpoint(print('payment', 'payments', 'treasury.payment.read')),
  dailyClosing: endpoint(print('dailyClosing', 'daily-closings', 'treasury.closing.read')),
  /** Loading and unloading of a van, and transfers. */
  stockTransfer: endpoint(print('stockTransfer', 'stock-transfers', 'inventory.stock.read')),
  /** Orders and goods receipts. A supplier's own invoice is not printed. */
  purchaseDocument: endpoint(
    print('purchaseDocument', 'purchase-documents', 'purchasing.document.read'),
  ),
  /** `id` is the client. Never counted. */
  clientStatement: endpoint({
    ...print('clientStatement', 'client-statements', 'sales.receivable.read'),
    body: printRequest.extend({ from: fiscalDate, to: fiscalDate }),
  }),
};

/** What the editor translates. `detail` is the piece at fault. */
export const TEMPLATE_ISSUES = [
  'HTML_MALFORMED',
  'TAG_NOT_ALLOWED',
  'ATTRIBUTE_NOT_ALLOWED',
  'ATTRIBUTE_VALUE_NOT_ALLOWED',
  'PLACEHOLDER_MALFORMED',
  'PLACEHOLDER_NOT_ALLOWED_HERE',
  'FIELD_UNKNOWN',
  'FIELD_IS_A_LIST',
  'FIELD_IS_NOT_A_LIST',
  'SLOT_UNKNOWN',
  'CSS_MALFORMED',
  'CSS_RULE_NOT_ALLOWED',
  'CSS_SELECTOR_NOT_ALLOWED',
  'CSS_PROPERTY_NOT_ALLOWED',
  'CSS_VALUE_NOT_ALLOWED',
  'TEMPLATE_TOO_LARGE',
  'LEGAL_FIELD_MISSING',
] as const;
export const templateIssue = z.object({
  code: z.enum(TEMPLATE_ISSUES),
  detail: z.string(),
  source: z.enum(['html', 'css']),
  /** 1-based, when known. */
  line: z.int().nullable(),
});
export type TemplateIssue = z.infer<typeof templateIssue>;

const source = z.object({ html: z.string().max(200_000), css: z.string().max(100_000) });
const name = z.string().trim().min(1).max(160);

export const printTemplate = z.object({
  id: uuid,
  kind: templateKind,
  paper,
  name: z.string(),
  /** Null when every company of the customer may use it. */
  dossierId: uuid.nullable(),
  /** Used for new prints. A reprint keeps the layout of the first print. */
  isDefault: z.boolean(),
  /** Number of the published version. */
  versionNo: z.int(),
  updatedAt: z.iso.datetime(),
  version,
});
export const printTemplateDetail = printTemplate.extend(source.shape);

const access = {
  audience: 'tenant',
  permission: 'printing.template.manage',
  gate: { module: 'wholesale_core', flag: 'enable_custom_print_templates' },
} as const;
const path = '/api/v1/print-templates';

export const printTemplates = {
  /** The current company's and the shared ones, without the archived. */
  list: endpoint({
    id: 'printTemplates.list',
    method: 'GET',
    path,
    access,
    response: z.object({ items: z.array(printTemplate) }),
  }),
  /** The standard layout as a starting point, and what can be inserted. */
  starter: endpoint({
    id: 'printTemplates.starter',
    method: 'GET',
    path: `${path}/starter`,
    access,
    query: z.strictObject({ kind: templateKind, paper }),
    response: source.extend({
      fields: z.array(
        z.object({
          /** `buyer.nif`, or `lines.description` for a field of a list. */
          path: z.string(),
          /** `list` goes in `data-each`, `condition` in `data-if` or `data-unless`. */
          use: z.enum(['text', 'list', 'condition']),
          /** What the preview shows for it. */
          example: z.string().nullable(),
          /** The law requires it: a layout without it cannot be published. */
          isLegal: z.boolean(),
        }),
      ),
    }),
  }),
  /** Checks a layout and shows it on an invented document. Saves nothing. */
  preview: endpoint({
    id: 'printTemplates.preview',
    method: 'POST',
    path: `${path}/preview`,
    access: { ...access, allowedUntil: 'READ_ONLY' },
    body: source.extend({ kind: templateKind, paper, locale: printLocale.default('fr') }),
    response: z.object({
      /** For the `srcdoc` of a frame with an empty `sandbox`. Null when refused. */
      page: z.string().nullable(),
      issues: z.array(templateIssue),
    }),
  }),
  get: endpoint({
    id: 'printTemplates.get',
    method: 'GET',
    path: `${path}/:id`,
    access,
    params: idParams,
    response: printTemplateDetail,
  }),
  /** Publishes the first version. */
  create: endpoint({
    id: 'printTemplates.create',
    method: 'POST',
    path,
    access,
    body: source.extend({
      kind: templateKind,
      paper,
      name,
      isDefault: z.boolean(),
      /** True: for every company of the customer. */
      isShared: z.boolean().default(false),
    }),
    response: printTemplateDetail,
    status: 201,
    idempotent: true,
  }),
  /** Published versions never change, so this adds one. */
  publish: endpoint({
    id: 'printTemplates.publish',
    method: 'POST',
    path: `${path}/:id/versions`,
    access,
    params: idParams,
    body: source.extend({ version }),
    response: printTemplateDetail,
    idempotent: true,
  }),
  update: endpoint({
    id: 'printTemplates.update',
    method: 'PATCH',
    path: `${path}/:id`,
    access,
    params: idParams,
    body: z.object({ name: name.optional(), isDefault: z.boolean().optional(), version }),
    response: printTemplateDetail,
  }),
  /** Documents printed with it keep their layout. */
  archive: endpoint({
    id: 'printTemplates.archive',
    method: 'POST',
    path: `${path}/:id/archive`,
    access,
    params: idParams,
    body: z.object({ version }),
    response: noContent,
    status: 204,
  }),
};
