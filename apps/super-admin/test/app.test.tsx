import { platform } from '@zaki/contracts';
import { findCatalogProblems } from '@zaki/i18n/testing';
import { createMockFetch } from '@zaki/ui/testing';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { records } from '../mock/data.js';
import { resolvePreset } from '../mock/entitlements.js';
import { routes } from '../mock/install.js';
import { can } from '../src/api.js';
import { App } from '../src/app.js';
import { messages } from '../src/messages.js';
import { pricesOf } from '../src/screens/plans.js';

// jsdom has no modal dialogs.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};

const SIGNED = 'zaki.mock.console';
beforeEach(() => {
  sessionStorage.setItem(SIGNED, '1');
  vi.stubGlobal('fetch', createMockFetch(routes));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});
const open = (path: string) => {
  window.history.replaceState(null, '', `/super-admin${path}`);
  render(<App />);
  return userEvent.setup();
};
/** A customer whose plan carries lots, with nothing that would block turning them off. */
const customer = () => {
  const found = records.find(
    ({ rights, openTours }) =>
      rights &&
      !openTours &&
      resolvePreset(rights.preset).modules.batch_fefo &&
      !rights.modules.batch_fefo,
  );
  if (!found?.rights) throw new Error('No sample customer has lots');
  return { id: found.tenant.id, rights: () => found.rights };
};
const preview = async () => within(await screen.findByTestId('client-preview'));

describe('switching a module off', () => {
  it('removes it from the customer’s screen in the preview, then applies with a reason', async () => {
    const { id, rights } = customer();
    const user = open(`/tenants/${id}/modules`);
    const lots = await screen.findByRole('switch', { name: messages.fr['module.batch_fefo'] });
    expect((await preview()).getByText('F7')).toBeTruthy();

    await user.click(lots);
    await waitFor(async () => {
      expect((await preview()).queryByText('F7')).toBeNull();
    });
    // Its fine settings leave the console at the same moment.
    expect(
      screen.queryByRole('switch', { name: messages.fr['flag.block_expired_batches'] }),
    ).toBeNull();

    const apply = await screen.findByRole('button', { name: 'Appliquer' });
    await user.click(apply);
    expect(rights()?.modules.batch_fefo).toBeUndefined();
    await user.type(screen.getByLabelText(messages.fr['field.reason']), 'Demande du client');
    await user.click(apply);
    await screen.findByText('Droits appliqués.');
    expect(rights()?.modules.batch_fefo).toMatchObject({ state: 'OFF' });
  });
});

describe('opening the account of a prospect', () => {
  it('asks for what is missing, then shows the password before the page changes', async () => {
    const prospect = records.find(({ tenant }) => tenant.status === 'PROSPECT');
    if (!prospect) throw new Error('No sample prospect');
    prospect.tenant.dossiers = [];
    const fr = messages.fr;
    const user = open(`/tenants/${prospect.tenant.id}/modules`);
    const confirm = await screen.findByRole('button', { name: fr['open.confirm'] });
    await user.click(confirm);
    expect(screen.getAllByText(fr['field.required']).length).toBeGreaterThan(5);

    const fill = async (label: string, value: string) => {
      const field = screen.getByLabelText(label);
      await user.clear(field);
      await user.type(field, value);
    };
    await fill(fr['legal.name'], 'EURL Atlas');
    await user.selectOptions(screen.getByLabelText(fr['legal.form']), 'EURL');
    for (const key of ['legal.rc', 'legal.nif', 'legal.nis', 'legal.ai'] as const) {
      await fill(fr[key], '002009123456789');
    }
    await fill(fr['legal.address'], 'Blida');
    await user.selectOptions(screen.getByLabelText(fr['legal.wilaya']), '09');
    await fill(fr['person.name'], 'Lina Saadi');
    await fill(fr['person.username'], 'lina');
    await user.click(confirm);
    await user.click(await screen.findByRole('button', { name: fr['tempPassword.done'] }));
    expect(await screen.findByTestId('client-preview')).toBeTruthy();
    expect(prospect.tenant.status).toBe('TRIAL');
  });
});

describe('plan prices', () => {
  const at = (validFrom: string, validTo: string | null, amountHt: string) =>
    ({ billingCycle: 'MONTHLY', validFrom, validTo, amountHt }) as const;
  it('separates today’s price from the one already planned', () => {
    const prices = [
      at('2027-01-01', null, '20000.0000'),
      at('2026-01-01', '2026-12-31', '18000.0000'),
    ];
    const { current, next } = pricesOf({ prices }, 'MONTHLY', '2026-12-31');
    expect([current?.amountHt, next?.amountHt]).toEqual(['18000.0000', '20000.0000']);
    expect(pricesOf({ prices }, 'ANNUAL', '2026-12-31').current).toBeUndefined();
  });
});

describe('signing in', () => {
  it('asks for the six digits before it opens anything', async () => {
    sessionStorage.clear();
    const user = open('/');
    await user.type(
      await screen.findByLabelText(messages.fr['login.email']),
      'samira@zaki.example',
    );
    await user.type(
      screen.getByLabelText(messages.fr['field.password']),
      'un bon mot de passe{Enter}',
    );
    const code = await screen.findByLabelText(messages.fr['login.code']);
    expect(screen.queryByRole('navigation')).toBeNull();
    await user.type(code, '123456{Enter}');
    expect(await screen.findByRole('table')).toBeTruthy();
  });
});

describe('administrator roles', () => {
  it('come from the endpoint, so a button and its route agree', () => {
    const as = (role: 'OWNER' | 'READ_ONLY') =>
      ({ id: '', email: '', fullName: '', role }) as const;
    expect(can(as('OWNER'), platform.entitlements.apply)).toBe(true);
    expect(can(as('READ_ONLY'), platform.entitlements.apply)).toBe(false);
    expect(can(as('READ_ONLY'), platform.tenants.list)).toBe(true);
  });
});

describe('language', () => {
  it('has every sentence in both languages', () => {
    expect(findCatalogProblems(messages)).toEqual([]);
  });
  it('switches to Arabic, right to left', async () => {
    const user = open('/tenants');
    await user.click(await screen.findByRole('radio', { name: 'عربي' }));
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('heading', { name: messages.ar['nav.tenants'] })).toBeTruthy();
  });
});

describe('the publisher’s commitment', () => {
  const issue = { name: messages.fr['commitment.issue'] };

  it('is issued from a signed PDF, once per version', async () => {
    const user = open(`/tenants/${customer().id}/commitment`);
    expect(await screen.findByText(messages.fr['commitment.empty'])).toBeTruthy();
    await user.click(screen.getByRole('button', issue));
    const dialog = within(await screen.findByRole('dialog'));
    const input = dialog.getByLabelText<HTMLInputElement>(messages.fr['commitment.chooseFile'], {
      selector: 'input',
    });
    await user.click(dialog.getByRole('button', issue));
    expect(dialog.getByText(messages.fr['commitment.fileMissing'])).toBeTruthy();
    await user.upload(input, new File(['a letter'], 'lettre.pdf'));
    expect(await dialog.findByText(messages.fr['commitment.fileNotPdf'])).toBeTruthy();
    await user.upload(input, new File(['%PDF-1.7 signed'], 'signé.pdf'));
    expect(await dialog.findByText('signé.pdf')).toBeTruthy();
    await user.click(dialog.getByRole('button', issue));

    expect(await screen.findByRole('cell', { name: '1.0.0' })).toBeTruthy();
    await user.click(screen.getByRole('button', issue));
    const again = within(await screen.findByRole('dialog'));
    await user.type(again.getByLabelText(messages.fr['commitment.version']), '1.0.0');
    expect(again.getByText(messages.fr['commitment.taken'])).toBeTruthy();
  });
});

describe('a customer’s own server', () => {
  const find = (mode: string) => {
    const found = records.find(
      ({ tenant }) => tenant.deploymentMode === mode && tenant.status === 'ACTIVE',
    );
    if (!found) throw new Error(`No sample customer in ${mode}`);
    return found.tenant.id;
  };

  it('is prepared with a name, and its code is shown once', async () => {
    const user = open(`/tenants/${find('CLOUD')}/server`);
    expect(await screen.findByText(messages.fr['server.none'])).toBeTruthy();
    await user.click(screen.getByRole('button', { name: messages.fr['server.prepare'] }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(messages.fr['server.name']), 'Dépôt de Blida');
    await user.click(dialog.getByRole('button', { name: messages.fr['server.prepare'] }));
    const code = '7K2M-90QX-4BTV-R3HF';
    expect(await screen.findByText(code)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: messages.fr['action.close'] }));
    expect(screen.queryByText(code)).toBeNull();
    expect(await screen.findByText('Dépôt de Blida')).toBeTruthy();
  });

  it('shows how it is doing, and warns before it is replaced', async () => {
    const user = open(`/tenants/${find('HYBRID_LOCAL')}/server`);
    expect(await screen.findByText('212 Go')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: messages.fr['server.replace'] }));
    expect(await screen.findByText(messages.fr['server.replaceText'])).toBeTruthy();
  });
});
