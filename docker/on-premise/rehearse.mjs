#!/usr/bin/env node
/**
 * Rehearses the life of a customer's server with the real images: install, activate, work,
 * lose the internet, back up, restore, resync, refill from the cloud, update, fail an update.
 *
 *   rehearse.mjs <work folder> <kit> <newer kit> <broken kit> <cloud secrets>
 *
 * Needs images zaki/api and zaki/cloud-web of the first kit's version, built with the public key
 * that belongs to <cloud secrets>/license_signing_key. Uses its own Compose projects and ports,
 * and removes them at the end unless KEEP=1.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [work, kit, newerKit, brokenKit, secrets] = process.argv.slice(2).map((p) => resolve(p));
if (!secrets) {
  console.error('Usage: rehearse.mjs <work folder> <kit> <newer kit> <broken kit> <cloud secrets>');
  process.exit(2);
}
const repo = resolve(import.meta.dirname, '../..');
const version = (folder) => readFileSync(join(folder, 'version'), 'utf8').trim();

const CLOUD = { host: 'cloud.zaki.test', port: 9443, http: 9080, project: 'zaki-rehearsal-cloud' };
const SERVER = {
  host: 'server.zaki.test',
  port: 9543,
  http: 9180,
  project: 'zaki-rehearsal-server',
};
CLOUD.dir = join(work, 'cloud');
SERVER.dir = join(work, 'server');

const environment = (place) => ({
  ...process.env,
  COMPOSE_PROJECT_NAME: place.project,
  HTTP_PORT: String(place.http),
  HTTPS_PORT: String(place.port),
  ZAKI_YES: '1',
});
const run = (place, command, ...args) => {
  const done = spawnSync(command, args, {
    cwd: place.dir,
    env: environment(place),
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  appendFileSync(
    join(work, 'commands.log'),
    `\n$ ${command} ${args.join(' ')}\n${done.stdout}${done.stderr}`,
  );
  return done;
};
const must = (place, command, ...args) => {
  const done = run(place, command, ...args);
  if (done.status !== 0)
    throw new Error(`${command} ${args.join(' ')}\n${done.stdout}${done.stderr}`);
  return done.stdout;
};
const compose = (place, ...args) => must(place, 'docker', 'compose', ...args);
const zaki = (...args) => must(SERVER, './zaki.sh', ...args);

/** As a phone does before it trusts the server. */
const plain = (place, path) =>
  new Promise((done, failed) => {
    const headers = { host: place.host };
    http
      .get({ host: '127.0.0.1', port: place.http, path, headers }, async (response) => {
        const parts = await response.toArray();
        done({ status: response.statusCode, body: Buffer.concat(parts).toString() });
      })
      .on('error', failed);
  });

/** One person at one address, with their cookies. */
function browser(place) {
  const cookies = new Map();
  let dossier;
  const send = (method, path, body) =>
    new Promise((done, failed) => {
      const isFile = Buffer.isBuffer(body);
      const payload = body === undefined || isFile ? body : JSON.stringify(body);
      const request = https.request(
        {
          host: '127.0.0.1',
          port: place.port,
          servername: place.host,
          ca: place.ca,
          method,
          path,
          headers: {
            host: `${place.host}:${place.port}`,
            cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
            'idempotency-key': randomUUID(),
            ...(dossier ? { 'x-dossier-id': dossier } : {}),
            ...(payload
              ? { 'content-type': isFile ? 'application/octet-stream' : 'application/json' }
              : {}),
          },
        },
        (response) => {
          const parts = [];
          response.on('data', (part) => parts.push(part));
          response.on('end', () => {
            for (const line of response.headers['set-cookie'] ?? []) {
              const [pair] = line.split(';');
              cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
            }
            const text = Buffer.concat(parts).toString();
            const isJson = /json/.test(response.headers['content-type'] ?? '');
            done({ status: response.statusCode, body: isJson ? JSON.parse(text) : text });
          });
        },
      );
      request.on('error', failed);
      request.end(payload);
    });
  const call = async (method, path, body) => {
    const answer = await send(method, path, body);
    if (answer.status >= 300) {
      throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
    }
    return answer.body;
  };
  return { send, call, inDossier: (id) => (dossier = id) };
}

let step = 0;
const started = Date.now();
const passed = (text) => {
  step += 1;
  console.log(
    `✓ ${String(step).padStart(2)}  ${text}  (${Math.round((Date.now() - started) / 1000)} s)`,
  );
};
const check = (condition, text, detail = '') => {
  if (!condition) throw new Error(`✗ ${text} ${detail}`);
};
async function until(what, seconds, probe) {
  let last;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
    last = await probe().catch((error) => ({ error: error.message }));
    if (last === true) return;
  }
  throw new Error(`Waited ${seconds} s for: ${what}. Last: ${JSON.stringify(last)}`);
}

/** RFC 6238, for the vendor's second factor. */
function totp(secret) {
  const bits = [...secret.replace(/=+$/, '')]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const certificate = (place) =>
  compose(place, 'exec', '-T', 'web', 'cat', '/data/caddy/pki/authorities/local/root.crt');

async function startCloud() {
  mkdirSync(CLOUD.dir, { recursive: true });
  for (const name of ['docker-compose.yml', 'docker-compose.cloud.yml', 'docker']) {
    cpSync(join(repo, name), join(CLOUD.dir, name), { recursive: true });
  }
  rmSync(join(CLOUD.dir, 'docker/secrets'), { recursive: true, force: true });
  cpSync(secrets, join(CLOUD.dir, 'docker/secrets'), { recursive: true });
  writeFileSync(
    join(CLOUD.dir, 'docker-compose.rehearsal.yml'),
    `services: { web: { image: "zaki/cloud-web:${version(kit)}" } }\n`,
  );
  writeFileSync(
    join(CLOUD.dir, '.env'),
    `ZAKI_ROLE=cloud
COMPOSE_FILE=docker-compose.yml:docker-compose.cloud.yml:docker-compose.rehearsal.yml
ZAKI_VERSION=${version(kit)}
SITE_ADDRESS=${CLOUD.host}
ZAKI_PUBLIC_URL=https://${CLOUD.host}:${CLOUD.port}
CADDY_TLS=internal
`,
  );
  compose(CLOUD, 'up', '-d', '--wait', '--wait-timeout', '180', '--no-build');
  CLOUD.ca = certificate(CLOUD);
}

async function vendorSignsIn() {
  const email = 'vendor@zaki.test';
  const text = compose(CLOUD, 'exec', '-T', 'api', 'node', 'dist/create-owner.js', email, 'Vendor');
  const temporary = /shown once\): (\S+)/.exec(text)?.[1];
  const vendor = browser(CLOUD);
  const login = (more) =>
    vendor.call('POST', '/platform/v1/auth/login', { email, password: temporary, ...more });
  const { secret } = await login({});
  const newPassword = randomBytes(12).toString('base64url');
  const { step: state } = await login({ totp: totp(secret), newPassword });
  check(state === 'DONE', 'the vendor signs in', state);
  return vendor;
}

/** Signs in, and chooses a password of their own when asked to. */
async function patron(place, person) {
  const session = browser(place);
  const { slug: tenant, username, password } = person;
  let me = await session.call('POST', '/api/v1/auth/login', { tenant, username, password });
  if (me.user.mustChangePassword) {
    const next = randomBytes(12).toString('base64url');
    await session.call('POST', '/api/v1/me/password', { current: password, next });
    person.password = next;
    me = await session.call('GET', '/api/v1/me');
  }
  session.inDossier(me.dossiers[0].id);
  return session;
}
const addClient = (session, legalName) =>
  session.call('POST', '/api/v1/clients', { legalName, wilayaCode: '16' });
async function clients(session) {
  const { items } = await session.call('GET', '/api/v1/clients?limit=100');
  return items.map((c) => c.legalName).sort();
}
const has = (list, ...names) => names.every((name) => list.includes(name));

const installation = () => browser(SERVER).call('GET', '/api/v1/installation');
async function activate(code) {
  await browser(SERVER).call('POST', '/api/v1/installation/activate', { code });
  let refused = null;
  await until('the activation', 180, async () => {
    const now = await installation();
    refused = now.activation?.error ?? null;
    return now.state === 'READY' || refused !== null || now;
  });
  return refused;
}

async function rehearse() {
  await startCloud();
  passed('The cloud runs');
  const vendor = await vendorSignsIn();
  const created = await vendor.call('POST', '/platform/v1/tenants', {
    slug: 'grossiste',
    displayName: 'Grossiste El Bahdja',
    preset: 'GROSSISTE_PRO',
    start: { kind: 'TRIAL', days: 60 },
    dossier: {
      code: 'MAIN',
      legalName: 'SARL El Bahdja',
      legalForm: 'SARL',
      rc: '16/00-1234567B27',
      nif: '001612345678901',
      nis: '001616010000001',
      ai: '16010000001',
      address: '1 rue Didouche Mourad, Alger',
      shareCapital: '1000000',
      wilayaCode: '16',
    },
    owner: { username: 'patron', fullName: 'Le Patron' },
  });
  const person = {
    slug: 'grossiste',
    username: 'patron',
    password: created.owner.temporaryPassword,
  };
  const servers = `/platform/v1/tenants/${created.tenant.id}/servers`;
  const newCode = async (name) => (await vendor.call('POST', servers, { name })).activation.code;
  let inCloud = await patron(CLOUD, person);
  await addClient(inCloud, 'Client du cloud');
  passed('A customer works in the cloud');

  cpSync(kit, SERVER.dir, { recursive: true });
  // This machine plays the internet: the name of the cloud, and the certificate it has here.
  writeFileSync(join(SERVER.dir, 'cloud-ca.crt'), CLOUD.ca);
  const reach = {
    extra_hosts: [`${CLOUD.host}:host-gateway`],
    volumes: ['./cloud-ca.crt:/cloud-ca.crt:ro'],
    environment: { NODE_EXTRA_CA_CERTS: '/cloud-ca.crt' },
  };
  writeFileSync(
    join(SERVER.dir, 'docker-compose.override.yml'),
    JSON.stringify({ services: { api: reach, worker: reach } }),
  );
  zaki('install', SERVER.host, `https://${CLOUD.host}:${CLOUD.port}`);
  SERVER.ca = readFileSync(join(SERVER.dir, 'zaki-certificate.crt'), 'utf8');
  check((await installation()).state === 'NEW', 'a new server waits for its code');
  const forPhones = await plain(SERVER, '/zaki-certificate.crt');
  check(forPhones.body === SERVER.ca, 'a phone finds the certificate before it trusts the server');
  const drivers = await browser(SERVER).send('GET', '/van/');
  check(/<title>[^<]*Zaki/.test(drivers.body), 'the app of the drivers is there', drivers.body);
  const portal = await browser(SERVER).send('GET', '/portail/grossiste');
  check(portal.body.includes('/portail/assets/'), 'the order portal is there', portal.body);
  const office = await browser(SERVER).send('GET', '/portal/orders');
  check(/<div id="root">/.test(office.body), 'its office pages open by address', office.body);
  passed('A server is installed from the kit, without any download');

  check((await activate(await newCode('Dépôt'))) === null, 'the activation works');
  let onServer = await patron(SERVER, person);
  check(has(await clients(onServer), 'Client du cloud'), 'the past has come along');
  passed('It is activated, and holds what was recorded in the cloud');

  await addClient(onServer, 'Client du serveur');
  const copied = (...names) =>
    until(`${names} in the cloud`, 150, async () => {
      const list = await clients(inCloud);
      return has(list, ...names) || list;
    });
  await copied('Client du serveur');
  const refused = await inCloud.send('POST', '/api/v1/clients', { legalName: 'Refusé' });
  check(
    refused.body.code === 'tenant.managed_by_server',
    'the copy is read-only',
    JSON.stringify(refused.body),
  );
  passed('New work reaches the cloud, whose copy cannot be changed');

  compose(CLOUD, 'stop', 'web');
  await addClient(onServer, 'Client hors ligne');
  zaki('backup');
  const status = zaki('status');
  check(/activated for/.test(status), 'the status is readable', status);
  const backup = /zaki-\d{8}-\d{6}/.exec(status.split('Last backup:')[1])[0];
  passed('Without internet the work goes on, and is backed up');

  zaki('restore', backup);
  check((await installation()).state === 'RESTORED', 'a restored server asks for a new code');
  compose(CLOUD, 'start', 'web');
  await until('the cloud', 60, async () => Boolean(await vendor.call('GET', servers)));
  check(
    (await activate(await newCode('Dépôt, restauré'))) === null,
    'the restored server is activated',
  );
  onServer = await patron(SERVER, person);
  check(has(await clients(onServer), 'Client du serveur', 'Client hors ligne'), 'nothing is lost');
  await copied('Client hors ligne');
  passed('The backup is restored, and what only it had reaches the cloud');

  await addClient(onServer, 'Après la sauvegarde');
  await copied('Après la sauvegarde');
  zaki('restore', backup);
  const older = await activate(await newCode('Dépôt, trop ancien'));
  check(older === 'node.backup_behind_cloud', 'a backup older than the cloud is refused', older);
  zaki('restore', 'from-cloud');
  check((await activate(await newCode('Dépôt, repris du cloud'))) === null, 'the refill works');
  onServer = await patron(SERVER, person);
  check(
    has(await clients(onServer), 'Client du cloud', 'Client hors ligne', 'Après la sauvegarde'),
    'the cloud gave everything back',
  );
  await addClient(onServer, 'Après la reprise');
  await copied('Après la reprise');
  passed('An older backup is refused, and the server is filled again from the cloud');

  zaki('update', newerKit);
  check((await installation()).version === version(newerKit), 'the new version runs');
  onServer = await patron(SERVER, person);
  await addClient(onServer, 'Après la mise à jour');
  passed(`It is updated to ${version(newerKit)}`);

  const failed = run(SERVER, './zaki.sh', 'update', brokenKit);
  check(failed.status !== 0, 'a broken version is refused');
  check((await installation()).version === version(newerKit), 'the previous version runs again');
  onServer = await patron(SERVER, person);
  check(has(await clients(onServer), 'Après la mise à jour'), 'nothing is lost by a failed update');
  await addClient(onServer, 'Après le retour');
  await copied('Après la mise à jour', 'Après le retour');
  passed('A broken update goes back by itself, with all data');
  const list = await clients(onServer);
  check(
    JSON.stringify(list) === JSON.stringify(await clients(inCloud)),
    'both sides hold the same list',
  );
  passed('The server and the cloud hold the same clients');
}

function cleanUp() {
  for (const place of [SERVER, CLOUD]) {
    execFileSync('docker', ['compose', 'down', '-v', '--remove-orphans'], {
      cwd: place.dir,
      env: environment(place),
      stdio: 'ignore',
    });
  }
}

mkdirSync(work, { recursive: true });
try {
  await rehearse();
  if (process.env.KEEP !== '1') cleanUp();
} catch (error) {
  console.error(
    `\n${error.message}\nThe containers are left as they are. Commands: ${work}/commands.log`,
  );
  process.exit(1);
}
