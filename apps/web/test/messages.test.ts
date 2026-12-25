import { findCatalogProblems } from '@zaki/i18n/testing';
import type { Catalog, Catalogs } from '@zaki/i18n';
import { expect, it } from 'vitest';

const areas = import.meta.glob<{ catalogs: Catalogs<Catalog> }>('../src/*/messages.ts', {
  eager: true,
});

it('has every sentence of every area in both languages', () => {
  for (const [file, { catalogs }] of Object.entries(areas)) {
    expect(findCatalogProblems(catalogs), file).toEqual([]);
  }
});
