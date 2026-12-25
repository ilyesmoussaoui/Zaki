# inventory

Append-only stock ledger, PMP, warehouses, transfers, reservations, lots and FEFO, returnable packaging.

|                |                                                                        |
| -------------- | ---------------------------------------------------------------------- |
| Layer          | 2                                                                      |
| Gated by       | `multi_warehouse`, `batch_fefo`, `packaging_deposits`                  |
| Owns           | warehouses, stock movements, balances, lots, transfers, deposit ledger |
| First built in | Phase 2                                                                |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
