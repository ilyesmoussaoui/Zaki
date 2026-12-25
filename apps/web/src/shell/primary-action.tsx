import { Button, useShortcuts } from '@zaki/ui';
import { createContext, use, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const SlotContext = createContext<{
  element: HTMLElement | null;
  attach: (element: HTMLElement | null) => void;
} | null>(null);

export function PrimaryActionProvider({ children }: { children: ReactNode }) {
  const [element, attach] = useState<HTMLElement | null>(null);
  return <SlotContext value={{ element, attach }}>{children}</SlotContext>;
}
const useSlot = () => {
  const slot = use(SlotContext);
  if (!slot) throw new Error('PrimaryAction needs a PrimaryActionProvider');
  return slot;
};

/** The place at the end of the key bar. The shell draws it once. */
export function PrimaryActionSlot() {
  const { attach } = useSlot();
  return <div ref={attach} className="flex gap-2" />;
}

interface ActionProps {
  combo?: string;
  busy?: boolean;
  onRun: () => void;
  children: string;
}

/** The one filled button of a screen: always in the same corner, with its key. */
export const PrimaryAction = (props: ActionProps) => <Action {...props} />;

/** An outlined button beside the main one, for what every such page offers: printing. */
export const SideAction = (props: ActionProps & { combo: string }) => <Action {...props} aside />;

function Action({
  combo = 'F9',
  busy = false,
  aside = false,
  onRun,
  children,
}: ActionProps & { aside?: boolean }) {
  const { element } = useSlot();
  useShortcuts([
    {
      combo,
      label: children,
      quiet: true,
      run: () => {
        if (!busy) onRun();
      },
    },
  ]);
  if (!element) return null;
  return createPortal(
    <Button
      variant={aside ? 'outline' : 'primary'}
      combo={combo}
      busy={busy}
      onClick={onRun}
      className={aside ? 'h-10 -order-1' : 'h-10 px-5'}
    >
      {children}
    </Button>,
    element,
  );
}
