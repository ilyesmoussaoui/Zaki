# order-portal

The clients of a wholesaler order online, at their own prices, and follow their orders and their account.

| | |
|---|---|
| Layer | 5 |
| Gated by | `b2b_order_portal` |
| Owns | people, sessions and invitations of clients, orders as sent, portal settings |
| Screens | `apps/portal` for clients, `apps/web/src/portal` for the office |

## Who gets in

- The office invites a person of a client. The link works once, for 7 days, and whoever opens it chooses the password. Only a hash is stored, so a lost link is replaced, never shown again.
- Clients have their own cookie, their own table and their own audience, `portal`. A staff session opens nothing here, and a client session opens nothing in the ERP.
- Company and client come from the session. No call names them. A wrong id answers 404, as if it did not exist.
- Sign-in gives one answer, after the same time, for a wrong company, person or password. Attempts are limited by account and by address.
- Disabling a person ends their sessions at the next click. A new password ends the others.

## What a client sees

- Prices come from `catalog-colisage`, for this client on this day, steps and offers included. A product without a price reads "on request".
- Stock is told in three words. No quantity, cost or margin has a field in the contract.
- A family can be kept off the portal, with everything under it.
- The balance, invoices and statement show only to a person with `seesAccount`.
- Before the office answers, an order shows as it was sent. After that it shows the BC, with what was changed or left out.

## What an order is

- A BC in draft, with channel `PORTAL`, made by `sales-wholesale` through its `OrderDesk`. Nothing else in the ERP treats it differently: confirming is validating the BC, and refusing is discarding it. The reason then reaches the client.
- The client sends the total they read. If a price moved meanwhile, the order is refused with `portal.total_changed` and nothing is written.
- The credit limit does not stop an order. The client is told, and the usual check runs at the delivery.
- A client may withdraw an order until the office answers. When both act at once, one wins.
- The office hears of an order through the outbox and the `portal-orders` signal.

## Limits

- A customer with its own server is read-only in the cloud, so ordering there answers `tenant.managed_by_server`. Reading works.
- People of clients do not count in `max_users`.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
