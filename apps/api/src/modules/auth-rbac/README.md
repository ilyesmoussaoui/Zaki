# auth-rbac

Login, sessions, users, roles, permissions, supervisor PIN approvals, and the vendor's administrator accounts.

| | |
|---|---|
| Layer | 0 |
| Gated by | none, always on |
| Owns | `users`, `roles`, `role_permissions`, `user_roles`, `user_sessions`, `supervisor_approvals`, `platform_users`, `platform_sessions` |
| First built in | Phase 1 |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## What it gives to others

| Export | For |
|---|---|
| `createAuth(...).module`, `.sessions` | The kernel: who is behind a request |
| `requirePermissionOrApproval(tx, ctx, action)` | Any use case that a supervisor may unblock. Returns the supervisor's id to store on the document, or null |
| `provisionTenant`, `verifyFreshTotp`, `issueImpersonationToken` | super-admin |
| `restorePlatformOwner` | The server's command line: the first vendor owner, or one who lost their phone |
| `countActiveUsers` | entitlements, to repair the `max_users` counter |
| `UserQuotaPort`, `ImpersonationPort` | To be implemented by entitlements and super-admin |

## Rules to know before changing it

- **Rights are read at every request.** Nothing is cached, so disabling a user or editing a role works at the next click.
- **Nobody hands out a right they lack**, or manages someone who holds more than they do. `rightsBeyond` in `domain/access.ts` is the only place that decides it.
- **Users and roles belong to the whole tenant.** A right held in one company is not enough: `requireEverywhere` checks this again after the kernel.
- **System roles take their permissions from `packages/contracts`**, not from the database. A new permission therefore reaches every customer with the update. It still needs a migration that adds its row to `permissions`; a test compares the two.
- **To make an action approvable by PIN**, set `approvable: true` on its permission and call `requirePermissionOrApproval` with figures recomputed from the database.
- **Attempts are counted before the secret is checked**, in Redis. Without Redis nobody can log in; open sessions continue.
- **One answer for every failed login.** Do not add a more helpful message.
- Changing `SESSION_SECRET` keeps sessions and passwords, but every PIN and authenticator must be set again.

## Limits

| | Attempts | Window |
|---|---|---|
| Password, per account | 8 | 10 minutes |
| Failed logins, per address | 60 | 10 minutes |
| PIN, per supervisor / per person asking | 5 / 10 | 15 minutes |
| Authenticator code | 5 | 15 minutes |

| Session | Idle | At most |
|---|---|---|
| Customer | 12 hours | 7 days |
| Administrator | 30 minutes | 10 hours |

Temporary passwords last 7 days for customers and 3 for administrators.

## Left for later phases

- Warehouse scope arrives with warehouses, in Phase 2.
- `users.mfa_secret_enc` is unused: only administrators have a second factor.
