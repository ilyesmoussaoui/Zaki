import { session, useAction } from './api.js';
import { rememberOwner } from './place.js';

/** Signs out, and forgets that this phone was the owner's. */
export function useLogout() {
  return useAction(session.logout, {
    onDone: () => {
      rememberOwner(false);
      // A full reload drops every figure from memory.
      window.location.reload();
    },
  });
}
