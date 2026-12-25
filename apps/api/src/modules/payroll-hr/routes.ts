import { api } from '@zaki/contracts';
import { inDossier, route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { Deps } from './ports.js';
import {
  correctDay,
  importAttendance,
  previewAttendance,
  readMonth,
} from './use-cases/attendance.js';
import {
  downloadDeclaration,
  exportAts,
  exportDas,
  exportMonth,
  readAts,
  readDas,
  readYear,
} from './use-cases/declarations.js';
import {
  addContract,
  assignRubrique,
  cancelAdvance,
  createEmployee,
  endRubrique,
  grantAdvance,
  leaveCompany,
  listEmployees,
  readEmployee,
  updateEmployee,
} from './use-cases/employees.js';
import { decideLeave, listLeaves, requestLeave } from './use-cases/leaves.js';
import { readPayslip } from './use-cases/payslips.js';
import {
  createRubrique,
  installDefaults,
  listRubriques,
  tryFormula,
  updateRubrique,
} from './use-cases/rubriques.js';
import {
  discardRun,
  getRun,
  listRuns,
  prepareRun,
  readTransfers,
  recalculateRun,
  transferFile,
  validateRun,
} from './use-cases/runs.js';
import { readSettings, updateSettings } from './use-cases/settings.js';

export const payrollRoutes = (deps: Deps): Route[] => [
  route(api.employees.list, ({ query }, ctx) => listEmployees(deps, ctx, query)),
  route(api.employees.get, ({ params }, ctx) =>
    deps.db.withTenant(ctx, (tx) => readEmployee(deps, tx, ctx, params.id)),
  ),
  routeOnce(api.employees.create, ({ body }, ctx, tx) => createEmployee(deps, tx, ctx, body)),
  route(api.employees.update, ({ params, body }, ctx) =>
    updateEmployee(deps, ctx, params.id, body),
  ),
  route(api.employees.leave, ({ params, body }, ctx) => leaveCompany(deps, ctx, params.id, body)),
  routeOnce(api.employees.addContract, ({ params, body }, ctx, tx) =>
    addContract(deps, tx, ctx, params.id, body),
  ),
  routeOnce(api.employees.assignRubrique, ({ params, body }, ctx, tx) =>
    assignRubrique(deps, tx, ctx, params.id, body),
  ),
  route(api.employees.endRubrique, ({ params, body }, ctx) =>
    endRubrique(deps, ctx, params.id, params.rubriqueId, body.validTo),
  ),
  routeOnce(api.employees.grantAdvance, ({ params, body }, ctx, tx) =>
    grantAdvance(deps, tx, ctx, params.id, body),
  ),
  route(api.employees.cancelAdvance, ({ params }, ctx) =>
    cancelAdvance(deps, ctx, params.id, params.advanceId),
  ),

  route(api.leaves.list, ({ query }, ctx) => listLeaves(deps, ctx, query)),
  routeOnce(api.leaves.request, ({ body }, ctx, tx) => requestLeave(tx, ctx, body)),
  route(api.leaves.decide, ({ params, body }, ctx) => decideLeave(deps, ctx, params.id, body)),

  route(api.rubriques.list, (_, ctx) => listRubriques(deps, ctx)),
  routeOnce(api.rubriques.create, ({ body }, ctx, tx) => createRubrique(tx, ctx, body)),
  route(api.rubriques.update, ({ params, body }, ctx) =>
    updateRubrique(deps, ctx, params.id, body),
  ),
  routeOnce(api.rubriques.installDefaults, (_, ctx, tx) => installDefaults(tx, ctx)),
  route(api.rubriques.tryFormula, async ({ body }) => tryFormula(body.formula)),

  route(api.payrollSetup.get, (_, ctx) =>
    deps.db.withTenant(ctx, (tx) => readSettings(tx, inDossier(ctx))),
  ),
  route(api.payrollSetup.update, ({ body }, ctx) => updateSettings(deps, ctx, body)),

  route(api.attendance.month, ({ query }, ctx) => readMonth(deps, ctx, query.month)),
  route(api.attendance.correct, ({ params, body }, ctx) =>
    correctDay(deps, ctx, params.employeeId, params.date, body),
  ),
  route(api.attendance.preview, ({ body }, ctx) => previewAttendance(deps, ctx, body)),
  route(api.attendance.import, ({ body }, ctx) => importAttendance(deps, ctx, body)),

  route(api.payrollRuns.list, ({ query }, ctx) => listRuns(deps, ctx, query.year)),
  route(api.payrollRuns.get, ({ params }, ctx) => getRun(deps, ctx, params.id)),
  routeOnce(api.payrollRuns.prepare, ({ body }, ctx, tx) => prepareRun(deps, tx, ctx, body.month)),
  route(api.payrollRuns.recalculate, ({ params, body }, ctx) =>
    recalculateRun(deps, ctx, params.id, body.version),
  ),
  route(api.payrollRuns.discard, ({ params, body }, ctx) =>
    discardRun(deps, ctx, params.id, body.version),
  ),
  routeOnce(api.payrollRuns.validate, ({ params, body }, ctx, tx) =>
    validateRun(deps, tx, ctx, params.id, body),
  ),
  route(api.payrollRuns.transfers, ({ params }, ctx) => readTransfers(deps, ctx, params.id)),
  route(api.payrollRuns.transferFile, ({ params }, ctx) => transferFile(deps, ctx, params.id)),
  route(api.payslips.get, ({ params }, ctx) => readPayslip(deps, ctx, params.id)),

  route(api.payrollDeclarations.year, ({ query }, ctx) => readYear(deps, ctx, query.year)),
  route(api.payrollDeclarations.exportMonth, ({ body }, ctx) => exportMonth(deps, ctx, body)),
  route(api.payrollDeclarations.das, ({ query }, ctx) => readDas(deps, ctx, query)),
  route(api.payrollDeclarations.exportDas, ({ body }, ctx) => exportDas(deps, ctx, body)),
  route(api.payrollDeclarations.ats, ({ query }, ctx) => readAts(deps, ctx, query)),
  route(api.payrollDeclarations.exportAts, ({ body }, ctx) => exportAts(deps, ctx, body)),
  route(api.payrollDeclarations.download, ({ params }, ctx) =>
    downloadDeclaration(deps, ctx, params.id),
  ),
];
