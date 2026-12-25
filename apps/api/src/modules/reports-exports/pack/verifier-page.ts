import { VERIFIER_SCRIPT } from './verifier-script.js';

/** Reads the ZIP, asks the browser for Ed25519, and shows the answer. */
const PAGE_SCRIPT = String.raw`
const WORDS = {
  files: ['Fichiers du dossier', 'ملفات الحزمة', 'Fichiers comparés au manifeste'],
  signature: ['Signature du dossier', 'توقيع الحزمة', 'Signature Ed25519 du manifeste'],
  chain: ['Chaîne des enregistrements', 'سلسلة التسجيلات', 'Enregistrements recalculés un par un'],
  seals: ['Sceaux', 'الأختام', 'Sceaux recalculés'],
  rows: ['Lignes des tableaux', 'أسطر الجداول', 'Lignes rattachées à la chaîne'],
};
const PROBLEMS = {
  MISSING: 'Fichier absent', CHANGED: 'Fichier modifié', ADDED: 'Fichier ajouté',
  SIGNATURE: 'Signature fausse', GENESIS: 'Origine de la chaîne fausse', PREV: 'Lien avec le précédent rompu',
  UNKNOWN_CHAIN: 'Chaîne inconnue', SEQUENCE: 'Enregistrement manquant ou en double', TEXT: 'Contenu modifié',
  RECORD: 'Empreinte fausse', END: 'Fin de chaîne manquante', SEAL: 'Sceau modifié',
  SEALED_RECORD: 'Enregistrement différent de celui qui a été scellé', UNPROVEN: 'Ligne sans preuve dans la chaîne',
};
const $ = (id) => document.getElementById(id);
const node = (tag, className, text) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
};
const number = new Intl.NumberFormat('fr-FR');

async function unzip(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('zip');
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const [method, packed, nameLength] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true)];
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = view.getUint32(at + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + packed);
    if (!name.endsWith('/')) {
      files.set(name, method === 0 ? data : new Uint8Array(await new Response(
        new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()));
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

const base64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function checkSignature(key, bytes, signature) {
  try {
    const pem = key.includes('BEGIN');
    const imported = await crypto.subtle.importKey(pem ? 'spki' : 'raw',
      base64(key.replace(/-----[^-]+-----|\s/g, '')), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', imported, base64(signature), bytes);
  } catch { return null; }
}

function show({ manifest, manifestHash, checks }) {
  const bad = checks.reduce((n, c) => n + c.problems.length, 0);
  const verdict = $('verdict');
  verdict.className = bad ? 'bad' : 'good';
  verdict.replaceChildren(
    node('strong', '', bad ? number.format(bad) + (bad > 1 ? ' anomalies trouvées' : ' anomalie trouvée') : 'Dossier intact'),
    Object.assign(node('span', '', bad ? 'تم العثور على اختلالات' : 'الحزمة سليمة'), { lang: 'ar', dir: 'rtl' }));
  if (manifest) {
    $('company').textContent = manifest.company.legal_name;
    $('period').textContent = 'NIF ' + manifest.company.nif + ', du ' + manifest.period.start.split('-').reverse().join('/') + ' au ' + manifest.period.end.split('-').reverse().join('/');
    $('hash').textContent = manifestHash;
  }
  $('checks').replaceChildren(...checks.map((c) => {
    const item = node('li', c.state);
    const [fr, ar, what] = WORDS[c.id];
    const head = node('div', 'head');
    head.append(node('b', '', fr), Object.assign(node('span', 'ar', ar), { lang: 'ar', dir: 'rtl' }),
      node('em', '', c.state === 'ok' ? 'Conforme' : c.state === 'bad' ? 'Anomalie' : 'Non vérifiable ici'));
    item.append(head, node('p', '', c.state === 'unknown'
      ? 'Ce navigateur ne sait pas vérifier les signatures Ed25519. Les empreintes, elles, sont vérifiées.'
      : what + ' : ' + number.format(c.count)));
    if (c.problems.length) {
      const list = node('ol', 'problems');
      for (const p of c.problems.slice(0, 200)) {
        const li = node('li');
        li.append(node('b', '', (PROBLEMS[p.code] || p.code) + ' : '), document.createTextNode(p.where));
        if (p.expected) li.append(node('code', '', 'attendu ' + p.expected));
        if (p.found) li.append(node('code', '', 'trouvé ' + p.found));
        list.append(li);
      }
      if (c.problems.length > 200) list.append(node('li', '', 'et ' + number.format(c.problems.length - 200) + ' autres'));
      item.append(list);
    }
    return item;
  }));
  document.body.dataset.state = 'done';
}

async function run(file) {
  document.body.dataset.state = 'busy';
  try {
    const files = await unzip(file);
    show(await zakiVerify(files, checkSignature, (step) => {
      $('step').textContent = WORDS[step][0];
      return new Promise((next) => setTimeout(next));
    }));
  } catch {
    document.body.dataset.state = 'refused';
  }
}
$('file').addEventListener('change', (e) => { if (e.target.files[0]) run(e.target.files[0]); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) run(e.dataTransfer.files[0]); });
`;

/** The look of docs/design, with system fonts: the page must stay small and work anywhere. */
const CSS = `
:root{--ink:#14162B;--ink2:#4A4D63;--rule:#D3D4DB;--well:#F5F5F7;--carbon:#2B2F9B;--wash:#E6E7FA;
--ok:#0A6847;--ok-wash:#DDF1E7;--stamp:#B8102B;--stamp-wash:#FCE5E8;--warn:#8A4B00;--warn-wash:#FFEFD2}
*{box-sizing:border-box}
body{margin:0;background:#E4E4E8;color:var(--ink);font:16px/1.5 "IBM Plex Sans",system-ui,"Segoe UI",Tahoma,sans-serif}
main{max-width:760px;margin:40px auto;background:#fff;border:1px solid var(--rule);padding:40px 48px 48px}
h1{font-size:30px;line-height:1.2;margin:0}
h1+p{margin:4px 0 0;font-size:20px;color:var(--ink2)}
label{display:block;margin:32px 0 0;padding:36px 24px;border:2px dashed var(--carbon);background:var(--well);text-align:center;cursor:pointer}
label:hover,label:focus-within{background:var(--wash)}
label b{display:block;font-size:19px;color:var(--carbon)}
label input{position:absolute;opacity:0;width:1px}
[data-state] .on{display:none}
body[data-state=busy] .on.busy,body[data-state=done] .on.done,body[data-state=refused] .on.refused{display:block}
.on{margin-top:32px}
#verdict{display:flex;justify-content:space-between;align-items:baseline;gap:24px;padding:20px 24px;font-size:20px}
#verdict strong{font-size:28px;line-height:1.2}
#verdict.good{background:var(--ok-wash);color:var(--ok)}
#verdict.bad{background:var(--stamp-wash);color:var(--stamp)}
.facts{margin:20px 0 0}
.facts b{display:block;font-size:19px}
code{font:13px/1.5 ui-monospace,Consolas,monospace;display:block;overflow-wrap:anywhere;color:var(--ink2)}
ul{list-style:none;margin:28px 0 0;padding:0;border-top:2px solid var(--ink)}
ul>li{padding:14px 0;border-bottom:1px solid var(--rule)}
.head{display:flex;gap:16px;align-items:baseline}
.head .ar{color:var(--ink2);margin-inline-end:auto}
.head em{font-style:normal;font-weight:600;padding:1px 10px;white-space:nowrap}
.ok em{background:var(--ok-wash);color:var(--ok)}.bad em{background:var(--stamp-wash);color:var(--stamp)}
.unknown em{background:var(--warn-wash);color:var(--warn)}
li p{margin:2px 0 0;color:var(--ink2)}
.problems{margin:12px 0 0;padding:14px 14px 14px 40px;background:var(--well);max-height:360px;overflow:auto}
.problems li+li{margin-top:10px}
.refused{padding:18px 24px;background:var(--stamp-wash);color:var(--stamp)}
footer{margin-top:28px;color:var(--ink2);font-size:14px}
@media(max-width:640px){main{margin:0;padding:24px 18px;border:0}#verdict{flex-direction:column;gap:4px}.head{flex-wrap:wrap}}
@media print{label,.busy{display:none}body{background:#fff}main{border:0;margin:0}}
`;

/** One self-contained file: no network, no installation, nothing sent anywhere. */
export const verifierPage = (): string => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>Vérifier un dossier de contrôle Zaki</title><style>${CSS}</style></head>
<body data-state="ready"><main>
<h1>Vérifier un dossier de contrôle</h1><p lang="ar" dir="rtl">التحقق من حزمة المراقبة الجبائية</p>
<label><b>Choisir le fichier ZIP</b>ou le déposer ici. <span lang="ar" dir="rtl">اختر ملف ZIP أو ضعه هنا</span>
<input id="file" type="file" accept=".zip,application/zip"></label>
<p class="on busy" role="status">Vérification en cours : <span id="step"></span></p>
<p class="on refused" role="alert">Ce fichier n’est pas un dossier de contrôle complet. Choisissez le ZIP d’origine.</p>
<section class="on done" aria-live="polite">
<div id="verdict"></div>
<div class="facts"><b id="company"></b><span id="period"></span></div>
<div class="facts">Empreinte du manifeste, à comparer avec celle affichée dans le logiciel :<code id="hash"></code></div>
<ul id="checks"></ul></section>
<footer>Cette page fonctionne sans connexion et n’envoie rien. Elle recalcule chaque empreinte à partir du contenu du ZIP.</footer>
</main><script>${VERIFIER_SCRIPT}${PAGE_SCRIPT}</script></body></html>
`;
