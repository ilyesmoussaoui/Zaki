import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { Prisma } from '../../platform/database/index.js';

type Report = z.input<typeof api.verificationReport>;
export type ReportRow = Prisma.ChainVerificationGetPayload<{
  include: { runBy: { select: { fullName: true } } };
}>;

export const presentReport = (r: ReportRow): Report => {
  const findings = r.findings as unknown as Report['findings'];
  return {
    id: r.id,
    at: r.createdAt.toISOString(),
    by: r.runBy?.fullName ?? null,
    result: r.result,
    chainId: r.chainId,
    fromSequenceNo: r.fromSequenceNo.toString(),
    toSequenceNo: r.toSequenceNo.toString(),
    firstBrokenSequenceNo: r.firstBrokenSequenceNo?.toString() ?? null,
    findings: findings.map((f) => ({
      ...f,
      recordType: f.recordType && (f.recordType.toUpperCase() as typeof f.recordType),
    })),
    findingsCount: r.findingsCount,
    comparedTypes: r.comparedTypes as Report['comparedTypes'],
  };
};
