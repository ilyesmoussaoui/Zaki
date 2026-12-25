import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Public keys whose licences and bundles this release accepts, in PEM form: one file per key in
 * `apps/api/vendor-keys`, written by `docker/generate-secrets.sh public-key` and shipped in the
 * image. Add the new key one release before the control plane starts to sign with it, and remove
 * the old one when its last licence has ended. Private keys are never in the repository.
 */
const folder = fileURLToPath(new URL('../../../../vendor-keys/', import.meta.url));

export const TRUSTED_LICENSE_KEYS: readonly string[] = existsSync(folder)
  ? readdirSync(folder)
      .filter((name) => name.endsWith('.pem'))
      .sort()
      .map((name) => readFileSync(`${folder}${name}`, 'utf8'))
  : [];
