import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../platform/database/index.js';
import { AppError, type DossierContext } from '../../platform/kernel/index.js';

export type CompanyProfile = z.input<typeof api.companyProfile>;

const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

/** By its code, or the one that opens first. */
export async function findCompany(
  tx: TenantTx,
  code: string | undefined,
): Promise<{ id: string; code: string } | null> {
  return tx.dossier.findFirst({
    where: {
      archivedAt: null,
      ...(code === undefined ? {} : { code: { equals: code, mode: 'insensitive' } }),
    },
    orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
    select: { id: true, code: true },
  });
}

export async function readCompany(
  tx: TenantTx,
  { tenantId, dossierId }: Pick<DossierContext, 'tenantId' | 'dossierId'>,
): Promise<CompanyProfile> {
  const wilaya = { select: { code: true } } as const;
  const row = await tx.dossier.findFirst({
    where: { tenantId, id: dossierId, archivedAt: null },
    include: {
      wilaya,
      establishments: {
        where: { archivedAt: null },
        include: { wilaya },
        orderBy: [{ isHeadOffice: 'desc' }, { code: 'asc' }],
      },
    },
  });
  if (!row) throw new AppError('resource.not_found');
  return {
    id: row.id,
    code: row.code,
    legalName: row.legalName,
    legalNameAr: row.legalNameAr,
    tradeName: row.tradeName,
    legalForm: row.legalForm,
    taxRegime: row.taxRegime,
    rc: row.rc,
    nif: row.nif,
    nis: row.nis,
    ai: row.ai,
    activityLabel: row.activityLabel,
    shareCapital: row.shareCapital?.toFixed(4) ?? null,
    address: row.address,
    addressAr: row.addressAr,
    wilayaCode: row.wilaya.code,
    phone: row.phone,
    email: row.email,
    website: row.website,
    taxOffice: row.taxOffice,
    cnasEmployerNumber: row.cnasEmployerNumber,
    cacobatphNumber: row.cacobatphNumber,
    blAuthorizationNo: row.blAuthorizationNo,
    blAuthorizationDate: day(row.blAuthorizationDate),
    vanIssueMode: row.vanIssueMode,
    closingGraceTime: row.closingGraceTime,
    stampRefundReducesG50: row.stampRefundReducesG50,
    logoFileId: row.logoFileId,
    version: row.version,
    establishments: row.establishments.map((e) => ({
      id: e.id,
      code: e.code,
      name: e.name,
      nameAr: e.nameAr,
      address: e.address,
      addressAr: e.addressAr,
      wilayaCode: e.wilaya.code,
      phone: e.phone,
      nis: e.nis,
      ai: e.ai,
      isHeadOffice: e.isHeadOffice,
      version: e.version,
    })),
  };
}
