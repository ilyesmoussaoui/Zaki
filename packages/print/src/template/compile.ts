import { type DefaultTreeAdapterTypes as Tree, parseFragment } from 'parse5';
import { type TemplateIssue, type TemplateIssueCode, TemplateError } from './errors.js';

/**
 * Turns template HTML into a small tree made only of allowed pieces. The page is later written
 * from this tree, so whatever is not listed here cannot reach the browser, however it was
 * spelled in the source.
 */

const TAGS = new Set([
  ...['div', 'section', 'header', 'footer', 'main', 'article', 'h1', 'h2', 'h3', 'h4', 'p'],
  ...['span', 'b', 'strong', 'i', 'em', 'u', 'small', 'br', 'hr', 'bdi'],
  ...['table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'],
  ...['dl', 'dt', 'dd', 'ul', 'ol', 'li'],
]);
const TABLE_PART = /<(caption|colgroup|col|thead|tbody|tfoot|tr|th|td)\b/gi;
const VOID_TAGS = new Set(['br', 'hr', 'col']);

/** Attribute names with the values they may hold. Anything else is refused. */
const ATTRIBUTES: Readonly<Record<string, RegExp>> = {
  class: /^[\w -]*$/,
  lang: /^(fr|ar|en)$/,
  dir: /^(ltr|rtl|auto)$/,
  scope: /^(col|row|colgroup|rowgroup)$/,
  colspan: /^[1-9]\d?$/,
  rowspan: /^[1-9]\d?$/,
  span: /^[1-9]\d?$/,
};
/** Classes of the page around the template. A template may not borrow them. */
const RESERVED_CLASS = /(^|\s)zk-/;
const DIRECTIVES = new Set(['data-each', 'data-if', 'data-unless', 'data-slot']);

const PATH = /^[A-Za-z]\w*(\.[A-Za-z]\w*)*$/;
const MAX_HTML = 200_000;
const MAX_DEPTH = 40;

export type TextPart = string | { readonly path: string; readonly line: number | null };
export interface TextNode {
  readonly kind: 'text';
  readonly parts: readonly TextPart[];
}
export interface ElementNode {
  readonly kind: 'element';
  readonly tag: string;
  readonly isVoid: boolean;
  /** Already checked against the lists above. */
  readonly attributes: readonly (readonly [name: string, value: string])[];
  readonly each: string | null;
  readonly if: string | null;
  readonly unless: string | null;
  readonly slot: string | null;
  readonly line: number | null;
  readonly children: readonly TemplateNode[];
}
export type TemplateNode = TextNode | ElementNode;
export type CompiledTemplate = readonly TemplateNode[];

/** Checks an inline `style`. Only the tenant checker supplies one; elsewhere `style` is refused. */
export type StyleChecker = (style: string, line: number | null) => string | TemplateIssue;

function parseText(text: string, line: number | null, report: Report): readonly TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(/\{\{([^{}]*)\}\}/g)) {
    if (match.index > end) parts.push(text.slice(end, match.index));
    const path = (match[1] ?? '').trim();
    if (PATH.test(path)) parts.push({ path, line });
    else report('PLACEHOLDER_MALFORMED', match[0], line);
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push(text.slice(end));
  if (parts.some((part) => typeof part === 'string' && /\{\{|\}\}/.test(part))) {
    report('PLACEHOLDER_MALFORMED', text.trim().slice(0, 80), line);
  }
  return parts;
}

type Report = (code: TemplateIssueCode, detail: string, line: number | null) => void;

/** Whitespace-only text between blocks carries nothing and would bloat every row. */
const isLayoutWhitespace = (text: string) => /^\s*$/.test(text) && text.includes('\n');

export function compileTemplate(html: string, checkStyle?: StyleChecker): CompiledTemplate {
  if (html.length > MAX_HTML) {
    throw new TemplateError([
      { code: 'TEMPLATE_TOO_LARGE', detail: String(html.length), source: 'html', line: null },
    ]);
  }
  const issues: TemplateIssue[] = [];
  const report: Report = (code, detail, line) => {
    issues.push({ code, detail, source: 'html', line });
  };

  const fragment = parseFragment(html, {
    sourceCodeLocationInfo: true,
    // The parser repairs silently, for example by dropping a <tr> outside a table.
    onParseError: (error) => {
      report('HTML_MALFORMED', error.code, error.startLine);
    },
  });

  let tableParts = 0;
  const convert = (node: Tree.ChildNode, depth: number): TemplateNode | null => {
    const line = node.sourceCodeLocation?.startLine ?? null;
    if (node.nodeName === '#comment') return null;
    if ('value' in node) {
      if (isLayoutWhitespace(node.value)) return null;
      return { kind: 'text', parts: parseText(node.value, line, report) };
    }
    if (!('tagName' in node) || !TAGS.has(node.tagName)) {
      report('TAG_NOT_ALLOWED', node.nodeName, line);
      return null;
    }
    if (depth > MAX_DEPTH) {
      report('HTML_MALFORMED', 'nesting-too-deep', line);
      return null;
    }

    if (node.sourceCodeLocation && `<${node.tagName}`.match(TABLE_PART)) tableParts += 1;

    const attributes: [string, string][] = [];
    const directives = new Map<string, string>();
    for (const { name, value } of node.attrs) {
      if (DIRECTIVES.has(name)) {
        const isValid = name === 'data-slot' ? /^[a-z]+$/.test(value) : PATH.test(value);
        if (isValid) directives.set(name, value);
        else report('ATTRIBUTE_VALUE_NOT_ALLOWED', `${name}="${value}"`, line);
        continue;
      }
      if (name === 'style' && checkStyle) {
        if (value.includes('{{')) {
          report('PLACEHOLDER_NOT_ALLOWED_HERE', value, line);
          continue;
        }
        const checked = checkStyle(value, line);
        if (typeof checked === 'string') attributes.push([name, checked]);
        else issues.push(checked);
        continue;
      }
      const allowed = Object.hasOwn(ATTRIBUTES, name) ? ATTRIBUTES[name] : undefined;
      if (!allowed) report('ATTRIBUTE_NOT_ALLOWED', name, line);
      else if (value.includes('{{')) report('PLACEHOLDER_NOT_ALLOWED_HERE', value, line);
      else if (!allowed.test(value) || (name === 'class' && RESERVED_CLASS.test(value))) {
        report('ATTRIBUTE_VALUE_NOT_ALLOWED', `${name}="${value}"`, line);
      } else attributes.push([name, value]);
    }

    return {
      kind: 'element',
      tag: node.tagName,
      isVoid: VOID_TAGS.has(node.tagName),
      attributes,
      each: directives.get('data-each') ?? null,
      if: directives.get('data-if') ?? null,
      unless: directives.get('data-unless') ?? null,
      slot: directives.get('data-slot') ?? null,
      line,
      children: node.childNodes
        .map((child) => convert(child, depth + 1))
        .filter((child) => child !== null),
    };
  };

  const compiled = fragment.childNodes
    .map((node) => convert(node, 0))
    .filter((node) => node !== null);
  // Outside a table the parser drops these tags without calling it an error.
  const written = html.replace(/<!--[\s\S]*?-->/g, '').match(TABLE_PART)?.length ?? 0;
  if (written > tableParts) report('HTML_MALFORMED', 'table-part-outside-table', null);
  if (issues.length) throw new TemplateError(issues);
  return compiled;
}
