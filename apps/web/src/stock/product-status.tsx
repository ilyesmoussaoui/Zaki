import { Chip, type Tone } from '@zaki/ui';
import type { api as Api } from '@zaki/contracts';
import { useT } from './messages.js';

export type Status = Api.Product['status'];
const TONES: Record<Status, Tone> = { ACTIVE: 'ok', BLOCKED: 'bad', ARCHIVED: 'mute' };

export function ProductStatus({ status }: { status: Status }) {
  const t = useT();
  return <Chip tone={TONES[status]}>{t(`product.${status}`)}</Chip>;
}
