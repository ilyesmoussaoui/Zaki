# Database design

Status: Phase 0, v1. Owner: database. Depends on [contracts.md](contracts.md) and [fiscal-dz.md](fiscal-dz.md).
The schema is [prisma/schema.prisma](../../prisma/schema.prisma): 201 tables, 582 foreign keys. The rules Prisma cannot express are SQL in [prisma/migrations](../../prisma/README.md).

## What was checked

| Check | Result |
|---|---|
| `prisma validate`, Prisma 7.10.1 | Passes |
| Six migrations deployed to PostgreSQL 18.7, as `zaki_owner` | Applied, no drift from the schema |
| `prisma/tests/invariants.sql` | 74 of 74 pass, including fiscal's published hash vectors |
| 2,000 invoices validated by 8 parallel writers on one series | Numbers 1 to 2,000 without a gap, chain intact, about 290 per second on a 4-core machine with disk sync off |
| 8 simultaneous avoirs of 300 DA HT on one invoice of 1,000 DA HT | 3 accepted, 5 refused |

Not checked yet: query speed on a large data set, and backup and restore. Both need Phase 1 or 2 code.

## Map

| Area | Tables | Main ones |
|---|---|---|
| Vendor control plane | 8 | `tenants`, `subscriptions`, `subscription_payments` |
| Entitlements and licences | 18 | `modules`, `micro_flags`, `presets`, `tenant_*_overrides`, `entitlement_snapshots`, `licenses` |
| Legal rulesets and reference | 11 | `legal_rulesets` and its seven children, `wilayas`, `communes` |
| Companies, users, nodes | 12 | `dossiers`, `users`, `roles`, `sync_nodes`, `audit_logs` |
| Tailoring | 5 | `custom_field_definitions`, `print_templates`, `stored_files` |
| Catalogue, colisage, prices | 11 | `products`, `product_packagings`, `product_barcodes`, `price_lists` |
| Clients and suppliers | 7 | `partners`, `customer_accounts`, `partner_verifications` |
| Stock, lots, deposits | 16 | `stock_operations`, `stock_movements`, `product_lots`, `stock_transfers` |
| Sales | 8 | `sales_documents`, `sales_document_lines`, `sales_line_links` |
| Purchases | 5 | `purchase_documents` |
| Debts and treasury | 14 | `partner_ledger_entries`, `payments`, `payment_instruments`, `daily_closings` |
| Numbering, chain, taxes | 13 | `numbering_series`, `isca_chain_entries`, `tax_entries`, `g50_filings`, `tax_statements` |
| Vans and commissions | 14 | `van_tours`, `tour_visits`, `commission_accruals` |
| Imports | 6 | `import_files`, `landed_cost_allocations` |
| Payroll | 12 | `employees`, `payroll_runs`, `payslips` |
| SCF accounting | 9 | `journal_entries`, `lettrage_groups`, `accounting_periods` |
| Alerts | 6 | `alert_rules`, `daily_metrics` |
| Order portal | 6 | `portal_users`, `portal_sessions`, `portal_invitations`, `portal_orders` |
| Sync | 6 | `sync_envelopes`, `sync_anomalies`, `outbox_events` |

Switching a module off hides its tables. It never removes them, so every client has the same schema.

## One sale, end to end

```mermaid
flowchart LR
  BL[sales_documents<br/>BL] -->|sales_line_links| FAC[sales_documents<br/>FACTURE]
  FAC -->|corrects_id| AV[sales_documents<br/>AVOIR]
  BL --> SO[stock_operations] --> SM[stock_movements]
  FAC --> PL[partner_ledger_entries<br/>debit]
  PAY[payments] --> TT[treasury_transactions]
  PAY --> PC[partner_ledger_entries<br/>credit]
  PL --- SA[settlement_allocations] --- PC
  FAC --> TX[tax_entries] --> G50[g50_filings]
  TX --> E104[tax_statements<br/>État 104]
  FAC & AV & SO & TT --> CH[isca_chain_entries]
```

- **Line links** carry the quantity taken from each source line. They give what is left to deliver or invoice, and they allow several BLs on one Facture Récapitulative.
- **Encours, aging and the client statement** all come from `partner_ledger_entries`. When a cheque bounces, reversing rows restore the debt. Nothing is edited.
- **Commissions** hang on `settlement_allocations`, so a rep earns on money collected and never on an unpaid invoice.
- **PMP** is recorded on every stock movement, so the stock value of any past day can be proved.

## Decisions

| Decision | Reason | Cost |
|---|---|---|
| Primary key `(tenant_id, id)`, and `tenant_id` in every foreign key | PostgreSQL refuses a cross-tenant link even if the code and row-level security both fail | Larger indexes |
| `dossier_id` in foreign keys between company tables | An invoice cannot use another company's series, stock or cashbox | One more unique index on 51 tables |
| One table for the five sales documents, one for purchases | One chain of documents, one set of fiscal triggers | Type-specific columns are nullable, controlled by CHECKs |
| One `partners` table, with separate client and supplier terms per company | The RC and NIF of a firm that both buys and sells are verified once | A join to read the credit limit |
| Immutable rows with a few named projection columns | Fast lists without touching what was hashed | The projections must be rebuildable; Phase 2 adds the rebuild job |
| The database recomputes every hash and checks every number at commit | A faulty release cannot write a wrong invoice, a gap or a broken chain | Validation logic exists in the API and in SQL. The tests use shared vectors |

## What the database refuses by itself

- Reading or writing another tenant's rows. With no tenant set, no row is visible.
- Changing or deleting a validated document, its lines, a ledger row, a Z closing or a published ruleset, for every role including the owner.
- Committing a number that no document uses, a date earlier than the last in the series, or a document whose lines, TVA table and total disagree.
- An avoir above its invoice, a non-cash payment without a reference, stamp duty on a cheque, an unbalanced accounting entry, a tax entry in a month already filed.

An administrator of the server can still disable triggers. `zaki_verify_chain` detects the result, and the signed tenant seals cover a chain rewritten as a whole. The tests simulate four such attacks.

## Left open on purpose

- **2025, 2026 and 2027 rulesets are seeded as drafts.** An accountant checks them, then the control plane publishes them.
- **Negative stock and credit limits** are decided by each client's flags, not by constraints, because a sale already made by a van must be recorded.
- **Partitioning** of `stock_movements` and `audit_logs` waits for real volumes.
- **Order portal** keeps an order as sent (`portal_orders.asked`) beside the BC it became, so a client can see what the office changed. Session and invitation codes are stored as hashes.
