import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { fileAnswer, fileBytes } from './files.js';
import { idParams, instant, uuid } from './primitives.js';
import { counter, ed25519PublicKey, ed25519Signature, instantMs, sha256 } from './sync.js';

/**
 * A customer's own server: docs/spec/on-premise.md. The vendor registers it and gives a code.
 * The server makes its key, trades the code for a signed bundle, and from then on sends its
 * changes to the cloud. Everything also works with a USB key, without the internet.
 */

/** Crockford base 32, without I, L, O and U. 80 random bits: `7K2M-90QX-4BTV-R3HF`. */
export const activationCode = z
  .string()
  .transform((text) =>
    text
      .toUpperCase()
      .replace(/[\s-]/g, '')
      .replace(/O/g, '0')
      .replace(/[IL]/g, '1')
      .replace(/(.{4})(?=.)/g, '$1-'),
  )
  .pipe(z.string().regex(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/, 'activation_code'));

const servedVersion = z.string().max(40);
/** Largest file from a USB key. A larger history is loaded through the internet. */
export const ACTIVATION_FILE_MAX_BYTES = 512 * 1024 * 1024;
export const SERVER_FILE_TYPE = 'application/vnd.zaki.server';

// The server's first screen ------------------------------------------------------------

export const installationState = z.enum([
  /** Ready for work, in the cloud or on a customer's server. */
  'READY',
  /** A new server that waits for its activation code. */
  'NEW',
  /** A backup was restored, or the disk of the key was lost: a new code is needed. */
  'RESTORED',
]);
export const activationStep = z.enum(['SIGN_IN', 'COMPANY', 'RECORDS', 'CHECK', 'DONE']);

export const installation = {
  /** The web application asks this first, and shows the activation screen when it is not READY. */
  status: endpoint({
    id: 'installation.status',
    method: 'GET',
    path: '/api/v1/installation',
    access: { audience: 'public' },
    response: z.object({
      role: z.enum(['cloud', 'local']),
      state: installationState,
      version: servedVersion,
      /** The only customer of this server, so nobody types its identifier to sign in. */
      company: z.object({ slug: z.string(), name: z.string() }).nullable(),
      /** The activation in progress, or the last one when it failed. */
      activation: z
        .object({
          step: activationStep,
          /** Rows loaded so far. */
          rows: z.int(),
          error: z.string().nullable(),
        })
        .nullable(),
    }),
  }),
  /** Starts the activation through the internet. Follow it with `status`. */
  activate: endpoint({
    id: 'installation.activate',
    method: 'POST',
    path: '/api/v1/installation/activate',
    access: { audience: 'public' },
    body: z.object({ code: activationCode }),
    response: z.null(),
    status: 202,
  }),
  /** Without internet: the file to carry to the vendor, who answers with an activation file. */
  request: endpoint({
    id: 'installation.request',
    method: 'POST',
    path: '/api/v1/installation/request',
    access: { audience: 'public' },
    body: z.object({ code: activationCode }),
    response: fileAnswer,
    download: true,
  }),
  activateFromFile: endpoint({
    id: 'installation.activateFromFile',
    method: 'POST',
    path: '/api/v1/installation/activate-from-file',
    access: { audience: 'public' },
    upload: ACTIVATION_FILE_MAX_BYTES,
    body: fileBytes,
    response: z.null(),
    status: 202,
  }),
};

// For the customer, on an activated server ----------------------------------------------

export const syncState = z.enum([
  'UP_TO_DATE',
  /** Changes wait and the cloud was reached recently. */
  'SENDING',
  /** No contact for some time. Work goes on. */
  'OFFLINE',
  /** The cloud refuses what is sent. The vendor must act. `problem` says why. */
  'BLOCKED',
]);
const backupReport = z.object({
  /** End of the last complete backup, and its size. */
  at: instant.nullable(),
  sizeBytes: z.number().nullable(),
  /** The last attempt failed. */
  failed: z.boolean(),
});

/** How the customer's server and the cloud's copy of it stand. */
const syncStatus = z.object({
  /** SERVER: this is the customer's server. COPY: this is the cloud's read-only copy. */
  side: z.enum(['SERVER', 'COPY']),
  state: syncState,
  server: z.object({ code: z.string(), name: z.string() }),
  lastContactAt: instant.nullable(),
  /** Changes that the cloud does not have yet. Unknown on the copy. */
  waitingChanges: z.int().nullable(),
  waitingFiles: z.int(),
  problem: z.object({ code: z.string(), detail: z.string().nullable() }).nullable(),
  backup: backupReport.nullable(),
});

export const serverSync = {
  /** For everybody: a small sign in the header. Null for a customer who works in the cloud. */
  read: endpoint({
    id: 'serverSync.read',
    method: 'GET',
    path: '/api/v1/server-sync',
    access: { audience: 'tenant', allowedUntil: 'ARCHIVED' },
    response: z.object({ sync: syncStatus.nullable() }),
  }),
  /** The vendor's update file from a USB key: a new licence, legal rates and company identity. */
  importUpdate: endpoint({
    id: 'serverSync.importUpdate',
    method: 'POST',
    path: '/api/v1/server-sync/update',
    access: {
      audience: 'tenant',
      permission: 'company.dossier.manage',
      allowedUntil: 'ARCHIVED',
    },
    upload: 20 * 1024 * 1024,
    body: fileBytes,
    response: z.object({
      license: z.object({ expiresAt: instant, graceEndsAt: instant }).nullable(),
    }),
  }),
};

// For the vendor ------------------------------------------------------------------------

const admins = { audience: 'platform', roles: ['OWNER', 'ADMIN'] } as const;
const licenseTerms = {
  validDays: z.int().min(1).max(400).default(90),
  graceDays: z.int().min(0).max(90).default(14),
};

export const serverReport = z.object({
  version: servedVersion,
  waitingChanges: z.int(),
  waitingFiles: z.int(),
  diskFreeBytes: z.number().nullable(),
  databaseBytes: z.number(),
  backup: backupReport,
  problem: z.object({ code: z.string(), detail: z.string().max(2000).nullable() }).nullable(),
});
export type ServerReport = z.infer<typeof serverReport>;

export const customerServer = z.object({
  id: uuid,
  /** Appears in document numbers when it does not own the main series: `S2`. */
  code: z.string(),
  name: z.string(),
  status: z.enum(['PENDING', 'ACTIVE', 'QUARANTINED', 'RETIRED']),
  replacesId: uuid.nullable(),
  codeExpiresAt: instant.nullable(),
  activatedAt: instant.nullable(),
  lastContactAt: instant.nullable(),
  /** Batches applied here. */
  receivedBatches: counter,
  licenseExpiresAt: instant.nullable(),
  report: serverReport.nullable(),
});
/** `code` is shown once and stored nowhere. */
const withCode = customerServer.extend({
  activation: z.object({ code: z.string(), expiresAt: instant }),
});
const serverParams = idParams.extend({ serverId: uuid });

export const servers = {
  list: endpoint({
    id: 'servers.list',
    method: 'GET',
    path: '/platform/v1/tenants/:id/servers',
    access: { audience: 'platform' },
    params: idParams,
    response: z.object({ items: z.array(customerServer) }),
  }),
  /**
   * Prepares a server and gives its activation code. When it is activated, the customer's work
   * moves there and the cloud keeps a read-only copy. A lost or restored server is always
   * replaced by a new one: two machines must never write the same series.
   */
  register: endpoint({
    id: 'servers.register',
    method: 'POST',
    path: '/platform/v1/tenants/:id/servers',
    access: admins,
    params: idParams,
    body: z.object({ name: z.string().trim().min(1).max(120), ...licenseTerms }),
    response: withCode,
    status: 201,
  }),
  /** Another code for a server that is not activated yet. The previous one stops working. */
  renewCode: endpoint({
    id: 'servers.renewCode',
    method: 'POST',
    path: '/platform/v1/tenants/:id/servers/:serverId/code',
    access: admins,
    params: serverParams,
    body: z.object(licenseTerms),
    response: withCode,
  }),
  /** Trades the request file of a server without internet for its activation file. */
  activationFile: endpoint({
    id: 'servers.activationFile',
    method: 'POST',
    path: '/platform/v1/server-activations',
    access: admins,
    upload: 16 * 1024,
    body: fileBytes,
    response: fileAnswer,
    download: true,
  }),
  /** For a server without internet: the current licence, legal rates and company identity. */
  updateFile: endpoint({
    id: 'servers.updateFile',
    method: 'GET',
    path: '/platform/v1/tenants/:id/servers/:serverId/update-file',
    access: admins,
    params: serverParams,
    response: fileAnswer,
    download: true,
  }),
};

// Between the server and the cloud --------------------------------------------------------

/** What a server says of itself to be activated. `proof` shows that it holds the key. */
export const enrolment = z.strictObject({
  code: activationCode,
  publicKey: ed25519PublicKey,
  version: servedVersion,
  proof: ed25519Signature,
});
export type Enrolment = z.infer<typeof enrolment>;

const head = z.object({ seq: counter, hash: sha256 });
const server = {
  audience: 'device',
  kinds: ['LOCAL_SERVER'],
  // A suspended customer still hands over its legal records and receives its licence.
  allowedUntil: 'ARCHIVED',
} as const;
const fileContent = z.object({ content: z.base64() });
/** Room for an uploaded file in base 64, and for the largest batch. */
const LARGE = 16 * 1024 * 1024;

export const serverLink = {
  enroll: endpoint({
    id: 'serverLink.enroll',
    method: 'POST',
    path: '/sync/v1/server/enrolment',
    access: { audience: 'public' },
    body: enrolment,
    /** A signed bundle: see node-sync/domain/bundle.ts. */
    response: z.object({ bundle: z.string() }),
  }),
  /** The customer's existing records, page after page. */
  records: endpoint({
    id: 'serverLink.records',
    method: 'GET',
    path: '/sync/v1/server/records',
    access: server,
    query: z.strictObject({ after: z.string().max(2000).optional() }),
    /** `page` is one line of an activation file. */
    response: z.object({ page: z.string().nullable(), next: z.string().nullable() }),
  }),
  /** Every minute: a sign of life, and whatever the vendor changed. */
  exchange: endpoint({
    id: 'serverLink.exchange',
    method: 'POST',
    path: '/sync/v1/server/exchange',
    access: server,
    body: z.strictObject({ bundleHash: sha256.nullable(), report: serverReport }),
    response: z.object({
      bundle: z.string().nullable(),
      received: head,
      wantedFiles: z.array(uuid),
      serverTime: instantMs,
    }),
  }),
  /** One batch of changes, applied whole or not at all. Sending it again is harmless. */
  sendBatch: endpoint({
    id: 'serverLink.sendBatch',
    method: 'POST',
    path: '/sync/v1/server/batches',
    access: { ...server, maxBodyBytes: LARGE },
    body: z.strictObject({
      seq: counter,
      prevHash: sha256,
      sealedAt: instantMs,
      payloadHash: sha256,
      hash: sha256,
      signature: ed25519Signature,
      /** Text of the changes, gzip then base 64. */
      payload: z.base64(),
    }),
    response: z.object({ received: head }),
  }),
  sendFile: endpoint({
    id: 'serverLink.sendFile',
    method: 'PUT',
    path: '/sync/v1/server/files/:id',
    access: { ...server, maxBodyBytes: LARGE },
    params: idParams,
    body: fileContent,
    response: z.null(),
    status: 204,
  }),
  readFile: endpoint({
    id: 'serverLink.readFile',
    method: 'GET',
    path: '/sync/v1/server/files/:id',
    access: server,
    params: idParams,
    response: fileContent,
  }),
};
