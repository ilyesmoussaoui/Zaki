import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { AppError, encodeCursor, type DossierContext } from '../../../platform/kernel/index.js';
import { readCustomFields } from '../../custom-fields/index.js';
import { matching } from '../../partners/index.js';
import { exposureView, NO_BALANCE, type Balance, type CreditTerms } from '../domain/credit.js';
import { invalidField } from '../domain/errors.js';
import { identityWarnings } from '../domain/identity.js';
import { D, text4 } from '../domain/money.js';
import { oneYearBefore, verificationState, type Check } from '../domain/verification.js';

export type ClientView = z.input<typeof api.client>;
export type ClientSummaryView = z.input<typeof api.clientSummary>;

type Scope = Pick<DossierContext, 'tenantId' | 'dossierId' | 'now'>;

const inCompany = (dossierId: string) =>
  ({
    wilaya: { select: { code: true } },
    commune: { select: { nameFr: true, nameAr: true } },
    customerAccounts: { where: { dossierId } },
    partnerBalances: { where: { dossierId, side: 'CUSTOMER' } },
  }) satisfies Prisma.PartnerInclude;
type Row = Prisma.PartnerGetPayload<{ include: ReturnType<typeof inCompany> }>;
export type Account = Row['customerAccounts'][number];

export const termsOf = (account: Account): CreditTerms => ({
  creditLimit: D(account.creditLimit),
  creditPolicy: account.creditPolicy,
});

function balanceOf(row: Row): Balance {
  const [b] = row.partnerBalances;
  if (!b) return NO_BALANCE;
  return {
    balance: D(b.balance),
    uninvoiced: D(b.uninvoicedDeliveries),
    checks: D(b.checksInPortfolio),
  };
}

/** The latest check of each number that a client has had. */
export async function checksOf(
  tx: TenantTx,
  clientIds: readonly string[],
): Promise<Map<string, Check[]>> {
  const rows = await tx.partnerVerification.findMany({
    where: { partnerId: { in: [...clientIds] }, kind: { in: ['RC', 'NIF'] } },
    select: { partnerId: true, kind: true, checkedValue: true, status: true, checkedAt: true },
  });
  return Map.groupBy(rows, (r) => r.partnerId);
}

function toSummary(row: Row, checks: readonly Check[], now: Date): ClientSummaryView {
  const [account] = row.customerAccounts;
  if (!account) throw new Error(`Partner ${row.id} has no terms in this company`);
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    legalName: row.legalName,
    legalNameAr: row.legalNameAr,
    tradeName: row.tradeName,
    wilayaCode: row.wilaya?.code ?? null,
    commune: row.commune,
    phone: row.phone,
    rc: row.rc,
    nif: row.nif,
    verification: {
      rc: verificationState(checks, 'RC', row.rc, now),
      nif: verificationState(checks, 'NIF', row.nif, now),
    },
    priceTierId: account.priceTierId,
    salesRepId: account.salesRepId,
    paymentTermDays: account.paymentTermDays,
    isBlocked: account.isBlocked,
    flaggedForBouncedCheck: account.flaggedForBouncedCheck,
    exposure: exposureView(balanceOf(row), termsOf(account)),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

export interface ClientFilter {
  readonly q?: string | undefined;
  readonly state?: 'ACTIVE' | 'BLOCKED' | 'ARCHIVED' | undefined;
  readonly wilayaCode?: string | undefined;
  readonly verification?: 'DUE' | undefined;
  readonly after?: readonly [name: string, id: string] | undefined;
  readonly limit: number;
}

/** Clients whose RC and NIF both have a good, recent check. The rule is `verificationState`. */
async function verifiedClients(tx: TenantTx, s: Scope): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM partners p
     WHERE p.tenant_id = ${s.tenantId}::uuid AND p.is_customer AND p.archived_at IS NULL
       AND (SELECT count(*) FROM (
             SELECT DISTINCT ON (c.kind) c.status, c.checked_at
               FROM partner_verifications c
              WHERE c.tenant_id = p.tenant_id AND c.partner_id = p.id AND c.status <> 'PENDING'
                AND ((c.kind = 'RC' AND c.checked_value = p.rc)
                  OR (c.kind = 'NIF' AND c.checked_value = p.nif))
              ORDER BY c.kind, c.checked_at DESC
           ) latest
            WHERE latest.status = 'VERIFIED' AND latest.checked_at >= ${oneYearBefore(s.now)}) = 2`;
  return rows.map((row) => row.id);
}

/** A page of clients by name. The cursor holds the last name and id. */
export async function listClients(tx: TenantTx, s: Scope, filter: ClientFilter) {
  const rows = await tx.partner.findMany({
    where: {
      isCustomer: true,
      customerAccounts: {
        some: {
          dossierId: s.dossierId,
          ...(filter.state === 'BLOCKED' && { isBlocked: true }),
        },
      },
      archivedAt: filter.state === 'ARCHIVED' ? { not: null } : null,
      ...(filter.verification && { id: { notIn: await verifiedClients(tx, s) } }),
      ...(filter.wilayaCode && { wilaya: { code: filter.wilayaCode } }),
      AND: [
        filter.q ? matching(filter.q) : {},
        filter.after
          ? {
              OR: [
                { legalName: { gt: filter.after[0] } },
                { legalName: filter.after[0], id: { gt: filter.after[1] } },
              ],
            }
          : {},
      ],
    },
    orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
    take: filter.limit + 1,
    include: inCompany(s.dossierId),
  });
  const page = rows.slice(0, filter.limit);
  const last = page.at(-1);
  const checks = await checksOf(
    tx,
    page.map((r) => r.id),
  );
  return {
    items: page.map((row) => toSummary(row, checks.get(row.id) ?? [], s.now)),
    nextCursor: last && rows.length > filter.limit ? encodeCursor([last.legalName, last.id]) : null,
  };
}

/** A client with terms in this company, or null. */
export async function findClient(tx: TenantTx, dossierId: string, id: string) {
  const row = await tx.partner.findFirst({
    where: { id, isCustomer: true, customerAccounts: { some: { dossierId } } },
    include: inCompany(dossierId),
  });
  const account = row?.customerAccounts[0];
  return row && account ? { ...row, account } : null;
}
export type ClientRow = NonNullable<Awaited<ReturnType<typeof findClient>>>;

export async function requireClient(
  tx: TenantTx,
  dossierId: string,
  id: string,
): Promise<ClientRow> {
  const row = await findClient(tx, dossierId, id);
  if (!row) throw new AppError('resource.not_found');
  return row;
}

/** A colleague of this company who still sells. */
export async function requireSalesRep(tx: TenantTx, dossierId: string, id: string): Promise<void> {
  const known = await tx.salesRep.count({ where: { id, dossierId, archivedAt: null } });
  if (known === 0) throw invalidField('salesRepId', 'unknown');
}

export async function clientChecks(tx: TenantTx, id: string): Promise<Check[]> {
  return (await checksOf(tx, [id])).get(id) ?? [];
}

export async function readClient(tx: TenantTx, s: Scope, id: string): Promise<ClientView> {
  const row = await requireClient(tx, s.dossierId, id);
  const contacts = await tx.partnerContact.findMany({
    where: { partnerId: id },
    orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
  });
  const sharesNif =
    row.nif !== null &&
    (await tx.partner.count({
      where: { nif: row.nif, id: { not: id }, isCustomer: true, archivedAt: null },
    })) > 0;
  const { account } = row;
  return {
    ...toSummary(row, await clientChecks(tx, id), s.now),
    isSupplier: row.isSupplier,
    legalForm: row.legalForm,
    nis: row.nis,
    ai: row.ai,
    dgiRegistrationNo: row.dgiRegistrationNo,
    activityLabel: row.activityLabel,
    address: row.address,
    addressAr: row.addressAr,
    communeId: row.communeId,
    whatsapp: row.whatsapp,
    email: row.email,
    notes: row.notes,
    isRegular: account.isRegular,
    creditLimit: text4(D(account.creditLimit)),
    creditPolicy: account.creditPolicy,
    maxOverdueDays: account.maxOverdueDays,
    blockedReason: account.blockedReason,
    contacts: contacts.map(({ id: contactId, fullName, jobTitle, phone, email, isPrimary }) => ({
      id: contactId,
      fullName,
      jobTitle,
      phone,
      email,
      isPrimary,
    })),
    customFields: readCustomFields(row.customFields),
    warnings: [
      ...identityWarnings(row),
      ...(sharesNif ? [{ field: 'nif', code: 'used_by_other_client' as const }] : []),
    ],
    version: row.version,
  };
}
