import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import type { PartnerIdentity, PartnerSummary } from '../contract.js';
import { toDbDate, type IsoDate } from '../domain/calendar.js';
import { normaliseIdentifier } from '../domain/identifiers.js';

export async function readIdentity(tx: TenantTx, partnerId: string): Promise<PartnerIdentity> {
  const p = await tx.partner.findFirst({ where: { id: partnerId } });
  if (!p) throw new AppError('resource.not_found');
  return {
    id: p.id,
    code: p.code,
    kind: p.kind,
    isCustomer: p.isCustomer,
    isSupplier: p.isSupplier,
    legalName: p.legalName,
    legalNameAr: p.legalNameAr,
    rc: p.rc,
    nif: p.nif,
    nis: p.nis,
    ai: p.ai,
    dgiRegistrationNo: p.dgiRegistrationNo,
    legalForm: p.legalForm,
    activityLabel: p.activityLabel,
    address: p.address,
    addressAr: p.addressAr,
    phone: p.phone,
    tvaExempt: p.tvaExempt,
    archived: p.archivedAt !== null,
  };
}

export async function findExemption(tx: TenantTx, partnerId: string, date: IsoDate) {
  const day = toDbDate(date);
  return tx.partnerTaxExemption.findFirst({
    where: { partnerId, validFrom: { lte: day }, validTo: { gte: day } },
    orderBy: [{ validTo: 'desc' }, { id: 'desc' }],
    select: { id: true, certificateNumber: true },
  });
}

export async function summaries(tx: TenantTx, ids: readonly string[]): Promise<PartnerSummary[]> {
  const rows = await tx.partner.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, code: true, legalName: true, legalNameAr: true },
  });
  return rows.map(({ id, code, legalName, legalNameAr }) => ({
    id,
    code,
    name: legalName,
    nameAr: legalNameAr,
  }));
}

/** What people type to find a partner: a name in either script, a code or a legal number. */
export function matching(text: string): Prisma.PartnerWhereInput {
  const contains = { contains: text, mode: 'insensitive' as const };
  const identifier = normaliseIdentifier(text);
  return {
    OR: [
      { legalName: contains },
      { legalNameAr: contains },
      { tradeName: contains },
      { code: { startsWith: text, mode: 'insensitive' } },
      { phone: contains },
      ...(identifier
        ? [{ nif: { startsWith: identifier } }, { rc: { contains: identifier } }]
        : []),
    ],
  };
}

export async function search(tx: TenantTx, text: string, limit: number): Promise<string[]> {
  const rows = await tx.partner.findMany({
    where: matching(text),
    orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
    take: limit,
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
