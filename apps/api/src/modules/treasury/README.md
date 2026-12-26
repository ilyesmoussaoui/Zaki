# treasury

Cashboxes, bank accounts, payments, checks and drafts, expenses, supplier schedule, daily Z closing.

|                |                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Layer          | 4                                                                                                                                           |
| Gated by       | `enable_check_portfolio`, for the check portfolio only                                                                                      |
| Owns           | treasury accounts and transactions, payments, payment instruments and their events, expenses and categories, payment schedules, daily closings |
| First built in | Phase 3                                                                                                                                     |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## Where things are

- `use-cases/record-movement.ts` is the only writer of `treasury_transactions`.
- `use-cases/create-payment.ts` numbers a payment and writes its ledger entry, check, movement and stamp duty. `undo-payment.ts` writes the exact opposite.
- `use-cases/plan-payment.ts` computes the quote and the real payment with the same code.
- `domain/` has the rules without a database: check statuses, cash days, sharing between invoices.

Every change starts with `auditIsca.begin()`, which locks the company's chain. Balances, debts and the day being closed cannot move until commit, so there is no other lock here.

## Rules worth knowing

- **Cash days.** After today's closing, cash belongs to the next day. A van closes after each tour, so its cash keeps the real day and one day can have several closings, in the order of their numbers. The office emptying a van does not count as an open day. The payment keeps its real date, which decides the stamp duty. A cashbox left open since an earlier day takes no more cash after the company's `closing_grace_time`.
- **Stamp duty** is added to cash received, never to cash paid. Money a supplier gives back in cash is cash received.
- **Checks.** A received check settles the invoice at once and counts as exposure until the bank pays.

| Event                              | Money                                | Debt                                               |
| ---------------------------------- | ------------------------------------ | -------------------------------------------------- |
| Received                           | into the portfolio                   | settled, exposure up                               |
| Deposited                          | none                                 | none                                               |
| Cashed                             | portfolio to bank                    | exposure down                                      |
| Bounced                            | reversed out of the portfolio        | open again with its due dates, client flagged      |
| Cashed after a refusal             | into the bank                        | settled again, as far as the invoices are still open |
| Bounced again                      | none                                 | none, counted                                      |
| Endorsed                           | out of the portfolio                 | supplier settled, exposure down                    |
| Endorsed, then bounced             | both reversed                        | both open again                                    |
| Given back or cancelled, unbounced | reversed                             | open again                                         |

- **Cash above the legal limit** for a supplier invoice needs a reason, and the TVA already deducted is given back.
- **Closing.** Days close in order. Sales are taken by position in the chain, not by date, so a late entry is counted once. A difference is its own movement, written into the day being closed. Nobody can pay centimes in cash, so a gap that the centimes of the day's movements explain (`rounding`) needs no reason and no approval, alerts nobody, and shows as "Arrondi".
- `treasury_transactions.settles` is what the movement settled when it was recorded. It is hashed. Later matches live in the ledger only.

`cash_sessions` is not used: the closing is per cashbox and day, and a movement names who recorded it.
