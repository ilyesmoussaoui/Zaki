# payroll-hr

Employees, rubriques, attendance import, payroll runs, payslips, and the CNAS, CACOBATPH and IRG
declarations.

|                |                                                              |
| -------------- | ------------------------------------------------------------ |
| Layer          | 5                                                            |
| Gated by       | `payroll_hr`                                                 |
| Owns           | employees, contracts, leave, attendance, rubriques, payslips |
| First built in | Phase 5                                                      |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## For the composition root

```ts
createPayrollHr({ db, files, audit: audit.calls, fiscal: fiscalDz });
```

- `payrollRunSerializer` goes to the chain verifier, `payrollPreflight` to the entitlements.
- A validated run writes one `IRG_WITHHELD` tax entry, dated the last day of its month, and
  publishes `payroll.run.validated.v1`. Nobody else needs to read these tables.

- `commissions` is optional: a `CommissionSource` (see `ports.ts`) says which closed commission
  statements are due and marks them paid when a run is validated.

## How pay is computed

1. `domain/time.ts` counts the month. A working day without a record was worked, so attendance is
   optional. Only a recorded absence, or a leave that the employer does not pay, takes pay away.
2. `domain/slip.ts` computes each rubrique in order of position. Rubriques belong to the company.
   Formulas are parsed and computed by `domain/formula.ts`, and never run as code.
3. `computeSlip` in the fiscal engine adds contributions and tax. Every rate comes from the legal
   ruleset in force on the last day of the month. No rate is written in this module.
4. Advances are taken last, and never more than what is left to pay.

## Rules worth knowing

- A month has one ordinary run. Later runs of the month correct it: they hold signed differences
  between the month computed again and what was validated, under the original ruleset.
- Validating computes everything once more. If a payslip is no longer what is on screen, the
  answer is `payroll.total_changed` and nothing is saved.
- An attendance file marks as absent only the people it names. Somebody with a badge who is not in
  the file stays paid, and the preview says so. Days corrected by hand survive a new import.
- One passage in a day pays the day in full and shows a warning on the payslip.
- Overtime is counted by day when a file is read. After a change of the holidays or of the hours,
  import the file again.
- Salaries, bank accounts and advances need `payroll.salary.read`. The journal names the changed
  fields and never their values.

- Commissions are paid by the ordinary run of a month, through the variable `COMMISSIONS`. If no
  rubrique of a payslip pays them, or if the rep has no payslip, they stay due and the run warns.

## To confirm with an accountant

Rates and parameters are drafts of the legal ruleset. Their level of confidence is in
`legal_parameters`. The open points are in `docs/spec/fiscal-dz.md`, section 10.
