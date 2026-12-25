# Database

PostgreSQL 18, Prisma 7.10.1. The design is explained in [docs/spec/database.md](../docs/spec/database.md).

| Path | Content |
|---|---|
| `schema.prisma` | Every table, relation and index |
| `migrations/..._schema` | Generated from `schema.prisma` |
| `migrations/..._constraints` | CHECK and exclusion constraints, uniqueness over nullable columns |
| `migrations/..._immutability` | Append-only tables, frozen documents, frozen rulesets |
| `migrations/..._fiscal_chain` | Numbering, hash formulas, chain guards, `zaki_verify_chain` |
| `migrations/..._tenant_security` | Row-level security, grants per role |
| `migrations/..._reference_data` | Wilayas, communes, currencies, modules, presets, draft legal rulesets |
| `tests/invariants.sql` | 74 tests of the rules above, rolled back at the end |

## Commands

```
pnpm prisma validate
pnpm prisma migrate deploy
psql "$SUPERUSER_URL" -v ON_ERROR_STOP=1 -f prisma/tests/invariants.sql
```

`migrate deploy` needs the roles created by `docker/postgres/init/01-roles.sh`. `migrate dev` also needs `ALTER ROLE zaki_owner CREATEDB`, on a developer machine only, for its shadow database.

## Adding a table

1. Start from a similar model. A tenant table has `@@id([tenantId, id])`. A company table also has `dossierId`.
2. Relations between tenant tables list `tenantId` first, and `dossierId` when both sides have one. The target then needs `@@unique([tenantId, dossierId, id])`. Write `onDelete: Restrict, onUpdate: Restrict`; use `Cascade` only for the lines of a draft.
3. Amounts and quantities: `@db.Decimal(18, 4)`. Percentages: `(9, 4)`. Exchange and conversion factors: `(18, 8)`. Never `Float`.
4. In the same migration, add by hand what Prisma does not write:
   - `ENABLE` and `FORCE ROW LEVEL SECURITY`, and the `tenant_isolation` and `owner_migrations` policies
   - the grants, with `DELETE` only for working data
   - `trg_append_only`, `trg_freeze` or `trg_freeze_child`, if the rows are facts
5. Run the tests. They fail if a tenant table has no row-level security or a foreign key forgets the tenant.

Express uniqueness over a nullable column as an expression index. Prisma ignores those; it would try to drop a plain partial index.

## Working with the triggers

- Insert a document as `DRAFT` with its lines, take its number, insert the chain entry, then update it to `VALIDATED`, all in one transaction. Documents received from a van follow the same path.
- Use `FOR NO KEY UPDATE` for row locks. `FOR UPDATE` deadlocks with foreign key checks.
- Because several relations share `tenantId`, use Prisma's unchecked inputs (`tenantId`, `partnerId`...) rather than nested `connect`.

| SQLSTATE | Meaning |
|---|---|
| `ZK001` | Append-only table |
| `ZK002` | Validated or closed record |
| `ZK003` | Published legal ruleset |
| `ZK004`, `ZK005` | Unbalanced entry; accounting period not open |
| `ZK010` to `ZK013` | Hash chain, chained rows, tenant seal |
| `ZK020`, `ZK021` | Numbering series; number, gap or date |
| `ZK030` to `ZK033` | Incomplete document; excessive avoir; stock without operation; G50 already filed |
| `ZK040` | Row managed by the customer's own server: read-only here |
| `ZK041` | Table or column that this release does not know: update this side first |
| `ZK042`, `ZK043` | Replicated change of another tenant; change of a row that is missing |
| `ZK044` | First filling of an installation that is already in use |
