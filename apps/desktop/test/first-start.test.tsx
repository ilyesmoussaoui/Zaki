import { invoke } from '@tauri-apps/api/core';
import { LocaleProvider } from '@zaki/ui';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FirstStart } from '../src/first-start.js';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const command = vi.mocked(invoke);

afterEach(() => {
  cleanup();
  command.mockReset();
});

async function searchFor(address: string) {
  const user = userEvent.setup();
  render(
    <LocaleProvider locale="fr" onChange={() => undefined}>
      <FirstStart />
    </LocaleProvider>,
  );
  await user.type(screen.getByLabelText('Adresse du serveur'), address);
  await user.click(screen.getByRole('button', { name: 'Chercher le serveur' }));
  return user;
}

describe('the first start', () => {
  it('opens a server on the premises only once its code was compared', async () => {
    const server = {
      address: 'https://192.168.1.10',
      company: 'Sarl El Baraka',
      fingerprint: '4F2A 91C7',
    };
    command.mockResolvedValueOnce(server);
    const user = await searchFor('192.168.1.10');

    expect(await screen.findByText('4F2A 91C7')).toBeTruthy();
    const open = screen.getByRole('button', { name: 'Ouvrir Zaki' });
    expect(open).toHaveProperty('disabled', true);

    await user.click(screen.getByLabelText('Le code est identique'));
    await user.click(open);
    expect(command).toHaveBeenLastCalledWith('use_server', {
      address: server.address,
      fingerprint: server.fingerprint,
    });
  });

  it('asks for no comparison when a known authority vouches for the server', async () => {
    command.mockResolvedValueOnce({
      address: 'https://erp.example.dz',
      company: null,
      fingerprint: null,
    });
    await searchFor('erp.example.dz');
    const open = await screen.findByRole('button', { name: 'Ouvrir Zaki' });
    expect(open).toHaveProperty('disabled', false);
    expect(screen.queryByLabelText('Le code est identique')).toBeNull();
  });

  it('says so when nothing answers, and keeps the address', async () => {
    command.mockRejectedValueOnce(new Error('no answer'));
    await searchFor('10.0.0.9');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByLabelText('Adresse du serveur')).toHaveProperty('value', '10.0.0.9');
  });
});
