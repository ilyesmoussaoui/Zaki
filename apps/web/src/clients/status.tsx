import { Chip, type Tone } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { useT } from './messages.js';

export type VerificationState = api.ClientSummary['verification']['rc'];

const TONES: Record<VerificationState, Tone> = {
  VERIFIED: 'ok',
  STALE: 'warn',
  UNVERIFIED: 'mute',
  INVALID: 'bad',
};
export function VerificationChip({ state }: { state: VerificationState }) {
  const t = useT();
  return <Chip tone={TONES[state]}>{t(`verification.${state}`)}</Chip>;
}

type Verification = api.ClientSummary['verification'];
/** The weaker of the two numbers says how far the client can be trusted. */
export const weakest = ({ rc, nif }: Verification): VerificationState =>
  (['INVALID', 'UNVERIFIED', 'STALE'] as const).find((state) => rc === state || nif === state) ??
  'VERIFIED';

export function ClientChips({
  client,
}: {
  client: Pick<
    api.ClientSummary,
    'isBlocked' | 'flaggedForBouncedCheck' | 'archivedAt' | 'verification'
  >;
}) {
  const t = useT();
  return (
    <>
      {client.archivedAt && <Chip>{t('state.archived')}</Chip>}
      {client.isBlocked && <Chip tone="bad">{t('state.blocked')}</Chip>}
      {client.flaggedForBouncedCheck && <Chip tone="bad">{t('state.bounced')}</Chip>}
      <VerificationChip state={weakest(client.verification)} />
    </>
  );
}
