import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { fileAnswer } from './files.js';
import { gated } from './gating.js';
import { dossier } from './platform.js';
import { fiscalDate, uuid, version } from './primitives.js';

const text = (max: number) => z.string().trim().max(max).nullable();

/** Every invoice carries the logo inside it, and the print engine refuses a heavier one. */
export const LOGO_MAX_BYTES = 500 * 1024;

/** What the company sets itself. Its legal identity is entered by the vendor: licences use it. */
const settings = z.object({
  tradeName: text(240),
  phone: text(60),
  email: z.email().max(254).nullable(),
  website: text(200),
  taxOffice: text(160),
  cnasEmployerNumber: text(30),
  cacobatphNumber: text(30),
  /**
   * Authorisation to use delivery notes in place of invoices (decree 05-468, arts. 14 to 17).
   * Number and date go together.
   */
  blAuthorizationNo: text(80),
  blAuthorizationDate: fiscalDate.nullable(),
  /** What a van hands over: a delivery note invoiced later, or the invoice itself. */
  vanIssueMode: gated(z.enum(['BL_THEN_FACTURE', 'DIRECT_FACTURE']), {
    flag: 'enable_van_direct_invoicing',
  }),
  /** Until when, the next day, a cash box may stay unclosed. `HH:mm`, Algiers time. */
  closingGraceTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** Off unless an accountant confirms a legal basis (fiscal-dz.md, section 6.5). */
  stampRefundReducesG50: z.boolean(),
  /** A PNG or JPEG added with `files.upload`. Printed on documents. */
  logoFileId: uuid.nullable(),
});

export const establishment = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  address: z.string(),
  addressAr: z.string().nullable(),
  wilayaCode: z.string(),
  phone: z.string().nullable(),
  nis: z.string().nullable(),
  ai: z.string().nullable(),
  isHeadOffice: z.boolean(),
  version,
});

export const companyProfile = dossier
  .omit({ warnings: true, isDefault: true, archivedAt: true })
  .extend(settings.shape)
  .extend({ establishments: z.array(establishment), version });

export const company = {
  /** The company in `x-dossier-id`, else the user's default one. */
  read: endpoint({
    id: 'company.read',
    method: 'GET',
    path: '/api/v1/company',
    access: { audience: 'tenant', permission: 'company.dossier.read' },
    response: companyProfile,
  }),
  update: endpoint({
    id: 'company.update',
    method: 'PATCH',
    path: '/api/v1/company',
    access: { audience: 'tenant', permission: 'company.dossier.manage' },
    body: settings.partial().extend({ version }),
    response: companyProfile,
  }),
  logo: endpoint({
    id: 'company.logo',
    method: 'GET',
    path: '/api/v1/company/logo',
    access: { audience: 'tenant', permission: 'company.dossier.read' },
    response: fileAnswer,
    download: true,
  }),
};
