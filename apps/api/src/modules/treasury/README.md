# treasury

Cashboxes, bank accounts, payments and allocations, checks and drafts, expenses, daily Z closing.

|                |                                                                         |
| -------------- | ----------------------------------------------------------------------- |
| Layer          | 4                                                                       |
| Gated by       | `enable_check_portfolio`                                                |
| Owns           | cashboxes, bank accounts, treasury transactions, checks, daily closings |
| First built in | Phase 3                                                                 |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
