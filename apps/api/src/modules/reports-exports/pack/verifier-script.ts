/**
 * The program inside `verifier.html`. It runs in a browser without a network, so it is plain
 * JavaScript with no import. `zakiVerify` does all the checks and touches no page element, which
 * is how the tests run it. The formulas are those of packages/fiscal-engine/src/chain.ts, written
 * a second time on purpose: a check that shares its code with the product proves less.
 */
export const VERIFIER_SCRIPT = String.raw`
'use strict';
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);

function sha256(bytes) {
  const h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const w = new Uint32Array(64);
  const block = (data, at) => {
    for (let i = 0; i < 16; i++) {
      const j = at + i * 4;
      w[i] = (data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (k + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
  };
  const whole = bytes.length - (bytes.length % 64);
  for (let at = 0; at < whole; at += 64) block(bytes, at);
  const rest = bytes.length - whole;
  const tail = new Uint8Array(rest < 56 ? 64 : 128);
  tail.set(bytes.subarray(whole));
  tail[rest] = 0x80;
  const bits = new DataView(tail.buffer);
  bits.setUint32(tail.length - 8, Math.floor(bytes.length / 0x20000000));
  bits.setUint32(tail.length - 4, (bytes.length << 3) >>> 0);
  for (let at = 0; at < tail.length; at += 64) block(tail, at);
  return Array.from(h, (n) => n.toString(16).padStart(8, '0')).join('');
}
const utf8 = new TextEncoder();
const hashText = (text) => sha256(utf8.encode(text));
const joined = (...parts) => hashText(parts.join('\n'));

function* textLines(bytes) {
  const decoder = new TextDecoder();
  let from = 0;
  for (;;) {
    const end = bytes.indexOf(10, from);
    const line = bytes.subarray(from, end < 0 ? bytes.length : end);
    if (line.length > 0) yield decoder.decode(line);
    if (end < 0) return;
    from = end + 1;
  }
}

/** Semicolons, quotes doubled inside quotes, line breaks allowed inside quotes. */
function* csvRows(bytes) {
  const text = new TextDecoder().decode(bytes);
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += c; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ';') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); yield row; row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
}

const readJson = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

/**
 * files: Map of path to bytes. checkSignature(key, bytes, signature) answers true, false, or null
 * when this browser cannot tell. Every check gives { id, state: 'ok' | 'bad' | 'unknown', count,
 * problems: [{ code, where, expected, found }] }.
 */
async function zakiVerify(files, checkSignature, progress) {
  const say = progress || (() => Promise.resolve());
  const checks = [];
  const open = (id) => {
    const check = { id, state: 'ok', count: 0, problems: [] };
    checks.push(check);
    return check;
  };
  const wrong = (check, code, where, expected, found) => {
    check.state = 'bad';
    check.problems.push({ code, where: String(where), expected: String(expected ?? ''), found: String(found ?? '') });
  };
  const raw = files.get('manifest.json');
  if (!raw) {
    wrong(open('files'), 'MISSING', 'manifest.json');
    return { manifest: null, manifestHash: null, checks };
  }
  const manifest = readJson(raw);

  await say('files');
  const content = open('files');
  const listed = new Set(['manifest.json', 'manifest.sig.json']);
  for (const f of manifest.files) {
    listed.add(f.path);
    content.count++;
    const bytes = files.get(f.path);
    if (!bytes) { wrong(content, 'MISSING', f.path); continue; }
    const found = sha256(bytes);
    if (found !== f.sha256) wrong(content, 'CHANGED', f.path, f.sha256, found);
  }
  for (const path of files.keys()) if (!listed.has(path)) wrong(content, 'ADDED', path);

  const signed = open('signature');
  const sig = files.get('manifest.sig.json');
  if (!sig) wrong(signed, 'MISSING', 'manifest.sig.json');
  else {
    const s = readJson(sig);
    signed.count = 1;
    const answer = await checkSignature(s.public_key, raw, s.signature);
    if (answer === null) signed.state = 'unknown';
    if (answer === false) wrong(signed, 'SIGNATURE', 'manifest.json');
  }

  await say('chain');
  const chain = open('chain');
  const hashes = new Map();
  const states = new Map(manifest.chains.map((c) => [c.id, { facts: c, next: BigInt(c.first), prev: c.prev_hash }]));
  for (const c of manifest.chains) {
    const genesis = joined('ZAKI-ISCA-1', 'GENESIS', manifest.company.tenant_id, manifest.company.dossier_id, c.node_id, c.id);
    if (c.genesis !== genesis) wrong(chain, 'GENESIS', c.node_code, genesis, c.genesis);
    if (c.first === '1' && c.prev_hash !== genesis) wrong(chain, 'PREV', c.node_code + ' 1', genesis, c.prev_hash);
  }
  for (const text of textLines(files.get('07_integrite/chaines.jsonl') || new Uint8Array())) {
    const e = JSON.parse(text);
    const state = states.get(e.chain_id);
    const where = (state ? state.facts.node_code : e.chain_id) + ' ' + e.sequence_no + (e.document_number ? ' (' + e.document_number + ')' : '');
    if (!state) { wrong(chain, 'UNKNOWN_CHAIN', where); continue; }
    chain.count++;
    if (BigInt(e.sequence_no) !== state.next) wrong(chain, 'SEQUENCE', where, state.next, e.sequence_no);
    if (e.prev_hash !== state.prev) wrong(chain, 'PREV', where, state.prev, e.prev_hash);
    const payload = hashText(e.canonical_text);
    if (e.payload_hash !== payload) wrong(chain, 'TEXT', where, payload, e.payload_hash);
    const record = joined('ZAKI-ISCA-1', e.chain_id, e.sequence_no, e.prev_hash, e.record_type, e.record_id, e.occurred_at, payload);
    if (e.record_hash !== record) wrong(chain, 'RECORD', where, record, e.record_hash);
    hashes.set(e.chain_id + ':' + e.sequence_no, e.record_hash);
    state.next = BigInt(e.sequence_no) + 1n;
    state.prev = e.record_hash;
  }
  for (const { facts, next, prev } of states.values()) {
    if (next !== BigInt(facts.last) + 1n || prev !== facts.last_hash) {
      wrong(chain, 'END', facts.node_code, facts.last + ' ' + facts.last_hash, (next - 1n) + ' ' + prev);
    }
  }

  await say('seals');
  const seals = open('seals');
  let header = null, before = null, unknown = false;
  for (const row of csvRows(files.get('07_integrite/sceaux.csv') || new Uint8Array())) {
    if (!header) { header = row.map((c) => c.replace(/^\ufeff/, '')); continue; }
    const s = Object.fromEntries(header.map((name, i) => [name, row[i]]));
    seals.count++;
    const expected = joined('ZAKI-SEAL-1', manifest.company.tenant_id, s.numero, s.sceau_precedent, s.date_utc, hashText(s.contenu));
    if (s.empreinte !== expected) wrong(seals, 'SEAL', s.numero, expected, s.empreinte);
    if (before && s.sceau_precedent !== before) wrong(seals, 'PREV', s.numero, before, s.sceau_precedent);
    before = s.empreinte;
    const answer = await checkSignature(s.cle_publique, fromHex(s.empreinte), s.signature);
    if (answer === null) unknown = true;
    if (answer === false) wrong(seals, 'SIGNATURE', s.numero);
    for (const head of JSON.parse(s.contenu)) {
      const found = hashes.get(head.chain_id + ':' + head.sequence_no);
      if (found !== undefined && found !== head.record_hash) wrong(seals, 'SEALED_RECORD', s.numero, head.record_hash, found);
    }
  }
  if (unknown && seals.state === 'ok') seals.state = 'unknown';

  await say('rows');
  const rows = open('rows');
  const proven = new Set(hashes.values());
  for (const path of [...files.keys()].filter((p) => p.endsWith('.csv') && p !== '07_integrite/sceaux.csv').sort()) {
    let at = -1, line = 0;
    for (const row of csvRows(files.get(path))) {
      line++;
      if (line === 1) { at = row.indexOf('empreinte'); if (at < 0) break; continue; }
      rows.count++;
      if (!proven.has(row[at])) wrong(rows, 'UNPROVEN', path + ' ' + line, '', row[at]);
    }
  }
  return { manifest, manifestHash: sha256(raw), checks };
}
const fromHex = (hex) => Uint8Array.from(hex.match(/../g) || [], (b) => parseInt(b, 16));
`;
