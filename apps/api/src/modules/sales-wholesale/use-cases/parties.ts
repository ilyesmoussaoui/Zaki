import type { Prisma } from '../../../platform/database/index.js';

type CompanyRow = Prisma.DossierGetPayload<object>;
type PartnerRow = Prisma.PartnerGetPayload<object>;

/** A side of a document. Frozen snapshots have the same fields. */
export interface Party {
  readonly legalName: string;
  readonly legalNameAr: string | null;
  readonly legalForm: string | null;
  readonly activity: string | null;
  readonly address: string;
  readonly addressAr: string | null;
  readonly rc: string | null;
  readonly nif: string | null;
  readonly nis: string | null;
  readonly ai: string | null;
  readonly phone: string | null;
  readonly shareCapital?: Prisma.Decimal | null;
  readonly bankAccount?: string | null;
}

/** The company as a document names it today. */
export const sellerOf = (company: CompanyRow): Party => ({
  legalName: company.legalName,
  legalNameAr: company.legalNameAr,
  legalForm: company.legalForm,
  activity: company.activityLabel,
  address: company.address,
  addressAr: company.addressAr,
  rc: company.rc,
  nif: company.nif,
  nis: company.nis,
  ai: company.ai,
  shareCapital: company.shareCapital,
  phone: company.phone,
});

/** The client as a document names them today. */
export const buyerOf = (client: PartnerRow): Party => ({
  legalName: client.legalName,
  legalNameAr: client.legalNameAr,
  legalForm: client.legalForm,
  activity: client.activityLabel,
  address: client.address ?? '',
  addressAr: client.addressAr,
  rc: client.rc,
  nif: client.nif,
  nis: client.nis,
  ai: client.ai,
  phone: client.phone,
});
