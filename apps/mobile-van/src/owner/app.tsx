import { ApiError } from '@zaki/contracts';
import { createQueryClient, keyOf } from '@zaki/ui/data';
import { ErrorNotice, LoadingLine } from '@zaki/ui';
import { QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Redirect, Route, Switch } from 'wouter';
import { LanguageChoice } from '../language.js';
import { Big, Screen } from '../ui/kit.js';
import { AlertsScreen } from './alerts.js';
import { call, callContext, session, useAction, type Me } from './api.js';
import { BoardScreen } from './board.js';
import { LoginScreen } from './login.js';
import { useT } from './messages.js';
import { OWNER_PATH, rememberOwner } from './place.js';

const ME_KEY = keyOf(session.me, {});
const DOSSIER_KEY = 'zaki.owner.dossier';

/** The owner's board on a phone. It needs the network and keeps no figure on the device. */
export function OwnerApp() {
  const [client] = useState(() => {
    const made = createQueryClient(() => {
      made.setQueryData(ME_KEY, null);
    });
    return made;
  });
  return (
    <QueryClientProvider client={client}>
      <SignedIn />
    </QueryClientProvider>
  );
}

function SignedIn() {
  const client = useQueryClient();
  const me = useQuery<Me | null>({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await call(session.me, {});
      } catch (error) {
        if (error instanceof ApiError && error.problem.code === 'auth.unauthenticated') return null;
        throw error;
      }
    },
    staleTime: Infinity,
  });
  if (me.data) return <Boards me={me.data} />;
  if (me.data === null) {
    return (
      <LoginScreen
        onEnter={(next) => {
          // Nothing the previous person saw may show for a moment.
          client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== ME_KEY[0] });
          client.setQueryData(ME_KEY, next);
        }}
      />
    );
  }
  return me.error ? (
    <Screen title="Zaki">
      <ErrorNotice error={me.error} onRetry={() => void me.refetch()} />
    </Screen>
  ) : (
    <LoadingLine active />
  );
}

function Boards({ me }: { me: Me }) {
  const client = useQueryClient();
  const open = me.dossiers.filter(({ permissions }) =>
    permissions.includes('owner.dashboard.read'),
  );
  const [chosen, setChosen] = useState(() => localStorage.getItem(DOSSIER_KEY));
  const dossier =
    open.find(({ id }) => id === chosen) ?? open.find(({ isDefault }) => isDefault) ?? open[0];
  callContext.dossierId = dossier?.id;
  useEffect(() => {
    if (dossier) rememberOwner(true);
  }, [dossier]);
  if (!dossier || me.user.mustChangePassword) return <Closed me={me} />;
  return (
    <Switch>
      <Route path={`${OWNER_PATH}/alertes`}>
        <AlertsScreen />
      </Route>
      <Route path={OWNER_PATH}>
        <BoardScreen
          key={dossier.id}
          me={me}
          dossier={dossier}
          dossiers={open}
          onDossier={(id) => {
            localStorage.setItem(DOSSIER_KEY, id);
            callContext.dossierId = id;
            client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== ME_KEY[0] });
            setChosen(id);
          }}
          closed={<Closed me={me} />}
        />
      </Route>
      <Redirect to={OWNER_PATH} replace />
    </Switch>
  );
}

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

/** The company did not buy the board, or this person may not see it. */
function Closed({ me }: { me: Me }) {
  const t = useT();
  const logout = useLogout();
  return (
    <Screen
      title={t('closed.title')}
      below={<bdi>{me.tenant.displayName}</bdi>}
      end={<LanguageChoice />}
      footer={
        <Big
          tone="outline"
          busy={logout.isPending}
          onClick={() => {
            logout.mutate({});
          }}
        >
          {t('action.logout')}
        </Big>
      }
    >
      <p className="p-4 text-van">
        {t(me.user.mustChangePassword ? 'closed.password' : 'closed.text')}
      </p>
    </Screen>
  );
}
