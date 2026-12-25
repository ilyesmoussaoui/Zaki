import { Prisma, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import { customFieldsToSave } from '../../custom-fields/index.js';
import type { PartnerDirectory, PartnerInput, PartnerRole } from '../contract.js';
import { fromDbDate, toDbDate } from '../domain/calendar.js';
import { normaliseIdentifier } from '../domain/identifiers.js';

const invalidField = (path: string, code: string) =>
  new AppError('request.invalid', { fields: [{ path, code }] });

const COPIED = [
  'kind',
  'legalName',
  'legalNameAr',
  'tradeName',
  'legalForm',
  'activityLabel',
  'address',
  'addressAr',
  'phone',
  'whatsapp',
  'email',
  'notes',
] as const satisfies readonly (keyof PartnerInput)[];
const IDENTIFIERS = ['rc', 'nif', 'nis', 'ai', 'dgiRegistrationNo'] as const;
const roleFlag = { CUSTOMER: { isCustomer: true }, SUPPLIER: { isSupplier: true } } as const;

/** Only the fields that were sent, so an update leaves the others alone. */
async function dataOf(tx: TenantTx, input: PartnerInput) {
  const data: Prisma.PartnerUncheckedUpdateInput = {};
  for (const key of COPIED)
    if (input[key] !== undefined) Object.assign(data, { [key]: input[key] });
  for (const key of IDENTIFIERS) {
    const value = input[key];
    if (value !== undefined) data[key] = value === null ? null : normaliseIdentifier(value);
  }
  if (input.wilayaCode !== undefined) {
    const wilaya =
      input.wilayaCode && (await tx.wilaya.findUnique({ where: { code: input.wilayaCode } }));
    if (input.wilayaCode && !wilaya) throw invalidField('wilayaCode', 'unknown');
    data.wilayaId = wilaya ? wilaya.id : null;
  }
  if (input.communeId !== undefined) data.communeId = input.communeId;
  if (input.communeId) {
    const commune = await tx.commune.findUnique({ where: { id: input.communeId } });
    if (!commune) throw invalidField('communeId', 'unknown');
    if (data.wilayaId && data.wilayaId !== commune.wilayaId) {
      throw invalidField('communeId', 'other_wilaya');
    }
    data.wilayaId = commune.wilayaId;
  }
  return data;
}

async function replaceContacts(
  tx: TenantTx,
  tenantId: string,
  partnerId: string,
  contacts: NonNullable<PartnerInput['contacts']>,
): Promise<void> {
  if (contacts.filter((c) => c.isPrimary).length > 1) throw invalidField('contacts', 'one_primary');
  await tx.partnerContact.deleteMany({ where: { partnerId } });
  await tx.partnerContact.createMany({
    data: contacts.map((c) => ({
      tenantId,
      partnerId,
      fullName: c.fullName,
      jobTitle: c.jobTitle ?? null,
      phone: c.phone ?? null,
      email: c.email ?? null,
      isPrimary: c.isPrimary,
    })),
  });
}

/** `C00042` or `F00042`. The lock makes two people who create a partner at once take turns. */
async function nextCode(tx: TenantTx, tenantId: string, role: PartnerRole): Promise<string> {
  const letter = role === 'CUSTOMER' ? 'C' : 'F';
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`zaki-partner-code:${tenantId}:${letter}`}, 0))::text`;
  const [row] = await tx.$queryRaw<{ code: string }[]>`
    SELECT ${letter} || lpad((coalesce(max(substr(code, 2)::bigint), 0) + 1)::text, 5, '0') AS code
      FROM partners WHERE tenant_id = ${tenantId}::uuid AND code ~ ${`^${letter}[0-9]{5,12}$`}`;
  if (!row) throw new Error('An aggregate always returns a row');
  return row.code;
}

/** Takes the version, which also locks the partner until the commit. */
async function takeVersion(tx: TenantTx, id: string, version: number): Promise<void> {
  const { count } = await tx.partner.updateMany({
    where: { id, version, archivedAt: null },
    data: { version: { increment: 1 } },
  });
  if (count === 0) throw new AppError('resource.version_conflict');
}

async function requirePartner(tx: TenantTx, id: string) {
  const partner = await tx.partner.findFirst({ where: { id } });
  if (!partner) throw new AppError('resource.not_found');
  return partner;
}

async function requireFile(tx: TenantTx, path: string, id: string | null | undefined) {
  if (id && (await tx.storedFile.count({ where: { id } })) === 0) {
    throw invalidField(path, 'unknown');
  }
}

const numbersOf = (p: Prisma.PartnerGetPayload<object>) => ({
  RC: p.rc,
  NIF: p.nif,
  NIS: p.nis,
  AI: p.ai,
});

const verificationView = (
  row: Prisma.PartnerVerificationGetPayload<{ include: { checkedBy: true } }>,
  numbers: ReturnType<typeof numbersOf>,
) => ({
  id: row.id,
  kind: row.kind,
  checkedValue: row.checkedValue,
  status: row.status,
  checkedAt: row.checkedAt.toISOString(),
  checkedBy: row.checkedBy?.fullName ?? null,
  method: row.method,
  proofFileId: row.proofFileId,
  note: row.note,
  isCurrent: numbers[row.kind] === row.checkedValue,
});

const hasMoneyOrGoods = {
  OR: [
    { balance: { not: 0 } },
    { uninvoicedDeliveries: { not: 0 } },
    { checksInPortfolio: { not: 0 } },
  ],
} satisfies Prisma.PartnerBalanceWhereInput;

export const directory: PartnerDirectory = {
  async create(tx, ctx, role, input) {
    const data = await dataOf(tx, input);
    const code = input.code ?? (await nextCode(tx, ctx.tenantId, role));
    if ((await tx.partner.count({ where: { code } })) > 0) {
      throw new AppError('resource.already_exists', { fields: [{ path: 'code', code: 'taken' }] });
    }
    const { id } = await tx.partner.create({
      data: {
        ...(data as Prisma.PartnerUncheckedCreateInput),
        ...roleFlag[role],
        tenantId: ctx.tenantId,
        code,
        legalName: input.legalName,
        customFields: await customFieldsToSave(tx, ctx, {
          entity: 'PARTNER',
          input: input.customFields,
          previous: null,
        }),
      },
      select: { id: true },
    });
    if (input.contacts) await replaceContacts(tx, ctx.tenantId, id, input.contacts);
    return { id };
  },

  async update(tx, ctx, id, version, input) {
    await takeVersion(tx, id, version);
    const data = await dataOf(tx, input);
    if (input.customFields) {
      data.customFields = await customFieldsToSave(tx, ctx, {
        entity: 'PARTNER',
        input: input.customFields,
        previous: (await requirePartner(tx, id)).customFields,
      });
    }
    if (Object.keys(data).length > 0) await tx.partner.updateMany({ where: { id }, data });
    if (input.contacts) await replaceContacts(tx, ctx.tenantId, id, input.contacts);
  },

  async addRole(tx, id, role) {
    const partner = await requirePartner(tx, id);
    if (partner.archivedAt) throw new AppError('resource.not_found');
    if (role === 'CUSTOMER' ? partner.isCustomer : partner.isSupplier) return;
    await tx.partner.updateMany({
      where: { id },
      data: { ...roleFlag[role], version: { increment: 1 } },
    });
  },

  async archive(tx, ctx, id, version, role) {
    await takeVersion(tx, id, version);
    const { isCustomer, isSupplier } = await requirePartner(tx, id);
    if (role === 'CUSTOMER' ? isSupplier : isCustomer) {
      throw new AppError('resource.in_use', {
        params: { usedAs: role === 'CUSTOMER' ? 'supplier' : 'client' },
      });
    }
    const busy = await tx.partnerBalance.count({ where: { partnerId: id, ...hasMoneyOrGoods } });
    if (busy > 0) throw new AppError('resource.in_use');
    await tx.partner.updateMany({ where: { id }, data: { archivedAt: ctx.now } });
  },

  async addVerification(tx, ctx, id, input) {
    const numbers = numbersOf(await requirePartner(tx, id));
    const value = normaliseIdentifier(input.checkedValue);
    if (numbers[input.kind] !== value) throw invalidField('checkedValue', 'not_on_file');
    await requireFile(tx, 'proofFileId', input.proofFileId);
    const row = await tx.partnerVerification.create({
      data: {
        tenantId: ctx.tenantId,
        partnerId: id,
        kind: input.kind,
        checkedValue: value,
        status: input.status,
        checkedAt: ctx.now,
        checkedById: ctx.userId,
        method: input.method,
        proofFileId: input.proofFileId ?? null,
        note: input.note ?? null,
      },
      include: { checkedBy: true },
    });
    return verificationView(row, numbers);
  },

  async verifications(tx, id) {
    const numbers = numbersOf(await requirePartner(tx, id));
    const rows = await tx.partnerVerification.findMany({
      where: { partnerId: id },
      orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
      include: { checkedBy: true },
    });
    return rows.map((row) => verificationView(row, numbers));
  },

  async addExemption(tx, ctx: DossierContext, id, input) {
    await requirePartner(tx, id);
    if (input.validTo < input.validFrom) throw invalidField('validTo', 'before_start');
    await requireFile(tx, 'fileId', input.fileId);
    return tx.partnerTaxExemption.create({
      data: {
        tenantId: ctx.tenantId,
        partnerId: id,
        certificateNumber: input.certificateNumber,
        issuedOn: toDbDate(input.issuedOn),
        validFrom: toDbDate(input.validFrom),
        validTo: toDbDate(input.validTo),
        fileId: input.fileId ?? null,
      },
      select: { id: true },
    });
  },

  async exemptions(tx, id) {
    const rows = await tx.partnerTaxExemption.findMany({
      where: { partnerId: id },
      orderBy: [{ validTo: 'desc' }, { id: 'desc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      certificateNumber: row.certificateNumber,
      issuedOn: fromDbDate(row.issuedOn),
      validFrom: fromDbDate(row.validFrom),
      validTo: fromDbDate(row.validTo),
      fileId: row.fileId,
    }));
  },
};
