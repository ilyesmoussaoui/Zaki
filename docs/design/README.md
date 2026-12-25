# Zaki design system

Status: approved by ilyes on 2026-12-25 as the base for Phase 1. Live canvas: https://claude.ai/artifact/3917nT45yLVwcNoRz7P8Et

| Folder | Holds |
|---|---|
| `tokens.json`, `tokens.css` | Colours, type and sizes. The only place values are defined |
| `screens/` | A picture of every screen |
| `mockups/` | The same screens as plain HTML, to inspect in a browser |
| `canvas/` | Source of the live canvas, including the interactive Super-Admin page |

All names, identifiers, prices and TVA rates in the mockups are invented.

## The idea: every document has its own paper colour

Multi-part paper forms give each copy a colour. Zaki does the same on screen. A tab or a chain step carries the colour of its document.

| Document | Token | Document | Token |
|---|---|---|---|
| Devis | `devis` green | Facture | `sheet` white, ink border |
| Bon de commande | `bc` blue | Avoir | `avoir` pink |
| Bon de livraison | `bl` yellow | Bon de transfert | `transfert` buff |

- The document name is always written beside its colour.
- These colours never mean a status. The one exception is `bl` yellow, which is also the background of the "offline" banner.
- `carbon` is the only action colour. One filled button per screen.
- `carbon-soft` and `carbon-mid` are for the marks of a chart only, never for text or a button.
- `stamp` red is for errors, unpaid items and FACTURE ANNULÉE.

## Type and figures

- IBM Plex Sans for French and English, IBM Plex Sans Arabic for Arabic, IBM Plex Sans Condensed for every figure, reference and key. Ship them with the app: on-premise installs may have no internet.
- Amounts: `400 671,50`. Non-breaking space for thousands, comma for decimals, two decimals. Quantities have no trailing zeros.
- Numbers reach the UI as decimal strings and are formatted as strings. Never pass them through `Number`.
- NIF, NIS, RC and AI are text. Leading zeros always show.
- Smallest label is 12.5 px on a PC, 13 px on a phone and 12 px on A4.

## Arabic

- The layout mirrors through `dir="rtl"` and CSS logical properties (`margin-inline-start`, never `margin-left`).
- Digits stay 0 to 9. Each number is wrapped in an isolated left-to-right span, so a minus sign or `%` never jumps sides.
- Numeric columns align on their **right** edge in both languages, with `text-align: right` and not `end`. Otherwise decimals stop lining up in Arabic.
- No letter-spacing on Arabic. Headings need a line height of about 1.3.
- F-keys keep their names and their order from the reading edge.

## Keyboard

| Key | Does |
|---|---|
| F2 | Search an item |
| F4 | Find a client |
| F6 | Switch unit |
| F7 | Choose a lot (`batch_fefo` only) |
| F8 | Line discount |
| F9 | Validate and print |
| Enter | Confirm the cell; on the last cell, add a line |
| Tab, Shift Tab | Next or previous cell |
| Delete | Remove the line, drafts only |
| Esc | Close the list or panel |

- The keys that work right now are printed along the bottom of the screen.
- Only F2, F4 and F9 come from the brief. F6, F7 and F8 are proposals.
- A scan goes to the item search whichever cell has focus. Tell a scanner from typing by its speed and its final Enter.
- In a browser, call `preventDefault` on these keys. Focus is always visible: 2 px `carbon` outline.

## Switched-off modules

- A disabled module is **absent**. No grey item, lock icon or upsell.
- Menu entries, grid columns, F-keys, filters, print fields and dashboard blocks all go, and the layout closes the gap. Grid column widths are shares, so the remaining columns widen.
- Build menus, columns and keys from one registry filtered by the entitlement snapshot. Do not scatter `if` checks.
- Compare `screens/Main.png` with `screens/FactureEssentiel.png`: same invoice and totals, without lots, depot, deposits, routes and the owner view.
- Super-Admin shows the effect before it is applied, plus the blockers and warnings from the preflight in `contracts.md` section 9.

## Cost and margin

- PMP and margin show only to users with a cost-viewing permission. This covers the PMP column in the F2 list, the margin label on a line, and margins on the owner dashboard.
- Without it they are absent and the column closes up, as for a disabled module. The API omits the values too.
- A line below the minimum margin still turns amber, with "Prix à vérifier" in place of the margin.

## States

| State | What the user sees |
|---|---|
| Draft | "Brouillon. Le numéro est attribué à la validation." No number is shown |
| Validated | No edit action. The only correction is "Créer un avoir" |
| Cancelled | FACTURE ANNULÉE across the page, plus the number of the avoir |
| PC without its server | Yellow banner. F9 becomes "Garder le brouillon" |
| Van without network | Yellow banner with the count of documents waiting. Selling continues |
| Below minimum margin | Amber row with the margin written on it |
| Free goods | Green row, zero amount, "10+1 gratuit" |
| Blocked line | Red row with the reason |
| Loading | Previous rows stay, with a thin bar on top |
| Empty | One sentence on what will fill the list |

Colour is never the only signal: each state also has words.

## Printed documents

Rules come from `docs/spec/fiscal-dz.md` section 7. The layout consequences:

- The total TTC is written in words first. When cash is collected at once, a second sentence gives the total with stamp duty.
- Free goods keep their normal unit price with a 100 % discount.
- Each BL number is printed with its date.
- Transport has its own line. Returnable packaging deposits have their own line under the TTC, outside the HT total.
- A credit invoice shows no stamp amount. It prints "Droit de timbre dû au règlement en espèces".
- Keep at least 170 x 80 px empty for the seller's stamp and signature.
- A van BL adds the authorisation number and date, the driver's name and identity card number.

## Speed

- No decorative motion, shadows only on the search list, no blur.
- Virtualise any list over 100 rows. Target: a keystroke in the grid paints within 50 ms on an average office PC.

## Not designed yet

Thermal receipt, template editor, payroll and accounting. They come with their phases and reuse these parts.
