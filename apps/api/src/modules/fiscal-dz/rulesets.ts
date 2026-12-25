import { rulesetHash, toAmount, type RulesetContent } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';
import { fromDbDate, toDbDate, type IsoDate } from './domain/dates.js';

/** A published ruleset with everything the engine computes from. */
export interface LegalRuleset {
  readonly id: string;
  readonly code: string;
  readonly version: number;
  readonly legalReference: string;
  readonly effectiveFrom: IsoDate;
  readonly effectiveTo: IsoDate | null;
  /** Goes into every hashed document, next to the code and version. */
  readonly sha256: string;
  readonly content: RulesetContent;
}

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

const amount = (value: { toFixed(): string }) => toAmount(value.toFixed());
const optional = (value: { toFixed(): string } | null) => (value === null ? null : amount(value));

const toContent = (row: Row): RulesetContent => ({
  tvaRates: row.legalTvaRates.map((r) => ({
    code: r.code,
    rate: amount(r.rate),
    isExempt: r.isExempt,
    legalMentionFr: r.legalMentionFr,
    legalMentionAr: r.legalMentionAr,
  })),
  stampBrackets: row.legalStampBrackets.map((b) => ({
    lowerExclusive: amount(b.lowerExclusive),
    upperInclusive: optional(b.upperInclusive),
    dutyPerTranche: amount(b.dutyPerTranche),
  })),
  irgBrackets: row.legalIrgBrackets.map((b) => ({
    lowerExclusive: amount(b.lowerExclusive),
    upperInclusive: optional(b.upperInclusive),
    rate: amount(b.rate),
  })),
  contributionRates: row.legalContributionRates.map((r) => ({
    scheme: r.scheme,
    payer: r.payer,
    rate: amount(r.rate),
    baseCode: r.baseCode,
  })),
  paymentModes: row.legalPaymentModes.map((m) => ({
    mode: m.mode,
    isStampable: m.isStampable,
    requiresReference: m.requiresReference,
  })),
  parameters: row.legalParameters.map((p) => ({
    key: p.key,
    valueNumeric: optional(p.valueNumeric),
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
});

function toRuleset(row: Row): LegalRuleset {
  const ruleset = {
    id: row.id,
    code: row.code,
    version: row.version,
    legalReference: row.legalReference,
    effectiveFrom: fromDbDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo && fromDbDate(row.effectiveTo),
    content: toContent(row),
  };
  const sha256 = rulesetHash(ruleset, ruleset.content);
  // Rates that no longer match what was published must not reach an invoice.
  if (sha256 !== row.contentSha256) {
    throw new AppError('fiscal.ruleset_invalid', { params: { code: row.code } });
  }
  return { ...ruleset, sha256 };
}

/**
 * The one published ruleset for a date. There is no fallback: without one, nothing legal can
 * be validated for that date. Which date to ask for is in fiscal-dz.md, section 2.3.
 */
export async function rulesetFor(tx: TenantTx, date: IsoDate): Promise<LegalRuleset> {
  const day = toDbDate(date);
  const row = await tx.legalRuleset.findFirst({
    where: {
      status: 'PUBLISHED',
      effectiveFrom: { lte: day },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }],
    },
    include: parts,
  });
  if (!row) throw new AppError('fiscal.ruleset_missing', { params: { date } });
  return toRuleset(row);
}

/** The ruleset a document was validated with, even if a newer version replaced it since. */
export async function rulesetById(tx: TenantTx, id: string): Promise<LegalRuleset> {
  const row = await tx.legalRuleset.findFirst({
    where: { id, status: { not: 'DRAFT' } },
    include: parts,
  });
  if (!row) throw new AppError('resource.not_found');
  return toRuleset(row);
}
