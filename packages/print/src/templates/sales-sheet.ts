import {
  CUSTOM_FIELDS,
  fact,
  headBlock,
  LOTS,
  n,
  NOTES,
  NUMBER_LINES,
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
  `${NUMBER_LINES}
    <div class="dates">
      ${fact('issueDate', 'issueDate')}
      <p data-if="period">{{t.period}} : <b>{{period}}</b></p>
      ${fact('validUntil', 'validUntil')}
      ${fact('deliveryDate', 'deliveryDate')}
      ${fact('dueDate', 'dueDate')}
      <p data-if="corrects.number">{{t.corrects}} ${n('corrects.number')} {{t.date}} ${n('corrects.date')}</p>
      <p data-each="fewSources">${n('number')} · ${n('date')}</p>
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
    <td>{{description}}<span data-if="isFree">, {{t.free}}</span>${LOTS}
      <span class="sub" data-each="customFields">{{label}} : {{value}}</span></td>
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
    <p class="facts" data-each="exemptions"><b>{{t.exemption}} :</b> {{reason}}</p>
    <div class="facts">
      <p data-if="avoirReason"><b>{{t.reason}} :</b> {{avoirReason}}</p>
      <p data-if="payment.mode"><b>{{t.paymentMode}} :</b> {{payment.mode}}<span data-if="payment.reference">, ${n('payment.reference')}</span></p>
      <p data-if="payment.date"><b>{{payment.dateLabel}} :</b> ${n('payment.date')}</p>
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
    <div class="row" data-each="deposits"><span>{{label}} (${n('quantity')} × ${n('unitDeposit')})</span>${n('amount')}</div>
    <div class="net"><span class="label">{{netLabel}}</span>${n('netPayable')}</div>
  </div>
</section>
<section class="words">
  <p lang="fr" dir="ltr">{{words.introFr}} <b>{{words.fr}}</b></p>
  <p lang="fr" dir="ltr" class="second" data-if="words.netFr">{{words.netIntroFr}} <b>{{words.netFr}}</b></p>
  <p lang="ar" dir="rtl" class="arabic">{{words.introAr}} <b>{{words.ar}}</b></p>
  <p lang="ar" dir="rtl" data-if="words.netAr">{{words.netIntroAr}} <b>{{words.netAr}}</b></p>
</section>
<section class="block" data-if="manySources">
  <p><b>{{t.deliveredBy}} :</b></p>
  <div class="refs"><p data-each="manySources">${n('number')} · ${n('date')}</p></div>
</section>
<section class="block" data-if="transport.isPresent">
  <p data-if="transport.driver"><b>{{t.driver}} :</b> {{transport.driver}}<span data-if="transport.driverId">, {{t.driverId}} ${n('transport.driverId')}</span></p>
  <p data-if="transport.vehicle"><b>{{t.vehicle}} :</b> ${n('transport.vehicle')}</p>
  <p data-if="transport.authorizationNo"><b>{{t.authorization}} :</b> ${n('transport.authorizationNo')}<span data-if="transport.authorizationDate"> · ${n('transport.authorizationDate')}</span></p>
</section>
<section class="block" data-if="deliveryAddress"><p><b>{{t.deliveryAddress}} :</b> {{deliveryAddress}}</p></section>
${CUSTOM_FIELDS}${NOTES}${TAIL}
</article>`,
  css: `${SHEET_CSS}
.c-ref{width:11%}.c-unit{width:13%}.c-qty{width:7%}.c-price{width:11%}.c-rate{width:7%}.c-amount{width:14%}
.refs{display:grid;grid-template-columns:repeat(4,1fr);gap:0 14px}
`,
};
