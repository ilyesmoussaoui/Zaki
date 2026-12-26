# @zaki/portal

Where the clients of a wholesaler order. Served at `/portail/`; its calls go to `/portal/v1`.

| Address | Opens |
|---|---|
| `/portail/<supplier>`, `/portail/<supplier>/<company>` | Sign-in, under the wholesaler's own name and logo |
| `/portail/invitation#<code>` | Choose a password. The code stands after `#`, which browsers never send |
| `/portail/c`, and pages under it | Price list, slip, orders, account, settings |

- The server prices the cart. The app never works out a total, and sends back the one it showed.
- The cart stays on the device, one for each person, and holds no price.
- One order has one idempotency key until its content changes, so a second tap on a bad network does not order twice.
- `ordering.state` closes the quantities. Prices and the account stay readable.

Sample data: `vite --mode mock`. `?etat=ferme|bloque|deconnecte`, and `?compte=non` for a person who may not see the balance.
