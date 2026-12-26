# super-admin

The vendor's control plane, `/platform/v1`: customers and their companies, subscriptions and payments, presets and overrides, licences, legal rulesets, support access. The formats are in [platform.ts](../../../../../packages/contracts/src/platform.ts).

| | |
|---|---|
| Layer | 6 |
| Gated by | cloud installation only |
| Owns | `plans`, `plan_prices`, `subscriptions`, `subscription_payments`, `impersonation_sessions`, `publisher_commitments`, `legal_rulesets` and its tables; writes `tenants`, `presets`, the override tables, and a customer's first `dossiers`, `establishments` and cloud node |
| Uses | `entitlements` (rights, quotas, licences), `auth-rbac` (first owner, authenticator codes) |
| First built in | Phase 1 |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## Wiring

`createSuperAdmin(deps)` returns the module. `impersonationPort({ db })` is separate because auth-rbac needs it first, and super-admin needs auth-rbac.

## Rules worth knowing

- **One lock order.** Every change to a customer starts with `lockTenant`, then `db.setTenant`, then quotas. `version` in the body tells apart two administrators on the same page.
- **A preview is the change itself, rolled back.** `rehearse` runs it in a transaction and undoes it, so the two cannot disagree. Applying needs the `previewToken`, which stops matching as soon as any row behind it changes.
- **Money.** Recording a payment renews nothing; confirming it with `settlesPeriod` does. Periods are counted from the first day of the subscription, so short months do not shift the dates.
- **Nobody is suspended by a program.** The hourly job marks unpaid customers `PAST_DUE`. They keep working, and `/renewals` shows whose grace period has ended. An administrator decides.
- **Support access** lasts 30 minutes, is read-only at the database role, and appears in the customer's own journal with the agent's name and reason.

## The publisher's commitment

`publisher_commitments` holds the signed PDF of LF 2026, art. 58: one per customer and version. A row is final, so a mistake is corrected by the next version. The document never comes from us: a lawyer writes it, and the vendor signs and uploads it. A customer with their own server receives the row in the bundle, then the document through `serverLink.readFile`; one who only uses a USB key does not, and is given the paper.

## Legal rulesets

1. A ruleset is edited as a draft. Its SHA-256 identifies the exact content.
2. An administrator approves that hash, with the source they checked and an authenticator code. Editing the draft voids the approval. Approvals live in the append-only platform journal.
3. Publishing needs a second person, unless the vendor has only one administrator. It ends or replaces the rulesets already in force so that every day has exactly one, and refuses to leave a day without any.
4. Published content is never edited. A correction is the next version of the same code; a change of law during the year is a new code.

Not covered yet: listing the documents whose totals a correction would change. No document exists before Phase 3.
