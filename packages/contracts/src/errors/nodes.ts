export const nodesErrors = {
  /** Unknown, used by another server, cancelled or past its date. Never says which. */
  'node.code_invalid': 409,
  /** The server is activated: its first screen no longer exists. */
  'node.already_activated': 409,
  'node.activation_running': 409,
  /** A file that is damaged, incomplete, or not made for this server. `reason` says which. */
  'node.file_invalid': 409,
  /** The restored backup is older than what the cloud holds, so the cloud's copy must be used. */
  'node.backup_behind_cloud': 409,
  /** The restored backup and the cloud disagree about the past, or are of two servers. */
  'node.backup_diverged': 409,
  /** Changes are entered on the customer's own server. Here they can only be read. */
  'tenant.managed_by_server': 409,
  /** No other batch than the next one is accepted. `expected` is its number. */
  'node.batch_out_of_order': 409,
  /** The same number with other content: two servers write as one. A person must decide. */
  'node.diverged': 409,
  /** The cloud's own checks refused a change. `detail` is for the vendor's support. */
  'node.batch_refused': 409,
  /** The server is newer than the cloud. It keeps its changes and tries again. */
  'node.cloud_outdated': 409,
  'node.cloud_unreachable': 502,
} as const satisfies Record<string, number>;
