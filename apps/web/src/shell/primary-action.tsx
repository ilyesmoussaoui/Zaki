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
  return <div ref={attach} />;
}

/** The one filled button of a screen: always in the same corner, with its key. */
export function PrimaryAction({
  combo = 'F9',
  busy = false,
  onRun,
  children,
}: {
  combo?: string;
  busy?: boolean;
  onRun: () => void;
  children: string;
}) {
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
    <Button variant="primary" combo={combo} busy={busy} onClick={onRun} className="h-10 px-5">
      {children}
    </Button>,
    element,
  );
}
