import { z } from 'zod';
import { isOpen, type EntitlementSnapshot, type Gate } from './entitlements.js';

const gates = z.registry<Gate>();

/**
 * Marks an object field as belonging to a module or flag. It must be the outermost
 * call on the field. When the gate is closed the field is absent from responses and
 * refused in requests. When open, the schema passed here applies: a required field is
 * required again. The static type stays optional, because a caller must handle absence.
 */
export function gated<T extends z.ZodType>(schema: T, gate: Gate): z.ZodOptional<T> {
  const field = schema.optional();
  gates.add(field, gate);
  return field;
}

/** Looks through wrappers, so `.partial()` or `.nullable()` cannot lose a gate. */
export function gateOf(schema: z.ZodType): Gate | undefined {
  let current: z.ZodType | undefined = schema;
  while (current) {
    const gate = gates.get(current);
    if (gate) return gate;
    current = (current as unknown as { def: { innerType?: z.ZodType } }).def.innerType;
  }
  return undefined;
}

type Direction = 'input' | 'output';
type Def = { type: string } & Record<string, unknown>;

const LEAVES = new Set(
  'string,number,int,boolean,bigint,symbol,null,undefined,void,never,any,unknown,date,enum,literal,file,template_literal,transform,custom,nan'.split(
    ',',
  ),
);

/** Only the parts of a snapshot that a schema can depend on take part in the cache key. */
function gateSignature(s: EntitlementSnapshot): string {
  const on = (o: Record<string, boolean>) =>
    Object.keys(o)
      .filter((k) => o[k])
      .sort()
      .join(',');
  return `${on(s.modules)}|${on(s.flags)}`;
}

function rebuild(schema: z.ZodType, s: EntitlementSnapshot, dir: Direction): z.ZodType {
  const def = (schema as unknown as { def: Def }).def;
  if (gates.has(schema)) return rebuild(def.innerType as z.ZodType, s, dir);
  const sub = (key: string) => rebuild(def[key] as z.ZodType, s, dir);
  const wrap = (key: string) => {
    const inner = sub(key);
    return inner === def[key] ? schema : schema.clone({ ...def, [key]: inner } as never);
  };
  switch (def.type) {
    case 'object': {
      const shape = def.shape as Record<string, z.ZodType>;
      const next: Record<string, z.ZodType> = {};
      let changed = false;
      for (const [key, field] of Object.entries(shape)) {
        if (!isOpen(gateOf(field), s)) {
          changed = true;
          continue;
        }
        next[key] = rebuild(field, s, dir);
        changed ||= next[key] !== field;
      }
      // An unknown key is refused on input and dropped on output, gated or not.
      const catchall = dir === 'input' ? z.never() : undefined;
      if (!changed && def.catchall === catchall) return schema;
      return schema.clone({ ...def, shape: next, catchall } as never);
    }
    case 'array':
      return wrap('element');
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'readonly':
    case 'nonoptional':
      return wrap('innerType');
    case 'catch':
      return wrap('innerType');
    case 'record':
    case 'map':
    case 'set':
      return wrap('valueType');
    case 'tuple': {
      const items = (def.items as z.ZodType[]).map((item) => rebuild(item, s, dir));
      const rest = def.rest ? sub('rest') : null;
      return schema.clone({ ...def, items, rest } as never);
    }
    case 'lazy':
      // Deferred, and cached by restrict(), so a recursive tree ends.
      return z.lazy(() => restrict((def.getter as () => z.ZodType)(), s, dir));
    case 'pipe': {
      const [a, b] = [sub('in'), sub('out')];
      return a === def.in && b === def.out
        ? schema
        : schema.clone({ ...def, in: a, out: b } as never);
    }
    case 'union': {
      const options = def.options as z.ZodType[];
      return schema.clone({ ...def, options: options.map((o) => rebuild(o, s, dir)) } as never);
    }
    case 'intersection':
      throw new Error('Intersections cannot be gated or made strict. Use object spread.');
    default:
      if (LEAVES.has(def.type)) return schema;
      // Returning it untouched could leave a gated field inside.
      throw new Error(`Schemas of type ${def.type} cannot be gated yet`);
  }
}

const cache = new WeakMap<z.ZodType, Map<string, z.ZodType>>();

/** The schema as this tenant may see it. Results are cached per schema and feature set. */
export function restrict<T extends z.ZodType>(
  schema: T,
  snapshot: EntitlementSnapshot,
  dir: Direction,
): T {
  const key = `${dir}|${gateSignature(snapshot)}`;
  const known = cache.get(schema) ?? new Map<string, z.ZodType>();
  cache.set(schema, known);
  let result = known.get(key);
  if (!result) {
    result = rebuild(schema, snapshot, dir);
    known.set(key, result);
  }
  return result as T;
}
