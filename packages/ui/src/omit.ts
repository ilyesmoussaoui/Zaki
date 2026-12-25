/** A copy without some of its keys. */
export function omit<Source extends object, Key extends keyof Source>(
  source: Source,
  ...keys: Key[]
): Omit<Source, Key> {
  const copy = { ...source };
  for (const key of keys) Reflect.deleteProperty(copy, key);
  return copy;
}
