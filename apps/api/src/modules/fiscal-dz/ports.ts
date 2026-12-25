import type { TenantContext } from '../../platform/kernel/index.js';

/**
 * What the legal calls need to know about their caller. A request context fits, and so does
 * a job or a sync receiver, which has no user.
 */
export type DossierScope = Pick<TenantContext, 'tenantId' | 'dossierId' | 'now'>;
