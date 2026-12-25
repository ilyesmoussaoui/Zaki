# @zaki/super-admin

Vendor control plane. Built and served only on the cloud installation, at `/super-admin/`.

| Command | Use |
|---|---|
| `pnpm dev` | Against the API on port 3000 |
| `pnpm dev:mock` | Invented customers in the browser, no server. Any email and password, then any six digits. An email starting with `nouveau` shows the authenticator enrolment. |

The customer preview draws from `packages/ui/src/surface.ts`, the same list the ERP uses, so it shows what the customer will really get.
