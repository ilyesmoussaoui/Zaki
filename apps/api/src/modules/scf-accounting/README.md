# scf-accounting

Double-entry posting from events, Grand Livre, Balance, lettrage, period locks, Bilan and TCR, accountant portal.

|                |                                                                                |
| -------------- | ------------------------------------------------------------------------------ |
| Layer          | 6                                                                              |
| Gated by       | `scf_accounting`; the portal also by `enable_accountant_portal`                |
| Owns           | accounts, journals, posting rules, operations to post, entries, years, periods |
| First built in | Phase 5                                                                        |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md). Accounts, choices and what an accountant must confirm: [accounting-scf.md](../../../../../docs/spec/accounting-scf.md).

## Where things are

- `domain/facts.ts` says what each event means in accounts, `domain/rules.ts` which accounts it uses, `domain/posting.ts` builds the lines.
- `domain/statements.ts` gives every account its line on the bilan and the TCR.
- `use-cases/facts.ts` receives events, posts them and keeps the queue.
- `report-queries.ts` has every sum. Reports always read the entry lines; there is no table of balances to keep in step.
- `ports.ts` names what this module asks from the others.

## Adding an event

1. Add it to `EVENT_SOURCES` and write its reader in `domain/facts.ts`. Check that its amounts add up with `mustAddUp`: a gap is an error in the document, and no account may hide it.
2. Add its rules, with a French and an Arabic name in `apps/web/src/accounting/messages.ts`.
3. Test that a normal case, its reversal and an unbalanced payload do what you expect.

## Rules worth knowing

- An event is stored first and posted afterwards, so a missing account or a closed month never blocks a sale.
- Entry numbers restart each month in each journal and have no gaps: the counter row is locked while posting.
- Posted entries cannot change in the database either. A correction is a reversing entry.
- Locking a month is final and enters the chain with a hash of all its entries. Closing can be undone, locking cannot.
- A sub-ledger nobody connected shows as "not compared" in the controls, never as correct.
