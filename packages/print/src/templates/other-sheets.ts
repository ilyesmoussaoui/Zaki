import {
  CUSTOM_FIELDS,
  fact,
  headBlock,
  LOTS,
  n,
  NOTES,
  NUMBER,
  NUMBER_OR_DRAFT,
  partyBlock,
  SHEET_CSS,
  TAIL,
  type TemplateSource,
} from './base.js';

const pair = (label: string, value: string, condition?: string) =>
  `<div class="row"${condition ? ` data-if="${condition}"` : ''}><span>{{t.${label}}}</span>${value}</div>`;
const amount = (label: string, path: string) => pair(label, n(path), path);

export const purchaseSheet: TemplateSource = {
  html: `
<article class="sheet">
${headBlock(
  'company',
  `${NUMBER_OR_DRAFT}
    <div class="dates">
      ${fact('issueDate', 'issueDate')}
      ${fact('expectedDate', 'expectedDate')}
      <p data-each="sources">${n('number')} {{t.dated}} ${n('date')}</p>
    </div>`,
)}
<section class="parties">${partyBlock('company', 'company')}${partyBlock('supplier', 'supplier')}</section>
<table>
  <thead><tr>
    <th scope="col" class="c-ref">{{t.reference}}</th>
    <th scope="col">{{t.description}}</th>
    <th scope="col" class="c-unit">{{t.unit}}</th>
    <th scope="col" class="c-qty r">{{t.quantity}}</th>
    <th scope="col" class="c-price r" data-if="hasPrices">{{t.unitPrice}}</th>
    <th scope="col" class="c-rate r" data-if="hasDiscounts">{{t.discount}}</th>
    <th scope="col" class="c-rate r" data-if="hasPrices">{{t.tva}}</th>
    <th scope="col" class="c-amount r" data-if="hasPrices">{{t.amountHt}}</th>
    <th scope="col" class="c-check" data-unless="hasPrices">{{t.checked}}</th>
  </tr></thead>
  <tbody><tr data-each="lines">
    <td>${n('reference')}<span class="sub" data-if="supplierReference">${n('supplierReference')}</span></td>
    <td>{{description}}${LOTS}</td>
    <td>{{unit}}</td>
    <td class="r">${n('quantity')}</td>
    <td class="r" data-if="hasPrices">${n('unitPrice')}</td>
    <td class="r" data-if="hasDiscounts">${n('discount')}</td>
    <td class="r" data-if="hasPrices">${n('tvaRate')}</td>
    <td class="r" data-if="hasPrices">${n('amount')}</td>
    <td data-unless="hasPrices"></td>
  </tr></tbody>
</table>
<section class="totals" data-if="totalTtc">
  <div></div>
  <div class="sums">
    ${amount('totalHt', 'totalHt')}${amount('totalTva', 'totalTva')}
    <div class="net"><span class="label">{{t.totalTtc}}</span>${n('totalTtc')}</div>
  </div>
</section>
<section class="block" data-if="deliveryAddress"><p><b>{{t.deliveryAddress}}{{t.colon}}</b> {{deliveryAddress}}</p></section>
${NOTES}${TAIL}
</article>`,
  css: `${SHEET_CSS}
.c-ref{width:12%}.c-unit{width:14%}.c-qty{width:9%}.c-price{width:12%}.c-rate{width:8%}.c-amount{width:15%}.c-check{width:18%;padding-inline-start:18px}
`,
};

export const stockSlipSheet: TemplateSource = {
  html: `
<article class="sheet">
${headBlock(
  'company',
  `${NUMBER_OR_DRAFT}
    <div class="dates">
      ${fact('date', 'issueDate')}
      <p data-if="route">{{t.route}}{{t.colon}} <b>{{route}}</b></p>
      ${fact('tourNumber', 'tourNumber')}
    </div>`,
)}
<section class="parties">
  ${partyBlock('company', 'company')}
  <div>
    <h2>{{t.transport}}</h2>
    <p>{{t.from}}{{t.colon}} <b>{{from.name}}</b><span data-if="from.address">{{t.comma}}{{from.address}}</span></p>
    <p>{{t.to}}{{t.colon}} <b>{{to.name}}</b><span data-if="to.address">{{t.comma}}{{to.address}}</span></p>
    <p data-if="transport.driver">{{t.driver}}{{t.colon}} <b>{{transport.driver}}</b></p>
    <p data-if="transport.driverId">{{t.driverId}}{{t.colon}} ${n('transport.driverId')}</p>
    <p data-if="transport.vehicle">{{t.vehicle}}{{t.colon}} ${n('transport.vehicle')}</p>
    <p data-if="transport.authorizationNo">{{t.authorization}}{{t.colon}} ${n('transport.authorizationNo')}<span data-if="transport.authorizationDate"> {{t.dated}} ${n('transport.authorizationDate')}</span></p>
  </div>
</section>
<table>
  <thead><tr>
    <th scope="col" class="c-ref">{{t.reference}}</th>
    <th scope="col">{{t.description}}</th>
    <th scope="col" class="c-unit">{{t.unit}}</th>
    <th scope="col" class="c-qty r">{{t.packages}}</th>
    <th scope="col" class="c-base r">{{t.baseQuantity}}</th>
    <th scope="col" class="c-check">{{t.checked}}</th>
  </tr></thead>
  <tbody><tr data-each="lines">
    <td>${n('reference')}</td>
    <td>{{description}}${LOTS}</td>
    <td>{{unit}}</td>
    <td class="r">${n('packagingQuantity')}</td>
    <td class="r">{{pieces}}</td>
    <td></td>
  </tr></tbody>
</table>
<section class="totals">
  <div></div>
  <div class="sums">
    ${amount('openingCash', 'openingCash')}
    <div class="net"><span class="label">{{t.packages}}</span>${n('totalPackages')}</div>
  </div>
</section>
${CUSTOM_FIELDS}${NOTES}${TAIL}
</article>`,
  css: `${SHEET_CSS}
.c-ref{width:12%}.c-unit{width:16%}.c-qty{width:9%}.c-base{width:15%}.c-check{width:16%;padding-inline-start:18px}
`,
};

/** Fits A5 as well as A4, so a counter can cut a sheet in two. */
export const paymentReceiptSheet: TemplateSource = {
  html: `
<article class="sheet">
${headBlock('company', `${NUMBER}<div class="dates">${fact('date', 'issueDate')}</div>`)}
<section class="who">
  <p class="partner" data-if="partner.name">{{partnerLabel}}{{t.colon}} <b>{{partner.name}}</b></p>
  <p data-if="partner.address">{{partner.address}}</p>
  <p data-if="label"><b>{{t.reason}}{{t.colon}}</b> {{label}}</p>
</section>
<section class="split">
  <div>
    <p><b>{{t.paymentMode}}{{t.colon}}</b> {{payment.mode}}</p>
    <p data-if="payment.reference"><b>{{t.paymentReference}}{{t.colon}}</b> ${n('payment.reference')}</p>
    <p data-if="payment.bank"><b>{{t.bank}}{{t.colon}}</b> {{payment.bank}}</p>
    <p data-if="payment.dueDate"><b>{{t.dueDate}}{{t.colon}}</b> ${n('payment.dueDate')}</p>
    <p data-if="cashier"><b>{{t.cashier}}{{t.colon}}</b> {{cashier}}</p>
  </div>
  <div class="sums">
    ${amount('paidAmount', 'amount')}${amount('stampDuty', 'stampDuty')}${amount('stampCredit', 'stampCredit')}
    <div class="net"><span class="label">{{totalLabel}}</span>${n('total')}</div>
  </div>
</section>
<section class="words">
  <p lang="fr" dir="ltr">{{words.introFr}} <b>{{words.fr}}</b></p>
  <p lang="ar" dir="rtl" class="arabic">{{words.introAr}} <b>{{words.ar}}</b></p>
</section>
<table class="applied" data-if="allocations">
  <thead><tr><th scope="col">{{t.appliedTo}}</th><th scope="col">{{t.date}}</th><th scope="col" class="r">{{t.paidAmount}}</th></tr></thead>
  <tbody><tr data-each="allocations"><td>${n('number')}</td><td>${n('date')}</td><td class="r">${n('amount')}</td></tr></tbody>
</table>
<p class="facts" data-if="unallocated"><b>{{t.unallocated}}{{t.colon}}</b> ${n('unallocated')} {{t.dza}}</p>
<p class="facts" data-if="balanceAfter"><b>{{t.balanceAfter}}{{t.colon}}</b> ${n('balanceAfter')} {{t.dza}}</p>
${NOTES}${TAIL}
</article>`,
  css: `${SHEET_CSS}
.who{padding:14px 0 4px}
.partner{font-size:14px}
.split{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:10px;break-inside:avoid}
.applied{margin-top:16px}
h1{font-size:27px}
h1 .other{font-size:21px}
.tail{grid-template-columns:1fr 1fr}
`,
};

export const customerStatementSheet: TemplateSource = {
  html: `
<article class="sheet">
${headBlock('company', '<div class="dates"><p>{{t.statementPeriod}} <b>{{range}}</b></p></div>')}
<section class="parties">${partyBlock('company', 'company')}${partyBlock('customer', 'customer')}</section>
<table>
  <thead><tr>
    <th scope="col" class="c-date">{{t.date}}</th>
    <th scope="col">{{t.operation}}</th>
    <th scope="col" class="c-doc">{{t.paymentReference}}</th>
    <th scope="col" class="c-date">{{t.dueDate}}</th>
    <th scope="col" class="c-sum r">{{t.debit}}</th>
    <th scope="col" class="c-sum r">{{t.credit}}</th>
    <th scope="col" class="c-sum r">{{t.balance}}</th>
  </tr></thead>
  <tbody>
    <tr class="strong"><td colspan="6">{{openingLabel}}</td><td class="r">${n('openingBalance')}</td></tr>
    <tr data-each="entries">
      <td>${n('date')}</td>
      <td>{{operation}}<span class="sub" data-if="label">{{label}}</span></td>
      <td>${n('reference')}</td>
      <td>${n('dueDate')}</td>
      <td class="r">${n('debit')}</td>
      <td class="r">${n('credit')}</td>
      <td class="r">${n('balance')}</td>
    </tr>
    <tr class="strong"><td colspan="4">{{t.total}}</td><td class="r">${n('totalDebit')}</td><td class="r">${n('totalCredit')}</td><td></td></tr>
  </tbody>
</table>
<section class="totals">
  <div>
    ${pair('creditLimit', n('creditLimit'), 'creditLimit')}
    ${pair('pendingInstruments', n('pendingInstruments'), 'pendingInstruments')}
  </div>
  <div class="sums">
    ${amount('accountBalance', 'accountBalance')}${amount('uninvoicedDeliveries', 'uninvoicedDeliveries')}
    <div class="net"><span class="label">{{closingLabel}}</span>${n('closingBalance')}</div>
  </div>
</section>
<section class="block" data-if="hasAging">
  <h2>{{t.aging}}</h2>
  <table class="aging">
    <thead><tr><th scope="col" class="r">{{t.notDue}}</th><th scope="col" class="r">{{t.days0To30}}</th><th scope="col" class="r">{{t.days31To60}}</th><th scope="col" class="r">{{t.days61To90}}</th><th scope="col" class="r">{{t.over90}}</th></tr></thead>
    <tbody><tr><td class="r">${n('aging.notDue')}</td><td class="r">${n('aging.days0To30')}</td><td class="r">${n('aging.days31To60')}</td><td class="r">${n('aging.days61To90')}</td><td class="r">${n('aging.over90')}</td></tr></tbody>
  </table>
</section>
${TAIL}
</article>`,
  css: `${SHEET_CSS}
.c-date{width:11%}.c-doc{width:17%}.c-sum{width:14%}
.totals .row .n{min-width:104px;text-align:right}
.totals .row{display:flex;justify-content:space-between;align-items:baseline;padding:4px 0;border-bottom:1px solid var(--rule)}
.aging{margin-top:6px}
`,
};

export const zClosingSheet: TemplateSource = {
  html: `
<article class="sheet">
${headBlock(
  'company',
  `${NUMBER}
    <div class="dates">
      ${fact('businessDate', 'businessDate')}
      ${fact('coversFrom', 'coversFrom')}
      <p>{{t.cashbox}}{{t.colon}} <b>{{cashbox}}</b><span data-if="cashier">{{t.comma}}{{cashier}}</span></p>
      ${fact('closedAt', 'closedAt')}
    </div>`,
)}
<section class="columns">
  <div class="sums">
    <h2>{{t.cashMovements}}</h2>
    ${amount('opening', 'cash.opening')}${amount('receipts', 'cash.receipts')}
    ${amount('stampReceived', 'cash.stampDuty')}${amount('refunds', 'cash.refunds')}
    ${amount('expenses', 'cash.expenses')}${amount('supplierPayments', 'cash.supplierPayments')}
    ${amount('transfers', 'cash.transfers')}${amount('otherMovements', 'cash.other')}
    <div class="row strong"><span>{{t.expected}}</span>${n('cash.expected')}</div>
    <div class="net"><span class="label">{{t.counted}}</span>${n('cash.counted')}</div>
    <div class="row strong"><span>{{t.difference}}</span>${n('cash.difference')}</div>
    <p class="facts" data-if="cash.differenceReason">{{t.reason}}{{t.colon}} {{cash.differenceReason}}</p>
  </div>
  <div>
    <h2 data-if="denominations">{{t.denominations}}</h2>
    <table data-if="denominations">
      <thead><tr><th scope="col" class="r">{{t.denomination}}</th><th scope="col" class="r">{{t.count}}</th><th scope="col" class="r">{{t.total}}</th></tr></thead>
      <tbody><tr data-each="denominations"><td class="r">${n('value')}</td><td class="r">${n('count')}</td><td class="r">${n('total')}</td></tr></tbody>
    </table>
  </div>
</section>
<section class="columns">
  <div>
    <h2>{{t.sales}}</h2>
    <table>
      <thead><tr><th scope="col">{{t.tvaRate}}</th><th scope="col" class="r">{{t.baseHt}}</th><th scope="col" class="r">{{t.tvaAmount}}</th></tr></thead>
      <tbody><tr data-each="rates"><td>${n('rate')}</td><td class="r">${n('base')}</td><td class="r">${n('tva')}</td></tr></tbody>
    </table>
    <div class="sums">${amount('totalTtc', 'totalTtc')}${amount('avoirsTtc', 'avoirsTtc')}${amount('documentCount', 'documentCount')}</div>
  </div>
  <div>
    <h2 data-if="otherModes">{{t.otherModes}}</h2>
    <table data-if="otherModes">
      <thead><tr><th scope="col">{{t.mode}}</th><th scope="col" class="c-count r">{{t.count}}</th><th scope="col" class="r">{{t.total}}</th></tr></thead>
      <tbody><tr data-each="otherModes"><td>{{mode}}</td><td class="r">${n('count')}</td><td class="r">${n('total')}</td></tr></tbody>
    </table>
    <h2 class="gap" data-if="series">{{t.series}}</h2>
    <table data-if="series">
      <thead><tr><th scope="col">{{t.first}}</th><th scope="col">{{t.last}}</th></tr></thead>
      <tbody><tr data-each="series"><td>${n('first')}</td><td>${n('last')}</td></tr></tbody>
    </table>
  </div>
</section>
<section class="block sums">
  ${amount('runningTotal', 'runningTotal')}
  <div class="row" data-if="chainRange"><span>{{t.chainRange}}</span><span>{{chainRange}}</span></div>
</section>
${TAIL}
</article>`,
  css: `${SHEET_CSS}
.columns{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:18px;break-inside:avoid}
h2{margin-bottom:6px}
.gap{margin-top:16px}
.c-count{width:22%}
`,
};
