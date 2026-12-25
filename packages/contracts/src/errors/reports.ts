export const reportsErrors = {
  /** Telegram or WhatsApp is not set up on this installation. */
  'owner.channel_unavailable': 409,
  /** The code is wrong, too old, or was tried too often. */
  'owner.code_refused': 409,
  /** The other side refused the message or did not answer. */
  'owner.message_not_delivered': 502,
  /** The address belongs to a private network, or is not `https`. */
  'owner.address_refused': 409,
  /** Confirm the channel first. */
  'owner.channel_not_confirmed': 409,
} as const satisfies Record<string, number>;
