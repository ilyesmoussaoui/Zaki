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

### Lots

- Every movement asks `use-cases/lots/strategy.ts` which lots to use. Without `batch_fefo` the strategy answers "no lots", so the ledger has no condition on the module.
- Goods leave first expired, first out, and may still be sold on their last day. Expired lots are refused with `block_expired_batches`, and used last without it. Blocked and recalled lots are never sold.
- Goods that left while the module was off are taken off the lots that expire first, when stock is read. A count by lot settles it in the ledger.
- `lots/expiry-alerts.ts` runs every hour and announces a lot once for each of 90, 60 and 30 days, and once when it has expired.

### Returnable packaging

- `use-cases/deposits` is a module of its own, `createPackagingDeposits`, because it credits accounts. Sales and purchasing call `prepare` when they save and validate, and `move` when they validate.
- A deposit is part of what is owed, never of the HT or the base of the TVA. What a client keeps for good must be invoiced by hand: whether that sale carries TVA is for an accountant to confirm.
- A receipt or a BL moves the crates. Its invoice moves only what the delivery did not.
- Vans do not count crates yet.

`src/testing/world.ts` starts HTTP, the kernel and the real modules on a real database. The catalogue and purchasing use it too.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
