# import-d10

Import dossiers, foreign-currency invoices, charges, landed cost allocation.

| | |
|---|---|
| Layer | 5 |
| Gated by | `import_d10` |
| Owns | import dossiers, charges, allocations |
| First built in | Phase 5 |

## How it works

| Step | Stock | Debt and TVA |
|---|---|---|
| Invoices and estimates | None. The landed cost is computed at each write | None |
| Reception | In, at the landed cost known that day | The foreign supplier is owed, without TVA |
| Charge paper posted | None by itself | The agent is owed. Customs TVA is recorded at the date of the declaration |
| Cost carried | The difference corrects the PMP. The part of goods already sold becomes a cost of the month | None |
| Exchange settled | None | Closes the invoice with a gain or a loss |

- `domain/landed-cost.ts` holds all the sharing: by value, weight, volume or number of pieces, in whole centimes. The largest share takes the centimes lost to rounding.
- A line without the weight or volume a charge needs stops the reception. No share is guessed.
- An income tax advance taken by customs is an asset. It never enters the cost. Neither does a TVA that can be deducted.
- A TVA that cannot be deducted becomes a charge of its own, `TVA_NOT_RECOVERED`.
- A posted paper is frozen. It is undone by a full credit note, never edited.
- Prices are valued at the rate of the invoice. The rate of the declaration only serves customs.
- The module writes nothing when it is off: its files, its page and its charges answer 404. Stock keeps the cost it was given.
- Purchases, stock and debts go through the ports in `ports.ts`; `erp.ts` joins them.
- What an accountant must confirm: `docs/spec/fiscal-dz.md`, section 13.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
