/**
 * Public keys whose licences this release accepts, in PEM form. Add the new key one release before
 * the control plane starts to sign with it, and remove the old one when its last licence has ended.
 * The matching private keys are never in the repository: see the module README.
 */
export const TRUSTED_LICENSE_KEYS: readonly string[] = [];
