import type { ApiModule } from '../../platform/kernel/index.js';
import type { ImportDeps } from './ports.js';
import { routes } from './routes.js';

export type * from './ports.js';
export { importPreflight } from './preflight.js';

export const createImportD10 = (deps: ImportDeps): ApiModule => ({
  name: 'import-d10',
  routes: routes(deps),
});
