import type { platform } from '@zaki/contracts';
import { AuditList } from '../audit.js';

export const TenantAudit = ({ tenant }: { tenant: platform.Tenant }) => (
  <div className="px-7 pt-6 pb-10">
    <AuditList tenantId={tenant.id} />
  </div>
);
