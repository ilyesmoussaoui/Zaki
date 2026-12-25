import { quarantineReason, type QuarantineReason } from '@zaki/contracts';

export interface Stopped {
  readonly nodeSeq: bigint;
  readonly reason: QuarantineReason;
}

/** Kept in one text column that support can read: `#12 PAYLOAD_INVALID resource.not_found`. */
export const stoppedText = ({ nodeSeq, reason }: Stopped, detail: string | null): string =>
  [`#${nodeSeq}`, reason, detail].filter((part) => part !== null).join(' ');

export function readStopped(text: string | null): Stopped | null {
  const [, seq, reason] = /^#(\d+) ([A-Z_]+)/.exec(text ?? '') ?? [];
  const known = quarantineReason.safeParse(reason);
  return seq !== undefined && known.success ? { nodeSeq: BigInt(seq), reason: known.data } : null;
}
