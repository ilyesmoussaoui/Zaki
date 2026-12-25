import type { KeyboardEvent } from 'react';

/**
 * With the cursor on "Espèces" or "Chèque", a digit goes to the amount below. F10 then the sum
 * is what a cashier types, and the digits would otherwise be lost.
 */
export function typeAmount(event: KeyboardEvent<HTMLElement>) {
  const { target, currentTarget, key } = event;
  if (!(target instanceof HTMLInputElement) || target.type !== 'radio') return;
  if (!/^\d$/.test(key) || event.ctrlKey || event.altKey || event.metaKey) return;
  const fields = [...currentTarget.querySelectorAll('input')];
  // The browser writes the digit where the cursor is once this handler has run.
  fields
    .slice(fields.indexOf(target))
    .find(({ type }) => type === 'text')
    ?.focus();
}
