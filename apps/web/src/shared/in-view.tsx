import type { ReactNode } from 'react';

const show = (element: HTMLElement | null) => {
  element?.scrollIntoView({ block: 'center' });
};

/** Why F9 was refused. On a long document the notice would appear above what the person sees. */
export const InView = ({ children }: { children: ReactNode }) => <div ref={show}>{children}</div>;
