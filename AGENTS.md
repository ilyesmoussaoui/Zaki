# Working in this repository

Rules for every contributor, human or AI. Read [docs/spec/contracts.md](docs/spec/contracts.md) first: it holds the shared decisions. [SPEC.md](SPEC.md) explains how the system works. If code and contracts disagree, stop and fix one of them on purpose.

## Rules that are never broken

1. **No floating-point money.** Prices, quantities, rates, taxes, costs and balances are `Decimal` in TypeScript, `NUMERIC` in PostgreSQL and strings in JSON. `parseFloat`, `Number()` on an amount and `Decimal.toNumber()` are errors.
2. **No query outside a tenant transaction.** Tenant data is reached only through `withTenant(ctx, async (tx) => …)`. Never import the raw Prisma client in a module. Never use `$queryRawUnsafe` or `$executeRawUnsafe`.
3. **Validated means frozen.** Never update or delete a validated document, stock movement, treasury transaction or daily closing. Correct it with an avoir or a reversal entry.
4. **Legal numbers come only from `fiscalDz.allocateNumber()`**, inside the validating transaction. No PostgreSQL sequence, no `MAX() + 1`, no number on a draft.
5. **No tax constant in code.** Rates, brackets, caps and thresholds come from the ruleset for the tax event's date. A literal `0.19` or `10000` in fiscal code is a bug, including in a frontend.
6. **Hash once, through `auditIsca.append()`.** Never compute or write `record_hash` anywhere else.
7. **Compliance has no off switch.** No flag, quota, role or licence state may skip rules 1 to 6.
8. **Disabled means absent.** A disabled feature leaves no route, field, menu entry, column or greyed button.

If a task seems to need an exception, stop and ask the project owner. Do not add a flag, a comment or a cast to get around it.

## Layout

```
apps/api/src/platform     technical kernel, knows no business rule
apps/api/src/modules/*    business modules, one folder each
apps/web                  client ERP (browser and Tauri)
apps/super-admin          vendor control plane
apps/mobile-van           van PWA and owner dashboard
apps/portal               order portal for a wholesaler's clients
apps/desktop              Tauri shell
packages/fiscal-engine    pure fiscal arithmetic, shared with the van
packages/contracts        Zod schemas, entitlement registry, error codes
packages/sync-protocol    signed envelopes and outbox state machine
packages/ui|i18n|print    design system, translations, print templates
prisma/                   schema and SQL migrations
docs/spec, docs/design    specifications, docs/adr for later decisions
```

A module looks like this:

```
sales-wholesale/
  index.ts          the only file other modules may import
  routes.ts         HTTP: parse, authorise, call one use case, serialise
  use-cases/        one file per user action; owns the transaction
  domain/           pure rules and state machines; no Prisma, no Fastify
  repository.ts     the only file that touches this module's tables
  contract.ts       what other modules may call, as interfaces, re-exported by index.ts
  ports.ts          interfaces this module needs from higher layers
  events.ts         events published and consumed
  *.test.ts         next to what they test
```

`pnpm lint:boundaries` enforces the layers. If it blocks an import, use an event or a port. Do not move the file or edit the rule.

## Coding conventions

- TypeScript strict. No `any`, no `as` on data from outside, no non-null `!`. Parse at the edge with Zod, then trust the type.
- Code, tables and comments are in English. Algerian legal terms keep their French name (`AVOIR`, `TIMBRE`).
- Every user-visible string is a translation key with French and Arabic values. The API returns codes, never sentences.
- CSS uses logical properties (`ms-4`, `text-start`), never left or right. The one exception is numeric columns, which use `text-align: right` so decimals line up in Arabic too. Numbers, codes and dates stay left-to-right inside Arabic text.
- Colours and sizes come only from `docs/design/tokens.css`. No literal colour in a component. Amounts are formatted from the string, never through `Number`.
- Pass time in. Domain code never calls `new Date()`; use `ctx.now` and `ctx.fiscalDate` (`Africa/Algiers`).
- Expected failures return a typed error with a stable code. Exceptions are for bugs.
- Comments explain why. No commented-out code, and no `TODO` in fiscal, ledger or entitlement code.
- Dependencies are added only when the platform or an existing one cannot do the job. Pin Prisma exactly.

### Decimal

```ts
import { D, roundMoney } from '@zaki/fiscal-engine';

const lineNet = roundMoney(D(line.quantity).mul(line.unitPrice)); // 2 decimals, HALF_UP
reply.send({ lineNet: lineNet.toFixed(4) });                       // a string on the wire
```

Round only where `docs/spec/fiscal-dz.md` says to. Rounding early "to be safe" creates one-dinar differences.

### Validating use case

Every use case that produces a legal record follows this order, in one transaction:

1. Check entitlement, permission and idempotency key.
2. Take the quota, then call `auditIsca.begin(tx, inDossier(ctx))`. It locks the company's chain, so validations in one company run one after the other, and it returns the `ValidationScope` that every number, stock, ledger, treasury and chain call asks for. Other row locks use `FOR NO KEY UPDATE`, never `FOR UPDATE`. A transaction that locks stock or balances without validating anything must not call `begin` afterwards.
3. Recompute every total on the server. Client totals are compared, never trusted.
4. Check business rules: stock, credit ceiling, margin, client verification.
5. Save the draft, its lines and the legal snapshot, then take the number.
6. Write movements, receivables and tax entries through the owning modules.
7. Insert the chain entry, then update the header to `VALIDATED`. Triggers check both at commit.
8. Write the outbox event. PDF, posting and alerts happen after commit, in the worker.

No network call, PDF rendering or file write is allowed inside the transaction.

### Working in parallel

- Permission keys and error codes live in one file per area, `packages/contracts/src/permissions/*.ts` and `errors/*.ts`. Each error code needs a French and an Arabic sentence in `packages/i18n/src/errors/`, or the build fails. The `permissions` table is filled from that list each time the migrations run.
- Migration folders start with your team's prefix, so two teams never collide: `2026122601` stock, `2026122602` sales, `2026122603` treasury, `2026122604` fiscal, `2026122605` printing, `2026122701` vans, `2026122702` payroll, `2026122703` accounting. Only add; ask the integrator before you alter a table another module owns.
- Amounts, quantities and rates cross module borders as strings with 4 decimals. Dates cross as `YYYY-MM-DD`.
- Do not change another module's `contract.ts` on your own. Ask its owner and the integrator.

## Adding a feature-flagged module

1. **Register it.** Add the key, required modules, flags, quotas and availability to the registry in `packages/contracts`, and to section 9 of `contracts.md`. Decide which presets include it.
2. **Model it.** Add tables with `tenant_id`, `dossier_id`, composite keys and row-level security in one migration. The migration runs for **every** tenant, whether or not they bought the module. Never add a required column to a core table for an optional module: use a nullable column or a side table.
3. **Create the folder** and its layer entry in `.dependency-cruiser.cjs`.
4. **Declare the endpoints** in `packages/contracts`, gate included. Server, client and API documentation share this one declaration:
   ```ts
   export const lots = {
     list: endpoint({
       id: 'lots.list',
       method: 'GET',
       path: '/api/v1/lots',
       access: { audience: 'tenant', permission: 'inventory.lot.read', gate: { module: 'batch_fefo' } },
       response: z.object({ items: z.array(lot) }),
     }),
   };
   ```
   Then bind them in `routes.ts`. The kernel has already checked session, entitlement, permission and input:
   ```ts
   route(api.lots.list, async ({ query }, ctx) => listLots(ctx, query));
   // Endpoints marked `idempotent` get the kernel's transaction. Do not open another one.
   routeOnce(api.sales.validate, async ({ params }, ctx, tx) => validateSale(tx, ctx, params.id));
   ```
5. **Gate the fields** in the shared schema. The serializer strips them and the parser rejects them:
   ```ts
   lotId: gated(z.uuid(), { module: 'batch_fefo' }),
   ```
6. **Extend the core through hooks**, not `if` statements. A core use case calls a registered strategy (`lotAllocator`, `settlement`, `landedCost`); the default does nothing. `if (ent.has('…'))` inside a core use case is a design error.
7. **Gate the UI** by declaring the feature on the route, menu entry, column or shortcut. One registry builds menus, grid columns and F-keys from the entitlement snapshot. Do not write conditions in components.
8. **Write `preflightDisable()`**: blockers and warnings for switching the module off with live data.
9. **Test the matrix** below.

### Required tests for a gated feature

| Case | Expected |
|---|---|
| On, user has permission | Works |
| On, user lacks permission | 403 |
| Off | 404 on every route; no field in any response; unknown-field error on input |
| Off, UI | No menu entry, column, shortcut or empty gap |
| On → off → on | Data intact, core flows still work while off |
| Off, van syncs facts recorded while on | Accepted and stored |

## Testing

| Kind | Where | Rule |
|---|---|---|
| Fiscal | `packages/fiscal-engine` | Every worked example in `fiscal-dz.md` is a test with the exact expected string. Property tests cover rounding, tranche boundaries and avoir proportionality |
| Screens | `apps/web`, `apps/super-admin` | A closed feature leaves no trace, in French and Arabic |
| Domain | next to the code | Every state-machine transition, including the forbidden ones |
| Integration | `apps/api`, real PostgreSQL as `zaki_app` | Never mock the database. `createTestDatabase()` in `src/testing` gives each file its own migrated copy. Never connect as owner: it would hide row-level security faults |
| Isolation | generated for every tenant table | Tenant A cannot read, write or reference tenant B, through Prisma or raw SQL. A new table with no policy fails the build |
| Concurrency | numbering, stock, chain | 50 parallel validations give 50 consecutive numbers and one unbroken chain, including when some roll back |
| Tamper | `audit-isca` | Changing, deleting, inserting or reordering a record as superuser is detected and located |
| Sync | `packages/sync-protocol` | Duplicate, reordered, truncated and interrupted delivery all converge |
| UI | web, van | F2, F4, F9 and Enter-to-add-line work in French and Arabic with no mouse |

A fixed bug gets a test that failed before the fix. Never skip a test or loosen an expected amount to make a build pass. If a legal figure is disputed, cite the source text in the test.

## Migrations

- Forward-only and safe on a live system: add, backfill, then constrain, in separate releases.
- Local servers may skip versions, so every migration must run in order from any release of the last 24 months.
- Never rewrite validated rows. If a hashed format must change, add a new `hash_version` and keep the old verifier.
- Triggers, policies, partial indexes and grants are written in SQL inside the migration.

## Before you hand over

```
pnpm db:validate && pnpm db:generate && pnpm typecheck && pnpm lint && pnpm lint:boundaries && pnpm test
# Tests need TEST_DATABASE_URL, a superuser on a local PostgreSQL 18, and Redis on port 6379.
pnpm db:migrate && pnpm db:test      # after any schema change, on a disposable database
```

Say what you verified and what you did not. Work follows the phases in SPEC.md: do not start a later phase before the owner approves the current one.
