import type { EntitlementSnapshot } from '@zaki/contracts';
import type { Me, Role, User } from '../src/api.js';

export interface MockState {
  me: Me | null;
  rights: EntitlementSnapshot;
  roles: Role[];
  users: User[];
}
