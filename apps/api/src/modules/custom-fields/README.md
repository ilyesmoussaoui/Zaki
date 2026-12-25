# custom-fields

Field definitions, validation of the JSONB values, tenant print templates, and printing itself.

| | |
|---|---|
| Layer | 0 |
| Gated by | `enable_custom_fields`, `enable_custom_print_templates` |
| Owns | custom field definitions, print templates and their versions, `document_prints` |
| First built in | Phase 3 (printing) |

Other modules may import only this folder's `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

## Printing

Standard layouts are part of the core. Only replacing them is a paid feature.

A module makes its documents printable by implementing its line of `PrintSources` (`ports.ts`) and passing it in `app.ts`. Until then the address answers 404. The shapes, and the column each field comes from, are in `packages/print/src/model`.

- The snapshot is read in one transaction, the page is made outside any, and the copy is counted in a second one. A failed PDF therefore does not use up the original.
- On paper, the first print is the original and the next ones carry DUPLICATA. A file to send carries COPIE and does not count.
- Sales documents are counted in `document_prints`, the others in the audit log. Drafts and statements are not counted.
- A reprint of a sales document keeps the layout of its first print, even after the feature is closed.
