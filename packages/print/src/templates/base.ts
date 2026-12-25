export interface TemplateSource {
  readonly html: string;
  readonly css: string;
}

/** Shared by the A4 and A5 layouts: type scale, tables and totals of the approved invoice. */
export const SHEET_CSS = `
.sheet{display:flex;flex-direction:column;flex:1;font-size:12.5px;line-height:1.42}
p,h1,h2,dl,dd{margin:0}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;padding-bottom:12px;border-bottom:3px solid var(--ink)}
.company{font-size:22px;font-weight:700;line-height:1.2}
.company-other{font-size:16px;font-weight:600;line-height:1.4}
.contact{margin-top:5px}
.title{text-align:end;max-width:60%}
h1{font-size:34px;font-weight:600;line-height:1.2}
h1 .other{font-size:27px;white-space:nowrap}
.paper{display:inline-block;background-color:var(--paper);padding:0 10px}
.number{font-size:22px;font-weight:600;margin-top:6px;line-height:1.4}
.dates{margin-top:3px;font-size:13.5px}
.notice{color:var(--stamp);font-weight:600;margin-top:6px}
.parties{display:grid;grid-template-columns:1fr 1fr;gap:28px;padding:12px 0;break-inside:avoid}
h2{font-size:13.5px;font-weight:700;line-height:1.42}
.ids{display:grid;grid-template-columns:auto 1fr;gap:0 9px;margin-top:5px}
.ids div{display:contents}
.ids dt{color:var(--ink2)}
.ids dd{font-size:13.5px}
.ids .n{display:inline-block}
table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed}
th{font-size:12px;font-weight:600;text-align:start;padding:6px 5px;border-top:1.5px solid var(--ink);border-bottom:1.5px solid var(--ink);vertical-align:bottom;line-height:1.25}
td{padding:3px 5px;height:26px;border-bottom:1px solid var(--rule);font-size:12.5px;line-height:1.35;vertical-align:middle}
td .n{font-size:14px;white-space:nowrap}
tr{break-inside:avoid}
.r{text-align:right}
.sub{display:block;color:var(--ink2);font-size:12px}
.sub .n{font-size:12.5px}
.totals{display:grid;grid-template-columns:1fr 288px;gap:32px;margin-top:14px;break-inside:avoid}
.sums .row{display:flex;justify-content:space-between;align-items:baseline;padding:3px 0;border-bottom:1px solid var(--rule)}
.sums .n{font-size:15px;text-align:right}
.sums .row .n{min-width:104px}
.sums .row span .n{min-width:0}
.strong{font-weight:700}
.net{display:flex;justify-content:space-between;align-items:baseline;background-color:var(--ink);color:var(--sheet);padding:9px 11px;margin-top:6px}
.net .label{font-size:14px;font-weight:700}
.sums .net .n{min-width:0;font-size:24px;font-weight:600}
.facts{margin-top:9px}
.words{margin-top:12px;border:1.5px solid var(--ink);padding:9px 14px;break-inside:avoid}
.words .second{margin-top:2px}
.words .arabic{margin-top:6px}
.block{margin-top:14px;break-inside:avoid}
.block .n{font-size:13.5px}
.tail{margin-top:auto;display:grid;grid-template-columns:1fr 340px;gap:14px;padding-top:8px;break-inside:avoid}
.extras{display:grid;grid-template-columns:1fr 1fr;gap:0 28px;margin-top:12px;break-inside:avoid}
.extras .block{margin-top:0;padding-bottom:4px}
`;

const LTR = (path: string) => `<span class="n">{{${path}}}</span>`;

const idRow = (party: string, field: string) =>
  `<div data-if="${party}.${field}"><dt>{{t.${field}}}</dt><dd>${LTR(`${party}.${field}`)}</dd></div>`;

/** Name, form, activity, address and the four identifiers. A missing one leaves no row. */
export const partyBlock = (party: string, label: string) => `
<div>
  <h2>{{t.${label}}}</h2>
  <p><span data-if="${party}.legalForm">{{${party}.legalForm}} </span>{{${party}.name}}<span data-if="${party}.activity">{{t.comma}}{{${party}.activity}}</span></p>
  <p>{{${party}.address}}</p>
  <dl class="ids">${['rc', 'nif', 'nis', 'ai'].map((field) => idRow(party, field)).join('')}</dl>
</div>`;

/** Company on one side; title, number and the lines given in `facts` on the other. */
export const headBlock = (company: string, facts: string) => `
<header class="head">
  <div>
    <div data-slot="logo"></div>
    <p class="company">{{${company}.name}}</p>
    <p class="company-other" data-if="${company}.nameOther">{{${company}.nameOther}}</p>
    <div class="contact">
      <p data-if="${company}.capital">{{t.capital}} ${LTR(`${company}.capital`)} {{t.dza}}</p>
      <p data-if="${company}.phone">{{t.phone}} ${LTR(`${company}.phone`)}</p>
    </div>
  </div>
  <div class="title">
    <h1 data-if="isTinted"><span class="paper">{{title}} <span class="other">{{titleOther}}</span></span></h1>
    <h1 data-unless="isTinted">{{title}} <span class="other">{{titleOther}}</span></h1>
    ${facts}
  </div>
</header>`;

export const NUMBER = `
    <p class="number" data-if="number">${LTR('number')}</p>`;
/** For documents that may be printed before they are validated. */
export const NUMBER_OR_DRAFT = `${NUMBER}
    <p class="notice" data-if="draftNotice">{{draftNotice}}</p>`;

export const fact = (label: string, path: string) =>
  `<p data-if="${path}">{{t.${label}}}{{t.colon}} <b>${LTR(path)}</b></p>`;

export const LOTS = `
<span class="sub" data-each="lots">{{t.lot}} ${LTR('code')}<span data-if="expiry">{{t.comma}}{{t.expiry}} ${LTR('expiry')}</span></span>`;

export const CUSTOM_FIELDS = `
<div class="block" data-if="customFields"><p data-each="customFields"><b>{{label}}{{t.colon}}</b> {{value}}</p></div>`;
export const NOTES = `
<div class="block" data-if="notes"><p><b>{{t.notes}}{{t.colon}}</b> {{notes}}</p></div>`;

export const TAIL = `
<section class="tail"><div data-slot="proof"></div><div data-slot="signatures"></div></section>`;

export const n = LTR;
