# @zaki/print

Turns a frozen document into a page: A4, A5, or an 80 or 58 mm ticket, in French or Arabic.

**Rule:** it receives a snapshot, never a database handle, and it computes no tax. It does compare the totals with their parts, and refuses to print a document that contradicts itself (`PrintDataError`).

| Import                | For                                                                 | Runs in        |
| --------------------- | ------------------------------------------------------------------- | -------------- |
| `@zaki/print`         | `renderDocument`, the snapshot shapes (`src/model`), the QR proof   | anywhere       |
| `@zaki/print/check`   | Checking a customer's template, the starter layouts, the field list | API            |
| `@zaki/print/node`    | Embedded fonts, PDF through the `renderer` service                  | API            |
| `@zaki/print/thermal` | ESC/POS bytes, a ticket as an image without a server, `printPage`   | browser        |
| `@zaki/print/samples` | Invented documents that add up                                      | tests, preview |

## Templates

HTML and CSS with a small placeholder language. There is no script and no expression.

| Written                                  | Meaning                                                      |
| ---------------------------------------- | ------------------------------------------------------------ |
| `{{buyer.nif}}`                          | A value, always escaped. In text only, never in an attribute |
| `{{t.totalHt}}`                          | A label in the language of the page                          |
| `<tr data-each="lines">`                 | Repeats the element. Inside, fields of the line come first   |
| `data-if="stampDuty"`, `data-unless="…"` | Keeps or drops the element                                   |
| `<div data-slot="proof">`                | A block made by the system: `logo`, `proof`, `signatures`    |
| `{{custom.code_tournee}}`                | A custom field by its key                                    |

A customer's template is untrusted input:

- The page is rebuilt from a list of allowed tags, attributes, CSS properties and values. What is not on the list cannot pass, however it is spelled.
- Every CSS rule is confined to the template, so it cannot hide the registry line, the cancelled mark or the page numbers.
- The page forbids scripts and requests with a Content-Security-Policy, and the renderer has no network.
- A template that leaves out a legal mention is refused. If a real document needs more than the samples showed, the standard layout is printed instead.

Known limit: nothing detects text written in white on white.

## Changing a layout

The layouts are in `src/templates`, the texts in `src/messages.ts`, and what the law asks for in the `legal` list of each view. The tests print every sample on every paper in both languages. Look at the pages too: tests do not see a clipped word.
