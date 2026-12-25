# @zaki/ui

Design system components and tokens from docs/design/, including keyboard and RTL behaviour.

**Rules**

- Logical CSS properties only. Colours only from `docs/design/tokens.css`.
- No business logic. Components make no API calls; `@zaki/ui/data` holds the query hooks both apps share.
- `src/surface.ts` lists every section, page, invoice column and entry key of the ERP with what each one needs. The menu, the routes, the keys, the Ctrl+K search and the Super-Admin preview all read that list. A component never asks whether a module is on.

| Import | Content |
|---|---|
| `@zaki/ui` | Components, keyboard, surface list |
| `@zaki/ui/data` | `createQueryClient`, `createApiHooks` |
| `@zaki/ui/testing` | An API answering from memory, checked against the shared contract |
| `@zaki/ui/styles.css` | Tailwind theme, tokens and fonts |

`<figure>`-like elements (`Figure`, `Kbd`) set their own left-to-right direction, so a logical margin placed on them points the wrong way in Arabic. Put the spacing on their parent.
