/** The figures shown to a supervisor. All strings, like every amount on the wire. */
export type Facts = Readonly<Record<string, string>>;

export function sameFacts(stored: unknown, presented: Facts): boolean {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return false;
  const entries = Object.entries(stored);
  return (
    entries.length === Object.keys(presented).length &&
    entries.every(([key, value]) => Object.hasOwn(presented, key) && presented[key] === value)
  );
}
