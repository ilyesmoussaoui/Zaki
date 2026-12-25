/** What PostgreSQL itself answered, found under whatever wraps it. Null for any other error. */
export function sqlErrorOf(error: unknown): { code: string; message: string } | null {
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];
  while (queue.length > 0) {
    const next = queue.shift();
    if (typeof next !== 'object' || next === null || seen.has(next)) continue;
    seen.add(next);
    const { originalCode, originalMessage, cause, meta, driverAdapterError } = next as Record<
      string,
      unknown
    >;
    if (typeof originalCode === 'string') {
      return {
        code: originalCode,
        message: typeof originalMessage === 'string' ? originalMessage : '',
      };
    }
    queue.push(cause, meta, driverAdapterError);
  }
  return null;
}
