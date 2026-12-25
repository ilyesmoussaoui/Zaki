export const vansErrors = {
  /** Unknown device, bad signature or repeated request. Never says which. */
  'device.unauthenticated': 401,
  /** The device was withdrawn. It keeps its records and can no longer send. */
  'device.revoked': 401,
  /** `serverTime` lets the device correct the time it signs with. */
  'device.clock_skew': 401,
  'device.quarantined': 409,
} as const satisfies Record<string, number>;
