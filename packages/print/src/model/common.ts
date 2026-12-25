import {
  decimalString,
  fiscalDate,
  instant,
  positiveDecimalString,
  rateString,
} from '@zaki/contracts';
import { z } from 'zod';

export { decimalString, fiscalDate, instant, positiveDecimalString, rateString };

/** Empty text and `null` mean the same thing: the row disappears from the page. */
export const text = z.string().nullable().default(null);
export const optionalDate = fiscalDate.nullable().default(null);
export const optionalAmount = decimalString.nullable().default(null);

/** Payment modes of `prisma/schema.prisma`. */
export const paymentMode = z.enum([
  'CASH',
  'CHECK',
  'DRAFT',
  'BANK_TRANSFER',
  'CARD',
  'CASH_BANK_DEPOSIT',
  'ON_CREDIT',
  'MIXED',
]);
export type PaymentMode = z.infer<typeof paymentMode>;

/**
 * A party as it was on the day of validation. Take it from `sales_document_parties`, never from
 * the live client card: a reprint must show the address the invoice was issued with.
 */
export const printParty = z.object({
  legalName: z.string().min(1),
  legalNameAr: text,
  /** An enum value such as `SARL`, or free text. */
  legalForm: text,
  activity: text,
  address: z.string(),
  addressAr: text,
  rc: text,
  nif: text,
  nis: text,
  ai: text,
  shareCapital: optionalAmount,
  phone: text,
  email: text,
  bankAccount: text,
});
export type PrintParty = z.infer<typeof printParty>;
export type PrintPartyInput = z.input<typeof printParty>;

/** Position and hash in the audit chain. `null` on a draft or a document that is not chained. */
export const printProof = z
  .object({
    /** A BIGINT, so a string. */
    sequenceNo: z.string().regex(/^\d+$/),
    recordHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .nullable()
  .default(null);
export type PrintProof = z.infer<typeof printProof>;

/** Another document named on this one: number and date always travel together. */
export const documentRef = z.object({ number: z.string().min(1), issueDate: fiscalDate });
export type DocumentRef = z.infer<typeof documentRef>;

/** Only definitions with `showOnPrint`, in their print order, with the value already readable. */
export const printCustomField = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/i),
  labelFr: z.string(),
  labelAr: z.string(),
  value: z.string(),
});
export const customFields = z.array(printCustomField).default([]);

export const printLot = z.object({ code: z.string(), expiryDate: optionalDate });
export type PrintLot = z.infer<typeof printLot>;

/** Transport details required by decree 05-468 arts. 12 to 15. */
export const printTransport = z.object({
  driverName: text,
  driverIdNumber: text,
  vehiclePlate: text,
  /** Delivery-note authorisation of the seller. */
  authorizationNo: text,
  authorizationDate: optionalDate,
});
export type PrintTransport = z.infer<typeof printTransport>;
export const NO_TRANSPORT: PrintTransport = {
  driverName: null,
  driverIdNumber: null,
  vehiclePlate: null,
  authorizationNo: null,
  authorizationDate: null,
};
