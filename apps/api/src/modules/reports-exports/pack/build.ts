import { createHash } from 'node:crypto';
import {
  buildCsv,
  buildXlsx,
  buildZip,
  type Cell,
  type Column,
  type ZipEntry,
} from '../../../platform/archive/index.js';
import type { ChainFacts, Stretch } from '../../audit-isca/index.js';
import type { Deps } from '../ports.js';
import { integrityReport, processing, readmeAr, readmeFr, type PackFacts } from './documents.js';
import { TABLES, type PackColumn, type PackTable, type Scope } from './tables.js';
import { verifierPage } from './verifier-page.js';

export interface PackRequest extends Scope {
  readonly start: string;
  readonly end: string;
  readonly now: Date;
  readonly userId: string | null;
}
export interface BuiltPack {
  readonly name: string;
  readonly bytes: Uint8Array;
  /** What a person compares with the number the offline verifier shows. */
  readonly manifestSha256: string;
  readonly recordsCount: number;
}

/** Excel opens larger sheets very slowly. The CSV is always complete. */
const XLSX_ROWS = 500_000;
const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const LF = Buffer.from('\n');

const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
const utcDay = (day: string) => new Date(`${day}T00:00:00Z`);

/** The months a period touches, cut at its two ends. */
export function monthsOf(start: string, end: string): { from: Date; to: Date }[] {
  const months: { from: Date; to: Date }[] = [];
  let from = utcDay(start);
  const last = utcDay(end);
  while (from <= last) {
    const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const to = new Date(next.getTime() - 86_400_000);
    months.push({ from, to: to < last ? to : last });
    from = next;
  }
  return months;
}

const columnsOf = (columns: readonly PackColumn[]): Column[] =>
  columns.map((c) => ({
    header: c.name,
    type: c.type,
    width: Math.max(c.name.length + 2, c.type === 'text' ? 20 : 14),
  }));

/** The part of each chain that proves the lines of the pack. */
class Stretches {
  readonly #found = new Map<string, Stretch>();
  constructor(private readonly heads: ReadonlyMap<string, bigint>) {}

  /** False for a record made after the pack was started: it belongs to the next one. */
  take(chainId: string | null | undefined, sequenceNo: bigint | null | undefined): boolean {
    if (!chainId || sequenceNo === null || sequenceNo === undefined) return true;
    if (sequenceNo > (this.heads.get(chainId) ?? 0n)) return false;
    this.widen(chainId, { first: sequenceNo, last: sequenceNo });
    return true;
  }
  widen(chainId: string, { first, last }: Stretch): void {
    const head = this.heads.get(chainId) ?? 0n;
    const known = this.#found.get(chainId);
    const end = last < head ? last : head;
    this.#found.set(chainId, {
      first: known && known.first < first ? known.first : first,
      last: known && known.last > end ? known.last : end,
    });
  }
  of = (chainId: string) => this.#found.get(chainId);
}

async function readTable(deps: Deps, r: PackRequest, table: PackTable, stretches: Stretches) {
  const periods = table.byMonth
    ? monthsOf(r.start, r.end)
    : [{ from: utcDay(r.start), to: utcDay(r.end) }];
  const rows: Cell[][] = [];
  for (const { from, to } of periods) {
    const found = await deps.db.withTenant({ tenantId: r.tenantId }, (tx) =>
      table.rows(tx, r, from, to),
    );
    for (const row of found) {
      if (stretches.take(row.chain_id, row.sequence_no)) rows.push(row.cells);
    }
  }
  return rows;
}

const SEALS: readonly PackColumn[] = [
  ['numero', 'Numéro du sceau', 'رقم الختم'],
  ['date_utc', 'Date et heure du sceau, UTC', 'تاريخ وساعة الختم بالتوقيت العالمي'],
  ['contenu', 'Dernier enregistrement de chaque chaîne', 'آخر تسجيل في كل سلسلة'],
  ['sceau_precedent', 'Empreinte du sceau précédent', 'بصمة الختم السابق'],
  ['empreinte', 'Empreinte du sceau', 'بصمة الختم'],
  ['signature', 'Signature Ed25519 du poste', 'توقيع الجهاز Ed25519'],
  ['cle_publique', 'Clé publique du poste', 'المفتاح العمومي للجهاز'],
  ['contresignature', "Contresignature de l'éditeur", 'توقيع الناشر'],
  ['contresignature_cle', 'Clé de la contresignature', 'مفتاح توقيع الناشر'],
  ['contresigne_le', 'Date de la contresignature, UTC', 'تاريخ توقيع الناشر'],
].map(([name = '', fr = '', ar = '']) => ({ name, type: 'text', fr, ar }));

const ENTRY: readonly PackColumn[] = [
  ['chain_id', 'Chaîne', 'السلسلة'],
  ['sequence_no', 'Position dans la chaîne', 'الرتبة في السلسلة'],
  ['record_type', "Nature de l'enregistrement", 'طبيعة التسجيل'],
  ['record_id', "Identifiant de l'enregistrement", 'معرّف التسجيل'],
  ['document_number', 'Numéro de la pièce', 'رقم الوثيقة'],
  ['occurred_at', "Date et heure de l'enregistrement, UTC", 'تاريخ التسجيل بالتوقيت العالمي'],
  ['prev_hash', "Empreinte de l'enregistrement précédent", 'بصمة التسجيل السابق'],
  ['payload_hash', 'Empreinte du texte', 'بصمة النص'],
  ['record_hash', "Empreinte de l'enregistrement", 'بصمة التسجيل'],
  ['canonical_text', 'Texte exact qui a été protégé', 'النص الدقيق المحمي'],
].map(([name = '', fr = '', ar = '']) => ({ name, type: 'text', fr, ar }));

const TYPES = {
  text: 'texte',
  amount: 'montant en DA, 4 décimales',
  quantity: 'nombre, 4 décimales',
  integer: 'entier',
  date: 'date AAAA-MM-JJ',
} as const;

function dictionary(): Uint8Array {
  const headers = ['fichier', 'colonne', 'type', 'signification_fr', 'signification_ar'];
  const lines = (path: string, columns: readonly PackColumn[]) =>
    columns.map((c): Cell[] => [path, c.name, TYPES[c.type], c.fr, c.ar]);
  return buildCsv(
    headers.map((header) => ({ header, type: 'text', width: 20 })),
    [
      ...TABLES.flatMap((t) => lines(`${t.path}.csv`, t.columns)),
      ...lines('07_integrite/chaines.jsonl', ENTRY),
      ...lines('07_integrite/sceaux.csv', SEALS),
    ],
  );
}

interface ChainPart {
  readonly facts: ChainFacts;
  readonly stretch: Stretch;
  readonly prevHash: string;
  readonly lastHash: string;
}

async function readChains(
  deps: Deps,
  r: PackRequest,
  chains: readonly ChainFacts[],
  stretches: Stretches,
) {
  // Midnight in Algiers, which has no summer time.
  const from = new Date(`${r.start}T00:00:00+01:00`);
  const before = new Date(new Date(`${r.end}T00:00:00+01:00`).getTime() + 86_400_000);
  const parts: ChainPart[] = [];
  const text: Buffer[] = [];
  let count = 0;
  for (const facts of chains) {
    const made = await deps.db.withTenant({ tenantId: r.tenantId }, (tx) =>
      deps.evidence.recordedBetween(tx, facts.id, from, before),
    );
    if (made && made.first <= facts.head) stretches.widen(facts.id, made);
    const stretch = stretches.of(facts.id);
    if (!stretch) continue;
    let prevHash: string | null = null;
    let lastHash = '';
    for await (const page of deps.evidence.entries(r, facts.id, stretch)) {
      for (const e of page) {
        prevHash ??= e.prevHash;
        lastHash = e.recordHash;
        count += 1;
        text.push(
          Buffer.from(
            JSON.stringify({
              chain_id: facts.id,
              sequence_no: e.sequenceNo,
              record_type: e.recordType,
              record_id: e.recordId,
              document_number: e.documentNumber,
              occurred_at: e.occurredAt,
              prev_hash: e.prevHash,
              payload_hash: e.payloadHash,
              record_hash: e.recordHash,
              canonical_text: e.canonicalText,
            }),
            'utf8',
          ),
          LF,
        );
      }
    }
    if (prevHash !== null) parts.push({ facts, stretch, prevHash, lastHash });
  }
  return { parts, count, bytes: Buffer.concat(text), from };
}

/** Everything of fiscal-dz.md, section 11.3, in one ZIP that needs none of our software. */
export async function buildPack(deps: Deps, r: PackRequest): Promise<BuiltPack> {
  const scope = { tenantId: r.tenantId };
  // First, so that the report speaks about the same records as the pack or older ones.
  const reports = await deps.evidence.verify(r, { now: r.now, userId: r.userId });
  const { chains, company } = await deps.db.withTenant(scope, async (tx) => ({
    chains: await deps.evidence.chains(tx, r.dossierId),
    company: await tx.dossier.findFirstOrThrow({
      where: { id: r.dossierId },
      select: { legalName: true, nif: true, rc: true },
    }),
  }));
  const stretches = new Stretches(new Map(chains.map((c) => [c.id, c.head])));

  const files: ZipEntry[] = [];
  const add = (path: string, bytes: Uint8Array) => files.push({ path, bytes });
  const counts = new Map<string, number>();
  for (const table of TABLES) {
    const rows = await readTable(deps, r, table, stretches);
    const columns = columnsOf(table.columns);
    counts.set(table.path, rows.length);
    add(`${table.path}.csv`, buildCsv(columns, rows));
    if (rows.length <= XLSX_ROWS) {
      const name = table.path.slice(table.path.indexOf('/') + 1);
      add(`${table.path}.xlsx`, buildXlsx([{ name, columns, rows }], r.now));
    }
  }

  const evidence = await readChains(deps, r, chains, stretches);
  const { seals, rulesets } = await deps.db.withTenant(scope, async (tx) => {
    const used = await tx.$queryRaw<{ ruleset_id: string }[]>`
      SELECT ruleset_id::text FROM zaki_pack_rulesets(${r.tenantId}::uuid, ${r.dossierId}::uuid,
        ${utcDay(r.start)}::date, ${utcDay(r.end)}::date) ORDER BY 1`;
    const contents = [];
    for (const { ruleset_id: id } of used) contents.push(await deps.fiscal.rulesetById(tx, id));
    return { seals: await deps.evidence.seals(tx, evidence.from), rulesets: contents };
  });
  add('06_regles/legal_rulesets.json', json(rulesets));
  add('07_integrite/chaines.jsonl', evidence.bytes);
  add(
    '07_integrite/sceaux.csv',
    buildCsv(
      columnsOf(SEALS),
      seals.map((s) => [
        s.sealNo,
        s.sealedAt,
        s.headsText,
        s.prevHash,
        s.sealHash,
        s.signature,
        s.publicKey,
        s.countersignature?.signature ?? null,
        s.countersignature?.keyId ?? null,
        s.countersignature?.signedAt ?? null,
      ]),
    ),
  );
  add('07_integrite/verifier.html', Buffer.from(verifierPage(), 'utf8'));
  add('08_documentation/dictionnaire.csv', dictionary());

  const facts: PackFacts = {
    company: company.legalName,
    nif: company.nif,
    rc: company.rc,
    start: r.start,
    end: r.end,
    generatedAt: new Intl.DateTimeFormat('fr-DZ', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: 'Africa/Algiers',
      numberingSystem: 'latn',
      hour12: false,
    }).format(r.now),
    version: deps.version,
    reports,
    counts,
    nodes: new Map(chains.map((c) => [c.id, `${c.nodeName} (${c.nodeCode})`])),
  };
  const fonts = deps.fonts();
  const pages = [
    ['README_FR', 'Dossier de contrôle fiscal', readmeFr(facts, TABLES, fonts)],
    ['README_AR', 'حزمة المراقبة الجبائية', readmeAr(facts, TABLES, fonts)],
    ['07_integrite/rapport', 'Rapport d’intégrité', integrityReport(facts, fonts)],
    ['08_documentation/traitements', 'Traitements', processing(facts, fonts)],
  ] as const;
  for (const [path, title, html] of pages) {
    if (deps.pdf) add(`${path}.pdf`, await deps.pdf({ html, title }));
    else add(`${path}.html`, Buffer.from(html, 'utf8'));
  }

  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifest = json({
    format: 'zaki-audit-pack.v1',
    application: { name: 'Zaki', version: deps.version },
    generated_at: r.now.toISOString(),
    company: {
      tenant_id: r.tenantId,
      dossier_id: r.dossierId,
      legal_name: company.legalName,
      nif: company.nif,
      rc: company.rc,
    },
    period: { start: r.start, end: r.end },
    verification: reports.map((v) => ({
      chain_id: v.chainId,
      result: v.result,
      findings: v.findingsCount,
      up_to: v.toSequenceNo,
    })),
    chains: evidence.parts.map(({ facts: c, stretch, prevHash, lastHash }) => ({
      id: c.id,
      node_id: c.nodeId,
      node_code: c.nodeCode,
      node_name: c.nodeName,
      public_key: c.publicKey,
      genesis: c.genesis,
      first: stretch.first.toString(),
      last: stretch.last.toString(),
      prev_hash: prevHash,
      last_hash: lastHash,
    })),
    files: files.map((f) => ({ path: f.path, size: f.bytes.length, sha256: sha256Hex(f.bytes) })),
  });
  const { publicKey, signature } = deps.evidence.sign(manifest);
  const proof = json({
    signs: 'manifest.json',
    algorithm: 'Ed25519',
    public_key: publicKey,
    signature,
  });
  const first: ZipEntry[] = [
    { path: 'manifest.json', bytes: manifest },
    { path: 'manifest.sig.json', bytes: proof },
  ];
  return {
    name: `Dossier-controle-${company.nif}-${r.start}-${r.end}.zip`,
    bytes: buildZip([...first, ...files], r.now),
    manifestSha256: sha256Hex(manifest),
    recordsCount: evidence.count,
  };
}
