import type { platform } from '@zaki/contracts';
import { canonicalize, sha256Hex } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { PlatformTx, Prisma } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { fromDbDate, toDbDate } from '../domain/calendar.js';
import { rulesetPayload, type RulesetContent, type RulesetHeader } from '../domain/ruleset.js';

export type RulesetView = z.input<typeof platform.legalRuleset>;

const parts = {
  legalTvaRates: { orderBy: { code: 'asc' } },
  legalStampBrackets: { orderBy: { lowerExclusive: 'asc' } },
  legalIrgBrackets: { orderBy: { lowerExclusive: 'asc' } },
  legalContributionRates: { orderBy: [{ scheme: 'asc' }, { payer: 'asc' }] },
  legalPaymentModes: { orderBy: { mode: 'asc' } },
  legalParameters: { orderBy: { key: 'asc' } },
  legalG50Lines: { orderBy: { position: 'asc' } },
} satisfies Prisma.LegalRulesetInclude;
type Row = Prisma.LegalRulesetGetPayload<{ include: typeof parts }>;
type HeaderRow = Omit<Row, keyof typeof parts>;

export function toView(row: HeaderRow): RulesetView {
  return {
    id: row.id,
    code: row.code,
    version: row.version,
    titleFr: row.titleFr,
    titleAr: row.titleAr,
    legalReference: row.legalReference,
    effectiveFrom: fromDbDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo && fromDbDate(row.effectiveTo),
    status: row.status,
    contentSha256: row.contentSha256,
    publishedAt: row.publishedAt?.toISOString() ?? null,
  };
}

function toContent(row: Row): RulesetContent {
  const text = (value: Prisma.Decimal | null) => value?.toFixed(4) ?? null;
  return {
    tvaRates: row.legalTvaRates.map((r) => ({
      code: r.code,
      rate: r.rate.toFixed(4),
      isExempt: r.isExempt,
      legalMentionFr: r.legalMentionFr,
      legalMentionAr: r.legalMentionAr,
    })),
    stampBrackets: row.legalStampBrackets.map((b) => ({
      lowerExclusive: b.lowerExclusive.toFixed(4),
      upperInclusive: text(b.upperInclusive),
      dutyPerTranche: b.dutyPerTranche.toFixed(4),
    })),
    irgBrackets: row.legalIrgBrackets.map((b) => ({
      lowerExclusive: b.lowerExclusive.toFixed(4),
      upperInclusive: text(b.upperInclusive),
      rate: b.rate.toFixed(4),
    })),
    contributionRates: row.legalContributionRates.map((r) => ({
      scheme: r.scheme,
      payer: r.payer,
      rate: r.rate.toFixed(4),
      baseCode: r.baseCode,
    })),
    paymentModes: row.legalPaymentModes.map((m) => ({
      mode: m.mode,
      isStampable: m.isStampable,
      requiresReference: m.requiresReference,
    })),
    parameters: row.legalParameters.map((p) => ({
      key: p.key,
      valueNumeric: text(p.valueNumeric),
      valueText: p.valueText,
      legalReference: p.legalReference,
      confidence: p.confidence,
    })),
    g50Lines: row.legalG50Lines.map((l) => ({
      internalKey: l.internalKey,
      officialCode: l.officialCode,
      labelFr: l.labelFr,
      labelAr: l.labelAr,
      position: l.position,
    })),
  };
}

export const rulesetHash = (header: RulesetHeader, content: RulesetContent): string =>
  sha256Hex(canonicalize(rulesetPayload(header, content)));

export interface StoredRuleset {
  readonly view: RulesetView;
  readonly content: RulesetContent;
  readonly sha256: string;
}

export async function readRuleset(tx: PlatformTx, id: string): Promise<StoredRuleset> {
  const row = await tx.legalRuleset.findUnique({ where: { id }, include: parts });
  if (!row) throw new AppError('resource.not_found');
  const view = toView(row);
  const content = toContent(row);
  return { view, content, sha256: rulesetHash(view, content) };
}

export async function listRulesets(tx: PlatformTx): Promise<RulesetView[]> {
  const rows = await tx.legalRuleset.findMany({
    orderBy: [{ effectiveFrom: 'desc' }, { code: 'asc' }, { version: 'desc' }],
  });
  return rows.map(toView);
}

export async function publishedRulesets(tx: PlatformTx) {
  const rows = await tx.legalRuleset.findMany({
    where: { status: 'PUBLISHED' },
    orderBy: { effectiveFrom: 'asc' },
  });
  return rows.map(toView);
}

/** One administrator at a time works on rulesets: publishing moves several periods together. */
export async function lockRulesets(tx: PlatformTx): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext('legal_rulesets'))) AS l`;
}

async function insertContent(tx: PlatformTx, rulesetId: string, content: RulesetContent) {
  const own = <T extends object>(rows: readonly T[]) => rows.map((row) => ({ ...row, rulesetId }));
  await tx.legalTvaRate.createMany({ data: own(content.tvaRates) });
  await tx.legalStampBracket.createMany({ data: own(content.stampBrackets) });
  await tx.legalIrgBracket.createMany({ data: own(content.irgBrackets) });
  await tx.legalContributionRate.createMany({ data: own(content.contributionRates) });
  await tx.legalPaymentMode.createMany({
    data: own(content.paymentModes) as Prisma.LegalPaymentModeCreateManyInput[],
  });
  await tx.legalParameter.createMany({ data: own(content.parameters) });
  await tx.legalG50Line.createMany({ data: own(content.g50Lines) });
}

interface DraftHeader {
  readonly titleFr: string;
  readonly titleAr: string;
  readonly legalReference: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
}
const headerColumns = (header: DraftHeader) => ({
  titleFr: header.titleFr,
  titleAr: header.titleAr,
  legalReference: header.legalReference,
  effectiveFrom: toDbDate(header.effectiveFrom),
  effectiveTo: header.effectiveTo === null ? null : toDbDate(header.effectiveTo),
});

/** Takes the next version of the code. The caller holds the ruleset lock. */
export async function insertDraft(
  tx: PlatformTx,
  header: DraftHeader & { code: string; supersedesId?: string },
  content: RulesetContent,
): Promise<string> {
  const last = await tx.legalRuleset.aggregate({
    where: { code: header.code },
    _max: { version: true },
  });
  const row = await tx.legalRuleset.create({
    data: {
      ...headerColumns(header),
      code: header.code,
      version: (last._max.version ?? 0) + 1,
      supersedesId: header.supersedesId ?? null,
    },
  });
  await insertContent(tx, row.id, content);
  return row.id;
}

export async function replaceDraft(
  tx: PlatformTx,
  rulesetId: string,
  header: DraftHeader,
  content: RulesetContent,
): Promise<void> {
  const where = { rulesetId };
  await tx.legalTvaRate.deleteMany({ where });
  await tx.legalStampBracket.deleteMany({ where });
  await tx.legalIrgBracket.deleteMany({ where });
  await tx.legalContributionRate.deleteMany({ where });
  await tx.legalPaymentMode.deleteMany({ where });
  await tx.legalParameter.deleteMany({ where });
  await tx.legalG50Line.deleteMany({ where });
  await tx.legalRuleset.update({ where: { id: rulesetId }, data: headerColumns(header) });
  await insertContent(tx, rulesetId, content);
}

export async function markPublished(
  tx: PlatformTx,
  id: string,
  by: { platformUserId: string; now: Date; supersedesId?: string | undefined },
): Promise<void> {
  const { sha256 } = await readRuleset(tx, id);
  await tx.legalRuleset.update({
    where: { id },
    data: {
      status: 'PUBLISHED',
      contentSha256: sha256,
      publishedAt: by.now,
      publishedById: by.platformUserId,
      ...(by.supersedesId && { supersedesId: by.supersedesId }),
    },
  });
}

// The journal is append-only, so an approval stored there cannot be altered afterwards.
export const RULESET_ACTIONS = {
  created: 'super-admin.ruleset.draft_created',
  updated: 'super-admin.ruleset.draft_updated',
  approved: 'super-admin.ruleset.approved',
} as const;

export interface Approval {
  readonly by: string;
  readonly byId: string;
  readonly at: Date;
  readonly sourceChecked: string;
}

/** The latest approval of exactly this content. */
export async function readApproval(
  tx: PlatformTx,
  rulesetId: string,
  sha256: string,
): Promise<Approval | null> {
  const entry = await tx.platformAuditLog.findFirst({
    where: {
      entityType: 'legal_ruleset',
      entityId: rulesetId,
      action: RULESET_ACTIONS.approved,
      after: { path: ['sha256'], equals: sha256 },
    },
    include: { platformUser: { select: { id: true, fullName: true } } },
    orderBy: { id: 'desc' },
  });
  if (!entry?.platformUser) return null;
  return {
    by: entry.platformUser.fullName,
    byId: entry.platformUser.id,
    at: entry.createdAt,
    sourceChecked: entry.reason ?? '',
  };
}

/** Who last changed the content. Null for a draft that came with the software. */
export async function lastEditorId(tx: PlatformTx, rulesetId: string): Promise<string | null> {
  const entry = await tx.platformAuditLog.findFirst({
    where: {
      entityType: 'legal_ruleset',
      entityId: rulesetId,
      action: { in: [RULESET_ACTIONS.created, RULESET_ACTIONS.updated] },
    },
    orderBy: { id: 'desc' },
  });
  return entry?.platformUserId ?? null;
}

/** Whether somebody else could approve. Without a code generator, an account cannot. */
export async function hasOtherAdministrator(tx: PlatformTx, than: string): Promise<boolean> {
  const count = await tx.platformUser.count({
    where: {
      id: { not: than },
      isActive: true,
      role: { in: ['OWNER', 'ADMIN'] },
      mfaEnabledAt: { not: null },
    },
  });
  return count > 0;
}
