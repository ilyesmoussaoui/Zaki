import { useQuery } from '@tanstack/react-query';
import { Button, LoadingLine, PasswordField, problemOf, useLocale } from '@zaki/ui';
import { useEffect } from 'react';
import { call, session, useAction, type Me } from '../api.js';
import { storedLocale, useNamed, usePortalLocale } from '../language.js';
import { useT } from '../messages.js';
import { Door } from '../ui/door.js';
import { Refusal } from '../ui/kit.js';
import { useNewPassword } from '../ui/new-password.js';

/** Where the link a wholesaler sends leads. It works once. */
export function InvitationScreen({ token, onEnter }: { token: string; onEnter: (me: Me) => void }) {
  const t = useT();
  const named = useNamed();
  const locale = usePortalLocale();
  const { setLocale } = useLocale();
  const invitation = useQuery({
    queryKey: [session.readInvitation.id, token],
    queryFn: () => call(session.readInvitation, { body: { token } }),
    staleTime: Infinity,
  });
  const accept = useAction(session.acceptInvitation, { onDone: onEnter });
  const chosen = useNewPassword('password', accept.error);

  const theirs = invitation.data?.locale;
  useEffect(() => {
    if (theirs && storedLocale() === null) setLocale(theirs);
  }, [theirs, setLocale]);

  if (invitation.error) {
    return (
      <Door>
        <Refusal
          error={invitation.error}
          {...(problemOf(invitation.error).status === 409
            ? {}
            : { onRetry: () => void invitation.refetch() })}
        />
      </Door>
    );
  }
  if (!invitation.data) return <LoadingLine active />;
  const { supplier, client, fullName, login, isReset } = invitation.data;
  return (
    <Door front={supplier} place={supplier}>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          const password = chosen.check();
          if (password !== null) accept.mutate({ body: { token, password, locale } });
        }}
      >
        <div>
          <h2 className="text-title text-balance">
            {isReset ? t('invite.titleReset') : t('invite.title', { name: fullName })}
          </h2>
          {!isReset && (
            <p className="mt-2 text-ink2">
              {t('invite.text', {
                supplier: named(supplier.name, supplier.nameAr),
                client: named(client.name, client.nameAr),
              })}
            </p>
          )}
        </div>
        {accept.error && !problemOf(accept.error).fields && <Refusal error={accept.error} />}
        <div className="border-y border-rule py-3">
          <p className="text-label text-ink2">{t('invite.login')}</p>
          <p className="figure text-portal-price font-semibold">{login}</p>
        </div>
        {/* Lets the browser keep the login with the password. */}
        <input type="hidden" name="username" autoComplete="username" value={login} readOnly />
        <PasswordField
          label={t('invite.password')}
          hint={t('invite.hint')}
          name="new-password"
          autoComplete="new-password"
          value={chosen.password}
          error={chosen.error}
          onChange={(event) => {
            chosen.setPassword(event.target.value);
          }}
        />
        <PasswordField
          label={t('invite.again')}
          name="new-password-again"
          autoComplete="new-password"
          value={chosen.again}
          error={chosen.errorAgain}
          onChange={(event) => {
            chosen.setAgain(event.target.value);
          }}
        />
        <Button
          type="submit"
          variant="primary"
          busy={accept.isPending}
          className="h-(--touch) text-portal-lg"
        >
          {t(isReset ? 'invite.goReset' : 'invite.go')}
        </Button>
      </form>
    </Door>
  );
}
