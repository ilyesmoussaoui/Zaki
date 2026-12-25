import {
  rulesetHash,
  toAmount,
  type Finding,
  type LegalRuleset,
  type RulesetContent,
} from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';
import { fromDbDate, toDbDate, type IsoDate } from './domain/dates.js';

export const rulesetParts = {
  legalTvaRates: { orderBy: { code: 'asc' } },
  legalStampBrackets: { orderBy: { lowerExclusive: 'asc' } },
  legalIrgBrackets: { orderBy: { lowerExclusive: 'asc' } },
  legalContributionRates: { orderBy: [{ scheme: 'asc' }, { payer: 'asc' }] },
  legalPaymentModes: { orderBy: { mode: 'asc' } },
  legalParameters: { orderBy: { key: 'asc' } },
  legalG50Lines: { orderBy: { position: 'asc' } },
} satisfies Prisma.LegalRulesetInclude;
type Row = Prisma.LegalRulesetGetPayload<{ include: typeof rulesetParts }>;

const amount = (value: { toFixed(): string }) => toAmount(value.toFixed());
const optional = (value: { toFixed(): string } | null) => (value === null ? null : amount(value));

export const toContent = (row: Row): RulesetContent => ({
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

function read(row: Row) {
  const content = toContent(row);
  const header = {
    code: row.code,
    version: row.version,
    legalReference: row.legalReference,
    effectiveFrom: fromDbDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo && fromDbDate(row.effectiveTo),
  };
  return { id: row.id, ...header, ...content, contentSha256: rulesetHash(header, content) };
}

function toRuleset(row: Row): LegalRuleset {
  const ruleset = read(row);
  // Rates that no longer match what was published must not reach an invoice.
  if (ruleset.contentSha256 !== row.contentSha256) {
    throw new AppError('fiscal.ruleset_invalid', { params: { code: row.code } });
  }
  return ruleset;
}

/**
 * The one published ruleset for a date. There is no fallback: without one, nothing legal can
 * be validated for that date. Which date to ask for is in fiscal-dz.md, section 2.3.
 */
export async function rulesetOn(tx: TenantTx, date: IsoDate): Promise<LegalRuleset> {
  const day = toDbDate(date);
  const row = await tx.legalRuleset.findFirst({
    where: {
      status: 'PUBLISHED',
      effectiveFrom: { lte: day },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }],
    },
    include: rulesetParts,
  });
  if (!row) throw new AppError('fiscal.ruleset_missing', { params: { date } });
  return toRuleset(row);
}

/** The ruleset a document was validated with, even if a newer version replaced it since. */
export async function rulesetById(tx: TenantTx, id: string): Promise<LegalRuleset> {
  const row = await tx.legalRuleset.findFirst({
    where: { id, status: { not: 'DRAFT' } },
    include: rulesetParts,
  });
  if (!row) throw new AppError('resource.not_found');
  return toRuleset(row);
}

/** Published rulesets whose stored rates no longer give the published hash. */
export async function rulesetDefects(tx: TenantTx): Promise<Finding[]> {
  const rows = await tx.legalRuleset.findMany({
    where: { status: { not: 'DRAFT' } },
    include: rulesetParts,
    orderBy: [{ code: 'asc' }, { version: 'asc' }],
  });
  return rows.flatMap((row) => {
    const { code, version, contentSha256: found } = read(row);
    if (found === row.contentSha256) return [];
    return [
      {
        code: 'RULESET_MISMATCH' as const,
        sequenceNo: null,
        recordType: null,
        recordId: row.id,
        detail: {
          ruleset: `${code} v${version}`,
          expected: row.contentSha256 ?? '',
          found,
        },
      },
    ];
  });
}
