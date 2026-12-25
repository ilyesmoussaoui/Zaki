# sales-reports

`sales-reports/` answers `/reports/sales` and `/reports/margins`, for a month or a year, by
client, product, family, sales person or depot. They come with `wholesale_core`, whether or not
the owner's dashboard was bought, and follow the definitions of the [owner's dashboard](../owner/README.md).

- The headline is before tax; `turnoverTtc` is the dashboard's figure.
- A running period is compared with the same days of the one before.
- The sales report carries no cost. Margins ask for `inventory.cost.read`.
- Totals come from the documents, rows from their lines, and both add up to the same amount.
- Bonus goods weigh on the product that earned them, and are not a quantity sold.
- Sold under cost: every invoiced line, also when the invoice comes from a delivery note.
