import type { Prisma } from './generated/client.js';

declare const scope: unique symbol;
/** A transaction bound to one tenant. Obtainable only from `withTenant`. */
export type TenantTx = Prisma.TransactionClient & { readonly [scope]: 'tenant' };
/** A control-plane transaction. Business tables stay empty until `setTenant` is called. */
export type PlatformTx = Prisma.TransactionClient & { readonly [scope]: 'platform' };
