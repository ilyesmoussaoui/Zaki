# audit-isca

The integrity chain of [fiscal-dz.md](../../../../../docs/spec/fiscal-dz.md), section 4: hash chains, signed seals and the check that finds tampering.

| | |
|---|---|
| Layer | 0 |
| Gated by | none, always on |
| Owns | chains and their entries, chain events, seals, verification reports |

- `calls.begin` is the first step of every validation, `append` the last. The entry and its row are written in the same transaction, and the database refuses one without the other.
- Each module that validates records gives a `ChainSerializer`, which rebuilds the hashed text from its rows. That is how a changed amount is found, not only a changed hash.
- The check also compares numbering, totals, rulesets, seals and signatures, and `tax_entries` and the partners' ledger with the hashed records they come from (`zaki_audit_derived`, `zaki_audit_returns`). A module that writes a new kind of tax entry adds its rule there. It never repairs anything. It runs every night for a company that recorded something and weekly for the others, and publishes `audit.chain.broken.v1`.
- Seals are signed after each daily closing. Only a countersigned seal proves that a server's owner did not rewrite the whole chain.
- The publisher's signed commitments are read here, because this is where a customer looks for proof. `super-admin` writes them.
- `evidence` gives the export pack its proof.

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).
