import { CLIENT_SECTIONS } from '@zaki/ui';
import { expect, it } from 'vitest';
import { SCREENS } from '../src/areas.js';

it('has a screen for every page of the menu', () => {
  const pages = CLIENT_SECTIONS.flatMap((section) => section.pages.map(({ path }) => path));
  expect(pages.filter((path) => !SCREENS[path])).toEqual([]);
});
