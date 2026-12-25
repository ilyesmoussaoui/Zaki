# inventory

Append-only stock ledger, PMP, warehouses, transfers, reservations, lots and FEFO, returnable packaging.

|                |                                                                        |
| -------------- | ---------------------------------------------------------------------- |
| Layer          | 2                                                                      |
| Gated by       | `multi_warehouse`, `batch_fefo`, `packaging_deposits`                  |
| Owns           | warehouses, stock movements, balances, lots, transfers, deposit ledger |
| First built in | Phase 2                                                                |

## How it works

- `use-cases/ledger.ts` is the only way stock changes. One call values the moves, updates levels and costs, and writes the operation, its hash and its event.
- The PMP is one figure per product and company, over all its warehouses. Issues leave at the PMP, client returns come back at the cost they left with, and a cost known late is split between what is still in stock and what was sold.
- A transfer passes through a hidden `TRANSIT` warehouse, so goods on the road belong to no depot and the PMP does not move.
- A count records differences, each measured when its line was typed. Sales made during the count are not undone.
- Without rows in `user_warehouse_access` a user works in every warehouse. Owners are never limited.
- A van writes its own operations without costs. `VanStock.importOperation` stores them unchanged and values them with a `COST_ASSIGNMENT` on the home chain.

`src/testing/trade/world.ts` starts HTTP, the kernel and the real modules on a real database. The catalogue and purchasing use it too.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
