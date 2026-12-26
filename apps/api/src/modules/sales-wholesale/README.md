# sales-wholesale

Clients, receivables, credit control and the chain Devis, BC, BL, Facture, Avoir.

| | |
|---|---|
| Layer | 3 |
| Gated by | core. Lots, warehouses, promotions, checks and custom fields follow their own switches |
| Owns | client terms, sales documents |
| First built in | Phase 2 |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## How a document lives

- A draft (`use-cases/drafting.ts`) can change freely. The server prices it; the client sends quantities.
- `use-cases/validate.ts` gives the order of a validation: quota, chain lock, totals again, rules (`rules.ts`, nothing written), then posting (`posting.ts`): parties, legal fields, number, stock, costs, taxes, debt, hash, earlier documents, event, payment. It all happens in one transaction, so a refusal uses no number.
- After validation PostgreSQL refuses any change to what was hashed. A mistake is corrected by an avoir.

## Choices that are easy to miss

- An avoir and a monthly invoice cannot be edited, and take the day they are validated.
- `PRICE_CORRECTION` and `DISCOUNT` credit an amount and give no quantity back. `CANCELLATION` without goods back leaves the BL to be invoiced again.
- TVA on goods falls due on the delivery day, so a monthly invoice has one tax entry per rate and day. TVA on services falls due when the client pays (`settlement.ts`).
- Exposure is unpaid invoices, plus BLs not invoiced, plus checks not cashed. Invoicing a BL adds no risk and is never refused for credit.
- An approval holds for the exact figures of the refusal. If the client's debt moved meanwhile, the sale is refused again.
- Money received with a BL names that BL in the ledger and waits for its invoice (`prepayments.ts`). Any invoice made from the BL, monthly ones included, uses it when it is validated, up to what it owes. Nobody can collect it again: the server answers `sales.already_paid`. The stamp duty stays on the receipt of the day of the cash.
- Deposits on crates (`packaging.ts`) are owed and paid with the goods, but stay out of the HT, the TVA and the TTC. `owedOf` is the figure for debt, credit and payment. Cancelling an invoice whose BLs will be invoiced again credits the money and leaves the crates with the client.
- A van sale has already happened: `import-van.ts` saves it as hashed and reports what the office would have refused. Its margin is null until its goods are costed.

## Tests

`apps/api/src/testing/sales-world.ts` runs the real stock, catalogue, cash, tax and chain modules on PostgreSQL. `tests/chain.test.ts` validates 50 invoices at once and checks that no number is missing.
