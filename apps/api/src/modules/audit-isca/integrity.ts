import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../platform/database/index.js';
import {
  AppError,
  fiscalDateOf,
  inDossier,
  type TenantContext,
} from '../../platform/kernel/index.js';
import { publishEvent } from '../../platform/outbox/index.js';
import type { Deps } from './ports.js';
import { presentReport } from './present.js';
import { seal } from './seals.js';
import { verifyCompany, type StoredReport, type Target } from './verifier.js';

type Answer<E extends { response: z.ZodType }> = Promise<z.input<E['response']>>;

const withAuthor = { runBy: { select: { fullName: true } } } as const;
type SealRow = Prisma.IscaTenantSealGetPayload<{ include: { iscaSealCountersignature: true } }>;
const presentSeal = (s: SealRow | null) =>
  s && {
    sealNo: s.sealNo.toString(),
    sealHash: s.sealHash,
    sealedAt: s.sealedAt.toISOString(),
    countersignedAt: s.iscaSealCountersignature?.signedAt.toISOString() ?? null,
  };

export function readState(deps: Deps, ctx: TenantContext): Answer<typeof api.integrity.state> {
  const { dossierId } = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const chains = await tx.iscaChain.findMany({
      where: { dossierId },
      include: {
        node: { select: { code: true, name: true } },
        iscaChainEntries: {
          orderBy: { sequenceNo: 'desc' },
          take: 1,
          select: { occurredAt: true },
        },
        chainVerifications: { orderBy: { id: 'desc' }, take: 1, include: withAuthor },
      },
      orderBy: { id: 'asc' },
    });
    const latest = (where: Prisma.IscaTenantSealWhereInput) =>
      tx.iscaTenantSeal.findFirst({
        where,
        orderBy: { sealNo: 'desc' },
        include: { iscaSealCountersignature: true },
      });
    const lastSeal = await latest({});
    const lastCountersigned = await latest({ iscaSealCountersignature: { isNot: null } });
    return {
      chains: chains.map((c) => {
        const [last] = c.chainVerifications;
        return {
          id: c.id,
          node: c.node,
          status: c.status,
          length: c.headSequenceNo.toString(),
          headHash: c.headHash,
          lastRecordAt: c.iscaChainEntries[0]?.occurredAt.toISOString() ?? null,
          lastVerification: last ? presentReport(last) : null,
        };
      }),
      lastSeal: presentSeal(lastSeal),
      lastCountersignedSeal: presentSeal(lastCountersigned),
    };
  });
}

/** Tells the owner once, through the event, however many defects there are. */
async function announce(deps: Deps, target: Target, reports: readonly StoredReport[]) {
  const broken = reports.filter((r) => r.result === 'BROKEN');
  if (broken.length === 0) return;
  await deps.db.withTenant({ tenantId: target.tenantId }, async (tx) => {
    for (const r of broken) {
      await publishEvent(tx, {
        ...target,
        type: 'audit.chain.broken.v1',
        aggregateType: 'chain_verification',
        aggregateId: r.id,
        payload: {
          chainId: r.chainId,
          findings: r.findingsCount,
          firstBrokenSequenceNo: r.firstBrokenSequenceNo?.toString() ?? null,
        },
      });
    }
  });
}

export async function runVerification(
  deps: Deps,
  ctx: TenantContext,
): Answer<typeof api.integrity.verify> {
  const { tenantId, dossierId } = inDossier(ctx);
  const target = { tenantId, dossierId };
  const reports = await verifyCompany(deps, target, {
    now: ctx.now,
    userId: ctx.identity.userId,
  });
  await announce(deps, target, reports);
  return deps.db.withTenant(ctx, async (tx) => {
    await recordAudit(tx, ctx, {
      action: 'audit.chain.verified',
      entityType: 'dossier',
      entityId: dossierId,
      after: { results: reports.map((r) => r.result) },
    });
    const rows = await tx.chainVerification.findMany({
      where: { id: { in: reports.map((r) => r.id) } },
      include: withAuthor,
      orderBy: { id: 'asc' },
    });
    return { reports: rows.map(presentReport) };
  });
}

export function readReport(
  deps: Deps,
  ctx: TenantContext,
  id: string,
): Answer<typeof api.integrity.report> {
  const { dossierId } = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const row = await tx.chainVerification.findFirst({
      where: { id, dossierId },
      include: withAuthor,
    });
    if (!row) throw new AppError('resource.not_found');
    return presentReport(row);
  });
}

export function lookUp(
  deps: Deps,
  ctx: TenantContext,
  recordHash: string,
): Answer<typeof api.integrity.lookup> {
  const { dossierId } = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const entry = await tx.iscaChainEntry.findFirst({
      where: { recordHash: { startsWith: recordHash }, dossierId },
    });
    if (!entry) throw new AppError('resource.not_found');
    return {
      chainId: entry.chainId,
      sequenceNo: entry.sequenceNo.toString(),
      recordType: entry.recordType,
      recordId: entry.recordId,
      documentNumber: entry.documentNumber,
      occurredAt: entry.occurredAt.toISOString(),
    };
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** One customer whose data is damaged must not leave the others without their daily check. */
async function forEachTenant(deps: Deps, work: (tenantId: string) => Promise<void>): Promise<void> {
  const failures: unknown[] = [];
  for (const tenantId of await deps.tenants()) {
    try {
      await work(tenantId);
    } catch (cause) {
      failures.push(new Error(`Customer ${tenantId}`, { cause }));
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, 'Some customers were not checked');
}

/** At least one seal a day when something was recorded, also without a cash closing. */
export const sealDaily = (deps: Deps, now: Date): Promise<void> =>
  forEachTenant(deps, (tenantId) =>
    deps.db.withTenant({ tenantId }, async (tx) => {
      const last = await tx.iscaTenantSeal.findFirst({
        orderBy: { sealNo: 'desc' },
        select: { sealedAt: true },
      });
      if (last && fiscalDateOf(last.sealedAt) >= fiscalDateOf(now)) return;
      await seal(tx, deps, tenantId, now);
    }),
  );

/** Checks each company once a day if it recorded something since the last check, else once a week. */
export const verifyDaily = (deps: Deps, now: Date): Promise<void> =>
  forEachTenant(deps, async (tenantId) => {
    const due = await deps.db.withTenant({ tenantId }, async (tx) => {
      const chains = await tx.iscaChain.findMany({
        select: {
          dossierId: true,
          headSequenceNo: true,
          chainVerifications: { orderBy: { id: 'desc' }, take: 1 },
        },
      });
      const isDue = ({ headSequenceNo, chainVerifications: [last] }: (typeof chains)[number]) => {
        if (headSequenceNo === 0n) return false;
        if (!last) return true;
        const age = now.getTime() - last.createdAt.getTime();
        // Old records can be changed without a new one, so a quiet company has its turn too.
        return age >= (last.toSequenceNo === headSequenceNo ? WEEK_MS : DAY_MS);
      };
      const companies = await tx.dossier.findMany({ select: { id: true } });
      return companies
        .map(({ id }) => ({ id, own: chains.filter((c) => c.dossierId === id) }))
        .filter(({ own }) => own.length === 0 || own.some(isDue))
        .map(({ id }) => id);
    });
    for (const dossierId of due) {
      const target = { tenantId, dossierId };
      await announce(deps, target, await verifyCompany(deps, target, { now, userId: null }));
    }
  });

const DAY = 86_400_000;

/**
 * What the last checks say about a company, for the person who is about to file a return.
 * The nightly check keeps this fresh, so two days without one is worth a warning.
 */
export async function declarationCheck(
  tx: TenantTx,
  { dossierId, now }: { readonly dossierId: string; readonly now: Date },
): Promise<api.DeclarationCheck[]> {
  const chains = await tx.iscaChain.findMany({
    where: { dossierId, headSequenceNo: { gt: 0 } },
    select: { chainVerifications: { orderBy: { id: 'desc' }, take: 1 } },
  });
  if (chains.length === 0) {
    const orphans = await tx.iscaChainEntry.findFirst({
      where: { dossierId },
      select: { id: true },
    });
    if (!orphans) return [];
    // Records without a chain: somebody removed it.
    return [{ code: 'CHAIN_BROKEN', severity: 'BLOCKER', count: 1, params: {} }];
  }
  const last = chains.map((c) => c.chainVerifications[0]);
  const broken = last.filter((v) => v?.result === 'BROKEN').length;
  if (broken > 0) return [{ code: 'CHAIN_BROKEN', severity: 'BLOCKER', count: broken, params: {} }];
  const oldest = last.map((v) => v?.createdAt ?? new Date(0)).reduce((a, b) => (a < b ? a : b));
  if (now.getTime() - oldest.getTime() > 2 * DAY) {
    return [{ code: 'CHAIN_NOT_VERIFIED', severity: 'WARNING', count: chains.length, params: {} }];
  }
  return [
    {
      code: 'CHAIN_VERIFIED',
      severity: 'OK',
      count: chains.length,
      params: { at: oldest.toISOString() },
    },
  ];
}
