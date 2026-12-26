import { createClient, portal } from '@zaki/contracts';
import { createApiHooks } from '@zaki/ui/data';

/** The session is a cookie of its own, apart from the one of the wholesaler's staff. */
export const call = createClient({ fetch: (input, init) => fetch(input, init) });
export const { useApi, useApiPages, useAction } = createApiHooks(call);
export const {
  portalSession: session,
  portalCatalog: catalog,
  portalOrders: orders,
  portalAccount: account,
} = portal;

export type Me = portal.PortalMe;
export type Front = portal.PortalFront;
export type Product = portal.PortalProduct;
export type Packaging = Product['packagings'][number];
export type Offer = portal.PortalOffer;
export type CartLine = portal.PortalCartLine;
export type Quote = portal.PortalQuote;
export type Order = portal.PortalOrder;
export type OrderState = portal.PortalOrderState;
export type Invoice = portal.PortalInvoice;
