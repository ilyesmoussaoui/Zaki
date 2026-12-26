# Algerian fiscal and audit rules

Status: Phase 0, v1, 25 December 2026. Owner: fiscal. Depends on [contracts.md](contracts.md).
Every amount is a decimal, never a float. Amounts are in DZD.

**How sure we are.** Each legal rule carries a grade:

| Grade | Meaning |
|---|---|
| **A** | Found in a copy of the legal text or consolidated code itself |
| **B** | Found only in a professional or press source that cites the article, or only in a bill whose publication in the JO is not checked |
| **C** | Industry practice or general knowledge. No source found |

Legal texts were read through a text-extraction tool, not page by page. The Ministry of Finance and DGI sites refused automated reading, so nobody has compared this file with the Journal officiel (JO). An accountant must do that before the first customer goes live. Sources are listed in section 14.

---

## 1. What the brief got right, wrong or too early

| Brief | Finding | Grade | What we do |
|---|---|---|---|
| LF 2026 arts. 58, 74, 81 on software integrity | **Correct**, in force **1 January 2027** (art. 109). They create art. 51 bis CTCA, art. 20 ter CPF and art. 51 sexies CPF. The law requires data to be unalterable, secured, preserved and archived. It does not name SHA-256 or hash chains; those are our way to comply | A for 51 bis, B for the others | Sections 3, 4, 11 |
| "ISCA" compliance | The law also requires a **written commitment from the software publisher**, or a certificate from an accredited body. The publisher must give the tax administration its code and documentation on request. No ministerial template was found | A / B | Section 11.1 |
| Stamp duty tiers 1 / 1.5 / 2 DA, 5 DA minimum, nothing up to 300 DA | **Correct**, art. 100 of the stamp code as amended by LF 2025 art. 46 | A | Section 6 |
| "Tiered" stamp duty | The rate of the bracket applies to **the whole amount**, not slice by slice. The article does not say so expressly. Secondary sources attribute this reading to DGI circular 14 of 5 March 2025, which we could not open | B | Whole amount, switchable in the ruleset |
| 10,000 DA cap "per LF 2027" | It is in **art. 37 of the bill**. The law was signed on 20 December 2026, but **we found no JO publication** as of 25 December. LF 2025 removed the earlier cap, so there is **no cap in 2025 and 2026** | B until the JO is checked | 2027 ruleset stays a draft until the JO is checked |
| Stamp duty credited back on cash avoirs | **No legal basis found** for reclaiming duty from the State. Art. 18 CTCA allows it for TVA only | none | Credit the client; do not reduce the G50. Section 6.5 |
| 1,000,000 DA cash limit for suppliers | **Correct**: above it, paid in cash, the TVA is not deductible (art. 30 CTCA) and the charge is not deductible (art. 169 CIDTA). Paying the cash into the supplier's bank or postal account avoids this for TVA | A for TVA, B for the charge | Section 5.5 |
| État 104, art. 183 ter, 7 columns | **Correct**. It covers **wholesale** sales. A repealed art. 224 still appears on old forms | A | Section 9 |
| État 104 is annual | True today. **Arts. 16 and 56 of the 2027 bill add a monthly client statement**, filed online, with one line per invoice. The brief does not cover it | A for art. 16, B for art. 56 | Section 9.4 |
| Decree 05-468 requires NIF and AI | The decree lists **RC and NIS**. The NIF is reported to come from law 04-02, where its absence can count as failure to invoice. The AI is practice, not law | A / B | Print all four, section 7 |
| Decree 05-468 field list | The brief **omits** mandatory items: activity, share capital, payment date, and the seller's wet stamp and signature | A | Section 7 |
| BL, then facture récapitulative | Allowed only for **repeat sales to the same client**, with an **express authorisation** from the commerce administration, one invoice per client per month | A | Section 7.4 |
| Rules follow the document's issue date | Not for every tax. TVA on goods follows **delivery**, stamp duty follows **payment**, payroll follows its month | A for TVA, our reading for stamp duty | Section 2.3 |
| No TAP after 2024 | **Correct**, repealed by LF 2024 | B | No TAP line |
| 6-year digital, 10-year accounting retention | Six years: LF 2026 art. 82 (art. 64 CPF). Ten years: commonly cited, not confirmed here | B / C | Keep the longer of the two |

---

## 2. Legal rulesets

### 2.1 Principle
A ruleset is **one complete, frozen snapshot of every rate and parameter for one period**. A new finance law clones the previous snapshot, changes what the law changes, and is published once. Code contains formulas, never rates.

### 2.2 Structure

| Table | Fields |
|---|---|
| `legal_rulesets` | `code` (`DZ-2026`), `version`, `effective_from`, `effective_to` (inclusive, null = open), `status`, `legal_reference`, `content_sha256`, `published_at`, `published_by` |
| `legal_tva_rates` | `code`, `rate`, `is_exempt`, `legal_mention_fr`, `legal_mention_ar` |
| `legal_stamp_brackets` | `lower_exclusive`, `upper_inclusive` (null = no limit), `duty_per_tranche` |
| `legal_irg_brackets` | `lower_exclusive`, `upper_inclusive`, `rate`, monthly amounts |
| `legal_payment_modes` | `mode`, `is_stampable`, `requires_reference` |
| `legal_g50_lines` | `internal_key`, `official_code` (null until known), labels, `position` (section 12.3) |
| `legal_contribution_rates` | `scheme`, `payer` (`EMPLOYEE`, `EMPLOYER`), `rate`, `base_code` |
| `legal_parameters` | `key`, `value_numeric`, `value_text`, `legal_reference`, `confidence` (`A`, `B`, `C`) |

Rules:
1. `DRAFT` → `PUBLISHED` → `SUPERSEDED`. Only a draft can be edited. Published content never changes.
2. No two `PUBLISHED` rulesets may overlap (exclusion constraint on the date range).
3. Only two fields may still change after publication: `status` (to `SUPERSEDED`) and `effective_to` (from null to a date, when the next ruleset is published). A mid-year finance law supersedes the current version with an identical one that ends earlier, then publishes the new ruleset.
4. A correction is a new `version` for the same period. Documents already validated keep the version they used. The platform lists the documents whose result would differ; a human decides on corrections.
5. `content_sha256` is the hash of the canonical form (section 3) of `legal_ruleset.v1`: `code`, `version`, `effective_from`, `legal_reference`, and the arrays `tva_rates`, `stamp_brackets`, `irg_brackets`, `contribution_rates`, `payment_modes`, `parameters` and `g50_lines`, each sorted by its natural key. It leaves out ids, timestamps, titles, `status`, `supersedes_id` and `effective_to`, so closing a period does not change the hash. It appears in every hashed document, so a silently changed rate is detectable.
6. If the needed date has no published ruleset, validation is refused with `RULESET_MISSING`. The engine never falls back to the last known one. **Consequence: a 2027 ruleset must be published before 1 January 2027.** If the JO is still missing that day, publish `DZ-2027` version 1 with the 2026 values, then version 2 once the text is checked.
7. Hybrid nodes receive rulesets signed by the platform and check the signature before use.

### 2.3 Which date selects the ruleset

| Tax | Date used | Why |
|---|---|---|
| TVA on goods | Delivery date (BL date; invoice date when goods leave with the invoice) | Art. 14 CTCA: tax is due on delivery |
| TVA on services | Payment date | Art. 14 CTCA |
| Avoir | The **original** document's ruleset and rates | It cancels what was charged |
| Stamp duty | Date the cash is received | The duty is on the receipt |
| Supplier cash limit | Payment date | It is a condition of payment |
| IRG, CNAS, CACOBATPH | Last day of the payroll month | |
| G50, client statements | Last day of the period | Layout and line mapping |

### 2.4 Seed values

| Parameter | `DZ-2025` | `DZ-2026` | `DZ-2027` (draft) | Grade |
|---|---|---|---|---|
| Effective | 2025-01-01 to 2025-12-31 | 2026-01-01 to 2026-12-31 | 2027-01-01, open | |
| TVA standard / reduced | 19 / 9 | 19 / 9 | 19 / 9 | A (2026) |
| `stamp_exempt_up_to` | 300 | 300 | 300 | A |
| `stamp_tranche_size` | 100 | 100 | 100 | A |
| Duty per tranche, over 300 to 30,000 | 1 | 1 | 1 | A |
| Over 30,000 to 100,000 | 1.5 | 1.5 | 1.5 | A |
| Over 100,000 | 2 | 2 | 2 | A |
| `stamp_minimum` | 5 | 5 | 5 | A |
| `stamp_maximum` | null | null | **10,000** (bill, art. 37) | A (null), B (10,000) |
| `stamp_method` | `WHOLE_AMOUNT` | `WHOLE_AMOUNT` | `WHOLE_AMOUNT` | B |
| `supplier_cash_limit_ttc` | 1,000,000 | 1,000,000 | 1,000,000 | A for TVA, B for charges; seeded as B |
| `tva_catchup_rule` | `DEC20_NEXT_YEAR` | `DEC20_NEXT_YEAR` | `DECEMBER_RETURN_NEXT_YEAR` (bill, art. 53) | A (2026), B (2027) |
| `client_statement_monthly` | false | false | **true** (bill, arts. 16 and 56) | A / B |
| `publisher_commitment_required` | false | false | true | A |
| `g50_due_day` | 20 | 20 | 20 | A |
| IRG scale | section 10 | same | same | A (LF 2022) |
| `snmg_monthly` | 20,000 (C) | 24,000 | 24,000; a rise was announced without an amount | B |
| CNAS employee / employer | 9 / 26 | 9 / 26 | 9 / 26 | B |
| CACOBATPH leave, employer | 12.21 | 12.21 | 12.21 | A (fund's own FAQ) |
| CACOBATPH weather, each side | 0.375 | 0.375 | 0.375 | A (fund's own FAQ) |
| Training tax / apprenticeship tax | not seeded | 1 / 1, half-yearly | 1 / 1 | B |
| `irg_occasional_rate` | 10 | 10 | 10 | A |
| `irg_deductible_schemes` | `CNAS` | `CNAS` | `CNAS` | C |
| `annual_leave_days_per_month` | 2.5 | 2.5 | 2.5 | B |
| `social_due_days` | 30 | 30 | 30 | B |

TVA codes: `TVA19`, `TVA9`, `EXO` (exempt by law) and `FRANCHISE` (buyer entitled to purchase without TVA, supporting document required). A dossier under the single flat-rate tax (`IFU`) cannot charge TVA (art. 64 CTCA); every line uses `IFU_NONE`.

---

## 3. Canonical form

The hash covers a text, so two programs must produce exactly the same text.

1. The payload is a JSON object. Allowed values: string, boolean, null, array, object. **JSON numbers are forbidden.**
2. Object keys are ASCII and sorted by code unit. Arrays keep business order (lines by `line_no`).
3. No whitespace outside strings. Escaping is that of `JSON.stringify`: only `"`, `\` and control characters. Arabic and accents are written directly.
4. Strings are normalised to Unicode NFC. Unpaired surrogates are rejected.
5. Amounts and quantities: exactly 4 decimals (`"1250.0000"`). Rates: 4. Exchange and conversion factors: 8. No `+`, no thousands separator, no `-0.0000`.
6. Counters and sequence numbers: plain digits as strings (`"42"`).
7. Dates: `YYYY-MM-DD`, Africa/Algiers. Instants: UTC with milliseconds, `2027-01-04T08:15:30.120Z`. Truncate to milliseconds before both hashing and storing.
8. UUIDs: lowercase with hyphens. Hashes: 64 lowercase hex characters.
9. An absent value is written as `null`. A key is never dropped.
10. The first-level key `schema` names the layout, for example `sales_document.v1`. Changing a layout creates `v2`; old entries are never rewritten.
11. The exact text is stored in `canonical_text` (`TEXT`, not `JSONB`).

### What each payload contains

| Record type | Contents, besides ids and `schema` |
|---|---|
| `sales_document` | Type, number, series, dates, seller and buyer legal snapshot, authorisation of BL, lines (SKU, label, quantity, unit, price, discount, TVA code and rate, net), totals by rate, TTC, payment terms, links to source documents, reason for an avoir, ruleset code, version and `content_sha256`, user id |
| `purchase_document` | Same shape, supplier's own number, internal number |
| `stock_operation` | Header, movements (product id, because a SKU can be corrected later; lot, quantity, unit cost, value, PMP after). The cost fields are `null` when a van device issues the operation |
| `treasury_transaction` | Method, amount (cash really moved, stamp duty included), reference, allocations, stamp duty (base, tranches, rate, duty before cap, duty), ruleset |
| `daily_closing` | Section 8 |
| `payroll_run` | Period, slips with every rubrique, totals, ruleset |
| `g50_filing` | Period, all lines, credit carried, filing reference |
| `accounting_period_lock` | Period, journal totals |
| `chain_event` | Restore, node retirement, `RECOVERED` import |

**Van costs.** A device never knows costs. After sync, the home node appends its own `COST_ASSIGNMENT` stock operation, with zero quantity, which names each device movement (operation id and line) and gives its unit cost and the PMP after. The device's row keeps its `null` costs for ever, so `ROW_MISMATCH` stays valid. A movement is costed once; a correction is a new operation that names the one it replaces. Margin and stock value reports read the latest assignment, and list movements not yet costed.

Settled amount, print count and cancellation status are **not** hashed: they are derived from other hashed records. Tax entries are not either: the hashed totals by rate and the stamp duty say the same, and the verifier compares both. Uploaded files are represented by their SHA-256.

---

## 4. Hash chain

### 4.1 Formula
`‖` means joining with a single line feed (`\n`), no trailing one. Text is UTF-8. Output is lowercase hex.

```
genesis      = SHA256( "ZAKI-ISCA-1" ‖ "GENESIS" ‖ tenant_id ‖ dossier_id ‖ node_id ‖ chain_id )
payload_hash = SHA256( canonical_text )
record_hash  = SHA256( "ZAKI-ISCA-1" ‖ chain_id ‖ sequence_no ‖ prev_hash
                       ‖ record_type ‖ record_id ‖ occurred_at ‖ payload_hash )
prev_hash    = record_hash of sequence_no − 1, or genesis when sequence_no = 1
```
None of the joined fields can contain a line feed, so the text cannot be ambiguous. No secret is used: anyone can check the chain in a browser.

The entry is written in the validating transaction, under a lock on the chain row. Unique keys: `(chain_id, sequence_no)` and `(chain_id, record_type, record_id)`.

### 4.2 Tenant seal
```
seal_genesis = SHA256( "ZAKI-SEAL-1" ‖ "GENESIS" ‖ tenant_id )
heads_hash   = SHA256( canonical array of {chain_id, record_hash, sequence_no}, sorted by chain_id )
seal_hash    = SHA256( "ZAKI-SEAL-1" ‖ tenant_id ‖ seal_no ‖ prev_seal_hash ‖ sealed_at ‖ heads_hash )
```
Sealed after every daily closing, and at least once a day if any chain moved. The node signs the 32 raw bytes of `seal_hash` with Ed25519. The control plane countersigns and keeps a copy.

### 4.3 What this proves, honestly
- The chain alone detects any **isolated** change, deletion, insertion or reordering.
- Someone with full control of a server could recompute a whole chain. Only the **countersigned seals held elsewhere** and the **hashes printed on customers' papers** expose that. An on-premise install that never connects has the paper proof only, and the product must say so.

### 4.4 Verifier
It runs in the API, as a command, and offline inside the export pack.

| Code | Check |
|---|---|
| `SEQ_GAP`, `SEQ_DUP` | `sequence_no` runs 1, 2, 3… |
| `PREV_MISMATCH` | `prev_hash` equals the previous `record_hash` |
| `PAYLOAD_MISMATCH` | SHA-256 of `canonical_text` equals `payload_hash` |
| `RECORD_MISMATCH` | Recomputed `record_hash` is equal |
| `ROW_MISMATCH` | The business row, serialised again, equals `canonical_text` |
| `ROW_MISSING`, `ROW_UNCHAINED` | Every entry has a row; every validated row has an entry |
| `NUMBER_GAP` | Document numbers are continuous per series |
| `DATE_REGRESSION` | `issue_date` never decreases within a series |
| `RULESET_MISMATCH` | The ruleset hash equals the published one |
| `SEAL_MISMATCH`, `SIGNATURE_INVALID` | Seals and signatures are valid |
| `TOTALS_MISMATCH` | Totals recomputed from the lines are equal. The tax entries and the partners' ledger, which are derived and not hashed, still say what the hashed records say. A filed return still equals its entries, a late entry follows the filing of its own month, and TVA of services follows what is settled |

It runs every night for a company that recorded something, and at least once a week for the others.

The report names the first broken record and never repairs anything. A record whose parts are gone is a finding, not an error. Records without any chain refuse the check with `audit.chain_missing` and block the returns.

### 4.5 Test vectors
Checked with independent Python and Node implementations.

```
tenant_id  0193f000-0000-7000-8000-000000000001
dossier_id 0193f000-0000-7000-8000-000000000002
node_id    0193f000-0000-7000-8000-000000000003
chain_id   0193f000-0000-7000-8000-000000000004
genesis    dd2867ae2b2bb18cccb7d6d277af1a61532a0015101338135f8b29e88003a56c
```
Record 1: `sales_document`, id `0193f000-0000-7000-8000-0000000000a1`, at `2027-01-04T08:15:30.120Z` (shortened payload, for the test only)
```
{"buyer":{"name":"SARL Épicerie El Baraka","name_ar":"البركة","nif":"001216098765432"},"issue_date":"2027-01-04","notes":null,"number":"FAC-2027-000001","schema":"sales_document.v1","total_ttc":"21438.4200","type":"FACTURE"}
payload_hash a292e6974d0a3669c32d3ac8b891da351bc2dc420f344dd20f62d001fab5b105
record_hash  1a36c51a03bfa237bfc9f0f12b9c6339777c29fe67cf2e6d276f9836668eb8c9
```
Record 2: `treasury_transaction`, id `0193f000-0000-7000-8000-0000000000a2`, same instant
```
{"amount":"21438.4200","method":"CASH","schema":"treasury_transaction.v1","stamp_duty":"215.0000","stamp_tranches":"215"}
payload_hash 8911ee7c8be055b3d69f1f939698d8cc7ac7c4a334e3c06b97b977b5e403e383
record_hash  ae91e672cfa185edcb51e32966c85bf8239d2ebd5bdc02bac7d65704bbc7bba8
```
Seal 1 at `2027-01-04T18:00:00.000Z`
```
seal_genesis bf50244efad8468a49d26d74565fb96adc0802a48f33b0ab7b7d849df6c002b0
heads_hash   9d0f7efcd460bfabd747d62d63f5d169b2d7e2fc1903fa5f946048a3172b41f0
seal_hash    3bafef8449ae99298c8a7e58dc96e184cf53629b62026d39a934d17649ffb690
```

---

## 5. Amounts and TVA

### 5.1 Rounding
`R2` rounds to 2 decimals, half away from zero. `R4` does the same to 4. These are the only rounding points:

| Value | Rule |
|---|---|
| Unit price, quantity, PMP, landed cost | `R4` |
| Line net HT | `R2(quantity × unit_price × (1 − discount% / 100))`. Several discounts multiply before rounding |
| Document discount | `R2` of the total, then shared over lines (5.3) |
| TVA | `R2` **once per rate**, on that rate's total HT. Never per line |
| TTC | Sum. No rounding |
| Stamp duty | Exact by construction (multiples of 0.50) |
| IRG, contributions | `R2` on the final figure of each slip |

Stored columns keep 4 decimals, so a rounded line reads `10260.0000`. Rounding lines to 2 means the printed lines add up exactly to the printed total. No source sets a rule for rounding invoices to whole dinars, so we do not round them. If a client pays without the exact centimes, the difference is a treasury entry and the invoice does not change.

### 5.2 Formula
```
HT[r]  = Σ line_net where rate = r
TVA[r] = R2(HT[r] × r / 100)
TTC    = Σ HT[r] + Σ TVA[r]
```
The TVA base includes ancillary charges. It **excludes** discounts, stamp duty, returnable packaging deposits and separately invoiced transport, when shown on the invoice (art. 15 CTCA, A).

Free goods (10+1) are a line with a 100 % discount, so stock and PMP move and the base does not. An accountant must confirm no TVA is due on them.

### 5.3 Document discount
Share the discount over lines in proportion to their net, rounded **down** to the centime. Give the leftover centimes one by one to the lines with the largest remainder, lowest `line_no` first on a tie.

### 5.4 Worked invoice

| Line | Quantity | Unit price | Discount | TVA | Net | Share of 2 % discount | Final net |
|---|---|---|---|---|---|---|---|
| 1 | 120 | 85.5000 | 0 | 19 | 10,260.00 | 205.20 | 10,054.80 |
| 2 | 36 | 142.3750 | 0 | 9 | 5,125.50 | 102.51 | 5,022.99 |
| 3 | 7.250 | 318.4567 | 5 % | 19 | 2,193.37 | 43.87 | 2,149.50 |
| 4 | 24 | 61.2345 | 0 | exempt | 1,469.63 | 29.39 | 1,440.24 |
| Total | | | | | 19,048.50 | 380.97 | 18,667.53 |

TVA 19 % on 12,204.30 = **2,318.82**. TVA 9 % on 5,022.99 = **452.07**. TTC = **21,438.42**.
Paid in cash at once: 215 tranches, stamp duty **215.00**, cash due **21,653.42**.

### 5.5 Deductible TVA
A purchase entry is deductible when all of these hold:
1. The supplier invoice carries TVA and the supplier's identity. Art. 29 CTCA ties deduction to a **supplier statement** filed with the return (A), so NIF, name, address, invoice number, date, HT and TVA are required. The G50 hub produces this statement.
2. The purchase serves taxable sales. A dossier with both taxable and exempt sales uses its yearly **prorata**: `100 × taxable / (taxable + exempt)`, rounded **up** to a whole percent (art. 39, B). The accountant enters it; the system proposes it.
3. The invoice is not above 1,000,000 DA TTC **and** paid in cash. The test is strict: exactly 1,000,000.00 passes.

Cash limit behaviour:
- At payment entry, if the invoice's TTC is above the limit and any part is in cash, show a warning with the TVA and the charge at risk. Suggest a cheque, transfer or cash deposit into the supplier's account. The user may continue, with a reason.
- If TVA was already deducted, a `TVA_REGULARISATION` entry gives it back in the payment's period.
- Part cash, part cheque is treated as cash for the whole invoice. This is the cautious reading; confirm it.

| Invoice TTC | Paid by | TVA deductible |
|---|---|---|
| 1,000,000.00 | Cash | Yes |
| 1,000,000.01 | Cash | No |
| 1,190,000.00 (TVA 190,000) | Cash | No, 190,000 lost |
| 1,190,000.00 | Cash into the supplier's bank account | Yes |

**Catch-up.** Forgotten TVA can be deducted on a later return, shown separately, until **20 December of the following year** (art. 30, A). A March 2026 invoice can be deducted until 20 December 2027. The bill moves this to the December return and adds a 25 % fine if it is not shown separately (B). The hub lists invoices 90, 30 and 7 days before they expire.

### 5.6 Avoirs
- An avoir names one original invoice, a reason and the lines returned. Quantity credited can never exceed quantity invoiced.
- Amounts are computed **cumulatively**, so partial credits always add up to the original:
```
credited_line(q) = R2(line_net × total_quantity_returned / quantity_invoiced) − already credited on the line
credited_TVA[r]  = R2(total HT credited[r] × r / 100) − TVA already credited[r]
```
- TVA is reduced in the period of the avoir. Art. 18 CTCA allows offsetting tax on cancelled or unpaid sales within four years (A).

Line 1 of the invoice above, returned in two parts:

| Avoir | Quantity | HT | TVA | TTC | Stamp credited to client |
|---|---|---|---|---|---|
| 1 | 50 | 4,189.50 | 796.01 | 4,985.51 | 50.00 |
| 2 | 70 | 5,865.30 | 1,114.40 | 6,979.70 | 70.00 |
| Sum | 120 | 10,054.80 | 1,910.41 | 11,965.21 | 120.00 |

---

## 6. Cash stamp duty (droit de timbre)

### 6.1 What it applies to
Each **receipt of cash**, on the amount received, TTC (art. 101: for each act, receipt or discharge). It is not a property of the invoice.

- A credit invoice carries no stamp amount. If "cash" is the planned method, it prints "Droit de timbre dû au règlement en espèces".
- When cash is collected at validation, the invoice prints the duty and the total to pay.
- One cash receipt settling three invoices bears one duty, on the receipt's total.
- Partial payments: each cash receipt is computed alone. Several cash receipts from one client on one day raise a warning, because splitting can lower the duty.
- Cash collected against a BL bears the duty that day, on the driver's receipt. The later invoice shows it as already paid and never charges it again.
- Duty is added on top of the debt. It never reduces the client's balance and never enters the TVA base.

| Method | Duty | Reference required |
|---|---|---|
| `CASH` | Yes | No |
| `CHECK`, `DRAFT` | No | Number, bank, due date |
| `BANK_TRANSFER` | No | Transfer reference |
| `CARD` (CIB, Edahabia) | No | Authorisation number |
| `CASH_BANK_DEPOSIT` | **Yes until confirmed**. The exemption found covers electronic payment; a cash deposit is not one | Deposit slip number |

If a cheque bounces and is replaced by cash, duty applies on the cash.

### 6.2 Formula
```
A        = cash received towards the debt, exact to the centime
if A ≤ 300                     → 0
N        = ceil(A / 100)                     started tranches
rate     = 1 if A ≤ 30,000 ; 1.5 if A ≤ 100,000 ; else 2
duty     = max(5, N × rate)
duty     = min(duty, stamp_maximum)          only if a maximum is set
```
The bracket is chosen on `A`, not on `N × 100`. Upper bounds are inclusive ("over 30,000 up to 100,000").

### 6.3 Boundary table

| A | N | Rate | Duty 2025–2026 | Duty 2027 draft |
|---|---|---|---|---|
| 300.00 | – | – | 0.00 | 0.00 |
| 300.01 | 4 | 1 | 5.00 (minimum) | 5.00 |
| 500.00 | 5 | 1 | 5.00 | 5.00 |
| 500.01 | 6 | 1 | 6.00 | 6.00 |
| 1,001.00 | 11 | 1 | 11.00 | 11.00 |
| 30,000.00 | 300 | 1 | 300.00 | 300.00 |
| 30,000.01 | 301 | 1.5 | 451.50 | 451.50 |
| 100,000.00 | 1,000 | 1.5 | 1,500.00 | 1,500.00 |
| 100,000.01 | 1,001 | 2 | 2,002.00 | 2,002.00 |
| 499,900.01 | 5,000 | 2 | 10,000.00 | 10,000.00 |
| 500,000.01 | 5,001 | 2 | 10,002.00 | **10,000.00** |
| 1,190,000.00 | 11,900 | 2 | 23,800.00 | **10,000.00** |

The jump at each bound is real: one centime above 30,000 costs 151.50 more. The slice-by-slice reading (`stamp_method = MARGINAL`) would give 301.50 instead of 451.50, and 1,352.00 instead of 2,002.00.

### 6.4 When the client hands over a fixed sum
A driver collects 50,000 in cash, duty included. The amount credited to the debt is the largest `A` with `A + duty(A) ≤ cash`:
```
if cash ≤ 300 → A = cash
for N from ceil(cash / 100) down to 1:
    A = min(100 × N, cash − duty(100 × N))
    if A > 100 × (N − 1) → return A
```
The remainder, if any, is change.

| Cash | Credited | Duty | Change |
|---|---|---|---|
| 305.00 | 300.00 | 0.00 | 5.00 |
| 30,400.00 | 30,000.00 | 300.00 | 100.00 |
| 50,000.00 | 49,260.50 | 739.50 | 0.00 |
| 101,800.00 | 100,000.00 | 1,500.00 | 300.00 |

These results match a centime-by-centime search.

### 6.5 Cash refunds
The brief asks for a proportional credit. The client receives it:
```
stamp_credit = R2(original_duty × total TTC refunded in cash / amount of the original receipt) − already credited
```
By default the refund **does not reduce the duty declared on the G50**, because we found no text allowing it. The credit is then a cost for the seller, shown on its own line. `stamp_refund_reduces_g50` (default off) changes this if the accountant confirms a basis. Refunds by cheque or transfer credit no duty.

### 6.6 Reporting
Every duty creates a `STAMP_DUTY` tax entry in the month the cash was received. It feeds the G50 line "droit de timbre sur état". The accounting module posts it as a liability to the State, never as revenue.

---

## 7. Invoices: decree 05-468

### 7.1 Mandatory content

| Item | Source | If missing |
|---|---|---|
| Seller: name, address and contacts, legal form, activity, share capital if any, RC, NIS | Art. 3, A | Validation refused |
| Seller NIF | Law 04-02 art. 34, B | Refused |
| Seller AI | Practice, C | Warning |
| Buyer (business): name, legal form, activity, address, RC, NIS | Art. 3, A | Refused for a wholesale buyer |
| Buyer NIF | Law 04-02 art. 34, B: a fine of 80 % of the amount is cited | Refused for a wholesale buyer |
| Buyer (consumer): surname, first name, address | Art. 3, A | Refused |
| Date and serial number | Art. 3 | Automatic |
| Payment method and payment date | Art. 3 | Refused |
| Description, quantity, unit price HT, total HT | Art. 3 | Refused |
| Nature and rate of each tax. No TVA shown if the buyer is exempt | Art. 3 | Automatic |
| Total TTC in figures **and in words**, after all discounts | Arts. 3 and 5 | Automatic |
| Transport, if neither invoiced separately nor in the price | Art. 7 | Prompt |
| Interest on credit sales, commissions, insurance passed on | Art. 8 | Own line |
| Packaging deposits, disbursements for a third party | Art. 9 | Own line, outside HT |
| Seller's **wet stamp and signature** | Art. 4 | Reserved space on the print |

Art. 11 allows electronic invoices under a joint ministerial order. We found no published order that makes them generally valid. A PDF sent by WhatsApp is therefore a **copy**, and the product must not present it as the legal original.

RC, NIF, NIS and AI are text. Format checks (C, warnings only): NIF 15 or 20 digits, NIS 15 digits, AI 11 digits.

### 7.2 Numbering
- Format `FAC-2027-000001`: type, fiscal year, six digits (seven after 999,999).
- Continuous and chronological within a series (art. 10). The number is assigned at validation, in the same transaction.
- Drafts never have a number, so an abandoned draft leaves no gap.
- The year is that of `issue_date`. The first January invoice starts the new series; a 2026 date is then refused once 2026 is closed.
- Art. 10 says a new invoice book may not start before the previous one is used up. Parallel van series therefore need confirmation.

### 7.3 Cancellation
A validated invoice is never deleted. Cancelling creates a full avoir, and the original reprints with "FACTURE ANNULÉE" diagonally (art. 10, A). The decree does not mention avoirs; their basis is art. 18 CTCA and practice.

### 7.4 BL and facture récapitulative
1. A BL may replace an invoice only for **repeat, regular** sales to the same client (art. 14), under an express authorisation (art. 16). A guide from the commerce administration mentions at least three deliveries a week to that client.
2. The BL prints the authorisation number and date, and the driver's name and **identity card number** (art. 15), plus the content of arts. 3 and 4.
3. The facture récapitulative covers **one client and one calendar month**, is issued once the month ends, and lists each BL number and date (art. 17). BLs from two months cannot be mixed.
4. Without an authorisation on file, a BL may still accompany goods, but the invoice must be issued with it. The system warns when a BL is not invoiced the same day.
5. A van sale to an occasional client is outside art. 14: it needs a real invoice.
6. TVA follows **delivery**: BLs of 5 and 28 January invoiced on 1 February belong to the **January** G50. The hub lists uninvoiced BLs before the period is filed.

Moving goods between a company's own depots, or loading a van, needs a numbered *bon de transfert* that travels with the goods (arts. 12 and 13). A *bon de chargement* prints the same fields.

### 7.5 Amount in words
The amount is the TTC. If cash is collected at once, a second sentence gives the total with stamp duty.

French: "Arrêtée la présente facture à la somme de : …".

| Amount | Text |
|---|---|
| 1.00 | un dinar algérien |
| 71.00 | soixante et onze dinars algériens |
| 80.00 | quatre-vingts dinars algériens |
| 280.01 | deux cent quatre-vingts dinars algériens et un centime |
| 80,000.00 | quatre-vingt mille dinars algériens |
| 21,653.42 | vingt et un mille six cent cinquante-trois dinars algériens et quarante-deux centimes |
| 1,000,000.00 | un million de dinars algériens |
| 2,300,591.95 | deux millions trois cent mille cinq cent quatre-vingt-onze dinars algériens et quatre-vingt-quinze centimes |

Rules: "vingt" and "cent" take an *s* when multiplied and final, and before million or milliard, not before mille. "Mille" never changes. "De" follows a round million or milliard.

Arabic: "أوقفت هذه الفاتورة على مبلغ : …". The counted noun follows the last number: 3 to 10 takes دنانير, 11 to 99 takes ديناراً, 100 and 1,000 take دينار. Units agree in reverse gender. Example: 1,190.50 is "ألف ومائة وتسعون ديناراً جزائرياً وخمسون سنتيماً". The Arabic test list must be written and signed off by a native reader in Phase 3.

---

## 8. Daily closing (Clôture Z)

The law asks for unalterable, secured data. It does not prescribe a Z report; this is our control.

- One closing per head-office cashbox and business day, in order. A van has one per tour, so it can have several on the same day; the closing number gives their order. A day without activity needs none, but the next closing states `covers_from`.
- A cashbox with an unclosed earlier day refuses new cash operations after a grace time set per dossier (default: noon the next day).
- At head office, operations after the closing belong to the next business day. In a van they keep the real day, or the day of its last closing if that is later: moving them to the next day would push a van with two tours a day one day further each day. A closing is never reopened; errors are corrected by a reversal the next day.

Content:

| Group | Fields |
|---|---|
| Identity | Cashbox, business date, `covers_from`, closing number, cashier, closed at |
| Cash | Opening, receipts, stamp duty received, refunds, expenses, transfers, expected, counted by denomination, difference |
| Other methods | Count and total for cheques, drafts, transfers, cards |
| Sales | HT and TVA by rate, TTC, avoirs, number of documents |
| Numbering | First and last number of each series used |
| Running total | Total TTC sold since the cashbox was created, never reset |
| Chain | First and last `sequence_no` covered |

```
expected   = opening + cash receipts + stamp received − refunds − expenses ± transfers
difference = counted − expected            (posted as its own treasury entry, reason required beyond rounding)
opening(n) = counted(n − 1)
running(n) = running(n − 1) + sales TTC of the day − avoirs TTC of the day
```
Example: opening 5,000.00; receipts 21,438.42; stamp 215.00; expense 1,200.00; transfer to bank 20,000.00. Expected **5,453.42**. Counted 5,450.00. Difference **−3.42**.

**Rounding.** Centimes cannot be paid in cash, so each cash movement that has some is settled at the dinar just below or just above. A difference that these centimes can explain needs no reason and is shown as rounding. A larger one is a cash difference. This is a software choice, not a rule of law.

A van closes its own cashbox at the end of its tour, on the device. Its stock count is a separate hashed operation.

---

## 9. Client statements: État 104 (G n° 3)

### 9.1 Rule
Art. 183 ter CIDTA, created by LF 2024 art. 12 (A). Anyone selling **wholesale** files a client statement with the annual return. Wholesale means goods for resale whatever the quantity, goods ordinary consumers do not normally buy, or goods sold at one price for both wholesale and retail.

- Due with the annual return: 30 April, next working day if closed (B). The DGI can extend it.
- Penalties (art. 194, A unless noted): 2 % of yearly turnover if missing (B); 30,000 / 50,000 / 80,000 DA if late by up to one month / two months / more; 1,000 to 10,000 DA per error; 5,000 to 50,000 DA for false data. Not checking a client's RC or NIF is reported as 50 % of each transaction (B).

### 9.2 Columns

| # | Column | Format |
|---|---|---|
| 1 | Name or company name | Text |
| 2 | NIF | **Text** |
| 3 | RC number | **Text** |
| 4 | Article d'imposition | **Text** |
| 5 | Precise address | Text |
| 6 | Sales HT for the calendar year | Number, 2 decimals |
| 7 | TVA invoiced | Number, 2 decimals |

One row per client NIF. Avoirs are deducted. Identity is the latest verified one; a change during the year is listed in the validator. We found no official Excel template: the DGI form is G n° 3 with its continuation sheets G n° 3 bis. The export follows the seven legal columns, and its layout must be compared with the form. Cells are typed as text, and values beginning with `=`, `+`, `-` or `@` are never written as formulas.

### 9.3 Checks before export

| Level | Check |
|---|---|
| Blocks | Missing NIF, RC, name or address; two clients with one NIF; broken hash chain |
| Warns | Missing AI; unusual NIF or RC format; RC or NIF never verified, or verified over 12 months ago; negative total; unfiled G50 in the year |

**Verification log.** The law requires checking the RC on the CNRC site and the NIF on the tax site **before** the sale (art. 183 ter, para. 2, A). Each check stores: identifier, value checked, result, date, user, source, proof file and its SHA-256. Changing the NIF or RC resets the status to unverified. `require_client_rc_nif_verified` blocks the sale.

**Reconciliation.** `Σ column 7 + TVA on sales outside the statement (consumers) = Σ TVA collected on the year's G50s`, after adjusting for entries declared in another year. The tolerance is 0.00, and every difference is listed by document.

### 9.4 Monthly client statement (2027 bill)
Art. 16 of the bill adds a monthly, online statement under a new art. 79 bis CTCA. Reported fine: 100,000 DA (art. 59, B). The filing date was not visible in what we could read. If the JO confirms it, wholesalers owe it **from the first months of 2027**.

Columns, one row per invoice: NIF, name, address, RC, article d'imposition, **DGI registration number ("BP")**, invoice date and reference, sales amount, TVA. The same tax entries feed it. The new data to collect is the client's BP number, so the client form has it from Phase 2.

---

## 10. Payroll rates

### 10.1 Contributions

| Contribution | Employee | Employer | Base | Grade |
|---|---|---|---|---|
| CNAS | 9 % | 25 % + 0.5 % social works + 0.5 % housing fund (FNPOS) = 26 % | Gross subject to contributions | B |
| CACOBATPH paid leave (construction only) | – | 12.21 % | CNAS base | A |
| CACOBATPH bad weather | 0.375 % | 0.375 % | CNAS base | A |
| Training and apprenticeship | – | 1 % + 1 %, half-yearly return | Gross payroll | B |

### 10.2 IRG on salaries
The scale is in `legal_irg_brackets`; the constants below are ruleset parameters (`irg_*`), with fractions stored as text such as `137/51`.

LF 2022 art. 31, art. 104 CIDTA (A). `R` is monthly taxable pay after the employee's CNAS share.

| Monthly slice | Rate |
|---|---|
| 0 to 20,000 | 0 % |
| 20,000 to 40,000 | 23 % |
| 40,000 to 80,000 | 27 % |
| 80,000 to 160,000 | 30 % |
| 160,000 to 320,000 | 33 % |
| Over 320,000 | 35 % |

```
S   = tax by slices
I   = S − min(S, clamp(40 % × S, 1,000, 1,500))
IRG = 0                                  if R ≤ 30,000
    = I × 137/51 − 27,925/8              if 30,000 < R ≤ 35,000
    = I                                  otherwise
Disabled workers and general-scheme pensioners instead:
    = I × 93/61 − 81,213/41              if 30,000 < R ≤ 42,500
Result = R2(max(0, IRG)). Fractions stay exact until the last step.
```
Unlike stamp duty, these rates apply **slice by slice**.

| R | S | Reduction | IRG, employee | IRG, disabled or pensioner |
|---|---|---|---|---|
| 30,000 | 2,300.00 | 1,000.00 | 0.00 | 0.00 |
| 30,001 | 2,300.23 | 1,000.00 | 2.15 | 1.51 |
| 32,500 | 2,875.00 | 1,150.00 | 1,143.20 | 649.11 |
| 34,000 | 3,220.00 | 1,288.00 | 1,699.26 | 964.70 |
| 35,000 | 3,450.00 | 1,380.00 | 2,069.96 | 1,175.10 |
| 42,500 | 5,275.00 | 1,500.00 | 3,775.00 | 3,774.52 |
| 91,000 | 18,700.00 | 1,500.00 | 17,200.00 | 17,200.00 |
| 400,000 | 120,200.00 | 1,500.00 | 118,700.00 | 118,700.00 |

Full slip, gross 60,000.00, all taxable and subject to contributions: CNAS 5,400.00; taxable 54,600.00; IRG 7,042.00; **net 47,558.00**. Employer CNAS 15,600.00. In construction, the employer also pays 7,326.00 for leave and 225.00 for weather.

### 10.3 Bonuses, arrears and allowances

Each rubrique says whether it is subject to contributions and how it is taxed (`irg_rule`).

| Pay | Contributions | Tax | Grade |
|---|---|---|---|
| Salary, monthly bonuses, overtime, absences | Yes | `MONTHLY`: with the salary, by slices | A |
| Bonus not paid every month | Yes | `OCCASIONAL`: `irg_occasional_rate` (10 %) of the bonus net of CNAS, no reduction. LF 2022 art. 31, art. 104-II-3-b CIDTA | A |
| Arrears over `n` months | Yes | `BACK_PAY`: `n × (IRG(R + net arrears ÷ n) − IRG(R))`. Art. 128-3 CIDTA | B |
| Meal and transport allowances | No | `MONTHLY` | C |
| Reimbursed expenses | No | `NONE` | B |

Gross 78,000.00 with a quarterly bonus of 18,000.00: CNAS 7,020.00; IRG 7,042.00 + 10 % × 16,380.00 = 1,638.00; net 62,300.00.

`irg_deductible_schemes` names the contributions that reduce taxable pay. It holds `CNAS`; adding `CACOBATPH_WEATHER` also deducts the 0.375 %.

### 10.4 Declarations

| File | Layout from | Grade |
|---|---|---|
| CNAS DAS: `D<yy>E<employer>.TXT` and `D<yy>S<employer>.TXT`, fixed width, amounts in centimes | "Guide télé-déclaration", teledeclaration.cnas.dz | B |
| CACOBATPH DAS: `<employer>_DAS_<year>.txt`, 31 fields and `;` | Manual of the DAS software 1.0.47 | B |
| ATS: the twelve months before the stoppage | Usual content of the form | C |

The CNAS guide does not state padding or encoding. We write numbers with zeros on the left, text with spaces on the right, in capitals without accents, and CRLF line ends. Test one file on the portal before the first real declaration.

Left to confirm with a payroll accountant: the allowances above, whether the 0.375 % reduces `R`, rounding of `R` to 10 DA used in some IRG tables, the contributions of apprentices, `social_due_days` (30), leave of 2.5 days a month taken in calendar days, and the ATS layout.

---

## 11. Integrity law and audit pack

### 11.1 What LF 2026 requires from 1 January 2027

| Article | Requirement | Our answer |
|---|---|---|
| 58 → 51 bis CTCA (A) | A business liable to TVA that records **sales without invoices** in software or a till must show the publisher's commitment, or a certificate | Commitment document, per tenant and version |
| 74 → 20 ter CPF (B) | Businesses with computerised accounts must show the publisher's commitment during an audit | Same |
| 81 → 51 sexies CPF (B) | The **publisher** must hand over code, data, processing and documentation on request | Tagged releases kept for the retention period |
| 82 → 64 CPF (B) | Data, processing and documentation kept in digital form until the end of the 6th year after the year concerned | Retention policy |

Art. 60 of the 2027 bill adds a fine of **500,000 DA per software** for a business that cannot show the commitment, with 60 days to comply (B). Customers will ask for this paper at the first sale. It is a legal commitment by the publisher and must be drafted with a lawyer; the product stores and prints it but does not invent its wording.

### 11.2 Retention
Fiscal data is kept until `max(end of year Y + 6, Y + 10)`. No purge exists in the product. An archived tenant keeps export access. Moving data to cold storage keeps the chain entries online.

### 11.3 Export pack
One action, for a dossier and a date range. The result is a ZIP, usable without our software:

```
README_FR.pdf, README_AR.pdf        how to read and verify
manifest.json                       every file, its size and SHA-256; app version; signature
01_identite/dossier.csv             legal identity over the period
02_documents/ventes.csv, ventes_lignes.csv, avoirs.csv, achats.csv
03_tresorerie/encaissements.csv, timbre.csv, clotures_z.csv
04_stock/mouvements.csv
05_fiscal/tva_ecritures.csv, g50.csv, etat_clients.csv, etat_fournisseurs.csv
06_regles/legal_rulesets.json       every ruleset used, with its hash
07_integrite/chaines.jsonl          canonical text and hashes, one entry per line
07_integrite/sceaux.csv             tenant seals and signatures
07_integrite/rapport.pdf            verifier result and anomalies
07_integrite/verifier.html          offline verifier, no network
08_documentation/dictionnaire.csv   table, column, type, meaning in French and Arabic
08_documentation/traitements.pdf    how amounts, numbers and hashes are computed
08_documentation/engagement_editeur.pdf
```
- CSV: UTF-8 with BOM, `;` separator, `.` decimal, ISO dates, all identifiers quoted. An `.xlsx` twin of each CSV is included for reading.
- The export is allowed when the chain is broken; the report says so on its first page.
- Producing a pack is itself logged. A read-only, expired or archived tenant can always export.

---

## 12. Tax entries and the G50

### 12.1 `tax_entries`
The only source for the G50, client and supplier statements. Append-only; a correction is a new entry with the opposite sign.

| Field | Meaning |
|---|---|
| `kind` | `TVA_COLLECTED`, `TVA_DEDUCTIBLE`, `TVA_REGULARISATION`, `STAMP_DUTY`, `IRG_WITHHELD` |
| `source_type`, `source_id` | The validated record |
| `document_no`, `document_date` | As printed |
| `tva_code`, `rate` | Null outside TVA |
| `base_ht`, `tax_amount` | **Signed**. An avoir is negative |
| `tax_point_date` | Delivery, payment or payroll month (section 2.3) |
| `declared_period` | `YYYY-MM` of the return that carries it |
| `original_period`, `is_late` | For catch-up and entries arriving after filing |
| `is_deductible`, `non_deductible_reason` | `CASH_OVER_LIMIT`, `EXEMPT_USE`, `MISSING_IDENTITY`, `PRORATA`, `EXPIRED` |
| `is_capital_good` | The return separates equipment from goods and services |
| `is_wholesale` | Decides the client statement |
| Partner snapshot | Name, NIF, RC, AI, address, DGI number |
| `ruleset_id` | |

One entry per document, rate and tax point. A facture récapitulative therefore creates entries dated by its BLs.

`declared_period` is the month of `tax_point_date`. If that return is already filed, the entry goes to the next open one with `is_late = true`, and the hub shows it separately. For late **collected** TVA the hub also suggests a corrective return, since penalties may apply.

### 12.2 Computation
```
collected  = Σ TVA_COLLECTED (avoirs negative) + TVA_REGULARISATION to pay back
deductible = Σ TVA_DEDUCTIBLE where is_deductible, × prorata, + catch-up
net        = collected − deductible − credit brought forward
TVA due    = max(0, net) ;  credit carried forward = max(0, −net)
to pay     = TVA due + stamp duty + IRG withheld
```

Example, January 2027:

| Line | Base HT | Amount |
|---|---|---|
| Sales 19 % | 1,000,000.00 | 190,000.00 |
| Sales 9 % | 400,000.00 | 36,000.00 |
| Avoirs 19 % | −50,000.00 | −9,500.00 |
| **TVA collected** | | **216,500.00** |
| Purchases 19 % | 700,000.00 | 133,000.00 |
| Equipment 19 % | 100,000.00 | 19,000.00 |
| Catch-up, November 2026 | 20,000.00 | 3,800.00 |
| Refused: 1,190,000 TTC paid in cash | 1,000,000.00 | 0.00 (190,000.00 lost) |
| **TVA deductible** | | **155,800.00** |
| Credit from December | | 12,000.00 |
| **TVA due** | | **48,700.00** |
| Stamp duty | | 4,215.00 |
| IRG on salaries | | 7,042.00 |
| **To pay** | | **59,957.00** |

### 12.3 The hub
- Due on the 20th of the next month, or the next working day (art. 76, A). A month without activity still needs a nil return (B). Online filing is mandatory under the standard regime since 2026 (LF 2026 art. 111, B).
- States: `OPEN` → `READY` → `FILED`. Filing freezes the lines, records the Jibayatic receipt, adds a `g50_filing` entry to the chain and closes the period to new entries.
- Before `READY`: uninvoiced BLs, unidentified suppliers, cash above the limit, catch-up about to expire, open cash closings, late van data.
- The return must show taxable **and** exempt turnover (art. 76-1, B).
- The product prepares figures. The customer files them on Jibayatic; no public filing interface was found.
- We could not open the current G50 form, so **official line codes are not specified here**. The table `legal_g50_lines` ships with our internal keys and no codes until an accountant supplies the current form: `SALES_TVA19`, `SALES_TVA9`, `SALES_EXEMPT`, `TVA_REGULARISATION`, `DEDUCTIBLE_GOODS_SERVICES`, `DEDUCTIBLE_CAPITAL_GOODS`, `DEDUCTIBLE_CATCHUP`, `CREDIT_BROUGHT_FORWARD`, `TVA_DUE`, `CREDIT_CARRIED_FORWARD`, `STAMP_DUTY`, `IRG_SALARIES`, `OTHER_MANUAL`, `TOTAL_PAYABLE`.
- IBS and IRG instalments, IFU returns and the TLS tax are outside the brief. The worksheet has a manual line for them.

---

## 13. To confirm

### Blocking for 1 January 2027
1. **LF 2027 in the JO.** Compare arts. 16, 37, 53, 56, 59 and 60 with the bill, then publish `DZ-2027`.
2. **Publisher's commitment**: wording, and whether a ministerial template exists. For ilyes and a lawyer.

### For an Algerian accountant
3. Stamp duty rate on the whole amount, and the text of circular 14 of 5 March 2025.
4. Is duty computed per cash receipt rather than per invoice? Does the payment date decide the rate?
5. Can duty be reclaimed from the State after a cash refund?
6. Does cash paid by a client into our bank account bear the duty?
7. Does the 50 DA flat duty of art. 100-II apply to packaging deposits taken in cash?
8. Part cash, part cheque on a supplier invoice above 1,000,000 DA: is the whole TVA lost?
9. TVA in the month of delivery when the facture récapitulative is dated the next month.
10. Free goods (10+1): is any TVA due?
11. Current G50 and G n° 3 / 3 bis forms, line codes and rounding of amounts.
12. How sales to consumers must appear in, or be left out of, the client statement.
13. The items left for payroll in section 10.2, and the CNAS rates against the decrees.
14. The 10-year retention rule and its exact source.

### Imports (`import_d10`), for an Algerian accountant
18. Solidarity contribution on imports: 3 % since 2025 (LF 2025 art. 178, B; another source cites LF 2026 art. 136). Confirm it for 2027. We store no rate: the user copies the receipt.
19. The 2 % advance on goods imported for resale as they are (LF 2022 art. 113) is treated as an asset, never as a cost. Confirm this and the account.
20. Goods and debt are valued at the rate of the invoice. The rate of the declaration only serves duties and import TVA.
21. An exchange difference at payment goes to gain or loss (766, 666) and does not change the cost of the stock.
22. Import TVA is deducted at the date of the declaration, with the declaration as proof. TVA that cannot be deducted joins the cost.
23. The bank domiciliation tax: part of the cost of the goods, or a charge of the month? The user can choose for each charge.
24. Customs value proposed as price plus freight and insurance up to the port. The user can overwrite every amount.
25. Accounts 380 for charges that join the cost, and 444 for the advance.

### For the commerce administration
15. One numbered series per van, for BLs and for invoices.
16. How a van should invoice an occasional client.
17. The BL authorisation procedure in the customer's wilaya.

---

## 14. Sources

| Source | Used for |
|---|---|
| [2027 finance bill, French, Conseil de la nation](https://www.majliselouma.dz/storage/laws/3bc50db2-893b-4ae0-8769-f3d959c73356.pdf), arts. 1 to 42 readable; [Arabic version](https://www.majliselouma.dz/storage/laws/2c449b36-aba4-46a2-8e88-6abc49ccc6ab.pdf), up to art. 51 | Arts. 16 and 37 |
| [Status of LF 2027](https://www.upgrowth.dz/en/algeria-finance-law-2027), 24 December 2026; [signature](https://algerie-eco.com/2026/12/20/le-president-tebboune-signe-la-loi-de-finances-2027/) | Adopted and signed, publication not found |
| [Turnover tax code, 2026 edition](https://a-tla.org/algeria/code-des-taxes-sur-le-chiffre-daffaires) | Arts. 14, 15, 18, 21, 23, 29, 30, 51 bis, 64, 76 |
| [Stamp code, amended to LF 2026](https://onca.dz/uploads/org/reglementation_b8a0dd58b3fe184a.pdf) | Arts. 100 to 106 |
| [Summary of DGI circular 14 of 5 March 2025](https://legal-doctrine.com/en/edition/reamenagement-du-mode-de-calcul-du-droit-de-timbre-de-quittance-une-reforme-fiscale-importante-b8cda97cd9e7d45028f7b4fa96c01bc6); [whole-amount reading](https://suitefacture.com/fr/guide/droit-de-timbre-facture); [other reading noted](https://winalco.dz/actualites/droit-de-timbre-2026-algerie-bareme-especes) | Stamp method |
| [LF 2024, JO copy](https://bdc-lakhdari.com/wp-content/uploads/2024/01/Loi-de-Finance-2024.pdf); [Grant Thornton on LF 2024](https://www.grantthornton.dz/globalassets/1.-member-firms/algeria/media/pdfs/loi-de-finances-2024---grant-thornton-algeria-.pdf) | Arts. 183 ter and 194, TAP |
| [Grant Thornton on LF 2023](https://www.grantthornton.dz/contentassets/353b5f6fc7aa439a82305a5fce438482/les-principales-dispositions-de-la-loi-de-finances-2023.pdf) | Cash limit, art. 169 |
| [LF 2022, Ministry of Finance](https://dgpp.mf.gov.dz/wp-content/uploads/2023/01/LF-2022.pdf) | IRG |
| [LF 2026 key articles](https://www.upgrowth.dz/loi-de-finances-2026-articles-cles-algerie); [software obligations](https://sindansolutions.com/blog/logiciel-caisse-comptabilite-engagement-editeur-2027/); [proposed fine](https://sindansolutions.com/blog/amende-500000-da-logiciel-caisse-loi-finances-2027/) | Section 11 |
| [Decree 05-468, JO copy](https://univ-bejaia.dz/doc/vrdpo2018/Decret%20ex%C3%A9cutif%2005-468.pdf); [invoicing guide, commerce administration of El Tarf](https://www.dcweltarf.dz/fr/images/PDF/guide_de_facturation.pdf); [law 04-02 penalties](https://artec-int.com/fr/insights/mentions-obligatoires-facture-algerie); [bill arts. 53, 56, 59](https://sindansolutions.com/blog/facture-algerie-mentions-obligatoires/) | Sections 5.5, 7 and 9.4 |
| [État 104 guide](https://www.upgrowth.dz/en/etat-104-client-statement-algeria) | Deadline, some penalties |
| [G50 guide](https://winalco.dz/actualites/g50-declaration-mensuelle-impots-algerie); [TVA prorata](https://profitpilot.dz/blog/tva-collectee-deductible-algerie) | Sections 5.5 and 12 |
| [CACOBATPH FAQ](https://www.cacobatph.dz/frequently-asked-questions-faq/?lang=en); [rates table](https://sindansolutions.com/outils/baremes-algerie/) | Section 10 |
