import type { ApiModule } from '../../platform/kernel/index.js';
import type { Deps } from './ports.js';
import { payrollRoutes } from './routes.js';

export type { CommissionDue, CommissionSource, Deps as PayrollDeps } from './ports.js';
export { payrollPreflight } from './preflight.js';
export { payrollRunSerializer } from './serializer.js';

export const createPayrollHr = (deps: Deps): ApiModule => ({
  name: 'payroll-hr',
  routes: payrollRoutes(deps),
});
