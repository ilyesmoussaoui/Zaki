import { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { PackTable } from './tables.js';

type Report = z.input<typeof api.verificationReport>;
export interface PackFacts {
  readonly company: string;
  readonly nif: string;
  readonly rc: string;
  readonly start: string;
  readonly end: string;
  /** Local time of Algiers, as printed. */
  readonly generatedAt: string;
  readonly version: string;
  readonly reports: readonly Report[];
  /** Lines of each table, by path. */
  readonly counts: ReadonlyMap<string, number>;
  readonly nodes: ReadonlyMap<string, string>;
}

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const day = (iso: string) => iso.split('-').reverse().join('/');

const CSS = `
@page{size:A4;margin:20mm 18mm}
*{box-sizing:border-box}
body{margin:0;font:10.5pt/1.55 "IBM Plex Sans","IBM Plex Sans Arabic",system-ui,sans-serif;color:#14162B;max-width:175mm}
[dir=rtl] body{font-family:"IBM Plex Sans Arabic","IBM Plex Sans",system-ui,sans-serif;font-size:11pt;line-height:1.75}
header{border-bottom:2px solid #14162B;padding-bottom:5mm;margin-bottom:7mm}
h1{font-size:21pt;line-height:1.2;margin:0 0 3mm}
h2{font-size:13pt;margin:8mm 0 2mm;break-after:avoid}
p,ul,ol{margin:0 0 3mm}
table{border-collapse:collapse;width:100%;margin:2mm 0 4mm;font-size:9.5pt}
th{text-align:start;border-bottom:1.5px solid #14162B;padding:1.5mm 2mm}
td{border-bottom:1px solid #D3D4DB;padding:1.5mm 2mm;vertical-align:top}
tr{break-inside:avoid}
.n{text-align:end;white-space:nowrap}
.verdict{padding:4mm 5mm;font-size:14pt;font-weight:600;margin-bottom:5mm}
.good{background:#DDF1E7;color:#0A6847}.bad{background:#FCE5E8;color:#B8102B}
pre{background:#F5F5F7;padding:4mm;font:8pt/1.6 ui-monospace,Consolas,monospace;white-space:pre-wrap;direction:ltr;text-align:left}
code{font:9pt ui-monospace,Consolas,monospace;overflow-wrap:anywhere;direction:ltr;unicode-bidi:isolate}
@media screen{body{max-width:211mm;margin:0 auto;padding:16mm 18mm}}
`;
const page = (
  { lang, title, fonts }: { lang: 'fr' | 'ar'; title: string; fonts: string },
  facts: PackFacts,
  body: string,
) => `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head>
<meta charset="utf-8"><title>${esc(title)}</title><style>${fonts}${CSS}</style></head><body>
<header><h1>${esc(title)}</h1><div><b>${esc(facts.company)}</b></div>
<div>NIF ${esc(facts.nif)} · RC ${esc(facts.rc)}</div>
<div>${
  lang === 'ar'
    ? `الفترة من ${day(facts.start)} إلى ${day(facts.end)}، استخرجت في ${esc(facts.generatedAt)}`
    : `Période du ${day(facts.start)} au ${day(facts.end)}, export du ${esc(facts.generatedAt)}`
}</div></header>${body}</body></html>`;

const filesTable = (tables: readonly PackTable[], facts: PackFacts, lang: 'fr' | 'ar') =>
  tables
    .map(
      (t) =>
        `<tr><td><code>${t.path}.csv</code></td><td>${esc(t[lang])}</td><td class="n">${facts.counts.get(t.path) ?? 0}</td></tr>`,
    )
    .join('');

const isValid = (facts: PackFacts) => facts.reports.every((r) => r.result === 'VALID');

export const readmeFr = (facts: PackFacts, tables: readonly PackTable[], fonts: string) =>
  page(
    { lang: 'fr', title: 'Dossier de contrôle fiscal', fonts },
    facts,
    `${
      isValid(facts)
        ? ''
        : '<p class="verdict bad">Des anomalies ont été trouvées dans la chaîne. Voir 07_integrite/rapport.</p>'
    }
<p>Ce dossier contient les données de gestion de la période, la preuve qu’elles n’ont pas été modifiées après leur validation, et de quoi le contrôler sans notre logiciel.</p>
<h2>Vérifier en trois étapes</h2>
<ol><li>Copier <code>07_integrite/verifier.html</code> hors du ZIP et l’ouvrir dans un navigateur récent. Aucune connexion n’est nécessaire.</li>
<li>Y déposer le fichier ZIP d’origine.</li>
<li>Comparer l’empreinte du manifeste affichée avec celle du logiciel, page « Dossiers de contrôle ».</li></ol>
<p>La page recalcule l’empreinte de chaque fichier, puis de chaque enregistrement et de chaque sceau.</p>
<h2>Lire les tableaux</h2>
<p>Chaque tableau existe en deux formes identiques : <code>.csv</code> pour les outils de contrôle, <code>.xlsx</code> pour la lecture. Les CSV sont en UTF-8, séparés par des points-virgules, avec le point décimal et des dates AAAA-MM-JJ. Les identifiants (NIF, RC, numéros) sont du texte entre guillemets et gardent leurs zéros. Un texte qui commence comme une formule de tableur y est précédé d’une apostrophe.</p>
<p>Les colonnes <code>sequence</code> et <code>empreinte</code> donnent la preuve de la ligne dans <code>07_integrite/chaines.jsonl</code>. Le sens de chaque colonne est dans <code>08_documentation/dictionnaire.csv</code>.</p>
<table><thead><tr><th>Fichier</th><th>Contenu</th><th class="n">Lignes</th></tr></thead><tbody>${filesTable(tables, facts, 'fr')}
<tr><td><code>06_regles/legal_rulesets.json</code></td><td>Taux et règles légales appliqués, avec leur empreinte</td><td></td></tr>
<tr><td><code>07_integrite/chaines.jsonl</code></td><td>Texte exact et empreinte de chaque enregistrement</td><td></td></tr>
<tr><td><code>07_integrite/sceaux.csv</code></td><td>Sceaux signés de la chaîne</td><td></td></tr>
<tr><td><code>07_integrite/rapport</code></td><td>Résultat de la vérification faite à l’export</td><td></td></tr>
<tr><td><code>08_documentation/traitements</code></td><td>Calcul des montants, des numéros et des empreintes</td><td></td></tr></tbody></table>
<h2>Ce que ce dossier ne contient pas</h2>
<p>L’engagement de l’éditeur prévu par la loi est un document signé, remis séparément à l’entreprise. Les états des clients et des fournisseurs et les G50 ne figurent ici que s’ils ont été déposés.</p>
<p>Logiciel : Zaki ${esc(facts.version)}.</p>`,
  );

export const readmeAr = (facts: PackFacts, tables: readonly PackTable[], fonts: string) =>
  page(
    { lang: 'ar', title: 'حزمة المراقبة الجبائية', fonts },
    facts,
    `${
      isValid(facts)
        ? ''
        : '<p class="verdict bad">تم العثور على اختلالات في السلسلة. أنظر 07_integrite/rapport.</p>'
    }
<p>تحتوي هذه الحزمة على بيانات التسيير الخاصة بالفترة، وعلى ما يثبت أنها لم تُعدّل بعد التصديق عليها، وعلى أداة لمراقبتها دون الحاجة إلى برنامجنا.</p>
<h2>التحقق في ثلاث خطوات</h2>
<ol><li>انسخ الملف <code>07_integrite/verifier.html</code> خارج ملف ZIP وافتحه في متصفح حديث. لا حاجة إلى الاتصال بالإنترنت.</li>
<li>ضع فيه ملف ZIP الأصلي.</li>
<li>قارن بصمة البيان المعروضة مع البصمة الظاهرة في البرنامج، في صفحة حزم المراقبة.</li></ol>
<p>تعيد الصفحة حساب بصمة كل ملف، ثم كل تسجيل وكل ختم.</p>
<h2>قراءة الجداول</h2>
<p>كل جدول موجود في شكلين متطابقين: <code>.csv</code> لأدوات المراقبة و <code>.xlsx</code> للقراءة. ملفات CSV بترميز UTF-8، تفصل بينها الفاصلة المنقوطة، والفاصل العشري هو النقطة، والتواريخ بصيغة سنة-شهر-يوم. أرقام التعريف نصوص بين علامتي اقتباس وتحتفظ بأصفارها. وكل نص يبدأ مثل صيغة حسابية تسبقه فاصلة عليا.</p>
<p>العمودان <code>sequence</code> و <code>empreinte</code> يدلان على إثبات السطر في <code>07_integrite/chaines.jsonl</code>. معنى كل عمود موجود في <code>08_documentation/dictionnaire.csv</code>.</p>
<table><thead><tr><th>الملف</th><th>المحتوى</th><th class="n">الأسطر</th></tr></thead><tbody>${filesTable(tables, facts, 'ar')}
<tr><td><code>06_regles/legal_rulesets.json</code></td><td>النسب والقواعد القانونية المطبقة مع بصمتها</td><td></td></tr>
<tr><td><code>07_integrite/chaines.jsonl</code></td><td>النص الدقيق لكل تسجيل وبصمته</td><td></td></tr>
<tr><td><code>07_integrite/sceaux.csv</code></td><td>الأختام الموقعة للسلسلة</td><td></td></tr>
<tr><td><code>07_integrite/rapport</code></td><td>نتيجة التحقق المنجز عند الاستخراج</td><td></td></tr>
<tr><td><code>08_documentation/traitements</code></td><td>طريقة حساب المبالغ والأرقام والبصمات</td><td></td></tr></tbody></table>
<h2>ما لا تحتويه هذه الحزمة</h2>
<p>التزام الناشر المنصوص عليه في القانون وثيقة موقعة تُسلّم للمؤسسة على حدة. لا تظهر هنا كشوف الزبائن والموردين والتصريحات G50 إلا إذا أودعت.</p>
<p>البرنامج: Zaki ${esc(facts.version)}.</p>`,
  );

const FINDINGS: Readonly<Record<z.infer<typeof api.findingCode>, string>> = {
  SEQ_GAP: 'Enregistrement manquant',
  SEQ_DUP: 'Enregistrement en double',
  PREV_MISMATCH: 'Lien avec le précédent rompu',
  PAYLOAD_MISMATCH: 'Contenu modifié dans la chaîne',
  RECORD_MISMATCH: 'Empreinte fausse',
  HEAD_MISMATCH: 'Fin de chaîne manquante',
  ROW_MISMATCH: 'Donnée différente de celle validée',
  ROW_MISSING: 'Donnée supprimée après validation',
  ROW_UNCHAINED: 'Donnée absente de la chaîne',
  NUMBER_GAP: 'Trou dans la numérotation',
  DATE_REGRESSION: 'Date antérieure à la pièce précédente',
  RULESET_MISMATCH: 'Règles légales modifiées après publication',
  SEAL_MISMATCH: 'Sceau faux',
  SIGNATURE_INVALID: 'Signature fausse',
  TOTALS_MISMATCH: 'Totaux incohérents',
};

export const integrityReport = (facts: PackFacts, fonts: string) => {
  const findings = facts.reports.reduce((n, r) => n + r.findingsCount, 0);
  return page(
    { lang: 'fr', title: 'Rapport d’intégrité', fonts },
    facts,
    `<p class="verdict ${findings === 0 ? 'good' : 'bad'}">${
      findings === 0
        ? 'Aucune anomalie.'
        : `${findings} ${findings > 1 ? 'anomalies trouvées' : 'anomalie trouvée'}.`
    }</p>
<p>La vérification porte sur toutes les chaînes de l’entreprise depuis leur premier enregistrement, y compris hors de la période exportée. Elle ne corrige rien.</p>
<table><thead><tr><th>Poste</th><th class="n">Du</th><th class="n">Au</th><th>Résultat</th></tr></thead><tbody>${facts.reports
      .map(
        (r) =>
          `<tr><td>${esc(facts.nodes.get(r.chainId) ?? r.chainId)}</td><td class="n">${r.fromSequenceNo}</td><td class="n">${r.toSequenceNo}</td><td>${r.result === 'VALID' ? 'Conforme' : `${r.findingsCount} anomalie(s)`}</td></tr>`,
      )
      .join('')}</tbody></table>
${facts.reports
  .filter((r) => r.findings.length > 0)
  .map(
    (r) =>
      `<h2>${esc(facts.nodes.get(r.chainId) ?? r.chainId)}</h2><table><thead><tr><th>Position</th><th>Anomalie</th><th>Détail</th></tr></thead><tbody>${r.findings
        .map(
          (f) =>
            `<tr><td>${f.sequenceNo ?? ''}</td><td>${FINDINGS[f.code]}</td><td>${Object.entries(
              f.detail,
            )
              .map(([k, v]) => `${esc(k)} : <code>${esc(v)}</code>`)
              .join('<br>')}</td></tr>`,
        )
        .join('')}</tbody></table>${
        r.findingsCount > r.findings.length
          ? `<p>Les ${r.findings.length} premières sur ${r.findingsCount} sont listées.</p>`
          : ''
      }`,
  )
  .join('')}`,
  );
};

export const processing = (facts: PackFacts, fonts: string) =>
  page(
    { lang: 'fr', title: 'Traitements', fonts },
    facts,
    `<p>Comment le logiciel calcule les montants, attribue les numéros et protège les enregistrements.</p>
<h2>Montants</h2>
<p>Les calculs se font en décimal exact, avec 4 décimales en base et un arrondi commercial au centime. Aucun nombre à virgule flottante n’est utilisé. La TVA est calculée sur le total de chaque taux, pas ligne par ligne. Une remise de pied est répartie sur les lignes pour que la somme tombe juste.</p>
<h2>Taux et règles</h2>
<p>Aucun taux n’est écrit dans le programme. Chaque pièce garde le jeu de règles en vigueur à sa date, reproduit dans <code>06_regles/legal_rulesets.json</code>.</p>
<h2>Droit de timbre</h2>
<p>Il est calculé sur chaque encaissement en espèces, par tranche entamée. <code>03_tresorerie/timbre.csv</code> donne la base, le nombre de tranches, le tarif et le droit avant plafond.</p>
<h2>Numérotation</h2>
<p>Le numéro légal est attribué à la validation, dans la même opération que l’enregistrement. Il est continu par type de pièce, par année et par poste. Un brouillon n’a pas de numéro légal. Une pièce validée ne peut être ni modifiée ni supprimée : elle se corrige par un avoir ou une opération inverse.</p>
<h2>Empreintes</h2>
<p>Le contenu de chaque pièce validée est écrit sous une forme unique (JSON à clés triées, sans espace) puis enchaîné. Le signe ‖ représente un saut de ligne, le texte est en UTF-8 :</p>
<pre>origine        = SHA256( "ZAKI-ISCA-1" ‖ "GENESIS" ‖ tenant_id ‖ dossier_id ‖ node_id ‖ chain_id )
payload_hash   = SHA256( canonical_text )
record_hash    = SHA256( "ZAKI-ISCA-1" ‖ chain_id ‖ sequence_no ‖ prev_hash
                         ‖ record_type ‖ record_id ‖ occurred_at ‖ payload_hash )
prev_hash      = record_hash de l’enregistrement précédent, ou origine pour le premier
sceau          = SHA256( "ZAKI-SEAL-1" ‖ tenant_id ‖ numero ‖ sceau_precedent
                         ‖ date_utc ‖ SHA256( contenu ) )</pre>
<p>Modifier, retirer ou insérer un enregistrement change toutes les empreintes qui suivent. Les sceaux fixent l’état des chaînes chaque jour et sont signés (Ed25519). Aucun secret n’est nécessaire pour vérifier.</p>
<h2>Conservation</h2>
<p>Le logiciel n’a pas de fonction de purge. Un client dont l’abonnement est terminé peut encore produire ce dossier.</p>`,
  );
