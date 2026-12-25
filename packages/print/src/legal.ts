import type { ViewObject, ViewValue } from './template/render.js';

/** How many non-empty texts a path leads to: `lines.amount` gives one per line. */
function countValues(value: ViewValue | undefined, path: readonly string[]): number {
  if (value === undefined) return 0;
  if (Array.isArray(value)) {
    return (value as readonly ViewObject[]).reduce((n, item) => n + countValues(item, path), 0);
  }
  const [head, ...rest] = path;
  if (head === undefined) return typeof value === 'string' && value !== '' ? 1 : 0;
  if (typeof value !== 'object') return 0;
  const object = value as ViewObject;
  return Object.hasOwn(object, head) ? countValues(object[head], rest) : 0;
}

/**
 * Mentions that have a value but are not on the page, or not for every line. A field without a
 * value is not a layout fault: validation decides whether it may be empty.
 */
export function missingLegalFields(
  legal: readonly string[],
  view: ViewObject,
  slots: Readonly<Record<string, string>>,
  shown: ReadonlyMap<string, number>,
): string[] {
  const expected = (path: string) =>
    path.startsWith('slot.')
      ? Number((slots[path.slice(5)] ?? '') !== '')
      : countValues(view, path.split('.'));
  return legal.filter((entry) => {
    const choices = entry.split('|').filter((path) => expected(path) > 0);
    return choices.length > 0 && !choices.some((path) => (shown.get(path) ?? 0) >= expected(path));
  });
}
