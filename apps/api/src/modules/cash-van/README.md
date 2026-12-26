# cash-van

Vans, routes, tours, loading and return slips, visits, truck stock and cash reconciliation.

|                |                                                                                       |
| -------------- | ------------------------------------------------------------------------------------- |
| Layer          | 5                                                                                     |
| Gated by       | `cash_van_dsd`                                                                        |
| Owns           | vehicles, device invitations, routes, tours, visits, reconciliations, sync anomalies  |
| First built in | Phase 4                                                                               |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## A tour

| Step      | Office                                                                                | Phone                                            |
| --------- | ------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `PLANNED` | van, driver, route, date                                                              |                                                  |
| `LOADED`  | *bon de chargement* shipped, float moved, number series opened                        | fetches its preparation                          |
| `OPEN`    | receives what the driver confirmed, sends the rest back to the depot                  | alone owner of the van's stock, cash and numbers |
| `RETURNED`| has the driver's count                                                                | closed: counted, signed, sent                    |
| `RECONCILED` | goods and cash back in the depot, the van holds nothing                            | waits for the next tour                          |

## Where things are

- `use-cases/readiness.ts` tells the office, before a van leaves, what its phone would refuse to sell. The rule is `documentTypeFor` in `apps/mobile-van`: change both together.
- `use-cases/prepare.ts` builds what a phone needs to work alone. Costs and margins are never in it.
- `use-cases/receive-envelopes.ts` checks what comes back, one transaction per envelope.
- `use-cases/apply-fact.ts` turns one action into rows of the modules that own them.
- `use-cases/reconcile.ts` is the return slip and the end-of-day check, also for a lost phone.
- The phone is `apps/mobile-van`. Both sides are tested together in `apps/acceptance`.

## Rules worth knowing

- **Nothing is refused for a business rule.** The goods have left the truck. A credit limit passed or a stock below zero becomes a row of `sync_anomalies` for the office.
- **A record that is not what was hashed stops the phone's stream**, from that envelope on. `retryDevice` tries again, `withdrawDevice` ends the phone for good.
- **Locks are always taken in this order:** vehicle, phone, company chain, phone chain, tour.
- **Two chains.** The records stay on the phone's chain as it hashed them. Their cost is worked out on the company's chain.
- **A phone lost before departure** hands its loaded tour to the van's next phone when that one is invited. Once the tour is `OPEN` it is counted at the depot instead.
- **The cash counted at the depot is a fact.** What it changes is written in the van's cashbox as a `CASH_DIFFERENCE`, then the whole count goes to the office. The van always ends at zero.
- **Cash for a BL** waits as an advance until the BL is invoiced, as at the counter.
- **Goods taken back** raise `CREDIT_NOTE_DUE`: the phone cannot write an avoir.
- **A van off the network** has three days after its tour date before it must sync.
- The module may be switched off with a van on the road. What the phone recorded is still accepted.
