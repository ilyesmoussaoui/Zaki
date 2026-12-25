import { Prisma } from './generated/client.js';

/** Column that holds the tenant, per model. Models that are missing here are global. */
const tenantColumn = new Map<string, 'tenantId' | 'id'>();
for (const model of Object.keys(Prisma.ModelName)) {
  const fields = (Prisma as unknown as Record<string, Record<string, string>>)[
    `${model}ScalarFieldEnum`
  ];
  if (fields && 'tenantId' in fields) tenantColumn.set(model, 'tenantId');
}
tenantColumn.set('Tenant', 'id');

export class TenantMismatchError extends Error {
  constructor(model: string) {
    super(`${model}: the query names another tenant than its transaction`);
    this.name = 'TenantMismatchError';
  }
}

type Row = Record<string, unknown>;

/**
 * First of the three barriers between tenants (SPEC.md, section 4). It adds the tenant to
 * every filter and every new row, and throws when a caller names a different tenant.
 */
export function tenantExtension(tenantId: string) {
  const stamp = (model: string, column: string, row: Row): Row => {
    if (row[column] !== undefined && row[column] !== tenantId) throw new TenantMismatchError(model);
    // A checked create names its tenant through the relation; PostgreSQL then verifies it.
    if (column === 'tenantId' && row.tenant !== undefined) return row;
    return { ...row, [column]: tenantId };
  };
  return Prisma.defineExtension({
    name: 'tenant',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          const column = tenantColumn.get(model);
          if (!column) return query(args);
          const next: Row = { ...(args as Row) };
          const isCreate = operation === 'create' || operation.startsWith('createMany');
          if (isCreate) {
            const data = next.data;
            next.data = Array.isArray(data)
              ? data.map((row: Row) => stamp(model, column, row))
              : stamp(model, column, (data ?? {}) as Row);
          } else {
            next.where = stamp(model, column, (next.where ?? {}) as Row);
            if (operation === 'upsert') {
              next.create = stamp(model, column, next.create as Row);
            }
            for (const key of ['data', 'update']) {
              const row = next[key] as Row | undefined;
              if (row && !Array.isArray(row) && row[column] !== undefined) {
                stamp(model, column, row);
              }
            }
          }
          return query(next as typeof args);
        },
      },
    },
  });
}
