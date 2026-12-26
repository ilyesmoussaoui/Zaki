# SCF accounting

Status: v1, 25 December 2026. Owner: scf-accounting. Depends on [contracts.md](contracts.md).

**How sure we are.** The chart, the statements and the rules were checked against published copies and course material, listed in section 6, read through a text-extraction tool. The order of 26 July 2008 (JO n° 19 of 25 March 2009), which holds the official chart and the statement models, **could not be opened**. Nothing here has been compared with it. An Algerian accountant must go through section 5 before the first customer closes a year.

## 1. How an entry is made

1. A module validates a document and publishes an event in the same transaction.
2. `scf-accounting` keeps every event as an operation to post, also while the books are not open yet.
3. The rules of section 2 turn the operation into balanced pairs. The entry is posted at once when `enable_auto_scf_posting` is on, otherwise it waits for the accountant.
4. An operation that cannot be posted stays in the queue with its reason. It never blocks a sale.

A posted entry never changes. A mistake is corrected by a reversing entry (contrepassation).

| Decree 09-110 of 7 April 2009 | What Zaki does |
|---|---|
| Art. 5: origin, content, account and reference of each entry | Kept on every entry; the origin opens the document |
| Art. 6 and 13: validated entries are final, reminder before closing | Drafts and posted entries are separate; a month with drafts or waiting operations cannot be closed |
| Art. 12: debit equals credit by entry, journal and period; balance against ledger and auxiliaries | Database constraint on each entry, and the controls beside the periods |
| Art. 14: automatic reopening | Closing the year writes the opening entry of the next one |
| Art. 15: export of the entries | CSV files for entries, ledger, balance and journal totals |
| Art. 16: identity, name, date, page and provisional or final on each statement | Head and foot of every printed page |
| Art. 17 and 18: sign-in and event log | `auth-rbac` and the audit journal. Locking a month adds a hash of its entries to the control chain |
| Art. 9: written commitment of the vendor | Not in this module. See [fiscal-dz.md](fiscal-dz.md), section 11.1 |

## 2. Posting rules

A company can change any account of this table for the entries to come. A negative amount swaps both sides, so credit notes and reversals follow the same rule. "By account" means the account comes from the cashbox, bank, expense or pay item.

| Operation | Journal | Part | Debit | Credit |
|---|---|---|---|---|
| Sales | VTE | Marchandises vendues, hors taxe | 411 | 700 |
| Sales | VTE | Prestations facturées, hors taxe | 411 | 706 |
| Sales | VTE | TVA collectée | 411 | 44571 |
| Sales | VTE | Consignes d’emballages | 411 | 4196 |
| Sales | VTE | Rabais accordés par avoir | 709 | 411 |
| Sales to invoice | OD | Marchandises livrées, à facturer | 418 | 700 |
| Sales to invoice | OD | Prestations livrées, à facturer | 418 | 706 |
| Sales to invoice | OD | TVA sur livraisons à facturer | 418 | 4458 |
| Purchases | ACH | Marchandises achetées, hors taxe | 380 | 401 |
| Purchases | ACH | Frais et services achetés | 607 (by account) | 401 |
| Purchases | ACH | TVA déductible | 44566 | 401 |
| Purchases | ACH | TVA déductible sur immobilisations | 44562 | 401 |
| Purchases | ACH | TVA non déductible | 642 | 401 |
| Purchases | ACH | Droit de timbre payé | 6457 | 401 |
| Purchases | ACH | Consignes versées | 4096 | 401 |
| Purchases | ACH | Perte de change sur un fournisseur étranger | 666 | 401 |
| Purchases | ACH | Gain de change sur un fournisseur étranger | 401 | 766 |
| Stock | STK | Entrée en stock | 30 | 380 |
| Stock | STK | Sortie de stock, coût des ventes | 600 | 30 |
| Stock | STK | Manquant d’inventaire | 6571 | 30 |
| Stock | STK | Excédent d’inventaire | 30 | 7571 |
| Stock | STK | Stock initial | 30 | 471 |
| Stock | STK | Correction du coût, stock présent | 30 | 380 |
| Stock | STK | Correction du coût, déjà vendu | 600 | 380 |
| Stock | STK | Consignes d’un client, hors facture | 411 | 4196 |
| Stock | STK | Consignes d’un fournisseur, hors facture | 4096 | 401 |
| Stock | STK | Emballages non rendus par un client | 4196 | 708 |
| Stock | STK | Emballages non rendus à un fournisseur | 658 | 4096 |
| Treasury | CAI or BNQ | Règlement d’un client | 531 (by account) | 411 |
| Treasury | CAI or BNQ | Droit de timbre encaissé | 531 (by account) | 44575 |
| Treasury | CAI or BNQ | Remboursement à un client | 411 | 531 (by account) |
| Treasury | CAI or BNQ | Droit de timbre rendu | 6457 | 531 (by account) |
| Treasury | CAI or BNQ | Paiement d’un fournisseur | 401 | 512 (by account) |
| Treasury | CAI or BNQ | Remboursement d’un fournisseur | 512 (by account) | 401 |
| Treasury | CAI or BNQ | Dépense | 628 | 531 (by account) |
| Treasury | CAI or BNQ | TVA déductible d’une dépense | 44566 | 531 (by account) |
| Treasury | CAI or BNQ | TVA non déductible d’une dépense | 642 | 531 (by account) |
| Treasury | CAI or BNQ | Droit de timbre d’une dépense | 6457 | 531 (by account) |
| Treasury | CAI or BNQ | Virement entre caisses et banques | 512 (by account) | 581 |
| Treasury | CAI or BNQ | Chèque impayé | 411 | 512 (by account) |
| Treasury | CAI or BNQ | Frais bancaires | 627 | 512 (by account) |
| Treasury | CAI or BNQ | Paiement des salaires | 421 | 512 (by account) |
| Treasury | CAI or BNQ | Paiement des impôts | 4455 | 512 (by account) |
| Treasury | CAI or BNQ | Excédent de caisse | 531 (by account) | 7578 |
| Treasury | CAI or BNQ | Manquant de caisse | 6578 | 531 (by account) |
| Treasury | CAI or BNQ | Solde initial | 512 (by account) | 471 |
| Treasury | CAI or BNQ | Autre mouvement | 512 (by account) | 471 |
| Payroll | PAI | Salaires bruts | 631 (by account) | 421 |
| Payroll | PAI | CNAS, part du salarié | 421 | 431 |
| Payroll | PAI | CACOBATPH, part du salarié | 421 | 432 |
| Payroll | PAI | IRG retenu | 421 | 4421 |
| Payroll | PAI | Autres retenues | 421 | 425 |
| Payroll | PAI | CNAS, part de l’employeur | 6351 | 431 |
| Payroll | PAI | CACOBATPH, part de l’employeur | 6355 | 432 |
| Payroll | PAI | Autres charges de l’employeur | 637 (by account) | 428 |
| G50 | OD | TVA collectée déclarée | 44571 | 4455 |
| G50 | OD | TVA déductible déclarée | 4455 | 44566 |
| G50 | OD | TVA déductible sur immobilisations | 4455 | 44562 |
| G50 | OD | Reversement de TVA | 642 | 4455 |
| G50 | OD | Précompte du mois précédent | 4455 | 44568 |
| G50 | OD | Précompte à reporter | 44568 | 4455 |
| G50 | OD | Droit de timbre déclaré | 44575 | 4455 |
| G50 | OD | IRG sur salaires déclaré | 4421 | 4455 |
| G50 | OD | Autres impôts du G50 | 447 | 4455 |

Each cashbox and bank has its own account under 531 (cashbox), 532 (van), 512 (bank), 517 (CCP) or 511 (checks in the portfolio). Transfers pass through 581, which returns to zero.

**Centimes.** Every entry is in centimes, although the average cost of stock has four decimals. Each part of an entry is rounded on its own, so the entry stays balanced. The control of the stock accounts, and the one of account 380, accept a gap no larger than what this rounding can explain and show it as rounding.

**Sales to invoice.** A BL moves its cost to 600 on the day of delivery, but its income is posted with the invoice. Once a month is over, the periods page lists the BLs no invoice covers and proposes one entry on 418, client by client. Nothing is posted until the accountant accepts. Accepting posts the entry on the last day of the month and its reversal on the first day of the next, so that month must be open. A BL still not invoiced a month later is proposed again. If a late BL or an invoice changes the figures after that, only the difference is proposed. Deposits on crates are left out, and so are BLs older than the books. Closing a month does not wait for this entry.

**Stock** is kept as a permanent inventory: a receipt debits 30 against 380, the supplier invoice debits 380, and what stays on 380 is goods received without an invoice, or the opposite. A sale moves its average cost to 600. When a van's cost is known later, it goes to the account of the movement it values.

**G50.** Filing empties the tax accounts of the month into 4455, which then holds what is left to pay. The payment clears 4455.

**Wages.** Payroll already records the wages as a cost. An expense that pays them must name 421, not 631, or they are counted twice. Once a payroll is posted, a control beside the periods warns about any expense on 631.

## 3. Statements

- The balance sheet places every account of classes 1 to 5 on exactly one line, so assets equal liabilities whenever the entries balance.
- Accounts 40 to 47 are read client by client: a client in credit is a debt, never a negative asset.
- The income statement is by nature. The one by function, the cash flow statement, the statement of changes in equity and the notes are **not built**.
- Statements are provisional until every month of the period is locked and nothing waits.

## 4. Lettrage

Automatic lettrage matches lines with the same document reference first, then an amount that occurs once on each side, then all that is left when it adds up to zero. Two equal invoices and one payment are left to a person. A partial lettrage has its own mark.

## 5. For the Algerian accountant to confirm

**The basis**

1. Compare the chart, the names of the accounts and the statement lines with JO n° 19 of 25 March 2009.
2. Balance sheet: 103 and 104 with the reserves; 11 and 12 on "Autres capitaux propres, report à nouveau"; 442 and 43 in "Autres dettes".
3. Opening balances against 471, to be cleared by the accountant's opening entry.

**Sales and cash**

4. Stamp duty collected from the client on 44575 until the G50.
5. Stamp duty credited to a client on a cash refund as our cost, on 6457. Does it reduce the G50 instead?
6. A discount granted by credit note after the invoice on 709.
7. Packaging deposits on 4196 (received) and 4096 (paid). Crates a client never gives back earn their deposit on 708, without TVA: must they be invoiced with TVA instead? Crates we lose from a supplier cost 658.
8. Cash differences on 6578 and 7578.
9. A check we give a supplier reduces the bank on the day we give it.
10. The postal account (CCP) on 517.

**Purchases and stock**

11. TVA that cannot be deducted on 642. Should it be part of the purchase cost?
12. Purchase charges without an account on 607, expenses whose category has no account on 628.
13. Stock differences on 6571 and 7571.
14. Import charges that enter the cost on 380, the advance on income tax paid at customs on 444, and exchange differences on 666 and 766.

**Taxes and payroll**

15. Clearing the month's taxes through 4455, and the "other" amount of the G50 on 447.
16. TVA regularisation (prorata, cash above the limit) on 642.
17. Other deductions from pay on 425.
18. Employer charges the company sets itself on 637 against 428.

**Closing the year**

19. Sales delivered and not invoiced are proposed on 418, with their TVA on 4458 although it already falls due with the delivery (section 2.3 of the fiscal rules). Should it go to 44571 instead?
20. Zaki does not write the rest of the cut-off: 408 for supplier invoices still to come, 37, 486 and 487. The accountant types them as OD entries.
21. Depreciation and income tax are typed as well.

## 6. Sources

- Decree 09-110: JO n° 21 of 8 April 2009, archive.gazettes.africa
- Chart: winalco.dz, *plan comptable SCF Algérie* (PDF); fichier-pdf.fr, *plan comptable algérien SCF*; onca.dz, *plan comptable*
- Statements: ummto.dz, chapter V (PDF); fr.slideshare.net, *Le bilan* (256214835); cosob.dz, El Aurassi, first half of 2026, as a published example
