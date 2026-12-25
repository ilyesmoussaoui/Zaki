import type { Catalog, Catalogs, Message } from './translate.js';

/** `zero` may fall back to `other`; the four others change the noun itself. */
const ARABIC_PLURALS = ['one', 'two', 'few', 'many', 'other'] as const;

const texts = (message: Message): string[] =>
  typeof message === 'string' ? [message] : Object.values(message);

const placeholders = (message: Message): string =>
  [...new Set(texts(message).flatMap((text) => text.match(/\{\w+\}/g) ?? []))].sort().join(' ');

/** What the compiler cannot see: empty text, lost placeholders, incomplete Arabic plurals. */
export function findCatalogProblems(catalogs: Catalogs<Catalog>): string[] {
  const problems: string[] = [];
  const { fr, ar } = catalogs;
  for (const key of Object.keys(ar)) if (!(key in fr)) problems.push(`${key}: not in French`);
  for (const [key, source] of Object.entries(fr)) {
    const target = (ar as Catalog)[key];
    if (target === undefined) {
      problems.push(`${key}: missing in Arabic`);
      continue;
    }
    if (texts(target).some((text) => text.trim() === '')) problems.push(`${key}: empty in Arabic`);
    if (placeholders(source) !== placeholders(target)) problems.push(`${key}: placeholders differ`);
    if (typeof source !== 'string') {
      const missing = ARABIC_PLURALS.filter((form) => !(form in (target as object)));
      if (missing.length) problems.push(`${key}: Arabic plural lacks ${missing.join(', ')}`);
    }
  }
  return problems;
}
