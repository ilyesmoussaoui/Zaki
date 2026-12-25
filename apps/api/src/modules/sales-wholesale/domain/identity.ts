/**
 * What the law asks of a client's identity (fiscal-dz.md, sections 7.1 and 9.3). An unusual
 * format is only a warning, because the official formats have exceptions. A missing field stops
 * the documents that must carry it.
 */
export type PartnerKind = 'COMPANY' | 'INDIVIDUAL' | 'PUBLIC_BODY' | 'FOREIGN';

export interface Identity {
  readonly kind: PartnerKind;
  readonly legalName: string;
  readonly legalForm: string | null;
  readonly activityLabel: string | null;
  readonly address: string | null;
  readonly rc: string | null;
  readonly nif: string | null;
  readonly nis: string | null;
  readonly ai: string | null;
}
export type IdentityField = Exclude<keyof Identity, 'kind'>;
export interface IdentityWarning {
  readonly field: string;
  readonly code: 'missing' | 'unusual_format' | 'used_by_other_client';
}

const USUAL: Readonly<Record<'rc' | 'nif' | 'nis' | 'ai', RegExp>> = {
  // 15 digits for a company; 18 or 20 when it is built on a personal identity number.
  nif: /^(\d{15}|\d{18}|\d{20})$/,
  nis: /^(\d{15}|\d{18})$/,
  rc: /^\d{2}\/?\d{2}-?\d{6,8}[A-Z]\d{2}$/,
  ai: /^\d{8,13}$/,
};

/** Fields without which an invoice or a delivery note to this client is refused. */
const REQUIRED: Readonly<Record<PartnerKind, readonly IdentityField[]>> = {
  COMPANY: ['legalName', 'legalForm', 'activityLabel', 'address', 'rc', 'nif', 'nis'],
  // Ministries, town halls and hospitals are not in the trade register.
  PUBLIC_BODY: ['legalName', 'address', 'nif'],
  INDIVIDUAL: ['legalName', 'address'],
  FOREIGN: ['legalName', 'address'],
};

export const missingFields = (identity: Identity): IdentityField[] =>
  REQUIRED[identity.kind].filter((field) => !identity[field]?.trim());

export function identityWarnings(identity: Identity): IdentityWarning[] {
  const missing: IdentityWarning[] = missingFields(identity).map((field) => ({
    field,
    code: 'missing',
  }));
  // Not required by the decree, but État 104 has a column for it.
  if (identity.kind === 'COMPANY' && !identity.ai) missing.push({ field: 'ai', code: 'missing' });
  const unusual = (Object.keys(USUAL) as (keyof typeof USUAL)[]).filter((field) => {
    const value = identity[field];
    return value && !USUAL[field].test(value);
  });
  return [
    ...missing,
    ...unusual.map((field): IdentityWarning => ({ field, code: 'unusual_format' })),
  ];
}

/** The numbers that the seller must check on the official sites before a sale (art. 183 ter CIDTA). */
export const checkedNumbers = (kind: PartnerKind): readonly ('RC' | 'NIF')[] =>
  kind === 'COMPANY' ? ['RC', 'NIF'] : kind === 'PUBLIC_BODY' ? ['NIF'] : [];
