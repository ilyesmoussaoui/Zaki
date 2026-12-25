import { createMockFetch } from '@zaki/ui/testing';
import { cleanup, configure, render } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { createRoutes, createState } from '../mock/install.js';
import type { MockState } from '../mock/state.js';
import { App } from '../src/app.js';
import { printDocument } from '../src/desk/print.js';

// Paper comes out of a printer, which jsdom does not have. Tests read what was asked.
vi.mock('../src/desk/print.js', () => ({ printDocument: vi.fn(() => Promise.resolve()) }));

export const printed = vi.mocked(printDocument);

// A screen loads on demand, which takes longer while every suite runs at once.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no modal dialogs and no scrolling. Opening one moves the focus into it.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
  this.querySelector<HTMLElement>('input, select, button')?.focus();
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
Element.prototype.scrollIntoView = () => undefined;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute('dir');
});

/** The real application against sample answers. `state` can change while it runs. */
export function open(path: string, change: (state: MockState) => void = () => undefined) {
  const state = createState();
  const { me } = state;
  if (!me) throw new Error('No sample user');
  change(state);
  const answer = createMockFetch(
    createRoutes(state, () => me),
    {
      headers: () => ({ 'x-entitlements-version': state.rights.revision }),
      rights: () => state.rights,
    },
  );
  const requests: { url: string; headers: Headers }[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), headers: new Headers(init?.headers) });
    return answer(input, init);
  });
  window.history.replaceState(null, '', path);
  render(<App />);
  return { state, requests, me };
}
