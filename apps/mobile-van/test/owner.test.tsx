import 'fake-indexeddb/auto';
import { cleanup, configure, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockFetch } from '@zaki/ui/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { ownerRoutes } from '../mock/owner.js';
import { App } from '../src/app.js';
import { VanDatabase } from '../src/engine/index.js';

configure({ asyncUtilTimeout: 5000 });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

function open(path: string, isClosed = false) {
  const urls: string[] = [];
  const answer = createMockFetch(ownerRoutes(() => isClosed));
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    return answer(input, init);
  });
  window.history.replaceState(null, '', path);
  render(<App db={new VanDatabase()} />);
  return urls;
}
async function signIn() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Code entreprise'), 'tell-negoce');
  await user.type(screen.getByLabelText('Identifiant'), 'karim');
  await user.type(screen.getByLabelText('Mot de passe'), 'une phrase longue');
  await user.click(screen.getByRole('button', { name: 'Entrer' }));
}

it('opens the board from the first screen, and again from the home screen icon', async () => {
  const urls = open('/');
  await userEvent.click(await screen.findByRole('link', { name: 'Je suis le propriétaire' }));
  await signIn();
  expect(await screen.findByText('Ventes du jour')).toBeTruthy();
  expect(await screen.findByText('Créances clients')).toBeTruthy();
  expect(urls.some((url) => url.includes('/sync/'))).toBe(false);
  cleanup();
  open('/');
  expect(await screen.findByText('Ventes du jour')).toBeTruthy();
});

it('says so when the board is closed, and shows no figure', async () => {
  open('/proprietaire', true);
  await signIn();
  expect(await screen.findByText('Tableau non ouvert')).toBeTruthy();
  await waitFor(() => {
    expect(document.body.textContent).not.toMatch(/Ventes du jour|DA/);
  });
});
