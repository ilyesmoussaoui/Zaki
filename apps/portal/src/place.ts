/**
 * Addresses of the portal. `/portail/<supplier>` and `/portail/<supplier>/<company>` are what a
 * wholesaler hands out. The pages stand under `/c`, one letter, because a supplier's name has two
 * at least and so can never be mistaken for a page.
 */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

export const PAGES = {
  shelf: '/c',
  cart: '/c/panier',
  orders: '/c/commandes',
  account: '/c/compte',
  statement: '/c/compte/releve',
  settings: '/c/reglages',
} as const;
export const orderPage = (id: string) => `${PAGES.orders}/${id}`;
export const INVITATION = '/invitation';

export interface Place {
  tenant: string;
  company?: string;
}

const SUPPLIER = /^\/([a-z0-9-]{2,63})(?:\/([^/]{1,20}))?\/?$/i;

export function placeOf(path: string): Place | null {
  const [, tenant, company] = SUPPLIER.exec(path) ?? [];
  if (!tenant) return null;
  try {
    return {
      tenant: tenant.toLowerCase(),
      ...(company ? { company: decodeURIComponent(company) } : {}),
    };
  } catch {
    // A link cut in the middle of a letter.
    return null;
  }
}

/** Whether a link leads to the supplier this person already signed in to. */
export const isSamePlace = (link: Place, supplier: { tenant: string; company: string }) =>
  link.tenant === supplier.tenant &&
  (link.company === undefined || link.company.toLowerCase() === supplier.company.toLowerCase());

const KEY = 'zaki.portal.place';
/** Opened from the home screen, the portal starts without the name of the supplier. */
export function rememberPlace({ tenant, company }: Place): void {
  localStorage.setItem(KEY, `/${tenant}${company ? `/${encodeURIComponent(company)}` : ''}`);
}
export const rememberedPlace = (): Place | null => placeOf(localStorage.getItem(KEY) ?? '');
export const forgetPlace = (): void => {
  localStorage.removeItem(KEY);
};
