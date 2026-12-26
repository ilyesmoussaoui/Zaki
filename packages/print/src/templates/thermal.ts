import { n, type TemplateSource } from './base.js';

/** One pixel is one dot of the print head. Two weights and thick rules, no tint. */
const THERMAL_CSS = `
p,h1,dl,dd{margin:0}
.center{text-align:center}
.company{font-size:34px;font-weight:700;line-height:1.25}
.small{font-size:21px}
h1{font-size:32px;font-weight:700;line-height:1.3;margin-top:12px;padding-top:8px;border-top:3px solid var(--ink)}
.number{font-size:32px;font-weight:700}
.party{margin-top:10px;padding-top:8px;border-top:2px solid var(--ink)}
.ids{display:flex;flex-wrap:wrap;gap:0 18px;font-size:21px}
.lines{margin-top:10px;border-top:3px solid var(--ink)}
.line{padding:6px 0;border-bottom:2px dotted var(--ink)}
.row{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.name{font-weight:700}
.sums{margin-top:8px}
.strong{font-weight:700}
.net{border:4px solid var(--ink);padding:6px 10px;margin-top:8px;font-weight:700}
.net .n{font-size:38px}
.words{margin-top:12px;font-size:22px}
.words p{margin-top:4px}
.facts{margin-top:10px}
.proof{margin-top:16px}
`;

const id = (party: string, field: string) =>
  `<span data-if="${party}.${field}">{{t.${field}}} ${n(`${party}.${field}`)}</span>`;
const ids = (party: string) =>
  `<div class="ids">${['rc', 'nif', 'nis', 'ai'].map((field) => id(party, field)).join('')}</div>`;

const company = (party: string) => `
<header class="center">
  <div data-slot="logo"></div>
  <p class="company"><span data-if="${party}.legalForm">{{${party}.legalForm}} </span>{{${party}.name}}</p>
  <p data-if="${party}.activity">{{${party}.activity}}</p>
  <p>{{${party}.address}}</p>
  <p data-if="${party}.phone">{{t.phone}} ${n(`${party}.phone`)}</p>
  <p class="small" data-if="${party}.capital">{{t.capital}} ${n(`${party}.capital`)} {{t.dza}}</p>
</header>
${ids(party)}`;

const row = (label: string, path: string, tone = '') =>
  `<div class="row${tone}" data-if="${path}"><span>{{t.${label}}}</span>${n(path)}</div>`;

const WORDS = `
<section class="words">
  <p lang="fr" dir="ltr">{{words.introFr}} <b>{{words.fr}}</b></p>
  <p lang="ar" dir="rtl">{{words.introAr}} <b>{{words.ar}}</b></p>
</section>`;
const PROOF = `
<div data-slot="signatures"></div>
<div class="proof" data-slot="proof"></div>`;

export const salesThermal: TemplateSource = {
  html: `
<article>
${company('seller')}
<h1 class="center">{{title}}</h1>
<p class="number center" data-if="number">${n('number')}</p>
<p class="center strong" data-if="draftNotice">{{draftNotice}}</p>
<p class="center">${n('issueDate')}</p>
<p class="center" data-if="validUntil">{{t.validUntil}} ${n('validUntil')}</p>
<p class="center" data-if="period">{{period}}</p>
<p class="center" data-if="corrects.number">{{t.corrects}} ${n('corrects.number')} {{t.dated}} ${n('corrects.date')}</p>
<p class="center" data-each="sources">${n('number')} {{t.dated}} ${n('date')}</p>
<section class="party">
  <p>{{t.buyer}}{{t.colon}} <b><span data-if="buyer.legalForm">{{buyer.legalForm}} </span>{{buyer.name}}</b></p>
  <p data-if="buyer.activity">{{buyer.activity}}</p>
  <p>{{buyer.address}}</p>
  ${ids('buyer')}
</section>
<section class="lines">
  <div class="line" data-each="lines">
    <p class="name">{{description}}<span data-if="isFree">{{t.comma}}{{t.free}}</span></p>
    <p class="small" data-if="unit">{{unit}}</p>
    <p class="small" data-each="lots">{{t.lot}} ${n('code')} ${n('expiry')}</p>
    <div class="row"><span><span class="n">{{quantity}} × {{unitPrice}}</span><span data-if="discount"> · <span class="n">-{{discount}}</span></span> · {{t.tva}} ${n('tvaRate')}</span><b>${n('amount')}</b></div>
  </div>
</section>
<section class="sums">
  ${row('linesTotal', 'linesTotal')}${row('globalDiscount', 'globalDiscount')}
  ${row('totalHt', 'totalHt')}
  <div class="row" data-each="taxes"><span>{{t.tva}} ${n('rate')} · ${n('base')}</span>${n('amount')}</div>
  ${row('totalTva', 'totalTva')}${row('totalTtc', 'totalTtc', ' strong')}${row('stampDuty', 'stampDuty')}
  <div class="row" data-each="deposits"><span>{{label}} <span class="n">{{quantity}} × {{unitDeposit}}</span></span>${n('amount')}</div>
  <div class="row net"><span>{{netLabel}}</span>${n('netPayable')}</div>
  ${row('prepaid', 'prepaid')}${row('leftToPay', 'leftToPay', ' strong')}
</section>
<p class="small" data-each="exemptions">{{t.exemption}}{{t.colon}} {{reason}}</p>
<section class="facts">
  <p data-if="avoirReason">{{t.reason}}{{t.colon}} {{avoirReason}}</p>
  <p data-if="payment.mode">{{t.paymentMode}}{{t.colon}} <b>{{payment.mode}}</b> ${n('payment.reference')}</p>
  <p data-if="payment.date">{{payment.dateLabel}}{{t.colon}} ${n('payment.date')}</p>
  <p data-each="prepayments">{{t.prepaidBy}}{{t.colon}} ${n('number')} {{t.dated}} ${n('date')}</p>
  <p data-if="stampNotice">{{stampNotice}}</p>
</section>
<section class="words">
  <p lang="fr" dir="ltr">{{words.introFr}} <b>{{words.fr}}</b></p>
  <p lang="fr" dir="ltr" data-if="words.netFr">{{words.netIntroFr}} <b>{{words.netFr}}</b></p>
  <p lang="ar" dir="rtl">{{words.introAr}} <b>{{words.ar}}</b></p>
  <p lang="ar" dir="rtl" data-if="words.netAr">{{words.netIntroAr}} <b>{{words.netAr}}</b></p>
</section>
<section class="facts" data-if="transport.isPresent">
  <p data-if="transport.driver">{{t.driver}}{{t.colon}} {{transport.driver}}</p>
  <p data-if="transport.driverId">{{t.driverId}}{{t.colon}} ${n('transport.driverId')}</p>
  <p data-if="transport.vehicle">{{t.vehicle}}{{t.colon}} ${n('transport.vehicle')}</p>
  <p data-if="transport.authorizationNo">{{t.authorization}}{{t.colon}} ${n('transport.authorizationNo')} ${n('transport.authorizationDate')}</p>
</section>
<p class="facts" data-each="customFields">{{label}}{{t.colon}} {{value}}</p>
<p class="facts" data-if="notes">{{notes}}</p>
${PROOF}
</article>`,
  css: THERMAL_CSS,
};

export const paymentReceiptThermal: TemplateSource = {
  html: `
<article>
${company('company')}
<h1 class="center">{{title}}</h1>
<p class="number center">${n('number')}</p>
<p class="center">${n('issueDate')}</p>
<section class="party">
  <p data-if="partner.name">{{partnerLabel}}{{t.colon}} <b>{{partner.name}}</b></p>
  <p data-if="label">{{t.reason}}{{t.colon}} {{label}}</p>
</section>
<section class="facts">
  <p>{{t.paymentMode}}{{t.colon}} <b>{{payment.mode}}</b></p>
  <p data-if="payment.reference">{{t.paymentReference}}{{t.colon}} ${n('payment.reference')}</p>
  <p data-if="payment.bank">{{t.bank}}{{t.colon}} {{payment.bank}}</p>
  <p data-if="payment.dueDate">{{t.dueDate}}{{t.colon}} ${n('payment.dueDate')}</p>
</section>
<section class="sums">
  <div class="row" data-each="allocations"><span>${n('number')} {{t.dated}} ${n('date')}</span>${n('amount')}</div>
  ${row('unallocated', 'unallocated')}${row('paidAmount', 'amount', ' strong')}${row('stampDuty', 'stampDuty')}${row('stampCredit', 'stampCredit')}
  <div class="row net"><span>{{totalLabel}}</span>${n('total')}</div>
  ${row('balanceAfter', 'balanceAfter')}
</section>
${WORDS}
<p class="facts" data-if="cashier">{{t.cashier}}{{t.colon}} {{cashier}}</p>
${PROOF}
</article>`,
  css: THERMAL_CSS,
};

/** Van loading, transfer: what the warehouse and the driver count together. */
export const stockSlipThermal: TemplateSource = {
  html: `
<article>
${company('company')}
<h1 class="center">{{title}}</h1>
<p class="number center" data-if="number">${n('number')}</p>
<p class="center strong" data-if="draftNotice">{{draftNotice}}</p>
<p class="center">${n('issueDate')}</p>
<section class="party">
  <p>{{t.from}}{{t.colon}} <b>{{from.name}}</b></p>
  <p>{{t.to}}{{t.colon}} <b>{{to.name}}</b></p>
  <p data-if="route">{{t.route}}{{t.colon}} {{route}}</p>
  <p data-if="transport.driver">{{t.driver}}{{t.colon}} {{transport.driver}}</p>
  <p data-if="transport.driverId">{{t.driverId}}{{t.colon}} ${n('transport.driverId')}</p>
  <p data-if="transport.vehicle">{{t.vehicle}}{{t.colon}} ${n('transport.vehicle')}</p>
  <p data-if="transport.authorizationNo">{{t.authorization}}{{t.colon}} ${n('transport.authorizationNo')} ${n('transport.authorizationDate')}</p>
</section>
<section class="lines">
  <div class="line" data-each="lines">
    <p class="name">{{description}}</p>
    <p class="small" data-each="lots">{{t.lot}} ${n('code')} ${n('expiry')}</p>
    <div class="row"><span>{{packages}}</span><span>{{pieces}}</span></div>
  </div>
</section>
<section class="sums">
  <div class="row net"><span>{{t.packages}}</span>${n('totalPackages')}</div>
  ${row('openingCash', 'openingCash')}
</section>
<p class="facts" data-if="notes">{{notes}}</p>
${PROOF}
</article>`,
  css: THERMAL_CSS,
};

export const zClosingThermal: TemplateSource = {
  html: `
<article>
${company('company')}
<h1 class="center">{{title}}</h1>
<p class="number center">${n('number')}</p>
<p class="center">{{t.businessDate}} ${n('businessDate')}</p>
<p class="center" data-if="coversFrom">{{t.coversFrom}} ${n('coversFrom')}</p>
<p class="center">{{t.cashbox}}{{t.colon}} {{cashbox}}<span data-if="cashier">{{t.comma}}{{cashier}}</span></p>
<p class="center small">{{t.closedAt}} ${n('closedAt')}</p>
<section class="party">
  ${row('opening', 'cash.opening')}${row('receipts', 'cash.receipts')}${row('stampReceived', 'cash.stampDuty')}
  ${row('refunds', 'cash.refunds')}${row('expenses', 'cash.expenses')}
  ${row('supplierPayments', 'cash.supplierPayments')}${row('transfers', 'cash.transfers')}${row('otherMovements', 'cash.other')}
  ${row('expected', 'cash.expected', ' strong')}
  <div class="row net"><span>{{t.counted}}</span>${n('cash.counted')}</div>
  ${row('difference', 'cash.difference', ' strong')}
  <p class="small" data-if="cash.differenceReason">{{cash.differenceReason}}</p>
</section>
<section class="party" data-if="denominations">
  <div class="row" data-each="denominations"><span><span class="n">{{value}} × {{count}}</span></span>${n('total')}</div>
</section>
<section class="party" data-if="otherModes">
  <div class="row" data-each="otherModes"><span>{{mode}} (${n('count')})</span>${n('total')}</div>
</section>
<section class="party">
  <p class="strong">{{t.sales}}</p>
  <div class="row" data-each="rates"><span>{{t.tva}} ${n('rate')} · ${n('base')}</span>${n('tva')}</div>
  ${row('totalTtc', 'totalTtc', ' strong')}${row('avoirsTtc', 'avoirsTtc')}${row('documentCount', 'documentCount')}
  <p class="small" data-each="series">${n('first')} · ${n('last')}</p>
  ${row('runningTotal', 'runningTotal')}
</section>
${PROOF}
</article>`,
  css: THERMAL_CSS,
};
