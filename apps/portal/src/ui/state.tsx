import { Chip, cx, type Tone } from '@zaki/ui';
import type { OrderState } from '../api.js';
import { useT } from '../messages.js';

const TONES: Record<OrderState, Tone> = {
  SENT: 'sel',
  CONFIRMED: 'ok',
  PARTLY_DELIVERED: 'ok',
  DELIVERED: 'mute',
  CLOSED: 'mute',
  REFUSED: 'bad',
  CANCELLED: 'mute',
};
export function StateChip({ state }: { state: OrderState }) {
  const t = useT();
  return <Chip tone={TONES[state]}>{t(`state.${state}`)}</Chip>;
}

const STEPS = [
  { name: 'SENT', paper: 'bg-bc' },
  { name: 'CONFIRMED', paper: 'bg-bc' },
  { name: 'DELIVERED', paper: 'bg-bl' },
] as const;
const REACHED: Record<OrderState, number> = {
  SENT: 1,
  CONFIRMED: 2,
  PARTLY_DELIVERED: 2,
  DELIVERED: 3,
  CLOSED: 2,
  REFUSED: 0,
  CANCELLED: 0,
};

/** Where an order stands: each step takes the colour of its paper once it is done. */
export function Progress({ state }: { state: OrderState }) {
  const t = useT();
  const reached = REACHED[state];
  if (reached === 0) return null;
  return (
    <ol aria-label={t('step.label')} className="flex">
      {STEPS.map((step, index) => {
        const isDone = index < reached;
        return (
          <li
            key={step.name}
            aria-current={index === reached - 1 ? 'step' : undefined}
            className={cx(
              'flex-1 border border-ink px-3 py-1.5 text-center text-label not-first:border-s-0',
              isDone ? `${step.paper} font-semibold` : 'bg-sheet text-ink3',
            )}
          >
            {t(`step.${step.name}`)}
          </li>
        );
      })}
    </ol>
  );
}
