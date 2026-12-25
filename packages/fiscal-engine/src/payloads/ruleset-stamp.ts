import type { CanonicalValue } from '../canonical.js';

/** Which legal rates applied. */
export interface RulesetStamp {
  readonly code: string;
  readonly version: number;
  readonly contentSha256: string;
}

export const rulesetStamp = (r: RulesetStamp): CanonicalValue => ({
  code: r.code,
  version: String(r.version),
  content_sha256: r.contentSha256,
});
