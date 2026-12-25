import type { CompiledTemplate, ElementNode, TemplateNode } from './compile.js';

/** What a template can see: ready-made text, never a raw amount or date. */
export type ViewValue = string | boolean | ViewObject | readonly ViewObject[];
export interface ViewObject {
  readonly [key: string]: ViewValue;
}

export interface RenderResult {
  readonly html: string;
  /** How often each field was written as non-empty text: `lines.amount` → 9. */
  readonly shown: ReadonlyMap<string, number>;
  readonly unknown: readonly { path: string; line: number | null; expected: 'text' | 'list' }[];
}

/** Room for an invoice of several thousand lines, and a stop for nested loops. */
const MAX_OUTPUT = 20_000_000;

export class RenderLimitError extends Error {
  override readonly name = 'RenderLimitError';
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? '');

/** Embeddings and overrides show digits in another order than the one stored. */
const BIDI_OVERRIDES = /[\u202a-\u202e]/g;

interface Scope {
  readonly data: ViewObject;
  /** Path of `data` in the view, with a trailing dot: `lines.` inside `data-each="lines"`. */
  readonly prefix: string;
}
interface Found {
  readonly value: ViewValue;
  readonly path: string;
}

/** Looks in the current row first, then outwards. Own keys only. */
function find(scopes: readonly Scope[], path: string): Found | undefined {
  const [head = '', ...rest] = path.split('.');
  for (let index = scopes.length - 1; index >= 0; index -= 1) {
    const scope = scopes[index];
    if (!scope || !Object.hasOwn(scope.data, head)) continue;
    let value: ViewValue | undefined = scope.data[head];
    for (const key of rest) {
      if (typeof value !== 'object' || Array.isArray(value)) return undefined;
      value = Object.hasOwn(value, key) ? (value as ViewObject)[key] : undefined;
    }
    return value === undefined ? undefined : { value, path: `${scope.prefix}${path}` };
  }
  return undefined;
}

const isList = (value: ViewValue): value is readonly ViewObject[] => Array.isArray(value);

function isPresent(value: ViewValue): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value !== '';
  return isList(value) ? value.length > 0 : true;
}

export function renderTemplate(
  template: CompiledTemplate,
  view: ViewObject,
  /** Markup made by this package, such as the QR code. The only unescaped content. */
  slots: Readonly<Record<string, string>>,
): RenderResult {
  const out: string[] = [];
  let size = 0;
  const shown = new Map<string, number>();
  const count = (path: string) => shown.set(path, (shown.get(path) ?? 0) + 1);
  const unknown: { path: string; line: number | null; expected: 'text' | 'list' }[] = [];

  const write = (html: string) => {
    size += html.length;
    if (size > MAX_OUTPUT) throw new RenderLimitError('The rendered document is too large');
    out.push(html);
  };

  const writeElement = (node: ElementNode, scopes: readonly Scope[]) => {
    write(`<${node.tag}`);
    for (const [name, value] of node.attributes) write(` ${name}="${escapeHtml(value)}"`);
    write('>');
    if (node.isVoid) return;
    if (node.slot !== null) {
      const slot = Object.hasOwn(slots, node.slot) ? slots[node.slot] : undefined;
      if (slot === undefined) unknown.push({ path: node.slot, line: node.line, expected: 'text' });
      else {
        if (slot !== '') count(`slot.${node.slot}`);
        write(slot);
      }
    } else for (const child of node.children) visit(child, scopes);
    write(`</${node.tag}>`);
  };

  const holds = (path: string, scopes: readonly Scope[], line: number | null) => {
    const found = find(scopes, path);
    if (!found) unknown.push({ path, line, expected: 'text' });
    return found !== undefined && isPresent(found.value);
  };

  const visit = (node: TemplateNode, scopes: readonly Scope[]): void => {
    if (node.kind === 'text') {
      for (const part of node.parts) {
        if (typeof part === 'string') {
          write(escapeHtml(part));
          continue;
        }
        const found = find(scopes, part.path);
        if (typeof found?.value !== 'string') {
          unknown.push({ ...part, expected: 'text' });
          continue;
        }
        const text = found.value.replace(BIDI_OVERRIDES, '');
        if (text === '') continue;
        count(found.path);
        // A label is already in the page's language and direction.
        if (found.path.startsWith('t.')) {
          write(escapeHtml(text));
          continue;
        }
        // Isolated, so an Arabic name inside a French line keeps its own order, and back.
        write(`<bdi>${escapeHtml(text)}</bdi>`);
      }
      return;
    }
    if (node.if !== null && !holds(node.if, scopes, node.line)) return;
    if (node.unless !== null && holds(node.unless, scopes, node.line)) return;
    if (node.each === null) {
      writeElement(node, scopes);
      return;
    }
    const found = find(scopes, node.each);
    if (!found || !isList(found.value)) {
      unknown.push({ path: node.each, line: node.line, expected: 'list' });
      return;
    }
    for (const data of found.value) {
      writeElement(node, [...scopes, { data, prefix: `${found.path}.` }]);
    }
  };

  for (const node of template) visit(node, [{ data: view, prefix: '' }]);
  return { html: out.join(''), shown, unknown };
}
