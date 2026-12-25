# fiscal-dz

Everything the tax law asks for: rates by date, legal numbers, tax entries, G50, État 104 and the monthly statements. The rules are in [fiscal-dz.md](../../../../../docs/spec/fiscal-dz.md), the calculations in `packages/fiscal-engine`.

| | |
|---|---|
| Layer | 0 |
| Gated by | none, always on |
| Owns | legal rulesets, numbering series, tax entries, G50 filings, tax statements, prorata |

- `fiscalDz` is what other modules call while they validate a document. `createFiscalDz(deps)` serves the screens.
- `recordTax` is the only way into `tax_entries`. It chooses the return that carries the tax and decides whether TVA on a purchase is deductible.
- Returns and statements are **read from the entries until they are filed**, then from their frozen lines. A filed one never changes: `rectify` opens the next revision.
- The credit runs from month to month, starting at the last filed return, so only the first month accepts a typed credit.
- A module that knows something that matters before filing adds a `DeclarationProbe` in app.ts.
- No rate, deadline or limit is in the code. The rulesets ship as drafts, and nothing legal can be validated until one is published for the date.
- Deadlines skip Fridays, Saturdays and holidays with a fixed date. Religious holidays are not known in advance, so the real deadline can only be later.

Tests that need the real hash chain are in `src/testing/g50.test.ts` and `statements.test.ts`.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
