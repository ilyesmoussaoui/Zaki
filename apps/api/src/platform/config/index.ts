import { createPrivateKey, createPublicKey, hkdfSync, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** `NAME_FILE` (a mounted secret) wins over `NAME`, which is for development only. */
function secret(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const file = env[`${name}_FILE`];
  const value = file ? readFileSync(file, 'utf8').trim() : env[name];
  return value === '' ? undefined : value;
}

const settings = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test']).default('production'),
  ZAKI_ROLE: z.enum(['cloud', 'local']),
  ZAKI_PUBLIC_URL: z.url(),
  ZAKI_CLOUD_URL: z.union([z.url(), z.literal('')]).default(''),
  ZAKI_VERSION: z.string().default('dev'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Addresses allowed to set X-Forwarded-For. Rate limits depend on it. */
  TRUSTED_PROXIES: z.string().default('loopback,uniquelocal'),
  DB_HOST: z.string().default('localhost'),
  DB_PORT: z.coerce.number().int().default(5432),
  DB_NAME: z.string().default('zaki'),
  DB_APP_USER: z.string().default('zaki_app'),
  DB_PLATFORM_USER: z.string().default('zaki_platform'),
  DB_READONLY_USER: z.string().default('zaki_readonly'),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().default(6379),
  /** Files on this disk, or on a volume mounted there. The backup job copies it. */
  STORAGE_DRIVER: z.enum(['disk']).default('disk'),
  STORAGE_PATH: z.string().default('./.data/files'),
  /** On-premise: the server's key and its place in the synchronisation. In no backup. */
  NODE_STATE_PATH: z.string().default('./.data/node'),
  /** The PDF service. Without it, documents print from the browser. */
  RENDERER_URL: z.union([z.url(), z.literal('')]).default(''),
});

export type KeyPurpose = 'pin' | 'totp' | 'approval' | 'preview' | 'idempotency';

export interface Config {
  readonly env: 'production' | 'development' | 'test';
  readonly role: 'cloud' | 'local';
  readonly publicUrl: string;
  readonly cloudUrl: string | null;
  readonly version: string;
  readonly host: string;
  readonly port: number;
  readonly logLevel: string;
  readonly trustedProxies: string[];
  readonly database: { app: string; platform?: string; readonly?: string; poolSize: number };
  readonly storagePath: string;
  readonly nodeStatePath: string;
  readonly rendererUrl: string | null;
  readonly redis: { host: string; port: number; password?: string };
  /** A 32-byte key for one purpose, derived from SESSION_SECRET. */
  key(purpose: KeyPurpose): Buffer;
  /** Signs for the cloud node of every cloud tenant. Null on a local server. */
  readonly cloudNode: { privateKey: KeyObject; publicKeyPem: string } | null;
  /** Signs license.jwt. Null on a local server, which only verifies. */
  readonly licenseSigning: { privateKey: KeyObject; publicKeyPem: string } | null;
}

function ed25519(pem: string | undefined, name: string) {
  if (!pem) return null;
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error(`${name} must be Ed25519`);
  const publicKeyPem = createPublicKey(privateKey)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  return { privateKey, publicKeyPem };
}

const address = (s: z.output<typeof settings>, user: string, password: string) =>
  `postgresql://${user}:${encodeURIComponent(password)}@${s.DB_HOST}:${s.DB_PORT}/${s.DB_NAME}`;

/** For migrations only. The API and the worker never receive the owner's password. */
export function databaseOwnerUrl(env: NodeJS.ProcessEnv = process.env): string {
  const password = secret(env, 'DB_OWNER_PASSWORD');
  if (!password) throw new Error('DB_OWNER_PASSWORD is missing');
  return address(settings.parse(env), env.DB_OWNER_USER ?? 'zaki_owner', password);
}

/** Reads and checks every setting once, at start. Nothing else reads process.env. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const s = settings.parse(env);
  const url = (user: string, name: string) => {
    const password = secret(env, name);
    if (!password) return undefined;
    return address(s, user, password);
  };
  const app = url(s.DB_APP_USER, 'DB_APP_PASSWORD');
  if (!app) throw new Error('DB_APP_PASSWORD is missing');
  const platform = url(s.DB_PLATFORM_USER, 'DB_PLATFORM_PASSWORD');
  const readonly = url(s.DB_READONLY_USER, 'DB_READONLY_PASSWORD');
  const redisPassword = secret(env, 'REDIS_PASSWORD');

  const master = secret(env, 'SESSION_SECRET');
  if (!master || master.length < 32) throw new Error('SESSION_SECRET needs 32 characters or more');

  const isCloud = s.ZAKI_ROLE === 'cloud';
  const licenseKey = secret(env, 'LICENSE_SIGNING_KEY');
  if (!isCloud && licenseKey) {
    throw new Error('LICENSE_SIGNING_KEY must never be present on a local server');
  }
  const cloudNode = isCloud ? ed25519(secret(env, 'CLOUD_NODE_KEY'), 'CLOUD_NODE_KEY') : null;
  const licenseSigning = isCloud ? ed25519(licenseKey, 'LICENSE_SIGNING_KEY') : null;
  if (isCloud && (!cloudNode || !licenseSigning || !platform || !readonly)) {
    throw new Error(
      'A cloud installation needs CLOUD_NODE_KEY, LICENSE_SIGNING_KEY, DB_PLATFORM_PASSWORD and DB_READONLY_PASSWORD',
    );
  }

  return {
    env: s.NODE_ENV,
    role: s.ZAKI_ROLE,
    publicUrl: s.ZAKI_PUBLIC_URL,
    cloudUrl: s.ZAKI_CLOUD_URL || null,
    version: s.ZAKI_VERSION,
    host: s.HOST,
    port: s.PORT,
    logLevel: s.LOG_LEVEL,
    trustedProxies: s.TRUSTED_PROXIES.split(',').map((p) => p.trim()),
    database: {
      app,
      ...(platform ? { platform } : {}),
      ...(readonly ? { readonly } : {}),
      poolSize: s.DB_POOL_SIZE,
    },
    storagePath: s.STORAGE_PATH,
    nodeStatePath: s.NODE_STATE_PATH,
    rendererUrl: s.RENDERER_URL || null,
    redis: {
      host: s.REDIS_HOST,
      port: s.REDIS_PORT,
      ...(redisPassword ? { password: redisPassword } : {}),
    },
    key: (purpose) => Buffer.from(hkdfSync('sha256', master, 'zaki', purpose, 32)),
    cloudNode,
    licenseSigning,
  };
}
