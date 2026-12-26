# Zaki ERP: system specification

Phase 0, approved by ilyes on 25 December 2026. This file describes how the whole system works. Details live in:

| Document | Holds |
|---|---|
| [docs/spec/contracts.md](docs/spec/contracts.md) | Shared decisions: keys, naming, types, numbering, module layers |
| [docs/spec/fiscal-dz.md](docs/spec/fiscal-dz.md) | Tax calculations, legal rulesets, hash formula, declarations |
| [docs/spec/database.md](docs/spec/database.md), [prisma/schema.prisma](prisma/schema.prisma) | Data model: 182 tables, triggers and tests |
| [docs/design/](docs/design/) | Interface, screens, keyboard and RTL |
| [AGENTS.md](AGENTS.md) | Coding rules and how to add a module |

**Contents:** 1 Decisions · 2 Overview · 3 Modules · 4 Tenancy · 5 Entitlements · 6 Documents · 7 Stock · 8 Treasury · 9 Integrity · 10 Fiscal · 11 Offline · 12 Optional modules · 13 API · 14 Security · 15 Frontends · 16 Deployment · 17 Quality targets · 18 Risks and open questions · 19 Phases

---

## 1. The decisions that shape everything

| # | Decision | Why |
|---|---|---|
| 1 | One modular monolith, one image, two processes (API and worker) | The same package must run in our cloud and on a single PC in a customer's depot |
| 2 | A tenant contains one or more **dossiers**; the dossier is the legal entity | Two companies with two NIFs cannot share an invoice sequence or a G50 |
| 3 | Every number series has **one writer** | Gapless numbering and offline work stop conflicting (section 11) |
| 4 | Every validating machine has its own hash chain; a tenant seal chain ties them together | A van cannot extend a chain it cannot see |
| 5 | Features resolve to one **snapshot** that guards the API and draws the UI | Nothing can be hidden in one place and open in the other |
| 6 | Three independent barriers between tenants | One forgotten filter must not become a leak |
| 7 | Tax figures come from dated rulesets, evaluated by a pure library shared with the van | The same sale gives the same dinar everywhere, and old documents can be recomputed |
| 8 | Compliance has no switch | A customer must not be able to buy, or be sold, an illegal configuration |

## 2. Overview

```mermaid
flowchart LR
  subgraph Cloud["Zaki cloud"]
    CP["Control plane<br/>/platform"]
    CA["Client API<br/>/api"]
    SY["Sync and relay<br/>/sync"]
    W1["Worker"]
    PG1[("PostgreSQL")]
    CP --- PG1
    CA --- PG1
    SY --- PG1
    W1 --- PG1
  end
  subgraph Depot["Customer depot (HYBRID_LOCAL)"]
    LS["Local server<br/>same image, role = local"]
    PG2[("PostgreSQL")]
    PC["Tauri desktops"]
    LS --- PG2
    PC -->|LAN| LS
  end
  BR["Browsers<br/>(CLOUD tenants)"] --> CA
  VAN["Van PWA"] -->|when online| SY
  LS <-->|facts up, licence and rulesets down| SY
```

| Process | Does | Does not |
|---|---|---|
| API | Validates requests, runs transactions, serves entitlements | Render PDFs, call other companies' services |
| Worker | Outbox events, PDF and Excel, sync relay, alerts, seals, SCF posting | Allocate legal numbers for users |
| Renderer | Turns HTML into PDF, with no internet and no database access | Run JavaScript from templates |

The same code runs in both places. `ZAKI_ROLE=cloud` registers the control plane; `ZAKI_ROLE=local` does not contain its screens and does not register its routes.

## 3. Modules

Fifteen modules from the brief plus `purchasing`, in layers. A module calls only lower layers, through one public file. The full layer table is in [contracts.md, section 10](docs/spec/contracts.md).

```mermaid
flowchart TB
  L6["super-admin · reports-exports · scf-accounting"]
  L5["cash-van · import-d10 · payroll-hr"]
  L4["treasury"]
  L3["sales-wholesale · purchasing"]
  L2["inventory"]
  L1["catalog-colisage, partners"]
  L0["entitlements · auth-rbac · custom-fields · fiscal-dz · audit-isca"]
  L6 --> L5 --> L4 --> L3 --> L2 --> L1 --> L0
```

Three ways to cooperate, in order of preference:

1. **Direct call** to a lower module, in the same transaction. Sales calls inventory to issue stock.
2. **Port**, when a lower module needs a higher one in the same transaction. Sales declares `SettlementPort`; treasury implements it.
3. **Event**, when the result may arrive a second later. Accounting posts an entry after `sales.document.validated.v1`.

Events go through a transactional outbox: the event row commits with the business change, then the worker delivers it at least once. A handler records the event id it processed, so a repeat does nothing.

## 4. Tenancy

Request path for tenant data:

1. The session gives `tenant_id`, user and allowed dossiers. A tenant id in a URL, header or body is never trusted.
2. `withTenant()` opens a transaction and runs `set_config('app.tenant_id', …, true)`. The setting ends with the transaction, so a pooled connection cannot carry it to another customer.
3. The Prisma extension adds `tenant_id` to every filter and insert, and throws when no tenant context exists.
4. PostgreSQL row-level security filters again. The API role cannot bypass it.
5. Composite foreign keys refuse a reference to another tenant's row even if both checks above failed.

Two narrow database functions work before a tenant is known: `zaki_resolve_tenant(slug)` for login, and `zaki_tenants_with_pending_events()` for the worker, which then opens one tenant transaction at a time.

The control plane uses its own database role and its own login. It reads tenant metadata and counters. It reads business data only through an impersonation session (section 14).

A dossier is a second filter inside the tenant. Users are granted dossiers and, with `multi_warehouse`, warehouses.

## 5. Entitlements: "Add or Degrade"

### 5.1 From layers to one snapshot

```mermaid
flowchart LR
  R["Registry default"] --> P["Preset<br/>(inherits parent)"] --> O["Tenant override<br/>INHERIT · ON · OFF<br/>optional expiry"] --> D["Dependency check"] --> S["Lifecycle<br/>active · read-only · archived"] --> SN["Snapshot v42"]
  SN --> G1["Route guard"]
  SN --> G2["Field filter"]
  SN --> G3["Quota check"]
  SN --> G4["UI navigation"]
  SN --> G5["license.jwt"]
```

All module, flag, quota and preset keys are in [contracts.md, section 9](docs/spec/contracts.md).

```json
{
  "tenantId": "0197…", "version": 42, "revision": "42", "lifecycle": "ACTIVE",
  "preset": "GROSSISTE_PRO",
  "modules": { "wholesale_core": true, "multi_warehouse": true, "batch_fefo": true, "cash_van_dsd": false },
  "flags": { "hard_block_credit_limit": true, "enable_check_portfolio": true },
  "quotas": { "max_users": 10, "max_warehouses": 5, "max_monthly_invoices": null },
  "resolvedAt": "2027-01-04T08:00:00Z"
}
```

Every module and flag is listed, on or off; the example is shortened. `version` counts published snapshots. `revision` is opaque: it also changes when a trial ends or a licence lapses between two versions, so clients compare it for equality only.

**Worked example.** A `GROSSISTE_PRO` customer wants cash vans for a 30-day trial and never uses lots. The operator sets `cash_van_dsd = ON` with an expiry, `max_cash_vans = 2` and `batch_fefo = OFF`. The dependency `multi_warehouse` is already on through the preset. A new snapshot is written, the cache entry is replaced and connected screens are told. No migration, branch or restart. On day 31 the override expires and the preset value applies again.

### 5.2 Where it is enforced

| Place | A disabled feature |
|---|---|
| Route | 404, the same answer as a path that never existed |
| Response | Its fields are not there |
| Request | Its fields are refused as unknown |
| Core logic | Its strategy is not registered, so the default runs. FEFO off means stock issue without lots, not an error |
| Worker | Its scheduled jobs skip the tenant. Events already recorded are still consumed |
| Navigation, columns, shortcuts, print blocks | Not built at all. Layout closes the gap |

### 5.3 Speed of change

- Cloud: publishing a snapshot sends a Redis message; API processes drop their cached copy and open screens receive a server-sent event. Target: under 5 seconds.
- Every response carries `X-Entitlements-Version`, so a client that missed the event catches up on its next call.
- Local servers receive the new licence at their next contact, by default every 15 minutes when online.

### 5.4 Quotas

A quota is checked in the transaction that creates the item, against a locked counter, so two simultaneous requests cannot both take the last slot. Users see a warning at 80 %. Lowering a quota below current use removes nothing; it blocks the next creation. Avoirs, daily closings, exports and documents arriving from an offline van are never blocked.

### 5.5 Switching off safely

The control plane asks the module for a preflight and shows the result before the operator confirms.

| Module | Blocks the switch | Warns |
|---|---|---|
| `multi_warehouse` | Transfer in transit; stock in more than one warehouse | Users limited to a warehouse that will be hidden |
| `batch_fefo` | none | Lots with stock: quantities stay, lot detail is hidden |
| `packaging_deposits` | none | Clients with an open deposit balance |
| `cash_van_dsd` | Open tour; van not reconciled; unsynced device | |
| `enable_check_portfolio` | Checks not yet cashed or returned | |
| `scf_accounting` | none | Open accounting period |

### 5.6 Licence for local servers

`license.jwt` is signed with Ed25519 (`alg: EdDSA`). The private key exists only in the control plane; public keys ship in the image, selected by `kid` so a key can be replaced.

| Claim | Meaning |
|---|---|
| `iss`, `sub`, `jti`, `iat`, `nbf`, `exp` | Standard claims; `sub` is the tenant |
| `node` | Public-key fingerprint of the local server the licence is bound to |
| `ent` | The snapshot: modules, flags, quotas, version, and `schedule`, the trials that end while the server may be offline |
| `grace_days` | Days of normal use after `exp`, default 14 |
| `restricted` | Set when a licence is revoked: the replacement keeps the server in `READ_ONLY` until an operator issues a new one |

- Before `exp`: normal. During grace: normal, with a banner for administrators. After grace: `READ_ONLY`, which still allows consultation, avoirs, daily closing, backups and the DGI export. A customer's legal records are never held hostage.
- Clock rollback: the server compares the system clock with the latest timestamp in its own hash chain and refuses to validate if the clock is behind.
- A customer with no internet can import a licence file by USB key.
- What this protects: it stops copying an installation to another company and editing the entitlement list. It cannot stop someone who modifies the program itself. Two servers using one node key are detected when both contact the cloud.

### 5.7 Custom fields and print templates

- A definition has entity (product, client, document header or line), key, type, labels in French and Arabic, required, order and print position. Values are stored in `custom_fields` JSONB and validated against the definition on every write.
- Removing a definition hides it; stored values remain. The values and labels on a validated document are part of its frozen snapshot.
- Templates are HTML and CSS with a small, logic-free placeholder language. JavaScript, external URLs and forms are refused on save, and the renderer has no network.
- A template cannot drop a legal mention. On save it is rendered with a test document and checked for every mandatory field; a missing field blocks publication.
- Each validated document stores the template version it was printed with.

## 6. Documents

### 6.1 The chain

```mermaid
flowchart LR
  DV["Devis"] --> BC["BC"] --> BL["BL"] --> FA["Facture"]
  BL -->|"many BL, one client,<br/>one month"| FR["Facture<br/>Récapitulative"]
  FA --> AV["Avoir"]
  FR --> AV
```

Any earlier step can be skipped. Lines keep a link to their source line, so partial delivery and partial invoicing are quantities, not special cases. The remaining quantity is always `ordered − delivered − cancelled`.

| Document | Stock | Client balance | Tax entry | Legal number | Hashed |
|---|---|---|---|---|---|
| Devis | none | none | none | yes | yes |
| BC | optional reservation | none | none | yes | yes |
| BL | issues stock | not-yet-invoiced exposure | none; its Facture declares the TVA in the delivery month | yes | yes |
| Facture from BL | none, already issued | adds debt | yes | yes | yes |
| Direct Facture | issues stock | adds debt | yes | yes | yes |
| Avoir | returns stock only if goods come back | reduces debt | reversed | yes | yes |

Using a BL in place of an invoice, and therefore the Facture Récapitulative, requires an authorisation from the commerce administration (decree 05-468, arts. 14 to 17). The dossier stores its number and date. Without it, the BL travels with a Facture issued at delivery.

### 6.2 Validation (F9)

```mermaid
sequenceDiagram
  participant U as User (F9)
  participant S as sales-wholesale
  participant I as inventory
  participant F as fiscal-dz
  participant A as audit-isca
  U->>S: validate(draft, version, idempotency key)
  S->>A: begin, lock the company chain
  S->>S: recompute totals, check credit and margin
  S->>I: issue stock (lots by FEFO when enabled)
  S->>F: allocate number, record tax entries
  S->>A: append to chain
  S->>S: mark VALIDATED, write event, commit
  S-->>U: FAC-2027-000124, ready to print
  Note over S: PDF archive, accounting and alerts run after commit
```

If anything fails, the whole transaction rolls back, including the number, so no gap appears. Printing starts from the committed snapshot and does not wait for the archive PDF.

Pressing F9 twice, or retrying after a timeout, returns the first result: the idempotency key is unique per tenant.

### 6.3 Cancelling

A draft is discarded and never had a legal number. A validated Facture is cancelled by a full Avoir; its row does not change apart from a derived cancellation status, and it prints with the diagonal `FACTURE ANNULÉE` mark.

### 6.4 Credit control

`exposure = unpaid invoices + delivered but not invoiced + checks received but not cashed − unallocated payments`

It is held as a running balance updated in the validating transaction and rebuilt nightly from the ledger; a difference raises an alert. Over the ceiling, the sale warns, or is blocked with `hard_block_credit_limit`. A supervisor can approve one sale with a PIN; the approval is logged and reported to the owner. Aging is computed from due dates.

## 7. Catalog, stock and cost

- **Packaging.** Each level stores its quantity in base units, for example Pièce 1, Fardeau 6, Carton 24, Palette 1 920. Stock is kept only in base units. The line keeps the unit the user typed and the factor at that moment, so a later packaging change cannot alter an old document.
- **Barcodes.** Each level has its own. Scanning a carton adds one carton, not one piece.
- **Price resolution**, first match wins: line override (permission) → negotiated client price → client's price list → client's tier (Super-Gros, Gros, Demi-Gros, Détail) → base price. Volume discounts then apply, then bonus goods. The line stores which rule gave the price.
- **Bonus goods** (10+1) are a separate line with a 100 % discount that issues stock at cost, so margin reports stay honest.
- **Ledger.** `stock_movements` is append-only. Balances are a projection updated in the same transaction and rebuilt on demand.
- **PMP** is per dossier and product, across warehouses, so an internal transfer never changes cost:

  `PMP_new = (Q × PMP_old + Q_in × C_in) / (Q + Q_in)`, when `Q > 0`; otherwise `PMP_new = C_in`

  Issues leave at the current PMP and store it. Late costs, such as import charges on goods already sold, create a cost adjustment entry; past movements are not rewritten.
- **Van sales** carry no cost: drivers must not see margins. When the sale arrives, the home node appends a separate cost entry; the van's hashed movement is not changed.

## 8. Treasury

- A transaction moves money in one cashbox or bank account, and is immutable once validated. Allocation to invoices is a separate many-to-many record, so one payment can settle several invoices and one invoice can take several payments.
- A non-cash payment requires its reference number.
- **Stamp duty** is computed on each cash receipt, on the amount received, with the ruleset of that day. A credit invoice shows none, and the duty never enters the client's debt.

```mermaid
stateDiagram-v2
  [*] --> RECU
  RECU --> REMIS_EN_BANQUE: deposited
  RECU --> ENDOSSE: passed to a supplier
  RECU --> RESTITUE: returned to client
  RECU --> ANNULE: entered by mistake
  REMIS_EN_BANQUE --> ENCAISSE: cleared
  REMIS_EN_BANQUE --> IMPAYE: bounced
  ENDOSSE --> IMPAYE: bounced
  IMPAYE --> REMIS_EN_BANQUE: presented again
  IMPAYE --> RESTITUE: replaced by another payment
```

Marking a check `IMPAYE` does four things in one transaction: reverses the settlement, restores the client's debt with its **original due date**, flags the client, and adds any bank fee. Each step of a check is an appended event.

**Daily closing (Z).** One per cashbox and day. The cashier counts, the system compares with the theoretical balance, and any difference needs a reason. Closing is hashed. Nothing can be recorded in a closed day; a cashbox with an unclosed earlier day refuses new cash after a grace time (default noon the next day).

## 9. Integrity (ISCA)

Formulas, canonical form and verifier steps are in [fiscal-dz.md](docs/spec/fiscal-dz.md). The structure is:

```mermaid
flowchart LR
  subgraph HQ["Chain: head office"]
    a1["#1"] --> a2["#2"] --> a3["#3"]
  end
  subgraph V3["Chain: van 03"]
    b1["#1"] --> b2["#2"]
  end
  a3 --> T["Tenant seal<br/>signed by home node,<br/>countersigned by cloud"]
  b2 --> T
  T0["Previous seal"] --> T
```

- A database trigger refuses changes to validated rows, and the application role has no delete right on fiscal tables. The chain detects what someone with direct database access does in spite of that.
- A plain hash chain can be recomputed by an attacker who owns the whole database. The signed, countersigned seal closes that hole up to the last seal: the cloud already holds the earlier heads.
- Seals are made at each daily closing and at least once a day when anything changed. A server that stays offline is protected against outside changes only from its next seal onward; the interface shows the time of the last countersigned seal.
- Verification runs nightly, on demand, and inside the export pack. It names the first bad record and the field that differs.
- **Publisher's obligations.** From 1 January 2027 (LF 2026), a customer must be able to show a written integrity commitment from its software publisher, and the publisher must hand code and documentation to the tax administration on request. Zaki therefore stores a signed commitment per tenant and version, prints it in the export pack, and keeps every release tagged for the retention period. A lawyer must write the wording.
- **Retention.** Fiscal records are kept for the longer of 6 years after year end and 10 years. No cleanup job covers these tables, and archiving a tenant keeps them exportable.
- **DGI export pack**: ledger in CSV and JSON, archived PDFs, seals and chain proof, data dictionary, ruleset history, and a standalone verifier that runs without Zaki.

## 10. Algerian fiscal engine

All calculations are specified in [fiscal-dz.md](docs/spec/fiscal-dz.md). Architecture rules:

- `legal_rulesets` are global, dated and versioned. A published ruleset is never edited; a correction is a new version. Overlapping periods are refused by the database.
- The ruleset is chosen by the date of the **tax event**: delivery for TVA, payment for stamp duty, the month for payroll. Its id is stored with the result.
- Publishing shows the effect on sample documents, then needs approval by a second platform administrator. If there is only one, they confirm with a fresh TOTP code and a legal reference.
- A date with no published ruleset blocks validation. The platform warns from 1 December when next year's ruleset is missing. The 2027 figures stay a draft until the published law has been checked. Local servers receive rulesets as signed files.
- Each validation writes `tax_entries`. The G50 worksheet and État 104 are built from that table alone, so every declared figure opens to the documents behind it.
- A filed G50 is frozen and hashed. A late document goes to the next open period as a catch-up line.
- The 2027 finance bill adds a **monthly client statement** for wholesalers. It feeds from the same table, and the ruleset switches it on.
- Zaki prepares filings and exports. It does not submit anything to Jibayatic.

## 11. Working offline

### 11.1 The tension, and how it is resolved

The law wants one unbroken sequence. A van without signal cannot ask for the next number.

| Option | Verdict |
|---|---|
| Reserve number ranges for each van | Rejected. Unused numbers become gaps, and dates run out of order |
| Print a temporary number and assign the real one later | Rejected. The client leaves with a document whose number changes |
| Require a connection to sell | Rejected. Defeats the purpose |
| **One series per writing device** | **Chosen.** Each series is gapless and chronological by itself, even offline |

By default the van prints a BL from its own series and head office issues the Facture from the main series after sync, so there is a single invoice sequence. The alternative, a real Facture from the van, is a flag that stays off until an accountant or the tax office accepts it. The legal reasoning and conditions are in [contracts.md, section 7](docs/spec/contracts.md).

### 11.2 A van's day

```mermaid
sequenceDiagram
  participant H as Home node
  participant V as Van device
  participant C as Client
  H->>V: Bon de chargement, prices, clients, rulesets, series
  Note over V: Device now owns van stock, van cash and its series
  V->>C: Sale: number, hash and signature made on the device
  C-->>V: Cash or check
  V->>H: Envelopes, whenever a signal exists
  H-->>V: Acknowledged up to n
  V->>H: Return, stock count and cash count
  H->>H: Reconciliation, Z closing, then stock and cash released
```

### 11.3 Sync protocol

1. The device writes each fact to IndexedDB in one transaction with its number, hash and place in the queue. Only then does it print.
2. It sends envelopes in order: `{ nodeId, nodeSeq, type, payload, recordHash, prevHash, signature }`.
3. The server checks the device key, continuity and hash, stores the fact, and acknowledges the highest continuous `nodeSeq`. A repeat is acknowledged again and changes nothing.
4. The device deletes a payload only after acknowledgement **and** after its tour is reconciled.
5. Downward data uses a cursor over a change feed. The feed only exposes changes older than the oldest running transaction, so a slow commit is never skipped.

### 11.4 When something goes wrong

| Event | Result |
|---|---|
| Client over credit ceiling, or negative stock | Accepted. An anomaly is raised for the manager |
| Price changed during the tour | The price on the printed document stands |
| Device clock wrong | Time is never earlier than the last document. A gap over 5 minutes at sync is flagged |
| Tour longer than allowed (default 3 days) | New sales stop until sync |
| Device lost or broken before sync | Its series and chain are closed. Paper copies are re-entered as `RECOVERED` and checked by QR hash. A replacement gets a new series |
| Local server destroyed | Restore the latest backup, compare with the cloud replica, collect missing facts, and open new series. Numbers after the last known one are never reused |
| Device revoked | Its key is refused from that moment. Facts created earlier go to review |
| Office PC loses its server | Reading and drafts continue. F9 shows that validation is waiting for the server |

### 11.5 Hybrid local servers

The local server is the only writer for its dossiers. It sends every change up in signed, hash-linked batches, and the cloud keeps a read-only copy for the owner dashboard, countersigned seals and disaster recovery. Moving a customer to a server, or replacing a lost one, always creates a new node: it opens its own hash chain and, for the rest of the year, its own number series, and the old ones are closed. See [on-premise.md](docs/spec/on-premise.md).

## 12. Optional modules

Each attaches through a hook. The core never names them.

| Module | Hook into the core | Own rules |
|---|---|---|
| `multi_warehouse` | Warehouse selector; `transfer` operation | Transfer slip issues to an in-transit location, then receipt; differences need a reason. Rights per warehouse |
| `batch_fefo` | `lotAllocator` strategy on stock issue | Earliest expiry first, skipping expired and blocked lots; manual choice is logged. Alerts at 90, 60 and 30 days |
| `packaging_deposits` | Line-level companion entry | A separate ledger of quantity and value per partner and packaging type. Never part of merchandise revenue |
| `cash_van_dsd` | Van as warehouse and cashbox; sync | Section 11. Day ends with stock and cash reconciliation; a shortage is assigned to the driver or written off by permission |
| `sales_commissions` | none: a month is read from the ledger when it is opened | Earned on collected cash only, by tier. A bounced check takes it back |
| `import_d10` | `landedCost` strategy on goods receipt | Charges allocated by value, weight, volume or pieces; the rounding remainder goes to the largest line. Recoverable TVA is excluded from cost |
| `payroll_hr` | `payroll.run.validated`; tax entries for IRG | Rubriques with formulas, CSV attendance, CNAS, CACOBATPH, IRG, ATS and DAS exports |
| `scf_accounting` | Listens to all validated events | Posting rules map event types to accounts. Debit must equal credit. Failed postings queue for the accountant; they never block a sale |
| `owner_alerts` | Listens to events; read models | Dashboard, daily digest after the Z closing, and alerts on cancelled sales and below-cost overrides |
| `b2b_order_portal` | Creates a BC draft through the desk that `sales-wholesale` offers; reads prices, stock in words and debts | Clients sign in on their own pages, see their prices, order, and follow orders, balance and invoices. The office confirms or refuses. Cost, margin and quantities in stock are never sent |

## 13. API contracts

Conventions (errors, idempotency, pagination, versions) are in [contracts.md, section 11](docs/spec/contracts.md). Zod schemas in `packages/contracts` generate the OpenAPI document; it is filtered by entitlements, so a customer's API documentation shows only what they have.

### 13.1 Control plane, `/platform/v1`

| Route | Purpose |
|---|---|
| `POST /tenants` · `GET /tenants` · `PATCH /tenants/:id` | Create with preset and first dossier; list; edit identity |
| `POST /tenants/:id/suspend` · `/reactivate` · `/archive` | Lifecycle, reason required |
| `GET /tenants/:id/entitlements` | Every key with its value **and the layer it came from** |
| `POST /tenants/:id/entitlements/preview` | Effect of a change: added, removed, dependencies, preflight |
| `PUT /tenants/:id/entitlements` | Apply a preview, using its version |
| `GET·PUT /presets/:key` | Edit a preset; shows how many tenants change |
| `POST /tenants/:id/licenses` · `/licenses/:jti/revoke` | Sign or revoke a licence |
| `GET·POST /tenants/:id/subscriptions` · `/payments` | DZD plan, renewal and payment history |
| `POST /legal-rulesets` · `/:id/approve` · `/:id/publish` | Draft, second approval, broadcast |
| `POST /tenants/:id/publisher-commitments` | Issue the integrity commitment for a version |
| `POST /tenants/:id/impersonations` | Start a read-only support session with a reason |

### 13.2 Client ERP, `/api/v1`

| Area | Routes | Gate |
|---|---|---|
| Session | `POST /auth/login`, `/auth/logout`, `GET /me`, `GET /me/entitlements` | none |
| Users | `/users`, `/roles`, `POST /approvals` (supervisor PIN) | `max_users` |
| Catalog | `/products`, `/products/:id/packagings`, `/price-lists`, `GET /products/search?q=`, `GET /barcodes/:code` | core |
| Price check | `POST /pricing/quote` | core |
| Stock | `/warehouses`, `/stock-balances`, `/stock-movements`, `/inventory-counts` | core |
| Transfers | `/stock-transfers`, `/:id/ship`, `/:id/receive` | `multi_warehouse` |
| Lots | `/lots`, `/lots/expiring` | `batch_fefo` |
| Deposits | `/packaging-deposits`, `/partners/:id/deposit-balance` | `packaging_deposits` |
| Clients | `/clients`, `/:id/statement`, `/:id/exposure`, `/:id/verifications` | core |
| Sales | `/sales-documents`, `/:id/validate`, `/:id/convert`, `/:id/credit-note`, `/sales-documents/recap` | core |
| Purchasing | `/suppliers`, `/purchase-documents`, `/:id/validate` | core |
| Treasury | `/cashboxes`, `/bank-accounts`, `/payments`, `/payments/:id/allocations`, `/expenses`, `/daily-closings` | core |
| Checks | `/checks`, `/checks/:id/transitions` | `enable_check_portfolio` |
| Fiscal | `/fiscal/g50/:period`, `/fiscal/etat-104/:year`, `/:year/validation`, `/:year/export`, `/fiscal/client-statements/:period` | core |
| Audit | `POST /audit/verifications`, `/audit/export-packs`, `GET /audit/log` | core |
| Vans | `/vans`, `/routes`, `/tours`, `/tours/:id/load`, `/tours/:id/reconcile` | `cash_van_dsd` |
| Import | `/import-files`, `/:id/invoices`, `/:id/charge-documents`, `/:id/receive`, `/:id/allocate`, `/import-landed-costs`, `/exchange-rates` | `import_d10` |
| Payroll | `/employees`, `/payroll-runs`, `/:id/validate`, `/attendance-imports` | `payroll_hr` |
| Accounting | `/journal-entries`, `/ledger`, `/trial-balance`, `/periods/:id/lock`, `/financial-statements` | `scf_accounting` |
| Order portal | `/portal/people`, `/portal/orders`, `/portal/settings`; for clients `/portal/v1` | `b2b_order_portal` |
| Owner | `/owner/dashboard`, `/owner/alert-rules` | `owner_alerts` |
| Tailoring | `/custom-fields`, `/print-templates` | their flags |
| Files and jobs | `POST /files`, `GET /files/:id`, `GET /jobs/:id` | `storage_mb` |

### 13.3 Devices and local servers, `/sync/v1`

| Route | Purpose |
|---|---|
| `POST /devices/enroll` | One-time code plus device public key |
| `POST /envelopes` | Send a batch of signed facts; answers the acknowledged position |
| `GET /changes?cursor=` | Master data changes |
| `GET /license` · `GET /rulesets` | Signed documents |
| `POST /seals` | Submit a tenant seal for countersignature |

### 13.4 Example: validate an invoice

```http
POST /api/v1/sales-documents/0197c2…/validate
Idempotency-Key: 0197c2f0-…

{ "version": 7, "expectedTotalTtc": "119000.0000", "payment": { "mode": "CREDIT", "dueDate": "2027-02-03" } }
```
```json
{
  "id": "0197c2…", "type": "FACTURE", "status": "VALIDATED",
  "number": "FAC-2027-000124", "issueDate": "2027-01-04",
  "totals": { "ht": "100000.0000", "tva": "19000.0000", "ttc": "119000.0000", "netPayable": "119000.0000" },
  "integrity": { "sequenceNo": "5821", "recordHash": "9f2c…" }
}
```
```json
{
  "type": "https://docs.zaki.dz/problems/credit-limit-exceeded", "status": 409,
  "code": "sales.credit_limit_exceeded",
  "params": { "limit": "500000.0000", "exposureAfter": "561200.0000" },
  "approvable": "sales.credit_limit.override"
}
```

When cash is collected at validation, the response also contains the `receipt` with its `stampDuty` and `cashDue`.

`approvable` tells the interface that a supervisor PIN can unblock the action.

## 14. Security

| Subject | Design |
|---|---|
| Passwords | Argon2id; rate limits per account and address |
| Sessions | Opaque token in a `Secure`, `HttpOnly`, `SameSite=Strict` cookie; stored hashed; revocable at once |
| Platform administrators | Separate login and table, mandatory TOTP, optional IP allowlist |
| Permissions | Roles hold permissions, with dossier and warehouse scope. Default roles: Owner, Manager, Sales, Cashier, Storekeeper, Driver, Accountant |
| Cost and margin | PMP and margin need their own permission. The API omits them otherwise, and drivers never receive them |
| Sensitive actions | Price override, below-cost sale, credit override and cash difference need a permission or a supervisor PIN, and are logged |
| Impersonation | Reason required, 30 minutes, read-only at **database** level through `zaki_readonly`, visible in the customer's audit log |
| Van devices | Private key created on the device and not exportable; PIN to open; remote revocation |
| Secrets | Files mounted at run time, never in the image or environment |
| Files | Type checked by content, random names, served through the API with a permission check |
| Personal data | Payroll and identity-card data need their own permission and never appear in logs |

## 15. Frontends

Screens, tokens and interaction are specified in [docs/design/](docs/design/).

- **One client application** for the browser and Tauri. A small `platform` interface offers printing, scanning and storage; the browser version uses what the browser allows.
- **Keyboard.** One shortcut registry (F2 product, F4 client, F9 validate and print, Enter adds a line; F6 unit, F7 lot and F8 discount are proposed by the design). Features register shortcuts with their entitlement key, so a disabled feature leaves no dead key. In a browser, `F-keys` that the browser owns are captured only on the entry screen.
- **Scanner.** Keyboard-wedge input is recognised by its typing speed and end character, and goes to the product field whatever has focus.
- **Colour of paper.** Each document type has its own screen colour, like the copies of a multi-part form. The document name is always written beside it.
- **Arabic** is a full right-to-left layout stored per user. Numbers and references stay left-to-right.
- **Average office PC.** Virtualised tables, code split by module (a disabled module's code is never downloaded), and product and client lookup from a local cache.
- **Printing.** A4 through PDF. Thermal through ESC/POS; Arabic receipts are sent as images because most thermal printers lack correct Arabic shaping.
- **Van printing.** Chrome for Android supports Bluetooth Classic serial printers from version 137. iPhone browsers do not offer it, so vans require Android. If a customer's printers misbehave, the same PWA can be wrapped with Tauri for Android.

## 16. Deployment

| | Cloud SaaS | On-premise |
|---|---|---|
| Setting | `ZAKI_ROLE=cloud` | `ZAKI_ROLE=local`, `COMPOSE_PROFILES=backup` |
| Certificate | Public | Local authority. The desktop application asks once to compare its code; a browser needs the certificate installed |
| Files | Volume on the server, copied by the backup job | Same |
| Backup | Managed point-in-time recovery | Nightly verified dump to a second disk, plus the cloud replica |
| Update | Rolling | One command: backup, migrate, restart. A failed migration restores the previous version |
| Minimum machine | Sized by load | 4 cores, 8 GB, SSD, power backup |

- HTTPS is required even on a local network, because browsers disable offline storage workers and cryptography on plain HTTP.
- The on-premise database commits to disk before answering, so a power cut cannot lose a printed invoice.
- Monitoring: structured logs with tenant and request ids, `/health/live` and `/health/ready`, and metrics for validation time, outbox delay, sync delay, chain status and backup age. A local server reports health to the cloud when online.

## 17. Quality targets

| Measure | Target |
|---|---|
| Product search (F2) | under 50 ms from local cache, 150 ms from server, 50 000 products |
| Validate a 30-line invoice | under 300 ms at the 95th percentile, on the minimum on-premise machine |
| First screen, warm | under 1 second on a 4 GB office PC |
| First download, client ERP | under 300 KB compressed |
| Entitlement change visible in cloud | under 5 seconds |
| Verify 1 million chain entries | under 5 minutes |

These are design targets. There is no application to measure yet; the database part alone validated about 290 invoices per second in the database team's test, with disk sync off. Validations inside one dossier run one after another because they share a counter and a chain head. At the 300 ms target that still allows about 3 per second for one company.

## 18. Risks and open questions

### Decisions needed from the owner

| # | Question | We assume |
|---|---|---|
| 1 | May each van have its own BL series, or its own invoice series, under decree 05-468 art. 10? A tax professional must confirm | Own BL series, invoices from head office only |
| 2 | Is the added `purchasing` module accepted? | Yes; PMP and deductible TVA depend on it |
| 3 | Are the preset quotas right commercially? | The proposal in contracts.md |
| 4 | What should `b2b_order_portal` do? | Clients of a wholesaler order at their own prices and follow their account. The office confirms each order |
| 5 | Who writes the publisher's integrity commitment, required from 1 January 2027? | A lawyer, before the first customer goes live |
| 6 | Who compares our 2027 figures with the official journal once the law is published? | An Algerian accountant; until then the 2027 ruleset is a draft |

Fiscal questions for a professional are listed in [fiscal-dz.md](docs/spec/fiscal-dz.md).

### Risks

| Risk | Response |
|---|---|
| Finance law figures change or are misread | Rates are data, published only after approval; every worked example is a test |
| Van devices lose browser storage | Installed PWA with persistent storage; early sync; QR recovery from paper |
| A local server is never backed up | Backup age is shown to the owner and to our support; the cloud replica is a second copy |
| Local servers run old versions | 24-month upgrade path; the sync protocol carries a version and supports the previous one |
| Too many flag combinations to test | Core with everything off, each preset, and each module alone are tested; strategies keep modules independent |

## 19. Phases

Number series arrive in Phase 2 with the first documents; the hash chain and closing arrive in Phase 3. **No customer goes live before Phase 3 is accepted**, and Phase 2 test data is discarded.

| Phase | Delivers | Done when |
|---|---|---|
| 0 | This specification, schema, skeleton, compose | Done: approved 25 December 2026 |
| 1 | Login, roles, tenancy, control plane, entitlement engine, licences, rulesets | A module switched off disappears from API and UI in under 5 seconds; the isolation suite passes on every table |
| 2 | Catalog, pricing, PMP, stock, clients, purchasing, Devis to Avoir, bilingual keyboard UI | A 30-line invoice is entered and validated in French and Arabic with no mouse; 50 parallel validations leave no gap |
| 3 | Treasury, checks, Z closing, hash chain, PDF, stamp duty, G50, État 104, export pack | Every worked fiscal example passes; tampering is located; an accountant reviews a sample G50 and État 104 |
| 4 | Lots, deposits, vans, commissions, alerts, custom fields, templates | A tour runs a full day in airplane mode and reconciles to zero |
| 5 | Import, payroll, SCF accounting, installers | Trial balance matches the ledgers; an on-premise server is installed, disconnected, restored and resynced |
