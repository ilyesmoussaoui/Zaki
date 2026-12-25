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

## Fields a customer adds

A definition has a key and a type that never change. Retiring it hides it; the stored values stay. The record's own module stores the values in its `custom_fields` column, always through these functions, inside its own transaction:

- `customFieldsToSave(tx, ctx, { entity, input, previous, isDraft })` on every write. It returns the whole column, or throws `request.invalid` with the path `customFields.<key>`.
- `readCustomFields(column)` for every answer, and to copy the values from one document to the next.
- `freezeCustomFields(tx, ctx, { column, client, lines, allowMissing })` when a sales document is validated. It puts the printed labels and values, in both languages, next to the values under `_printed`, so a reprint never changes.

In the contract, the field is `customFields: customFieldsInput` in requests and `customFieldsOutput` in answers. A key that is left out keeps its value, and null empties it. The sales print source passes the raw column on as `customFields`.
