import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const payroll: AreaScreens = {
  '/payroll/payslips': lazy(async () => ({ default: (await import('./runs.js')).Payslips })),
  '/payroll/employees': lazy(async () => ({ default: (await import('./employees.js')).Employees })),
  '/payroll/attendance': lazy(async () => ({
    default: (await import('./attendance.js')).Attendance,
  })),
  '/payroll/leave': lazy(async () => ({ default: (await import('./leave.js')).Leave })),
  '/payroll/rubriques': lazy(async () => ({ default: (await import('./rubriques.js')).Rubriques })),
  '/payroll/declarations': lazy(async () => ({
    default: (await import('./declarations.js')).Declarations,
  })),
  '/payroll/rules': lazy(async () => ({ default: (await import('./rules.js')).PayrollRules })),
};
