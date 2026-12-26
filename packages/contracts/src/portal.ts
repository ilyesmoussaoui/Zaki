import { z } from 'zod';
import { statement } from './clients.js';
import { endpoint } from './endpoint.js';
import { fileAnswer } from './files.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  noContent,
  pageOf,
  positiveDecimalString,
  rateString,
  uuid,
} from './primitives.js';

/**
 * The order portal: what a wholesaler's own clients see and do. docs/spec/contracts.md, section 9.
 *
 * Nothing here says what goods cost, what margin they leave or how many are in stock.
 */

const anyone = { audience: 'public' } as const;
const signedIn = { audience: 'portal' } as const;
const account = { audience: 'portal', needs: 'account' } as const;

export const portalLocale = z.enum(['fr', 'ar']);
export type PortalLocale = z.infer<typeof portalLocale>;

/**
 * A phone as people write it, `0550 12 34 56`, in the form it is kept in: `+213550123456`.
 * Null when it is not one.
 */
export function normalPhone(text: string): string | null {
  const digits = text.replace(/[\s.()/-]/g, '').replace(/^00/, '+');
  const phone = digits.replace(/^0/, '+213');
  return PHONE.test(phone) ? phone : null;
}
export const PHONE = /^\+[1-9]\d{7,14}$/;

/** The address of a portal: the customer's short name, and the company when it has several. */
const place = {
  tenant: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,63}$/, 'slug'),
  company: z.string().trim().max(20).optional(),
};
/** The code of the invitation link. It stands after the `#`, which browsers never send. */
const invitationToken = z.string().regex(/^[\w-]{22}\.[\w-]{43}$/, 'token');
const password = z.string().min(1).max(200);

const localized = { name: z.string(), nameAr: z.string().nullable() };

export const portalFront = z.object({
  ...localized,
  phone: z.string().nullable(),
  hasLogo: z.boolean(),
  welcome: z.object({ fr: z.string().nullable(), ar: z.string().nullable() }),
});
export type PortalFront = z.infer<typeof portalFront>;

export const portalMe = z.object({
  fullName: z.string(),
  /** The phone or the e-mail this person signs in with. */
  login: z.string(),
  locale: portalLocale,
  client: z.object({ ...localized, address: z.string().nullable() }),
  supplier: portalFront.extend({ tenant: z.string(), company: z.string() }),
  /** Whether balance, invoices and statement are shown to this person. */
  seesAccount: z.boolean(),
  ordering: z.object({
    /** `CLOSED`: by the wholesaler, for everyone. `BLOCKED`: this client. */
    state: z.enum(['OPEN', 'CLOSED', 'BLOCKED']),
    /** Before tax. Null: none. */
    minimumHt: decimalString.nullable(),
  }),
});
export type PortalMe = z.infer<typeof portalMe>;

export const portalSession = {
  front: endpoint({
    id: 'portal.front',
    method: 'GET',
    path: '/portal/v1/front',
    access: anyone,
    query: z.strictObject(place),
    response: portalFront,
  }),
  logo: endpoint({
    id: 'portal.logo',
    method: 'GET',
    path: '/portal/v1/logo',
    access: anyone,
    query: z.strictObject(place),
    response: fileAnswer,
    download: true,
  }),
  /** Wrong company, person or password: one answer for all, `auth.invalid_credentials`. */
  login: endpoint({
    id: 'portal.login',
    method: 'POST',
    path: '/portal/v1/login',
    access: anyone,
    body: z.strictObject({ ...place, login: z.string().trim().min(3).max(254), password }),
    response: portalMe,
  }),
  /** Who the invitation is for. A POST, so that the token stays out of every log. */
  readInvitation: endpoint({
    id: 'portal.invitation.read',
    method: 'POST',
    path: '/portal/v1/invitation',
    access: anyone,
    body: z.strictObject({ token: invitationToken }),
    response: z.object({
      fullName: z.string(),
      login: z.string(),
      locale: portalLocale,
      client: z.object(localized),
      supplier: portalFront.extend({ tenant: z.string(), company: z.string() }),
      /** A new password for someone who already had one. */
      isReset: z.boolean(),
    }),
  }),
  /** Chooses the password and signs in. The invitation works once. */
  acceptInvitation: endpoint({
    id: 'portal.invitation.accept',
    method: 'POST',
    path: '/portal/v1/invitation/accept',
    access: anyone,
    body: z.strictObject({ token: invitationToken, password, locale: portalLocale }),
    response: portalMe,
  }),
  me: endpoint({
    id: 'portal.me',
    method: 'GET',
    path: '/portal/v1/me',
    access: signedIn,
    response: portalMe,
  }),
  setLocale: endpoint({
    id: 'portal.me.locale',
    method: 'PUT',
    path: '/portal/v1/me/locale',
    access: signedIn,
    body: z.strictObject({ locale: portalLocale }),
    response: noContent,
    status: 204,
  }),
  /** Ends every other session of this person. */
  changePassword: endpoint({
    id: 'portal.me.password',
    method: 'POST',
    path: '/portal/v1/me/password',
    access: signedIn,
    body: z.strictObject({ current: password, next: password }),
    response: noContent,
    status: 204,
  }),
  logout: endpoint({
    id: 'portal.logout',
    method: 'POST',
    path: '/portal/v1/logout',
    access: { ...signedIn, allowedUntil: 'ARCHIVED' },
    response: noContent,
    status: 204,
  }),
};

// Catalogue ----------------------------------------------------------------------------

/** In words only: a client may not learn how much is in stock. Null when the wholesaler hides it. */
export const portalAvailability = z.enum(['AVAILABLE', 'LOW', 'OUT']).nullable();

export const portalPackaging = z.object({
  id: uuid,
  label: z.string(),
  labelAr: z.string().nullable(),
  /** Base units inside: 24 for a carton of 24. */
  factor: z.string(),
  isDefault: z.boolean(),
  /**
   * For one of this packaging, before tax, discount taken off. Rising quantities, the last one
   * reached applies. Empty: no price is set, so it is asked for by phone.
   */
  prices: z.array(z.object({ from: decimalString, unitHt: decimalString, unitTtc: decimalString })),
});
export const portalOffer = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('FREE_UNITS'),
    buy: decimalString,
    buyLabel: z.string(),
    buyLabelAr: z.string().nullable(),
    free: decimalString,
    freeLabel: z.string(),
    freeLabelAr: z.string().nullable(),
    /** Null: the same product. */
    gift: z.object(localized).nullable(),
  }),
  z.object({
    kind: z.literal('DISCOUNT'),
    buy: decimalString,
    buyLabel: z.string(),
    buyLabelAr: z.string().nullable(),
    /** A percentage, or an amount off each unit. */
    rate: rateString.nullable(),
    amount: decimalString.nullable(),
  }),
]);
export type PortalOffer = z.infer<typeof portalOffer>;

export const portalProduct = z.object({
  id: uuid,
  sku: z.string(),
  ...localized,
  familyId: uuid.nullable(),
  tvaRate: rateString.nullable(),
  availability: portalAvailability,
  packagings: z.array(portalPackaging),
  offers: z.array(portalOffer),
});
export type PortalProduct = z.infer<typeof portalProduct>;

export const portalCatalog = {
  families: endpoint({
    id: 'portal.families',
    method: 'GET',
    path: '/portal/v1/families',
    access: signedIn,
    /** Only families that hold something for sale, with their parents. */
    response: z.object({
      items: z.array(z.object({ id: uuid, parentId: uuid.nullable(), ...localized })),
    }),
  }),
  products: endpoint({
    id: 'portal.products',
    method: 'GET',
    path: '/portal/v1/products',
    access: signedIn,
    query: z.strictObject({
      q: z.string().trim().max(120).optional(),
      familyId: uuid.optional(),
      cursor: z.string().max(400).optional(),
      limit: z.coerce.number().int().min(1).max(60).default(24),
    }),
    response: pageOf(portalProduct),
  }),
  /** What this client orders most, best first. */
  usual: endpoint({
    id: 'portal.products.usual',
    method: 'GET',
    path: '/portal/v1/products/usual',
    access: signedIn,
    response: z.object({ items: z.array(portalProduct) }),
  }),
};

// Orders -------------------------------------------------------------------------------

export const portalCartLine = z.strictObject({
  productId: uuid,
  packagingId: uuid,
  quantity: positiveDecimalString.refine((v) => /[1-9]/.test(v), 'positive'),
});
export type PortalCartLine = z.infer<typeof portalCartLine>;
const cartLines = z.array(portalCartLine).min(1).max(200);

const goods = z.object({
  productId: uuid,
  packagingId: uuid,
  ...localized,
  packaging: z.string(),
  packagingAr: z.string().nullable(),
  quantity: decimalString,
});
const totals = z.object({
  ht: decimalString,
  tva: decimalString,
  ttc: decimalString,
  /** Returnable crates and bottles, on top of `ttc`. */
  deposits: decimalString,
});

export const portalQuote = z.object({
  /** In the order they were sent. */
  lines: z.array(
    goods.extend({
      sku: z.string(),
      factor: z.string(),
      availability: portalAvailability,
      /** Set when this line cannot be ordered. It then counts for nothing in the totals. */
      problem: z.enum(['NOT_FOR_SALE', 'NO_PRICE', 'NOT_WHOLE']).nullable(),
      unitPriceHt: decimalString.nullable(),
      discountRate: rateString,
      lineHt: decimalString.nullable(),
      /** Bonus goods this line earned. */
      free: z.array(goods),
    }),
  ),
  /** Products that no longer exist here. Take them out of the cart. */
  unknown: z.array(uuid),
  totals,
  /** Missing before the smallest order is reached, before tax. Null: nothing. */
  missingHt: decimalString.nullable(),
  /** This order would take the client over the credit agreed. It may still be sent. */
  overCredit: z.boolean(),
});
export type PortalQuote = z.infer<typeof portalQuote>;

export const portalOrderState = z.enum([
  'SENT',
  'CONFIRMED',
  'PARTLY_DELIVERED',
  'DELIVERED',
  /** The wholesaler closed it with something left. That part will not come. */
  'CLOSED',
  'REFUSED',
  'CANCELLED',
]);
export type PortalOrderState = z.infer<typeof portalOrderState>;

export const portalOrderSummary = z.object({
  id: uuid,
  state: portalOrderState,
  /** The number of the order once confirmed, a short reference before that. */
  reference: z.string(),
  /** Taken by the wholesaler, on the phone for example, and not here. */
  isFromPortal: z.boolean(),
  date: fiscalDate,
  sentAt: instant.nullable(),
  lineCount: z.int(),
  totalTtc: decimalString,
});
export type PortalOrderSummary = z.infer<typeof portalOrderSummary>;

export const portalOrder = portalOrderSummary.extend({
  yourReference: z.string().nullable(),
  note: z.string().nullable(),
  deliveryAddress: z.string().nullable(),
  /** Who sent it, for a client with several people. */
  sentBy: z.string().nullable(),
  refusalReason: z.string().nullable(),
  lines: z.array(
    goods.extend({
      isFree: z.boolean(),
      unitPriceHt: decimalString.nullable(),
      discountRate: rateString,
      lineHt: decimalString.nullable(),
      /** What was asked for, when the wholesaler confirmed something else. `0.0000`: added. */
      asked: decimalString.nullable(),
      /** In this packaging. Null until the order is confirmed. */
      delivered: decimalString.nullable(),
    }),
  ),
  /** Asked for, and left out by the wholesaler. */
  removed: z.array(goods),
  totals,
  deliveries: z.array(z.object({ number: z.string(), date: fiscalDate })),
  canCancel: z.boolean(),
});
export type PortalOrder = z.infer<typeof portalOrder>;

export const portalOrders = {
  /** Prices a cart exactly as the order will be. */
  quote: endpoint({
    id: 'portal.orders.quote',
    method: 'POST',
    path: '/portal/v1/quote',
    access: { ...signedIn, allowedUntil: 'READ_ONLY' },
    body: z.strictObject({ lines: cartLines }),
    response: portalQuote,
  }),
  place: endpoint({
    id: 'portal.orders.place',
    method: 'POST',
    path: '/portal/v1/orders',
    access: signedIn,
    body: z.strictObject({
      lines: cartLines,
      /** `ttc` and `deposits` as the screen showed them. The order is refused rather than priced differently. */
      expectedTotal: decimalString,
      yourReference: z.string().trim().max(80).optional(),
      note: z.string().trim().max(1000).optional(),
      deliveryAddress: z.string().trim().max(500).optional(),
    }),
    response: portalOrder,
    status: 201,
    idempotent: true,
  }),
  list: endpoint({
    id: 'portal.orders.list',
    method: 'GET',
    path: '/portal/v1/orders',
    access: signedIn,
    query: z.strictObject({
      cursor: z.string().max(400).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }),
    response: pageOf(portalOrderSummary),
  }),
  get: endpoint({
    id: 'portal.orders.get',
    method: 'GET',
    path: '/portal/v1/orders/:id',
    access: signedIn,
    params: idParams,
    response: portalOrder,
  }),
  /** Until the wholesaler answers. */
  cancel: endpoint({
    id: 'portal.orders.cancel',
    method: 'POST',
    path: '/portal/v1/orders/:id/cancel',
    access: signedIn,
    params: idParams,
    response: portalOrder,
  }),
};

// Account ------------------------------------------------------------------------------

export const portalInvoice = z.object({
  id: uuid,
  kind: z.enum(['FACTURE', 'AVOIR']),
  number: z.string(),
  date: fiscalDate,
  dueDate: fiscalDate.nullable(),
  /** Tax and deposits included. */
  amount: decimalString,
  /** Still to be paid. */
  left: decimalString,
  state: z.enum(['PAID', 'PARTIAL', 'UNPAID', 'OVERDUE', 'CANCELLED']),
});
export type PortalInvoice = z.infer<typeof portalInvoice>;

export const portalAccount = {
  summary: endpoint({
    id: 'portal.account',
    method: 'GET',
    path: '/portal/v1/account',
    access: account,
    response: z.object({
      asOf: fiscalDate,
      /** Invoices less payments, and deliveries that wait for their invoice. Negative: credit. */
      totalDue: decimalString,
      invoiced: decimalString,
      uninvoiced: decimalString,
      overdue: decimalString,
      /** Cheques handed over that the bank has not paid yet. */
      checks: decimalString,
      /** Null when no ceiling was agreed. */
      credit: z.object({ limit: decimalString, available: decimalString }).nullable(),
      /** Oldest first. */
      open: z.array(
        z.object({
          /** Null for what was owed before the wholesaler used Zaki, and for other debts. */
          invoiceId: uuid.nullable(),
          reference: z.string().nullable(),
          date: fiscalDate,
          dueDate: fiscalDate,
          daysOverdue: z.int(),
          amount: decimalString,
          left: decimalString,
        }),
      ),
    }),
  }),
  invoices: endpoint({
    id: 'portal.invoices',
    method: 'GET',
    path: '/portal/v1/invoices',
    access: account,
    query: z.strictObject({
      cursor: z.string().max(400).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }),
    response: pageOf(portalInvoice),
  }),
  /** Marked as a copy. PDF, or a page to print where the installation makes no PDF. */
  invoiceFile: endpoint({
    id: 'portal.invoices.file',
    method: 'GET',
    path: '/portal/v1/invoices/:id/file',
    access: account,
    params: idParams,
    query: z.strictObject({ locale: portalLocale.default('fr') }),
    response: fileAnswer,
    download: true,
  }),
  statement: endpoint({
    id: 'portal.statement',
    method: 'GET',
    path: '/portal/v1/statement',
    access: account,
    query: z.strictObject({ from: fiscalDate, to: fiscalDate }),
    response: statement.omit({ clientId: true }).extend({
      lines: z.array(
        statement.shape.lines.element.omit({
          id: true,
          label: true,
          salesDocumentId: true,
          paymentId: true,
        }),
      ),
    }),
  }),
};
