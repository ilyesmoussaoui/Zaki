# purchasing

Suppliers, purchase orders, goods receipts, supplier invoices and payables. Added to the list in the brief, see contracts.md section 10.

| | |
|---|---|
| Layer | 3 |
| Gated by | none, always on |
| Owns | supplier terms, purchase documents |
| First built in | Phase 2 |

## How it works

| Document | Stock | Debt and TVA |
|---|---|---|
| Order | None | None |
| Receipt | In, at the price of the line | None until the invoice |
| Supplier invoice | In for goods no receipt covers. For the others, only the price difference | Owed, and TVA recorded at the supplier's date |
| Credit note | Out when goods go back. Otherwise it lowers their cost | Reduces the invoice first |

- `use-cases/validate.ts` does all of it in one transaction, under the company's chain lock.
- The supplier's own TVA is accepted within one dinar of ours, per rate.
- Transport and services on an invoice are charges. They do not enter the PMP.
- A line names one lot. Two lots are two lines. An avoir sends back the lot its invoice named.
- `netPayable` is the TTC plus the deposits on the supplier's packaging, and it is what is owed.
- Purchases are in dinars. Imports in another currency belong to `import-d10`.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
