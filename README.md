# Zaki

Multi-tenant ERP for Algerian wholesale and distribution. One codebase and one schema: a vendor control plane switches modules on or off per customer, and a module that is off disappears from the API and the screens.

- [SPEC.md](SPEC.md): how the system works, and the phases
- [docs/spec/contracts.md](docs/spec/contracts.md): the shared decisions
- [docs/spec/fiscal-dz.md](docs/spec/fiscal-dz.md): Algerian fiscal rules
- [AGENTS.md](AGENTS.md): rules for contributors

## Run it

```
cp .env.example .env
./docker/generate-secrets.sh cloud
docker compose up -d --build
docker compose run --rm api node dist/create-owner.js you@example.com "Your name"
```

Then open `/super-admin/` on the address in `.env`. Back up `docker/secrets` offline: it holds the licence signing key.

## Develop

Node 24, pnpm 12, PostgreSQL 18 and Redis 8.

```
pnpm install && pnpm db:generate && pnpm build
export TEST_DATABASE_URL=postgresql://postgres:<password>@localhost:5432/postgres
pnpm typecheck && pnpm lint && pnpm lint:boundaries && pnpm test
```

The tests create and drop their own databases on that server.
