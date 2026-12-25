# partners

Clients and suppliers as legal persons, and the money owed in both directions. Sales adds the client's commercial terms, purchasing the supplier's. `createPartners({ CUSTOMER, SUPPLIER })` takes the listener that follows the settlement of each side's documents.

| | |
|---|---|
| Layer | 1 |
| Gated by | none, always on |
| Owns | partners, contacts, verifications, tax exemptions, partner ledger, allocations, balances |
| First built in | Phase 2 |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
