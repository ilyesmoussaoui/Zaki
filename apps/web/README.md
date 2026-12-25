# @zaki/web

Client ERP, for the browser and inside the Tauri desktop shell. Served at `/`.

| Command | Use |
|---|---|
| `pnpm dev` | Against the API on port 3000 |
| `pnpm dev:mock` | Invented company in the browser, no server. `?plan=essentiel\|pro\|tout` changes what was bought, `?etat=normal\|lecture\|support\|grace\|deconnecte` how the account stands. Passwords `provisoire`, `bloque` and `incorrect` show the special cases of the login. |

**Adding a screen:** see "Adding an area" below. Menu, address, Alt keys and Ctrl+K follow from `packages/ui/src/surface.ts`. Declare the keys of a screen with `useShortcuts`; they appear in the bottom bar.

**The main button** is a `PrimaryAction`, one per screen: F9 to finish, `combo="F3"` to start something new. A document that prints adds `PrintAction` from `src/shared/printing.tsx` (Ctrl+P); the paper and language chosen are kept per workstation.

Buttons that write are shown only when `useSession().can(endpoint)` allows the call. The API still decides.

## Adding an area

One folder per area, so that several teams can build screens at the same time.

1. `packages/ui/src/surface.ts`: add the page, and remove its `phase` once the screen exists. Its name goes in `packages/i18n/src/surface.ts`. Menu, address, search and gating follow from there.
2. `src/<area>/index.ts`: export `Record<page path, lazy(screen)>` and spread it in `src/areas.ts`. A screen also answers the addresses under its page, such as `/sales/invoices/:id`.
3. `src/<area>/messages.ts`: `export const { catalogs, useT } = defineAreaMessages(fr, ar)`. A test checks every `messages.ts`.
4. `mock/<area>.ts`: export a `MockArea` with `route(endpoint, handler)` for each call, and add it to `AREAS` in `mock/install.ts`. Requests and answers are parsed with the contract.

Screens never test a module. Use `useSession().can(endpoint)` for a button and `allows` with a gate from `surface.ts` for a column or a panel.
