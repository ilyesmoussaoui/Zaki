import type { Paper, TemplateKind } from '../kinds.js';
import { missingLegalFields } from '../legal.js';
import { type PrintSnapshotInput, printSnapshot } from '../model/index.js';
import type { PreparedTemplate } from '../render-document.js';
import * as samples from '../samples/index.js';
import { buildSlots } from '../shell.js';
import { type CompiledTemplate, compileTemplate } from '../template/compile.js';
import { type TemplateIssue, TemplateError } from '../template/errors.js';
import { renderTemplate, type ViewObject, type ViewValue } from '../template/render.js';
import { standardTemplate, type TemplateSource } from '../templates/index.js';
import { buildView } from '../view/index.js';
import { checkInlineStyle, checkStylesheet } from './css.js';

export {
  TEMPLATE_ISSUES,
  TemplateError,
  type TemplateIssue,
  type TemplateIssueCode,
} from '../template/errors.js';

/** Together, the samples of a kind fill every mention the law may ask for. The last is shown. */
const SAMPLES_OF_KIND: Readonly<Record<TemplateKind, readonly PrintSnapshotInput[]>> = {
  DEVIS: [samples.sampleDevis],
  BC: [samples.sampleBc],
  BL: [samples.sampleBl],
  FACTURE: [samples.sampleFacture, samples.sampleFullFacture],
  AVOIR: [samples.sampleAvoir],
  THERMAL_RECEIPT: [
    samples.sampleAvoir,
    samples.sampleBl,
    samples.sampleFullFacture,
    samples.sampleFacture,
  ],
  LOADING_MANIFEST: [samples.sampleLoading],
  TRANSFER_SLIP: [samples.sampleTransfer],
  PAYMENT_RECEIPT: [
    samples.sampleRefund,
    samples.sampleExpense,
    samples.sampleCheckReceipt,
    samples.samplePaymentReceipt,
  ],
  CUSTOMER_STATEMENT: [samples.sampleStatement],
  Z_REPORT: [samples.sampleZClosing],
};

export interface CustomKey {
  readonly key: string;
  readonly labelFr: string;
  readonly labelAr: string;
}

function withCustomKeys(
  sample: PrintSnapshotInput,
  keys: readonly CustomKey[],
): PrintSnapshotInput {
  if (sample.type !== 'SALES_DOCUMENT' && sample.type !== 'STOCK_SLIP') return sample;
  const added = keys.map((key) => ({ ...key, value: key.labelFr }));
  return { ...sample, customFields: [...(sample.customFields ?? []), ...added] };
}

/** The document shown in the editor's preview. */
export const previewSample = (kind: TemplateKind, keys: readonly CustomKey[] = []) =>
  withCustomKeys(SAMPLES_OF_KIND[kind].at(-1) ?? samples.sampleFacture, keys);

/** Where a tenant starts: the standard layout, ready to edit. */
export const starterTemplate = (kind: TemplateKind, paper: Paper): TemplateSource => {
  const { html, css } = standardTemplate(printSnapshot.parse(previewSample(kind)), paper);
  return { html: html.trim(), css: css.trim() };
};

export interface TemplateField {
  readonly path: string;
  /** Repeat an element with `data-each` over a list, then name its fields alone. */
  readonly use: 'text' | 'list' | 'condition';
  /** The first value a sample has for it. */
  readonly example: string | null;
  readonly isLegal: boolean;
}

/** What the editor offers to insert. */
export function templateFields(
  kind: TemplateKind,
  keys: readonly CustomKey[] = [],
): TemplateField[] {
  const fields = new Map<string, TemplateField>();
  // The document of the preview comes first, so that the examples are what is seen there.
  for (const sample of SAMPLES_OF_KIND[kind].toReversed()) {
    const { view, legal } = buildView(printSnapshot.parse(withCustomKeys(sample, keys)), 'fr');
    const required = new Set(legal.flatMap((entry) => entry.split('|')));
    const add = (path: string, use: TemplateField['use'], example: string | null) => {
      const known = fields.get(path);
      const isLegal = (known?.isLegal ?? false) || (use === 'text' && required.has(path));
      fields.set(path, { path, use, example: known?.example ?? example, isLegal });
    };
    const visit = (value: ViewValue, path: string) => {
      if (Array.isArray(value)) {
        add(path, 'list', null);
        for (const item of value as readonly ViewObject[]) visit(item, path);
      } else if (typeof value === 'object') {
        for (const [key, inner] of Object.entries(value as ViewObject)) {
          if (path !== '' || key !== 't') visit(inner, path === '' ? key : `${path}.${key}`);
        }
      } else if (typeof value === 'boolean') add(path, 'condition', null);
      else add(path, 'text', value === '' ? null : value);
    };
    visit(view, '');
  }
  return [...fields.values()];
}

export type TemplateCheck =
  | { readonly template: PreparedTemplate; readonly issues: readonly [] }
  | { readonly template: null; readonly issues: readonly TemplateIssue[] };

/**
 * Everything a template must pass before it is published. Run it again when a stored version
 * is loaded: the rules may have become stricter since.
 */
export function checkTemplate(
  kind: TemplateKind,
  source: TemplateSource,
  customKeys: readonly CustomKey[] = [],
): TemplateCheck {
  const sheet = checkStylesheet(source.css);
  const issues: TemplateIssue[] = [...sheet.issues];
  let compiled: CompiledTemplate;
  try {
    compiled = compileTemplate(source.html, checkInlineStyle);
  } catch (error) {
    if (!(error instanceof TemplateError)) throw error;
    return { template: null, issues: [...error.issues, ...issues] };
  }

  const seen = new Set<string>();
  const add = (issue: TemplateIssue) => {
    const key = `${issue.code} ${issue.detail} ${String(issue.line)}`;
    if (!seen.has(key)) issues.push(issue);
    seen.add(key);
  };
  const known = new Map(templateFields(kind, customKeys).map((field) => [field.path, field]));
  for (const sample of SAMPLES_OF_KIND[kind]) {
    const document = buildView(printSnapshot.parse(withCustomKeys(sample, customKeys)), 'fr');
    const slots = buildSlots(document, 'fr', null);
    const result = renderTemplate(compiled, document.view, slots);
    for (const { path, line, expected } of result.unknown) {
      const use = known.get(path)?.use;
      const code =
        use === undefined
          ? 'FIELD_UNKNOWN'
          : expected === 'text' && use === 'list'
            ? 'FIELD_IS_A_LIST'
            : 'FIELD_IS_NOT_A_LIST';
      add({ code, detail: path, source: 'html', line });
    }
    for (const field of missingLegalFields(document.legal, document.view, slots, result.shown)) {
      add({ code: 'LEGAL_FIELD_MISSING', detail: field, source: 'html', line: null });
    }
  }
  if (issues.length) return { template: null, issues };
  return { template: { compiled, css: sheet.css }, issues: [] };
}
