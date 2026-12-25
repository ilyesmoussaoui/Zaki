# sales-commissions

What reps and drivers earn, by tier, on money that was really collected.

|                |                                                                              |
| -------------- | ---------------------------------------------------------------------------- |
| Layer          | 5                                                                            |
| Gated by       | the `sales_commissions` module, on every route                               |
| Owns           | commission plans, tiers, assignments, statements and accruals                |
| First built in | Phase 4                                                                      |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

The list of reps and drivers itself belongs to `sales-wholesale`: invoices and van tours name them, with or without commissions.

## Nothing happens when a client pays

A month is read from the ledger when somebody opens it, and written only when it is validated. So switching the module off stops everything, and switching it on again misses nothing. There is no event, no hash chain and no scheduled job.

`use-cases/collect.ts` finds what no validated month holds yet. `use-cases/months.ts` turns it into months. `domain/` has the rules without a database.

## Rules

- **Who earns.** The rep named on the invoice, whoever takes the money. On a van it is the driver.
- **When.** Cash and transfers count on their day. A client's check counts on the day the bank pays it, or the day it is given to a supplier. Money matched with an invoice later counts on the day it is matched.
- **On what.** The money, the same without TVA, or the margin in it. Stamp duty and the deposit on crates never count. A product with an unknown cost waits, and is shown as waiting.
- **Tiers.** Each slice has its own rate (`PROGRESSIVE`), or the rate reached applies to the whole month (`WHOLE`). A plan can have a scale per product family. The nearest family above the product wins.
- **Avoirs.** An avoir on its own invoice moves no money, so it changes nothing. When the client gets that money back, or uses it on another invoice, it leaves the first sale. All documents together always hold what the company really collected.
- **Undone later.** A payment undone before its month was validated never counts. After that, the month is worked out again without it, with the terms it had, and the difference goes into the current month. A check that had opened a higher tier takes that tier with it.
- **Below zero.** What is left to take back goes to the next month, until it is covered.
- **Validation.** Only when the month is over, in order, and only for the total that was on the screen. A correction by hand needs a reason. A validated month never changes: the database refuses it.
- **Paying.** An employee is paid on the payslip when payroll is on: payroll asks `source.due` and answers with `source.markPaid`. Anyone else is paid as an expense of treasury. When that payment is undone, the commission is owed again.
- **A rep's own view** of a plan on the margin shows the result without the base, because the base tells what the goods cost.
