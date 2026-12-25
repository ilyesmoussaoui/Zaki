import { type Paper, templateKindOf } from './kinds.js';
import { missingLegalFields } from './legal.js';
import { type PrintSnapshotInput, printSnapshot } from './model/index.js';
import { buildSlots, type CopyKind, wrapPage } from './shell.js';
import { type CompiledTemplate, compileTemplate } from './template/compile.js';
import { renderTemplate } from './template/render.js';
import { standardTemplate } from './templates/index.js';
import { buildView, type PrintLocale } from './view/index.js';

/** A tenant template that `@zaki/print/check` accepted and prepared. */
export interface PreparedTemplate {
  readonly compiled: CompiledTemplate;
  readonly css: string;
}

export interface RenderOptions {
  readonly locale: PrintLocale;
  readonly paper?: Paper;
  readonly copy?: CopyKind;
  /** PNG or JPEG as a data URI. */
  readonly logo?: string | null;
  readonly fontCss: string;
  readonly template?: PreparedTemplate | null;
}

export interface RenderedDocument {
  readonly html: string;
  readonly title: string;
  readonly paper: Paper;
  /**
   * Mentions the tenant template would have left out on this document. The standard layout was
   * printed instead: a client at the counter still leaves with a valid document.
   */
  readonly replacedTemplateBecause: readonly string[] | null;
}

export function renderDocument(
  input: PrintSnapshotInput,
  options: RenderOptions,
): RenderedDocument {
  const snapshot = printSnapshot.parse(input);
  const {
    locale,
    paper = 'A4',
    copy = 'ORIGINAL',
    logo = null,
    fontCss,
    template = null,
  } = options;
  const document = buildView(snapshot, locale);
  const slots = buildSlots(document, locale, logo);
  const shell = { locale, paper, copy, fontCss };
  const title = [document.title, document.number].filter(Boolean).join(' ');

  let replacedTemplateBecause: readonly string[] | null = null;
  if (template && templateKindOf(snapshot, paper)) {
    const result = renderTemplate(template.compiled, document.view, slots);
    const missing = missingLegalFields(document.legal, document.view, slots, result.shown);
    if (missing.length === 0) {
      const html = wrapPage(document, result.html, template.css, shell);
      return { html, title, paper, replacedTemplateBecause };
    }
    replacedTemplateBecause = missing;
  }

  const standard = standardTemplate(snapshot, paper);
  const result = renderTemplate(compiledOnce(standard.html), document.view, slots);
  const html = wrapPage(document, result.html, standard.css, shell);
  return { html, title, paper, replacedTemplateBecause };
}

const compiled = new Map<string, CompiledTemplate>();
/** Only for the standard layouts, whose number is fixed. */
function compiledOnce(html: string): CompiledTemplate {
  let template = compiled.get(html);
  if (!template) {
    template = compileTemplate(html);
    compiled.set(html, template);
  }
  return template;
}
