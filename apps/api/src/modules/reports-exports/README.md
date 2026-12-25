# reports-exports

The DGI export pack ([fiscal-dz.md](../../../../../docs/spec/fiscal-dz.md), section 11.3). The owner's dashboard, alerts and digest are in [owner/](owner/README.md), the sales and margin reports in [sales-reports/](sales-reports/README.md).

| | |
|---|---|
| Layer | 6 |
| Owns | `audit_exports`, the `zaki_pack_*` SQL functions |

- `pack/tables.ts` names every CSV column and explains it in French and Arabic. The cells come from the `zaki_pack_*` functions **in the same order**: change both together. These functions read the tables of other modules on purpose, like the integrity check does, so that a pack never depends on what a screen shows.
- `pack/build.ts` makes the ZIP. Only records up to the chain heads read at the start are taken, so sales can go on meanwhile.
- `pack/verifier-script.ts` is the program of the offline page. It repeats the hash formulas instead of importing them: a check that shares its code with the product proves less. The tests run it alone, on intact and altered packs.
- Without a PDF service the reports are HTML files with the same content.
- The publisher's commitment (LF 2026, art. 58) is not in the pack: its wording needs a lawyer.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
