/** `F2`, `Escape`, `Ctrl+K`, `Alt+1`. Modifiers in the order Ctrl, Alt, Shift. */
export type Combo = string;

const LATIN_LETTER = /^[a-z]$/i;

/**
 * The combination a key press stands for, whatever keyboard layout is active.
 *
 * - Letters use the printed letter, so Ctrl+K is where an AZERTY keyboard shows K. When the
 *   layout is Arabic the key reads `ن`, so the physical key decides instead.
 * - Digits use the physical key: on AZERTY the top row types `&é"` without Shift.
 */
export function comboOf(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): Combo {
  const withModifier = event.ctrlKey || event.metaKey || event.altKey;
  let key = event.key;
  if (withModifier) {
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
    if (digit !== undefined) key = digit;
    else if (LATIN_LETTER.test(key)) key = key.toUpperCase();
    else key = /^Key([A-Z])$/.exec(event.code)?.[1] ?? key;
  }
  return [
    (event.ctrlKey || event.metaKey) && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
}

/** Keys that also edit text. They fire as shortcuts only outside a text field. */
export const isEditingKey = (combo: Combo): boolean =>
  /^(Shift\+)?(Delete|Backspace|Enter|Home|End|Arrow\w+|.)$/.test(combo);

export function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLSelectElement) return true;
  return (
    target instanceof HTMLInputElement &&
    !['checkbox', 'radio', 'button', 'submit'].includes(target.type)
  );
}
