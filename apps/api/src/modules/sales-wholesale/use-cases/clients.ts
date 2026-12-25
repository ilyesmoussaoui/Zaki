import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import type { AuditIsca } from '../../audit-isca/index.js';
import type { Partners } from '../../partners/index.js';
import { invalidField } from '../domain/errors.js';
import { D, text4, ZERO } from '../domain/money.js';
import {
  readClient,
  requireClient,
  requireSalesRep,
  type ClientView,
} from '../repository/clients.js';

type CreateInput = z.output<typeof api.clients.create.body>;
type UpdateInput = z.output<typeof api.clients.update.body>;
type TermsInput = Pick<
  UpdateInput,
  | 'priceTierId'
  | 'salesRepId'
  | 'paymentTermDays'
  | 'isRegular'
  | 'creditLimit'
  | 'creditPolicy'
  | 'maxOverdueDays'
>;

const CREDIT_FIELDS = ['creditLimit', 'creditPolicy', 'maxOverdueDays'] as const;

async function termsData(tx: TenantTx, ctx: TenantContext, input: TermsInput) {
  const d = inDossier(ctx);
  const changesCredit = CREDIT_FIELDS.some((key) => input[key] !== undefined);
  if (changesCredit && !ctx.can('sales.client.credit')) throw new AppError('auth.forbidden');
  if (input.priceTierId) {
    const known = await tx.priceTier.count({ where: { id: input.priceTierId } });
    if (known === 0) throw invalidField('priceTierId', 'unknown');
  }
  if (input.salesRepId) await requireSalesRep(tx, d.dossierId, input.salesRepId);
  return {
    ...(input.priceTierId !== undefined && { priceTierId: input.priceTierId }),
    ...(input.salesRepId !== undefined && { salesRepId: input.salesRepId }),
    ...(input.paymentTermDays !== undefined && { paymentTermDays: input.paymentTermDays }),
    ...(input.isRegular !== undefined && { isRegular: input.isRegular }),
    ...(input.creditLimit !== undefined && { creditLimit: input.creditLimit }),
    ...(input.creditPolicy !== undefined && { creditPolicy: input.creditPolicy }),
    ...(input.maxOverdueDays !== undefined && { maxOverdueDays: input.maxOverdueDays }),
  };
}

const auditable = (client: ClientView): Prisma.InputJsonValue => ({
  legalName: client.legalName,
  rc: client.rc,
  nif: client.nif,
  nis: client.nis ?? null,
  ai: client.ai ?? null,
  address: client.address,
  priceTierId: client.priceTierId,
  salesRepId: client.salesRepId,
  paymentTermDays: client.paymentTermDays,
  creditLimit: client.creditLimit,
  creditPolicy: client.creditPolicy,
  isBlocked: client.isBlocked,
});

const accountOf = (d: DossierContext, partnerId: string) => ({ dossierId: d.dossierId, partnerId });

interface Change {
  readonly action: string;
  readonly version: number;
  readonly reason?: string;
  /** What changes on the partner itself. Its version moves even when this is empty. */
  readonly identity?: Parameters<Partners['directory']['update']>[4];
  readonly account?: Prisma.CustomerAccountUncheckedUpdateManyInput;
}

export function clientUseCases({
  partners,
  audit,
}: {
  readonly partners: Partners;
  readonly audit: AuditIsca;
}) {
  const { directory, ledger } = partners;

  async function change(
    tx: TenantTx,
    ctx: TenantContext,
    id: string,
    { action, version, reason, identity = {}, account = {} }: Change,
  ): Promise<ClientView> {
    const d = inDossier(ctx);
    const before = await readClient(tx, d, id);
    await directory.update(tx, d, id, version, identity);
    if (Object.keys(account).length > 0) {
      await tx.customerAccount.updateMany({
        where: accountOf(d, id),
        data: { ...account, version: { increment: 1 } },
      });
    }
    const after = await readClient(tx, d, id);
    await recordAudit(tx, ctx, {
      action,
      entityType: 'client',
      entityId: id,
      reason: reason ?? null,
      before: auditable(before),
      after: auditable(after),
    });
    return after;
  }

  return {
    async create(tx: TenantTx, ctx: TenantContext, input: CreateInput): Promise<ClientView> {
      const d = inDossier(ctx);
      const terms = await termsData(tx, ctx, input);
      const { id } = await directory.create(tx, d, 'CUSTOMER', input);
      await tx.customerAccount.create({
        data: { tenantId: d.tenantId, ...accountOf(d, id), ...terms },
      });
      const view = await readClient(tx, d, id);
      await recordAudit(tx, ctx, {
        action: 'sales.client.created',
        entityType: 'client',
        entityId: id,
        after: auditable(view),
      });
      return view;
    },

    /** Terms in this company for a partner the group already knows. Repeating it is harmless. */
    async open(tx: TenantTx, ctx: TenantContext, id: string): Promise<ClientView> {
      const d = inDossier(ctx);
      await directory.addRole(tx, id, 'CUSTOMER');
      const { count } = await tx.customerAccount.createMany({
        data: { tenantId: d.tenantId, ...accountOf(d, id) },
        skipDuplicates: true,
      });
      if (count > 0) {
        await recordAudit(tx, ctx, {
          action: 'sales.client.opened',
          entityType: 'client',
          entityId: id,
        });
      }
      return readClient(tx, d, id);
    },

    async update(tx: TenantTx, ctx: TenantContext, id: string, input: UpdateInput) {
      const { version, ...identity } = input;
      const account = await termsData(tx, ctx, input);
      return change(tx, ctx, id, { action: 'sales.client.updated', version, identity, account });
    },

    block: (
      tx: TenantTx,
      ctx: TenantContext,
      id: string,
      input: { version: number; reason: string },
    ) =>
      change(tx, ctx, id, {
        action: 'sales.client.blocked',
        ...input,
        account: { isBlocked: true, blockedReason: input.reason },
      }),

    unblock: (tx: TenantTx, ctx: TenantContext, id: string, input: { version: number }) =>
      change(tx, ctx, id, {
        action: 'sales.client.unblocked',
        ...input,
        account: { isBlocked: false, blockedReason: null, flaggedForBouncedCheck: false },
      }),

    /** The partner disappears from every company of the group, so none may still count on it. */
    async archive(
      tx: TenantTx,
      ctx: TenantContext,
      id: string,
      input: { version: number },
    ): Promise<null> {
      const d = inDossier(ctx);
      await requireClient(tx, d.dossierId, id);
      if ((await tx.salesDocument.count({ where: { partnerId: id, status: 'DRAFT' } })) > 0) {
        throw new AppError('resource.in_use');
      }
      await directory.archive(tx, d, id, input.version, 'CUSTOMER');
      await recordAudit(tx, ctx, {
        action: 'sales.client.archived',
        entityType: 'client',
        entityId: id,
      });
      return null;
    },

    async setOpeningBalance(
      tx: TenantTx,
      ctx: TenantContext,
      id: string,
      input: z.output<typeof api.clients.setOpeningBalance.body>,
    ): Promise<void> {
      const d = inDossier(ctx);
      const amount = text4(D(input.amount));
      if (D(amount).eq(ZERO)) throw invalidField('amount', 'zero');
      if (input.date > d.fiscalDate) throw invalidField('date', 'future');
      await requireClient(tx, d.dossierId, id);
      const v = await audit.begin(tx, d);
      await ledger.post(tx, v, {
        partnerId: id,
        side: 'CUSTOMER',
        kind: 'OPENING',
        amount,
        date: input.date,
        dueDate: input.dueDate ?? input.date,
        reference: input.reference ?? null,
        label: null,
      });
      await recordAudit(tx, ctx, {
        action: 'sales.client.opening_balance_set',
        entityType: 'client',
        entityId: id,
        after: { amount, date: input.date },
      });
    },

    async verifications(tx: TenantTx, ctx: TenantContext, id: string) {
      await requireClient(tx, inDossier(ctx).dossierId, id);
      return { items: [...(await directory.verifications(tx, id))] };
    },

    async verify(
      tx: TenantTx,
      ctx: TenantContext,
      id: string,
      input: z.output<typeof api.clients.verify.body>,
    ) {
      const d = inDossier(ctx);
      await requireClient(tx, d.dossierId, id);
      return directory.addVerification(tx, d, id, input);
    },

    async taxExemptions(tx: TenantTx, ctx: TenantContext, id: string) {
      await requireClient(tx, inDossier(ctx).dossierId, id);
      return { items: [...(await directory.exemptions(tx, id))] };
    },

    async addTaxExemption(
      tx: TenantTx,
      ctx: TenantContext,
      id: string,
      input: z.output<typeof api.clients.addTaxExemption.body>,
    ) {
      const d = inDossier(ctx);
      await requireClient(tx, d.dossierId, id);
      const added = await directory.addExemption(tx, d, id, input);
      await recordAudit(tx, ctx, {
        action: 'sales.client.tax_exemption_added',
        entityType: 'client',
        entityId: id,
        after: { certificateNumber: input.certificateNumber, validTo: input.validTo },
      });
      return added;
    },
  };
}
