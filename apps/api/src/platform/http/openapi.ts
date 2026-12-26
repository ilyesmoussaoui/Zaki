import { isOpen, restrict, type Endpoint, type EntitlementSnapshot } from '@zaki/contracts';
import { z } from 'zod';

const json = (schema: z.ZodType, io: 'input' | 'output') => {
  const result: Record<string, unknown> = z.toJSONSchema(schema, { io, unrepresentable: 'any' });
  delete result.$schema;
  return result;
};
const isNone = (schema: z.ZodType) => schema instanceof z.ZodUndefined;

/** API documentation for one tenant. A switched-off feature is not mentioned. */
export function openApiFor(endpoints: readonly Endpoint[], snapshot: EntitlementSnapshot) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of endpoints) {
    // Written for the customer's own programs. Vendor, device and portal routes are not for them.
    if (e.access.audience !== 'tenant' && e.access.audience !== 'public') continue;
    if (e.id.startsWith('portal.')) continue;
    if (e.access.audience === 'tenant' && !isOpen(e.access.gate, snapshot)) continue;
    const parameters = (['params', 'query'] as const).flatMap((part) => {
      if (isNone(e[part])) return [];
      const schema = json(restrict(e[part], snapshot, 'input'), 'input') as {
        properties?: Record<string, object>;
        required?: string[];
      };
      return Object.entries(schema.properties ?? {}).map(([name, property]) => ({
        name,
        in: part === 'params' ? 'path' : 'query',
        required: schema.required?.includes(name) ?? false,
        schema: property,
      }));
    });
    const body = isNone(e.body)
      ? {}
      : {
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: json(restrict(e.body, snapshot, 'input'), 'input') },
            },
          },
        };
    const content =
      e.status === 204
        ? {}
        : {
            content: {
              'application/json': {
                schema: json(restrict(e.response, snapshot, 'output'), 'output'),
              },
            },
          };
    const path = e.path.replace(/:(\w+)/g, '{$1}');
    (paths[path] ??= {})[e.method.toLowerCase()] = {
      operationId: e.id,
      parameters,
      ...body,
      responses: { [e.status]: { description: 'OK', ...content } },
    };
  }
  return { openapi: '3.1.0', info: { title: 'Zaki', version: '1' }, paths };
}
