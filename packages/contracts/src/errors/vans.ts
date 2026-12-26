export const vansErrors = {
  /** Unknown device, bad signature or repeated request. Never says which. */
  'device.unauthenticated': 401,
  /** The device was withdrawn. It keeps its records and can no longer send. */
  'device.revoked': 401,
  /** `serverTime` lets the device correct the time it signs with. */
  'device.clock_skew': 401,
  'device.quarantined': 409,
  /** Wrong, used or expired. Never says which. */
  'device.invitation_invalid': 422,
  /** The van already has a phone. `device`. */
  'van.device_in_use': 409,
  /** What the phone has not sent would be lost. `tour`. */
  'van.device_has_open_tour': 409,
  /** The van has no phone, or it is stopped. */
  'van.device_missing': 409,
  /** The earlier tour of this van is not finished. `tour`. */
  'van.busy': 409,
  /** Neither a BL authorisation nor direct invoicing: the van could sell nothing. */
  'van.cannot_sell': 409,
  /** `reason`: not a driver, no user account, archived. */
  'van.driver_not_ready': 409,
  /** The phone still holds the day's documents. */
  'van.tour_not_returned': 409,
} as const satisfies Record<string, number>;
