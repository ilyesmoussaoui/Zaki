import {
  type CssNode,
  type Declaration,
  generate,
  type List,
  parse,
  type Rule,
  type Selector,
  walk,
} from 'css-tree';
import type { TemplateIssue, TemplateIssueCode } from '../template/errors.js';
import { TOKENS } from '../tokens.js';

/**
 * Tenant CSS is untrusted. Only the properties below exist, and none of them can load
 * something, leave the template's box, or make text invisible by a switch. What a list cannot
 * see, such as white text on white paper, stays the publisher's responsibility.
 */

const BOX = ['', '-top', '-bottom', '-left', '-right', '-inline', '-block'];
const LOGICAL = ['-inline-start', '-inline-end', '-block-start', '-block-end'];
const PROPERTIES = new Set([
  ...['color', 'background-color', 'font-family', 'font-size', 'font-style', 'font-weight'],
  ...['font-variant-numeric', 'letter-spacing', 'line-height', 'text-align', 'text-transform'],
  ...['text-decoration', 'vertical-align', 'white-space', 'overflow-wrap', 'word-break'],
  ...[...BOX, ...LOGICAL].flatMap((side) => [`margin${side}`, `padding${side}`]),
  ...[...BOX, ...LOGICAL].flatMap((side) => [
    `border${side}`,
    `border${side}-width`,
    `border${side}-style`,
    `border${side}-color`,
  ]),
  ...['border-width', 'border-style', 'border-color', 'border-radius', 'border-collapse'],
  ...['border-spacing', 'box-sizing', 'table-layout', 'caption-side', 'list-style-type'],
  ...['width', 'min-width', 'max-width', 'height', 'min-height', 'display'],
  ...['flex', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'order'],
  ...['justify-content', 'justify-items', 'justify-self', 'align-content', 'align-items'],
  ...['align-self', 'gap', 'row-gap', 'column-gap', 'grid-template-columns'],
  ...['grid-template-rows', 'grid-auto-flow', 'grid-auto-rows', 'grid-auto-columns'],
  ...['grid-column', 'grid-row', 'break-inside', 'break-before', 'break-after'],
  ...['page-break-inside', 'page-break-before', 'page-break-after', 'orphans', 'widows'],
]);
const DISPLAYS = new Set([
  ...['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'contents'],
  ...['table', 'table-row', 'table-cell', 'list-item'],
]);
const FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'var', 'repeat', 'minmax', 'fit-content']);
const VARIABLES = new Set(
  [...Object.keys(TOKENS), 'paper', 'font-ui', 'font-figure'].map((name) => `--${name}`),
);
/** Smallest readable print, in CSS pixels. */
const MIN_FONT_PX = 9;
const PX_PER_UNIT: Readonly<Record<string, number>> = { px: 1, pt: 96 / 72, mm: 96 / 25.4 };
const PSEUDO_CLASSES = new Set([
  ...['first-child', 'last-child', 'nth-child', 'only-child', 'first-of-type', 'last-of-type'],
  ...['nth-of-type', 'nth-last-child', 'not', 'is', 'where', 'lang', 'dir', 'empty'],
]);
const MAX_CSS = 100_000;

/**
 * A browser reads `\7a k-` as `zk-`, css-tree leaves it as written, so a name with an escape
 * would pass every list here. No template needs one.
 */
const hasEscape = (name: string): boolean => name.includes('\\');

type Report = (code: TemplateIssueCode, detail: string, line: number | null) => void;

const lineOf = (node: CssNode): number | null => node.loc?.start.line ?? null;

function checkDeclaration(node: Declaration, report: Report): boolean {
  const property = node.property.toLowerCase();
  const line = lineOf(node);
  if (!PROPERTIES.has(property)) {
    report('CSS_PROPERTY_NOT_ALLOWED', node.property, line);
    return false;
  }
  const refuse = () => {
    report('CSS_VALUE_NOT_ALLOWED', generate(node).slice(0, 120), line);
    return false;
  };
  // Marks and margins of the page rely on winning over the template.
  if (node.important || node.value.type !== 'Value') return refuse();

  const parts = node.value.children.toArray();
  let isSafe = true;
  walk(node.value, (part) => {
    switch (part.type) {
      case 'Url':
      case 'Raw':
        isSafe = false;
        break;
      case 'Function': {
        const name = part.name.toLowerCase();
        if (!FUNCTIONS.has(name)) isSafe = false;
        // Alpha could make text vanish.
        else if (/^(rgb|hsl)a?$/.test(name) && hasAlpha(part.children)) isSafe = false;
        else if (name === 'var') {
          const children = part.children.toArray();
          const [variable] = children;
          if (children.length !== 1 || variable?.type !== 'Identifier') isSafe = false;
          else if (!VARIABLES.has(variable.name)) isSafe = false;
        }
        break;
      }
      case 'Hash':
        // #RGB and #RRGGBB only, for the same reason.
        if (![3, 6].includes(part.value.length)) isSafe = false;
        break;
      case 'Identifier':
        if (hasEscape(part.name)) isSafe = false;
        if (/^(transparent|none|hidden)$/i.test(part.name) && /color|display/.test(property)) {
          isSafe = false;
        }
        break;
      case 'Dimension':
      case 'Number':
      case 'Percentage':
        // Negative lengths pull text over other text or off the page.
        if (part.value.startsWith('-')) isSafe = false;
        break;
      default:
    }
  });
  if (!isSafe) return refuse();

  const [first] = parts;
  if (property === 'display') {
    if (
      parts.length !== 1 ||
      first?.type !== 'Identifier' ||
      !DISPLAYS.has(first.name.toLowerCase())
    )
      return refuse();
  }
  if (property === 'font-size') {
    if (parts.length !== 1 || first?.type !== 'Dimension') return refuse();
    const scale = PX_PER_UNIT[first.unit.toLowerCase()];
    // A CSS length on a style sheet, not an amount of money.
    if (scale === undefined || !(Number(first.value) * scale >= MIN_FONT_PX)) return refuse();
  }
  if (property === 'line-height') {
    if (parts.length !== 1 || first?.type !== 'Number' || !(Number(first.value) >= 1))
      return refuse();
  }
  return true;
}

function hasAlpha(children: List<CssNode>): boolean {
  let values = 0;
  let hasSlash = false;
  children.forEach((child) => {
    if (child.type === 'Operator' && child.value === '/') hasSlash = true;
    if (['Number', 'Percentage', 'Dimension'].includes(child.type)) values += 1;
  });
  return hasSlash || values !== 3;
}

/** Keeps a selector inside the template: `.total b` becomes `.zk-doc .total b`. */
function checkSelector(selector: Selector, report: Report): string | null {
  let isSafe = selector.children.first?.type !== 'Combinator';
  walk(selector, (node) => {
    if (node.type === 'ClassSelector' && hasEscape(node.name)) isSafe = false;
    if (node.type === 'TypeSelector' && hasEscape(node.name)) isSafe = false;
    if (node.type === 'ClassSelector' && node.name.toLowerCase().startsWith('zk-')) isSafe = false;
    if (node.type === 'PseudoElementSelector' || node.type === 'NestingSelector') isSafe = false;
    if (node.type === 'IdSelector' || node.type === 'AttributeSelector') isSafe = false;
    if (node.type === 'PseudoClassSelector' && !PSEUDO_CLASSES.has(node.name.toLowerCase())) {
      isSafe = false;
    }
    if (node.type === 'Raw') isSafe = false;
  });
  const text = generate(selector);
  if (!isSafe) {
    report('CSS_SELECTOR_NOT_ALLOWED', text.slice(0, 120), lineOf(selector));
    return null;
  }
  return `.zk-doc ${text}`;
}

const reporter =
  (issues: TemplateIssue[], source: 'html' | 'css', offset = 0): Report =>
  (code, detail, line) =>
    void issues.push({ code, detail, source, line: line === null ? null : line + offset });

/** Returns CSS written again from what was understood, never the submitted text. */
export function checkStylesheet(css: string): { css: string; issues: TemplateIssue[] } {
  const issues: TemplateIssue[] = [];
  const report = reporter(issues, 'css');
  if (css.length > MAX_CSS) {
    report('TEMPLATE_TOO_LARGE', String(css.length), null);
    return { css: '', issues };
  }
  const sheet = parse(css, {
    positions: true,
    parseCustomProperty: true,
    onParseError: (error) => {
      report('CSS_MALFORMED', error.message, error.line);
    },
  });
  if (sheet.type !== 'StyleSheet') return { css: '', issues };

  const rules: string[] = [];
  sheet.children.forEach((node) => {
    if (node.type === 'Comment' || node.type === 'WhiteSpace') return;
    if (node.type !== 'Rule') {
      report(
        'CSS_RULE_NOT_ALLOWED',
        node.type === 'Atrule' ? `@${node.name}` : node.type,
        lineOf(node),
      );
      return;
    }
    rules.push(checkRule(node, report));
  });
  return { css: rules.join('\n'), issues };
}

function checkRule(rule: Rule, report: Report): string {
  const selectors: string[] = [];
  if (rule.prelude.type === 'SelectorList') {
    rule.prelude.children.forEach((selector) => {
      if (selector.type !== 'Selector') return;
      const scoped = checkSelector(selector, report);
      if (scoped) selectors.push(scoped);
    });
  } else report('CSS_MALFORMED', generate(rule.prelude).slice(0, 120), lineOf(rule));
  const declarations: string[] = [];
  rule.block.children.forEach((node) => {
    if (node.type === 'Declaration') {
      if (checkDeclaration(node, report)) declarations.push(generate(node));
    } else if (node.type !== 'Comment' && node.type !== 'WhiteSpace') {
      report('CSS_RULE_NOT_ALLOWED', generate(node).slice(0, 120), lineOf(node));
    }
  });
  return `${selectors.join(',')}{${declarations.join(';')}}`;
}

/** An inline `style`, under the same rules. */
export function checkInlineStyle(style: string, line: number | null): string | TemplateIssue {
  const issues: TemplateIssue[] = [];
  const report = reporter(issues, 'html');
  const list = parse(style, {
    context: 'declarationList',
    onParseError: (error) => {
      report('CSS_MALFORMED', error.message, null);
    },
  });
  const declarations: string[] = [];
  if (list.type === 'DeclarationList') {
    list.children.forEach((node) => {
      if (node.type !== 'Declaration') report('CSS_MALFORMED', generate(node).slice(0, 120), null);
      else if (checkDeclaration(node, report)) declarations.push(generate(node));
    });
  }
  const [issue] = issues;
  return issue ? { ...issue, line } : declarations.join(';');
}
