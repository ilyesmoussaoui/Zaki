import type { api, api as Api, BodyOf } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { typing } from '../decimal.js';

export const DIRECTORY = '/clients/directory';

export interface ContactDraft {
  key: number;
  fullName: string;
  jobTitle: string;
  phone: string;
  email: string;
  isPrimary: boolean;
}

const TEXTS = [
  'legalNameAr',
  'tradeName',
  'rc',
  'nif',
  'nis',
  'ai',
  'activityLabel',
  'address',
  'addressAr',
  'phone',
  'whatsapp',
  'email',
  'notes',
] as const;
export type TextKey = (typeof TEXTS)[number] | 'legalName';

/** The client file as typed: everything is text until it is sent. */
export interface ClientDraft extends Record<TextKey, string> {
  kind: Api.Client['kind'];
  legalForm: NonNullable<Api.Client['legalForm']> | '';
  wilayaCode: string;
  contacts: readonly ContactDraft[];
  priceTierId: string;
  salesRepId: string;
  paymentTermDays: string;
  isRegular: boolean;
  creditLimit: string;
  creditPolicy: Api.Client['creditPolicy'];
  maxOverdueDays: string;
}

export function draftOf(client: api.Client | undefined, legalName = ''): ClientDraft {
  const texts = Object.fromEntries(TEXTS.map((key) => [key, client?.[key] ?? ''])) as Record<
    (typeof TEXTS)[number],
    string
  >;
  return {
    ...texts,
    legalName: client?.legalName ?? legalName,
    kind: client?.kind ?? 'COMPANY',
    legalForm: client?.legalForm ?? '',
    wilayaCode: client?.wilayaCode ?? '',
    contacts: (client?.contacts ?? []).map((contact, key) => ({
      key,
      fullName: contact.fullName,
      jobTitle: contact.jobTitle ?? '',
      phone: contact.phone ?? '',
      email: contact.email ?? '',
      isPrimary: contact.isPrimary,
    })),
    priceTierId: client?.priceTierId ?? '',
    salesRepId: client?.salesRepId ?? '',
    paymentTermDays: String(client?.paymentTermDays ?? 0),
    isRegular: client?.isRegular ?? true,
    creditLimit: typing(client?.creditLimit ?? '0'),
    creditPolicy: client?.creditPolicy ?? 'INHERIT',
    maxOverdueDays: client?.maxOverdueDays == null ? '' : String(client.maxOverdueDays),
  };
}

const orNull = (typed: string) => typed.trim() || null;
/** Digits become a number; anything else stays as typed, so the check of the form refuses it. */
const days = (typed: string) => (/^\d+$/.test(typed.trim()) ? Number(typed) : typed) as number;

type Body = Omit<BodyOf<typeof api.clients.create>, 'code'>;
export function bodyOf(draft: ClientDraft): Body {
  const texts = Object.fromEntries(TEXTS.map((key) => [key, orNull(draft[key])]));
  return {
    ...texts,
    legalName: draft.legalName.trim(),
    kind: draft.kind,
    legalForm: draft.legalForm || null,
    wilayaCode: draft.wilayaCode || null,
    contacts: draft.contacts.map((contact) => ({
      fullName: contact.fullName.trim(),
      jobTitle: orNull(contact.jobTitle),
      phone: orNull(contact.phone),
      email: orNull(contact.email),
      isPrimary: contact.isPrimary,
    })),
    priceTierId: draft.priceTierId || null,
    salesRepId: draft.salesRepId || null,
    paymentTermDays: days(draft.paymentTermDays),
    isRegular: draft.isRegular,
    creditLimit: parseDecimalInput(draft.creditLimit) ?? draft.creditLimit,
    creditPolicy: draft.creditPolicy,
    maxOverdueDays: draft.maxOverdueDays.trim() === '' ? null : days(draft.maxOverdueDays),
  };
}
