# reports-exports

The owner's dashboard, the alerts and the digest of the day by webhook, Telegram and WhatsApp; the
sales and margin reports; and the DGI export pack
([fiscal-dz.md](../../../../../docs/spec/fiscal-dz.md), section 11.3).

| | |
|---|---|
| Layer | 6 |
| Gated by | Dashboard and alerts: `owner_alerts`; `enable_telegram_owner_alerts` and `enable_whatsapp_owner_alerts` for those two channels. Reports: `wholesale_core`. The export pack has no switch |
| Owns | alert rules, channels, events and deliveries; `audit_exports`, the `zaki_pack_*` SQL functions |
| Reads | the tables of sales, stock and treasury, in `repository/figures.ts` and `sales-reports/queries.ts` only, and never writes them |

## The DGI export pack

- `pack/tables.ts` names every CSV column and explains it in French and Arabic. The cells come from the `zaki_pack_*` functions **in the same order**: change both together. These functions read the tables of other modules on purpose, like the integrity check does, so that a pack never depends on what a screen shows.
- `pack/build.ts` makes the ZIP. Only records up to the chain heads read at the start are taken, so sales can go on meanwhile.
- `pack/verifier-script.ts` is the program of the offline page. It repeats the hash formulas instead of importing them: a check that shares its code with the product proves less. The tests run it alone, on intact and altered packs.
- Without a PDF service the reports are HTML files with the same content.
- The publisher's commitment (LF 2026, art. 58) is not in the pack: its wording needs a lawyer.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## What the figures mean

- **Turnover**: validated invoices less validated avoirs, by issue date, taxes included, before
  stamp duty. Van invoices count like the others. A delivery note counts once it is invoiced;
  until then its amount is shown beside the turnover.
- **Margin**: `margin_total` as sales froze it: total before tax, after every discount, less the
  cost of the goods, bonus goods included. An avoir takes its own margin away; its cost comes
  back only when the goods do. A van invoice has no margin until the office receives its cost:
  it is left out of the amount and of the rate, and counted in `waiting`.
- **Collected today**: receipts less refunds and reversals, by the account that received them.
- **Late**: from the day after the due date. Credits not matched yet are not deducted.
- **To pay in 7 days**: planned instalments, and open supplier debts without instalments.
- **Low stock**: at or under the product's minimum, over all depots, goods in transit excluded.

Nothing is stored: `daily_metrics` stays unused, so a figure can never disagree with its records.

## Sales and margin reports

`sales-reports/` answers `/reports/sales` and `/reports/margins`, for a month or a year, by
client, product, family, sales person or depot. They come with `wholesale_core`, whether or not
the owner's dashboard was bought, and follow the definitions above.

- The headline is before tax; `turnoverTtc` is the dashboard's figure.
- A running period is compared with the same days of the one before.
- The sales report carries no cost. Margins ask for `inventory.cost.read`.
- Totals come from the documents, rows from their lines, and both add up to the same amount.
- Bonus goods weigh on the product that earned them, and are not a quantity sold.
- Sold under cost: every invoiced line, also when the invoice comes from a delivery note.

## Alerts

| Code | When |
|---|---|
| `VOIDED_SALE` | An avoir cancels an invoice or gives all of it back |
| `BELOW_COST` | A line earns less than it cost, bonus goods included. An invoice made from a delivery note counts only if its price went down |
| `CREDIT_OVERRIDE` | A supervisor let a sale pass above the credit limit |
| `BOUNCED_CHECK` | The bank refuses a client's check |
| `CASH_DIFFERENCE` | The count at closing differs |
| `LOW_STOCK`, `EXPIRING_LOT` | At 08:00, when something is new, or after a week |
| `INTEGRITY` | The verifier finds a broken seal. Once a day while it lasts |
| `DAILY_DIGEST` | With the last closing of the day, else at the chosen hour, naming the open cashboxes |

An alert holds facts (`ALERT_FACTS` in packages/contracts). `alertText` in packages/i18n turns
them into words, in the language of the person who receives them. While the module is off nothing
is recorded, and what was waiting is dropped. `BELOW_COST` and every margin need
`inventory.cost.read`, and so does adding a channel.

## Sending

The handler of an event writes the alert and one `alert_deliveries` row per channel. The worker
takes rows with `SKIP LOCKED`, moves `due_at` two minutes ahead, commits, and only then calls the
other side. A failure waits 2 s, 4 s, 8 s and so on up to an hour, for 48 hours. A worker that
dies between the call and the commit sends that message a second time: `id` stays the same.
A cloud copy of a customer with their own server never sends.

### Webhook

`POST` of JSON: `id`, `company`, `code`, `severity`, `at`, `data`, `text`. Any 2xx is a success.
`X-Zaki-Signature` is the hex HMAC-SHA256 of `<X-Zaki-Timestamp>.<raw body>` with the channel's
secret. Refuse a timestamp older than five minutes. From the cloud only public `https` addresses
are called, redirects are not followed, and the connection goes to the address that was checked.

### Telegram

1. In Telegram, write `/newbot` to **@BotFather** and choose a name. It answers with a token.
2. Paste the token into `docker/secrets/telegram_bot_token` and restart `api` and `worker`.
3. Open `enable_telegram_owner_alerts` in the customer's plan.

One bot serves every customer of the cloud. A customer with their own server needs a bot of their
own, because two servers cannot read the same bot. No public address is needed.

### WhatsApp

1. On [developers.facebook.com](https://developers.facebook.com/), create a business app with
   WhatsApp, have the business verified, and add a sending number that is not used in the
   WhatsApp application.
2. Create a system user with `whatsapp_business_messaging` and a permanent token. Paste it into
   `docker/secrets/whatsapp_token`, and the number's id into `WHATSAPP_PHONE_NUMBER_ID`.
3. Submit two templates, each in French (`fr`) and Arabic (`ar`):
   - `zaki_alerte`, category *Utility*. French: `Zaki pour {{1}}. {{2}} : {{3}}. Le détail est dans votre tableau de bord.`
     Arabic: `زكي لشركة {{1}}. {{2}}: {{3}}. التفاصيل في لوحة المالك.`
   - `zaki_code`, category *Authentication*, with the *Copy code* button.
4. Restart, and open `enable_whatsapp_owner_alerts` in the customer's plan. Meta bills each message.

The addresses of both services can be changed (`TELEGRAM_API_URL`, `WHATSAPP_API_URL`), which is
how the tests use stand-ins on this machine. No test calls a real service.
