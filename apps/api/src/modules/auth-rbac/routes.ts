import { api, platform } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { AuthDeps } from './ports.js';
import { approve } from './use-cases/approvals.js';
import * as platformSession from './use-cases/platform-session.js';
import * as platformUsers from './use-cases/platform-users.js';
import * as profile from './use-cases/profile.js';
import * as roles from './use-cases/roles.js';
import * as session from './use-cases/session.js';
import * as users from './use-cases/users.js';

export function tenantRoutes(deps: AuthDeps): Route[] {
  return [
    route(api.session.login, ({ body }, ctx) => session.login(deps, body, ctx)),
    route(api.session.logout, (_, ctx) => session.logout(deps, ctx)),
    route(api.session.me, (_, ctx) => profile.getMe(deps, ctx)),
    route(api.session.updatePreferences, ({ body }, ctx) =>
      profile.updatePreferences(deps, body, ctx),
    ),
    route(api.session.changePassword, ({ body }, ctx) => profile.changePassword(deps, body, ctx)),
    route(api.session.setPin, ({ body }, ctx) => profile.setPin(deps, body, ctx)),
    route(api.session.approve, ({ body }, ctx) => approve(deps, body, ctx)),

    route(api.users.list, ({ query }, ctx) => users.listUsers(deps, query, ctx)),
    route(api.users.get, ({ params }, ctx) => users.getUser(deps, params.id, ctx)),
    routeOnce(api.users.create, ({ body }, ctx, tx) => users.createUser(deps, body, ctx, tx)),
    route(api.users.update, ({ params, body }, ctx) =>
      users.updateUser(deps, params.id, body, ctx),
    ),
    route(api.users.setStatus, ({ params, body }, ctx) =>
      users.setUserStatus(deps, params.id, body, ctx),
    ),
    route(api.users.resetPassword, ({ params, body }, ctx) =>
      users.resetUserPassword(deps, params.id, body.temporaryPassword, ctx),
    ),

    route(api.roles.list, (_, ctx) => roles.listRoles(deps, ctx)),
    route(api.roles.permissions, (_, ctx) => roles.listPermissions(deps, ctx)),
    routeOnce(api.roles.create, ({ body }, ctx, tx) => roles.createRole(deps, body, ctx, tx)),
    route(api.roles.update, ({ params, body }, ctx) =>
      roles.updateRole(deps, params.id, body, ctx),
    ),
    route(api.roles.remove, ({ params }, ctx) => roles.removeRole(deps, params.id, ctx)),
  ];
}

/** Registered in the cloud only. A local server has no control plane. */
export function platformRoutes(deps: AuthDeps): Route[] {
  return [
    route(platform.platformSession.login, ({ body }, ctx) =>
      platformSession.platformLogin(deps, body, ctx),
    ),
    route(platform.platformSession.logout, (_, ctx) => platformSession.platformLogout(deps, ctx)),
    route(platform.platformSession.me, (_, ctx) =>
      Promise.resolve(
        platformSession.presentMe({ ...ctx.identity, id: ctx.identity.platformUserId }),
      ),
    ),
    route(platform.platformSession.changePassword, ({ body }, ctx) =>
      platformSession.changePlatformPassword(deps, body, ctx),
    ),
    route(platform.platformUsers.list, () => platformUsers.listPlatformUsers(deps)),
    route(platform.platformUsers.create, ({ body }, ctx) =>
      platformUsers.createPlatformUser(deps, body, ctx),
    ),
    route(platform.platformUsers.update, ({ params, body }, ctx) =>
      platformUsers.updatePlatformUser(deps, params.id, body, ctx),
    ),
  ];
}
