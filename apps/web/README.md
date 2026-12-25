# @zaki/web

Client ERP, for the browser and inside the Tauri desktop shell. Served at `/`.

| Command | Use |
|---|---|
| `pnpm dev` | Against the API on port 3000 |
| `pnpm dev:mock` | Invented company in the browser, no server. `?plan=essentiel\|pro\|tout` changes what was bought, `?etat=normal\|lecture\|support\|grace\|deconnecte` how the account stands. Passwords `provisoire`, `bloque` and `incorrect` show the special cases of the login. |

**Adding a screen:** the page is already in `packages/ui/src/surface.ts` with its module, flag or permission. Write the component in `src/screens/` and add its path to `SCREENS` in `src/shell/shell.tsx`. Menu, address, Alt keys and Ctrl+K follow by themselves. Declare the keys of the screen with `useShortcuts`; they appear in the bottom bar.

Buttons that write are shown only when `useSession().can(endpoint)` allows the call. The API still decides.
