# Platform kernel

Technical infrastructure. It knows nothing about sales, stock or tax, and imports no module.

| Folder     | Responsibility                                                        |
| ---------- | --------------------------------------------------------------------- |
| `database` | Prisma client, tenant transaction wrapper, row-level security setting |
| `kernel`   | Contracts between the kernel and the modules: context, routes, ports  |
| `cache`    | Redis: cache, counters and messages. Never a source of truth          |
| `http`     | Fastify app, error format, idempotency, entitlement header            |
| `outbox`   | Transactional outbox and event dispatch                               |
| `jobs`     | Repeating jobs of the worker                                          |
| `sync`     | Device registry, envelope intake, change feed, relay                  |
| `storage`  | File storage adapter: local disk or S3                                |
| `config`   | Validated environment settings                                        |
