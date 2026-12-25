import type { KeyObject } from 'node:crypto';
import { CompactSign, compactVerify, errors } from 'jose';
import { z } from 'zod';
import type { TrustedKeys } from '../../entitlements/index.js';

const ALGORITHM = 'EdDSA';
export const BUNDLE_TYPE = 'zaki-bundle+jwt';
export const PACKAGE_TYPE = 'zaki-package+jwt';

const hash = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * What the vendor gives to one server: its licence, the identity of the companies, and the legal
 * rates. Signed with the licence key, so it is worth the same from the internet or a USB key.
 * Rows stay text from one database to the other: JavaScript must never read an amount as a number.
 */
export const bundle = z.object({
  tenantId: z.uuid(),
  nodeId: z.uuid(),
  /** Raw key of the server it is made for. */
  publicKey: z.string(),
  issuedAt: z.iso.datetime(),
  /** Changes only when the vendor changed something. */
  hash,
  license: z.string(),
  rows: z.string(),
  rulesets: z.array(z.string()),
  /** Whose records this server continues, and where they ended in the cloud. */
  previous: z
    .object({
      nodeId: z.uuid(),
      kind: z.enum(['CLOUD', 'LOCAL_SERVER']),
      seq: z.string().regex(/^\d+$/),
      hash: hash.nullable(),
    })
    .nullable(),
});
export type Bundle = z.infer<typeof bundle>;

const packageEnd = z.object({ sha256: hash, pages: z.int() });
export type PackageEnd = z.infer<typeof packageEnd>;

export interface BundleSigner {
  bundle(content: Bundle): Promise<string>;
  packageEnd(content: PackageEnd): Promise<string>;
}

export function createBundleSigner(privateKey: KeyObject, keyId: string): BundleSigner {
  const sign = (typ: string, content: unknown) =>
    new CompactSign(Buffer.from(JSON.stringify(content)))
      .setProtectedHeader({ alg: ALGORITHM, typ, kid: keyId })
      .sign(privateKey);
  return {
    bundle: (content) => sign(BUNDLE_TYPE, content),
    packageEnd: (content) => sign(PACKAGE_TYPE, content),
  };
}

/** Null when the text is not signed by the vendor, or is not of this type. */
async function read<T>(
  keys: TrustedKeys,
  typ: string,
  schema: z.ZodType<T>,
  token: string,
): Promise<T | null> {
  try {
    const { payload, protectedHeader } = await compactVerify(
      token,
      ({ kid }) => {
        const key = keys.get(kid ?? '');
        if (!key) throw new errors.JWSInvalid('Unknown key');
        return key;
      },
      { algorithms: [ALGORITHM] },
    );
    if (protectedHeader.typ !== typ) return null;
    return schema.safeParse(JSON.parse(Buffer.from(payload).toString('utf8'))).data ?? null;
  } catch (error) {
    if (error instanceof errors.JOSEError || error instanceof SyntaxError) return null;
    if (error instanceof TypeError) return null;
    throw error;
  }
}
export const readBundle = (keys: TrustedKeys, token: string) =>
  read(keys, BUNDLE_TYPE, bundle, token);
export const readPackageEnd = (keys: TrustedKeys, token: string) =>
  read(keys, PACKAGE_TYPE, packageEnd, token);
