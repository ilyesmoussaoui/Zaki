import {
  CUSTOM_FIELDS,
  fact,
  headBlock,
  LOTS,
  n,
  NOTES,
  NUMBER_OR_DRAFT,
  partyBlock,
  SHEET_CSS,
  TAIL,
  type TemplateSource,
} from './base.js';

/** Devis, bon de commande, BL, facture and avoir: one form, as in docs/design A4Facture. */
export const salesSheet: TemplateSource = {
  html: `
<article class="sheet">
${headBlock(
  'seller',
  `${NUMBER_OR_DRAFT}
    <div class="dates">
      ${fact('issueDate', 'issueDate')}
      <p data-if="period">{{t.period}}{{t.colon}} <b>{{period}}</b></p>
      ${fact('validUntil', 'validUntil')}
      ${fact('deliveryDate', 'deliveryDate')}
      ${fact('dueDate', 'dueDate')}
      <p data-if="corrects.number">{{t.corrects}} ${n('corrects.number')} {{t.dated}} ${n('corrects.date')}</p>
      <p data-each="fewSources">${n('number')} {{t.dated}} ${n('date')}</p>
      ${fact('customerOrderRef', 'customerOrderRef')}
    </div>`,
)}
<section class="parties">${partyBlock('seller', 'seller')}${partyBlock('buyer', 'buyer')}</section>
<table>
  <thead><tr>
    <th scope="col" class="c-ref">{{t.reference}}</th>
    <th scope="col">{{t.description}}</th>
    <th scope="col" class="c-unit">{{t.unit}}</th>
    <th scope="col" class="c-qty r">{{t.quantity}}</th>
    <th scope="col" class="c-price r">{{t.unitPrice}}</th>
    <th scope="col" class="c-rate r" data-if="hasDiscounts">{{t.discount}}</th>
    <th scope="col" class="c-rate r">{{t.tva}}</th>
    <th scope="col" class="c-amount r">{{t.amountHt}}</th>
  </tr></thead>
  <tbody><tr data-each="lines">
    <td>${n('reference')}</td>
    <td>{{description}}<span data-if="isFree">{{t.comma}}{{t.free}}</span>${LOTS}
      <span class="sub" data-each="customFields">{{label}}{{t.colon}} {{value}}</span></td>
    <td>{{unit}}</td>
    <td class="r">${n('quantity')}</td>
    <td class="r">${n('unitPrice')}</td>
    <td class="r" data-if="hasDiscounts">${n('discount')}</td>
    <td class="r">${n('tvaRate')}</td>
    <td class="r">${n('amount')}</td>
  </tr></tbody>
</table>
<section class="totals">
  <div>
    <table data-if="taxes">
      <thead><tr><th scope="col">{{t.tvaRate}}</th><th scope="col" class="r">{{t.baseHt}}</th><th scope="col" class="r">{{t.tvaAmount}}</th></tr></thead>
      <tbody><tr data-each="taxes"><td>${n('rate')}</td><td class="r">${n('base')}</td><td class="r">${n('amount')}</td></tr></tbody>
    </table>
    <p class="facts" data-each="exemptions"><b>{{t.exemption}}{{t.colon}}</b> {{reason}}</p>
    <div class="facts">
      <p data-if="avoirReason"><b>{{t.reason}}{{t.colon}}</b> {{avoirReason}}</p>
      <p data-if="payment.mode"><b>{{t.paymentMode}}{{t.colon}}</b> {{payment.mode}}<span data-if="payment.reference">{{t.comma}}${n('payment.reference')}</span></p>
      <p data-if="payment.date"><b>{{payment.dateLabel}}{{t.colon}}</b> ${n('payment.date')}</p>
      <p data-each="prepayments"><b>{{t.prepaidBy}}{{t.colon}}</b> ${n('number')} {{t.dated}} ${n('date')}{{t.comma}}${n('amount')}<span data-if="stampDuty"> ({{t.stampDuty}} ${n('stampDuty')})</span></p>
      <p data-if="stampNotice">{{stampNotice}}</p>
    </div>
  </div>
  <div class="sums">
    <div class="row" data-if="linesTotal"><span>{{t.linesTotal}}</span>${n('linesTotal')}</div>
    <div class="row" data-if="globalDiscount"><span>{{t.globalDiscount}}</span>${n('globalDiscount')}</div>
    <div class="row"><span>{{t.totalHt}}</span>${n('totalHt')}</div>
    <div class="row"><span>{{t.totalTva}}</span>${n('totalTva')}</div>
    <div class="row strong"><span>{{t.totalTtc}}</span>${n('totalTtc')}</div>
    <div class="row" data-if="stampDuty"><span>{{t.stampDuty}}</span>${n('stampDuty')}</div>
    <div class="row" data-each="deposits"><span>{{label}} <span class="n">({{quantity}} × {{unitDeposit}})</span></span>${n('amount')}</div>
    <div class="net"><span class="label">{{netLabel}}</span>${n('netPayable')}</div>
    <div class="row" data-if="prepaid"><span>{{t.prepaid}}</span>${n('prepaid')}</div>
    <div class="row strong" data-if="leftToPay"><span>{{t.leftToPay}}</span>${n('leftToPay')}</div>
  </div>
</section>
<section class="words">
  <p lang="fr" dir="ltr">{{words.introFr}} <b>{{words.fr}}</b></p>
  <p lang="fr" dir="ltr" class="second" data-if="words.netFr">{{words.netIntroFr}} <b>{{words.netFr}}</b></p>
  <p lang="ar" dir="rtl" class="arabic">{{words.introAr}} <b>{{words.ar}}</b></p>
  <p lang="ar" dir="rtl" data-if="words.netAr">{{words.netIntroAr}} <b>{{words.netAr}}</b></p>
</section>
<section class="block" data-if="manySources">
  <p><b>{{t.deliveredBy}}{{t.colon}}</b></p>
  <div class="refs"><p data-each="manySources">${n('number')} {{t.dated}} ${n('date')}</p></div>
</section>
<section class="extras">
<div class="block" data-if="transport.isPresent">
  <p data-if="transport.driver"><b>{{t.driver}}{{t.colon}}</b> {{transport.driver}}</p>
  <p data-if="transport.driverId"><b>{{t.driverId}}{{t.colon}}</b> ${n('transport.driverId')}</p>
  <p data-if="transport.vehicle"><b>{{t.vehicle}}{{t.colon}}</b> ${n('transport.vehicle')}</p>
  <p data-if="transport.authorizationNo"><b>{{t.authorization}}{{t.colon}}</b> ${n('transport.authorizationNo')}<span data-if="transport.authorizationDate"> {{t.dated}} ${n('transport.authorizationDate')}</span></p>
</div>
<div>
<div class="block" data-if="deliveryAddress"><p><b>{{t.deliveryAddress}}{{t.colon}}</b> {{deliveryAddress}}</p></div>
${CUSTOM_FIELDS}${NOTES}
</div>
</section>${TAIL}
</article>`,
  css: `${SHEET_CSS}
.c-ref{width:11%}.c-unit{width:13%}.c-qty{width:7%}.c-price{width:11%}.c-rate{width:7%}.c-amount{width:14%}
.refs{display:grid;grid-template-columns:repeat(3,1fr);gap:0 14px}
`,
};
