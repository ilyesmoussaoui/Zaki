export const portalErrors = {
  /** The invitation is wrong, used, cancelled or too old. It never says which. */
  'portal.invitation_invalid': 409,
  /** The wholesaler closed ordering for now. Reading still works. */
  'portal.ordering_closed': 409,
  /** The client has to settle something with the wholesaler first. No reason is given here. */
  'portal.client_blocked': 409,
  /** `params`: minimum, total. Both before tax. */
  'portal.below_minimum': 409,
  /** A price or a promotion changed since the cart was shown. `params`: expected, actual. */
  'portal.total_changed': 409,
  /** `fields`: the lines that can no longer be ordered. */
  'portal.lines_unavailable': 409,
  /** The wholesaler already confirmed or refused it. */
  'portal.order_already_handled': 409,
  /** Another person of the same company signs in with this phone or e-mail. */
  'portal.login_taken': 409,
} as const satisfies Record<string, number>;
