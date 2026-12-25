import type { api } from '@zaki/contracts';
import { D, looksLike, normaliseIdentifier } from '@zaki/fiscal-engine';
import type { VerificationState } from '../ports.js';

export type StatementKind = 'CLIENT_ANNUAL_ETAT_104' | 'CLIENT_MONTHLY' | 'SUPPLIER_MONTHLY';
type Code = api.DeclarationCheck['code'];
export interface Issue {
  readonly code: Code;
  readonly severity: 'BLOCKER' | 'WARNING';
}

/** One line as declared: a client for the annual statement, an invoice for the monthly ones. */
export interface StatementRow {
  readonly partnerId: string | null;
  readonly name: string;
  readonly nif: string | null;
  readonly rc: string | null;
  readonly ai: string | null;
  readonly address: string | null;
  readonly dgiRegistrationNo: string | null;
  readonly documentNumber: string | null;
  readonly documentDate: string | null;
  readonly ht: string;
  readonly tva: string;
}
/** What the row itself does not show. Annual statement only. */
export interface Background {
  readonly nifState: VerificationState;
  readonly rcState: VerificationState;
  /** The NIF or RC printed on an invoice of the year is not the one of today. */
  readonly identityChanged: boolean;
}

const isEmpty = (value: string | null) => !value?.trim();

const REQUIRED: Readonly<Record<StatementKind, readonly (readonly [keyof StatementRow, Code])[]>> =
  {
    CLIENT_ANNUAL_ETAT_104: [
      ['name', 'NAME_MISSING'],
      ['nif', 'NIF_MISSING'],
      ['rc', 'RC_MISSING'],
      ['address', 'ADDRESS_MISSING'],
    ],
    CLIENT_MONTHLY: [
      ['name', 'NAME_MISSING'],
      ['nif', 'NIF_MISSING'],
      ['rc', 'RC_MISSING'],
      ['address', 'ADDRESS_MISSING'],
    ],
    // Without these three the purchase would not be deductible in the first place.
    SUPPLIER_MONTHLY: [
      ['name', 'NAME_MISSING'],
      ['nif', 'NIF_MISSING'],
      ['address', 'ADDRESS_MISSING'],
    ],
  };

/** fiscal-dz.md, section 9.3. `sharedNifs` holds the normalised NIFs of more than one client. */
export function issuesOf(
  kind: StatementKind,
  row: StatementRow,
  background: Background | null,
  sharedNifs: ReadonlySet<string>,
): Issue[] {
  const issues: Issue[] = [];
  const block = (code: Code) => issues.push({ code, severity: 'BLOCKER' });
  const warn = (code: Code) => issues.push({ code, severity: 'WARNING' });

  for (const [field, code] of REQUIRED[kind]) if (isEmpty(row[field])) block(code);
  if (row.nif && sharedNifs.has(normaliseIdentifier(row.nif))) block('NIF_SHARED');
  if (row.nif?.trim() && !looksLike('NIF', row.nif)) warn('NIF_FORMAT');
  if (kind === 'SUPPLIER_MONTHLY') return issues;

  if (row.rc?.trim() && !looksLike('RC', row.rc)) warn('RC_FORMAT');
  if (isEmpty(row.ai)) warn('AI_MISSING');
  // Asked by a bill that is not published yet, so it does not block.
  if (kind === 'CLIENT_MONTHLY' && isEmpty(row.dgiRegistrationNo)) warn('DGI_NUMBER_MISSING');
  if (kind === 'CLIENT_ANNUAL_ETAT_104' && D(row.ht).isNegative()) warn('NEGATIVE_TOTAL');
  if (background) {
    const states = [
      ...(isEmpty(row.nif) ? [] : [background.nifState]),
      ...(isEmpty(row.rc) ? [] : [background.rcState]),
    ];
    if (states.includes('INVALID')) warn('VERIFICATION_INVALID');
    if (states.includes('STALE')) warn('VERIFICATION_STALE');
    if (states.includes('UNVERIFIED')) warn('NEVER_VERIFIED');
    if (background.identityChanged) warn('IDENTITY_CHANGED');
  }
  return issues;
}

export function sharedNifs(rows: readonly StatementRow[]): Set<string> {
  const nifs = rows.flatMap((r) => (r.nif?.trim() ? [normaliseIdentifier(r.nif)] : []));
  const seen = new Set<string>();
  return new Set(nifs.filter((nif) => seen.has(nif) || !seen.add(nif)));
}
