import { Button, cx, Dialog } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useT } from '../messages.js';

export interface Choice {
  readonly key: string;
  readonly label: ReactNode;
  readonly note?: ReactNode;
}

/** One question, a few answers. Arrows move, Enter takes. */
export function ChoiceDialog({
  title,
  choices,
  current,
  onChoose,
  onClose,
}: {
  title: ReactNode;
  choices: readonly Choice[];
  current?: string | undefined;
  onChoose: (key: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const first = choices.some(({ key }) => key === current) ? current : choices[0]?.key;
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('action.cancel')}</Button>}
    >
      <div
        className="border-t border-rule2"
        onKeyDown={(event) => {
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (step === 0) return;
          event.preventDefault();
          const buttons = [...event.currentTarget.querySelectorAll('button')];
          const at = buttons.findIndex((button) => button === document.activeElement);
          buttons[(at + step + buttons.length) % buttons.length]?.focus();
        }}
      >
        {choices.map((choice) => (
          <button
            key={choice.key}
            type="button"
            autoFocus={choice.key === first}
            className={cx(
              'flex min-h-11 w-full items-center justify-between gap-4 border-b border-rule2 px-2 text-start hover:bg-well focus-visible:bg-carbon-wash -outline-offset-2!',
              choice.key === current && 'font-semibold',
            )}
            onClick={() => {
              onChoose(choice.key);
            }}
          >
            <span>{choice.label}</span>
            {choice.note != null && <span className="text-ink2">{choice.note}</span>}
          </button>
        ))}
      </div>
    </Dialog>
  );
}
