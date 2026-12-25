import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { Prisma, recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../platform/kernel/index.js';
import { lockBalance, postEntry } from '../../partners/index.js';
import { actorOf, invalidField, type Actor } from '../actor.js';
import { fromDbDate, toDbDate } from '../domain/calendar.js';
import { exposureView } from '../domain/credit.js';
import { normaliseIdentifier } from '../domain/identity.js';
import { D, text4, ZERO } from '../domain/money.js';
import {
  findWilaya,
  nextClientCode,
  readClient,
  requireClient,
  termsOf,
  type ClientView,
} from '../repository/clients.js';

type CreateInput = z.output<typeof api.clients.create.body>;
type UpdateInput = z.output<typeof api.clients.update.body>;

const IDENTIFIERS = ['rc', 'nif', 'nis', 'ai', 'dgiRegistrationNo'] as const;

/** Only the fields that were sent, so a PATCH leaves the others alone. */
async function identityData(tx: TenantTx, input: Partial<CreateInput>) {
  const data: Prisma.PartnerUncheckedUpdateInput = {};
  const copied = [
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
  ] as const;
  for (const key of copied)
    if (input[key] !== undefined) Object.assign(data, { [key]: input[key] });
  for (const key of IDENTIFIERS) {
    const value = input[key];
    if (value !== undefined) data[key] = value === null ? null : normaliseIdentifier(value);
  }
  if (input.wilayaCode !== undefined) {
    data.wilayaId = input.wilayaCode && (await findWilaya(tx, input.wilayaCode));
    if (input.wilayaCode && !data.wilayaId) throw invalidField('wilayaCode', 'unknown');
  }
  if (input.communeId !== undefined) {
    data.communeId = input.communeId;
    if (input.communeId) {
      const commune = await tx.commune.findUnique({ where: { id: input.communeId } });
      if (!commune) throw invalidField('communeId', 'unknown');
      if (data.wilayaId && data.wilayaId !== commune.wilayaId) {
        throw invalidField('communeId', 'other_wilaya');
      }
      data.wilayaId = commune.wilayaId;
    }
  }
  return data;
}

const CREDIT_FIELDS = ['creditLimit', 'creditPolicy', 'maxOverdueDays'] as const;

async function termsData(tx: TenantTx, ctx: TenantContext, input: Partial<CreateInput>) {
  const changesCredit = CREDIT_FIELDS.some((key) => input[key] !== undefined);
  if (changesCredit && !ctx.can('sales.client.credit')) throw new AppError('auth.forbidden');
  if (input.priceTierId) {
    const known = await tx.priceTier.count({ where: { id: input.priceTierId } });
    if (known === 0) throw invalidField('priceTierId', 'unknown');
  }
  return {
    ...(input.priceTierId !== undefined && { priceTierId: input.priceTierId }),
    ...(input.paymentTermDays !== undefined && { paymentTermDays: input.paymentTermDays }),
    ...(input.isRegular !== undefined && { isRegular: input.isRegular }),
    ...(input.creditLimit !== undefined && { creditLimit: input.creditLimit }),
    ...(input.creditPolicy !== undefined && { creditPolicy: input.creditPolicy }),
    ...(input.maxOverdueDays !== undefined && { maxOverdueDays: input.maxOverdueDays }),
  };
}

async function replaceContacts(
  tx: TenantTx,
  actor: Actor,
  partnerId: string,
  contacts: NonNullable<CreateInput['contacts']>,
): Promise<void> {
  if (contacts.filter((c) => c.isPrimary).length > 1) throw invalidField('contacts', 'one_primary');
  await tx.partnerContact.deleteMany({ where: { partnerId } });
  await tx.partnerContact.createMany({
    data: contacts.map((c) => ({
      tenantId: actor.tenantId,
      partnerId,
      fullName: c.fullName,
      jobTitle: c.jobTitle ?? null,
      phone: c.phone ?? null,
      email: c.email ?? null,
      isPrimary: c.isPrimary,
    })),
  });
}

const auditable = (client: ClientView): Prisma.InputJsonValue => ({
  legalName: client.legalName,
  rc: client.rc,
  nif: client.nif,
  nis: client.nis ?? null,
  ai: client.ai ?? null,
  address: client.address,
  priceTierId: client.priceTierId,
  paymentTermDays: client.paymentTermDays,
  creditLimit: client.creditLimit,
  creditPolicy: client.creditPolicy,
  isBlocked: client.isBlocked,
});

export async function createClient(
  tx: TenantTx,
  ctx: TenantContext,
  input: CreateInput,
): Promise<ClientView> {
  const actor = actorOf(ctx);
  const identity = await identityData(tx, input);
  const terms = await termsData(tx, ctx, input);
  const code = input.code ?? (await nextClientCode(tx, actor.tenantId));
  if (await tx.partner.count({ where: { code } })) {
    throw new AppError('resource.already_exists', { fields: [{ path: 'code', code: 'taken' }] });
  }
  const { id } = await tx.partner.create({
    data: {
      ...(identity as Prisma.PartnerUncheckedCreateInput),
      tenantId: actor.tenantId,
      code,
      legalName: input.legalName,
      isCustomer: true,
    },
    select: { id: true },
  });
  await tx.customerAccount.create({
    data: { tenantId: actor.tenantId, dossierId: actor.dossierId, partnerId: id, ...terms },
  });
  if (input.contacts) await replaceContacts(tx, actor, id, input.contacts);
  const view = await readClient(tx, actor, id);
  await recordAudit(tx, ctx, {
    action: 'sales.client.created',
    entityType: 'client',
    entityId: id,
    after: auditable(view),
  });
  return view;
}

/** Terms in this company for a partner the group already knows. Repeating it changes nothing. */
export async function openClient(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
): Promise<ClientView> {
  const actor = actorOf(ctx);
  const partner = await tx.partner.findFirst({ where: { id, archivedAt: null } });
  if (!partner) throw new AppError('resource.not_found');
  if (!partner.isCustomer) {
    await tx.partner.updateMany({
      where: { id },
      data: { isCustomer: true, version: { increment: 1 } },
    });
  }
  const { count } = await tx.customerAccount.createMany({
    data: { tenantId: actor.tenantId, dossierId: actor.dossierId, partnerId: id },
    skipDuplicates: true,
  });
  if (count > 0) {
    await recordAudit(tx, ctx, {
      action: 'sales.client.opened',
      entityType: 'client',
      entityId: id,
    });
  }
  return readClient(tx, actor, id);
}

/** Takes the version, which also locks the client until the commit. */
async function takeVersion(tx: TenantTx, id: string, version: number): Promise<void> {
  const { count } = await tx.partner.updateMany({
    where: { id, version },
    data: { version: { increment: 1 } },
  });
  if (count === 0) throw new AppError('resource.version_conflict');
}

interface Change {
  readonly action: string;
  readonly version: number;
  readonly reason?: string;
  readonly apply: (actor: Actor, before: ClientView) => Promise<void>;
}

async function changeClient(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  change: Change,
): Promise<ClientView> {
  const actor = actorOf(ctx);
  const before = await readClient(tx, actor, id);
  await takeVersion(tx, id, change.version);
  await change.apply(actor, before);
  const after = await readClient(tx, actor, id);
  await recordAudit(tx, ctx, {
    action: change.action,
    entityType: 'client',
    entityId: id,
    reason: change.reason ?? null,
    before: auditable(before),
    after: auditable(after),
  });
  return after;
}

const accountOf = (actor: Actor, partnerId: string) => ({
  where: { dossierId: actor.dossierId, partnerId },
});

export const updateClient = (tx: TenantTx, ctx: TenantContext, id: string, input: UpdateInput) =>
  changeClient(tx, ctx, id, {
    action: 'sales.client.updated',
    version: input.version,
    apply: async (actor) => {
      const identity = await identityData(tx, input as Partial<CreateInput>);
      const terms = await termsData(tx, ctx, input as Partial<CreateInput>);
      if (Object.keys(identity).length) {
        await tx.partner.updateMany({ where: { id }, data: identity });
      }
      if (Object.keys(terms).length) {
        await tx.customerAccount.updateMany({
          ...accountOf(actor, id),
          data: { ...terms, version: { increment: 1 } },
        });
      }
      if (input.contacts) await replaceContacts(tx, actor, id, input.contacts);
    },
  });

export const blockClient = (
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: { version: number; reason: string },
) =>
  changeClient(tx, ctx, id, {
    action: 'sales.client.blocked',
    version: input.version,
    reason: input.reason,
    apply: async (actor) => {
      await tx.customerAccount.updateMany({
        ...accountOf(actor, id),
        data: { isBlocked: true, blockedReason: input.reason, version: { increment: 1 } },
      });
    },
  });

export const unblockClient = (
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: { version: number },
) =>
  changeClient(tx, ctx, id, {
    action: 'sales.client.unblocked',
    version: input.version,
    apply: async (actor) => {
      await tx.customerAccount.updateMany({
        ...accountOf(actor, id),
        data: {
          isBlocked: false,
          blockedReason: null,
          flaggedForBouncedCheck: false,
          version: { increment: 1 },
        },
      });
    },
  });

/** The partner disappears from every company of the group, so none may still count on it. */
export async function archiveClient(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: { version: number },
): Promise<null> {
  await changeClient(tx, ctx, id, {
    action: 'sales.client.archived',
    version: input.version,
    apply: async () => {
      const busy =
        (await tx.partnerBalance.count({
          where: {
            partnerId: id,
            OR: [
              { balance: { not: 0 } },
              { uninvoicedDeliveries: { not: 0 } },
              { checksInPortfolio: { not: 0 } },
            ],
          },
        })) + (await tx.salesDocument.count({ where: { partnerId: id, status: 'DRAFT' } }));
      if (busy > 0) throw new AppError('resource.in_use');
      const { isSupplier } = await tx.partner.findFirstOrThrow({ where: { id } });
      // A supplier goes on supplying. Only its client side ends.
      if (isSupplier) {
        throw new AppError('resource.in_use', { params: { usedAs: 'supplier' } });
      }
      await tx.partner.updateMany({ where: { id }, data: { archivedAt: ctx.now } });
    },
  });
  return null;
}

export async function setOpeningBalance(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: z.output<typeof api.clients.setOpeningBalance.body>,
) {
  const actor = actorOf(ctx);
  const client = await requireClient(tx, actor.dossierId, id);
  const amount = D(input.amount);
  if (amount.eq(ZERO)) throw invalidField('amount', 'zero');
  if (input.date > actor.fiscalDate) throw invalidField('date', 'future');
  const ref = { partnerId: id, side: 'CUSTOMER' } as const;
  await lockBalance(tx, actor, ref);
  const existing = await tx.partnerLedgerEntry.count({
    where: {
      dossierId: actor.dossierId,
      partnerId: id,
      side: 'CUSTOMER',
      kind: 'OPENING',
      partnerLedgerEntriesAsReverses: { none: {} },
    },
  });
  if (existing > 0) throw new AppError('resource.already_exists');
  await postEntry(tx, actor, {
    ...ref,
    kind: 'OPENING',
    amount,
    date: input.date,
    dueDate: input.dueDate ?? input.date,
    reference: input.reference ?? null,
  });
  await recordAudit(tx, ctx, {
    action: 'sales.client.opening_balance_set',
    entityType: 'client',
    entityId: id,
    after: { amount: text4(amount), date: input.date },
  });
  return exposureView(await lockBalance(tx, actor, ref), termsOf(client.account));
}

const verificationView = (
  row: Prisma.PartnerVerificationGetPayload<{ include: { checkedBy: true } }>,
  numbers: Readonly<Record<string, string | null>>,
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

const numbersOf = (c: {
  rc: string | null;
  nif: string | null;
  nis: string | null;
  ai: string | null;
}) => ({ RC: c.rc, NIF: c.nif, NIS: c.nis, AI: c.ai });

export async function listVerifications(tx: TenantTx, ctx: TenantContext, id: string) {
  const client = await requireClient(tx, actorOf(ctx).dossierId, id);
  const rows = await tx.partnerVerification.findMany({
    where: { partnerId: id },
    orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
    include: { checkedBy: true },
  });
  return { items: rows.map((row) => verificationView(row, numbersOf(client))) };
}

export async function verifyClient(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: z.output<typeof api.clients.verify.body>,
) {
  const actor = actorOf(ctx);
  const client = await requireClient(tx, actor.dossierId, id);
  const numbers = numbersOf(client);
  const value = normaliseIdentifier(input.checkedValue);
  if (numbers[input.kind] !== value) throw invalidField('checkedValue', 'not_on_file');
  await requireFile(tx, 'proofFileId', input.proofFileId);
  const row = await tx.partnerVerification.create({
    data: {
      tenantId: actor.tenantId,
      partnerId: id,
      kind: input.kind,
      checkedValue: value,
      status: input.status,
      checkedAt: actor.now,
      checkedById: actor.userId,
      method: input.method,
      proofFileId: input.proofFileId ?? null,
      note: input.note ?? null,
    },
    include: { checkedBy: true },
  });
  return verificationView(row, numbers);
}

export async function listTaxExemptions(tx: TenantTx, ctx: TenantContext, id: string) {
  await requireClient(tx, actorOf(ctx).dossierId, id);
  const rows = await tx.partnerTaxExemption.findMany({
    where: { partnerId: id },
    orderBy: [{ validTo: 'desc' }, { id: 'desc' }],
  });
  return {
    items: rows.map((row) => ({
      id: row.id,
      certificateNumber: row.certificateNumber,
      issuedOn: fromDbDate(row.issuedOn),
      validFrom: fromDbDate(row.validFrom),
      validTo: fromDbDate(row.validTo),
      fileId: row.fileId,
    })),
  };
}

export async function addTaxExemption(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  input: z.output<typeof api.clients.addTaxExemption.body>,
) {
  const actor = actorOf(ctx);
  await requireClient(tx, actor.dossierId, id);
  if (input.validTo < input.validFrom) throw invalidField('validTo', 'before_start');
  await requireFile(tx, 'fileId', input.fileId);
  const row = await tx.partnerTaxExemption.create({
    data: {
      tenantId: actor.tenantId,
      partnerId: id,
      certificateNumber: input.certificateNumber,
      issuedOn: toDbDate(input.issuedOn),
      validFrom: toDbDate(input.validFrom),
      validTo: toDbDate(input.validTo),
      fileId: input.fileId ?? null,
    },
    select: { id: true },
  });
  await recordAudit(tx, ctx, {
    action: 'sales.client.tax_exemption_added',
    entityType: 'client',
    entityId: id,
    after: { certificateNumber: input.certificateNumber, validTo: input.validTo },
  });
  return row;
}

async function requireFile(tx: TenantTx, path: string, id: string | undefined): Promise<void> {
  if (id && (await tx.storedFile.count({ where: { id } })) === 0) {
    throw invalidField(path, 'unknown');
  }
}
