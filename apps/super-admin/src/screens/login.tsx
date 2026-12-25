import { platform } from '@zaki/contracts';
import {
  Button,
  ErrorNotice,
  PasswordField,
  TextField,
  buttonClass,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
} from '@zaki/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { renderSVG } from 'uqr';
import { useAction } from '../api.js';
import { LanguageSwitch } from '../language-switch.js';
import { useT } from '../messages.js';
import { SESSION_KEY } from '../session.js';

type Enrolment = { secret: string; otpauthUri: string; passwordChange: boolean };

/** Password, then a code. The first login shows the QR code to scan. */
export function LoginScreen() {
  const t = useT();
  const { locale, setLocale } = useLocale();
  const client = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);

  const [newPassword, setNewPassword] = useState('');

  const body = {
    email,
    password,
    ...(step === 'code' ? { totp } : {}),
    ...(enrolment?.passwordChange ? { newPassword } : {}),
  };
  const form = useFormCheck(platform.platformSession.login.body, body);
  const login = useAction(platform.platformSession.login, {
    onDone: (answer) => {
      if (answer.step === 'DONE') {
        client.setQueryData(SESSION_KEY, answer.me);
        return;
      }
      form.restart();
      setStep('code');
      setTotp('');
      setEnrolment(answer.step === 'TOTP_ENROLMENT' ? answer : null);
    },
  });
  const errors = { ...useServerFieldErrors(login.error), ...form.errors };
  const submit = () => {
    const valid = form.check();
    if (valid) login.mutate({ body: valid });
  };

  return (
    <div className="on-dark grid min-h-dvh grid-rows-[auto_1fr] bg-ink">
      <header className="flex items-center justify-between px-7 py-4 text-sheet">
        <span className="text-[18px] font-semibold">{t('app.name')}</span>
        <LanguageSwitch locale={locale} onChange={setLocale} />
      </header>
      <main className="grid place-items-center px-4 pb-24">
        <form
          noValidate
          className="grid w-full max-w-[420px] gap-5 rounded-paper bg-sheet p-7 [&_:focus-visible]:outline-carbon"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div>
            <h1 className="text-title">
              {t(step === 'password' ? 'login.title' : 'login.codeTitle')}
            </h1>
            <p className="mt-2 text-ink2">
              {t(
                step === 'password'
                  ? 'login.hint'
                  : enrolment
                    ? 'login.enrolHint'
                    : 'login.codeHint',
              )}
            </p>
          </div>
          {login.error && <ErrorNotice error={login.error} />}
          {step === 'password' ? (
            <>
              <TextField
                label={t('login.email')}
                type="email"
                dir="ltr"
                name="email"
                autoComplete="username"
                autoFocus
                value={email}
                error={errors.email}
                onChange={(event) => {
                  setEmail(event.target.value.trim());
                }}
              />
              <PasswordField
                label={t('field.password')}
                name="password"
                autoComplete="current-password"
                value={password}
                error={errors.password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
              />
            </>
          ) : (
            <>
              {enrolment && (
                <div className="grid grid-cols-[148px_1fr] items-center gap-5 border-y border-rule py-4">
                  <span
                    role="img"
                    aria-label={t('login.qr')}
                    className="block size-[148px]"
                    // Drawn here from the server's address. No outside service sees the secret.
                    dangerouslySetInnerHTML={{
                      __html: renderSVG(enrolment.otpauthUri, { border: 1 }),
                    }}
                  />
                  <p className="text-ink2">
                    {t('login.manual')}
                    <span className="figure mt-1 block text-[15px] font-semibold whitespace-normal! break-all text-ink">
                      {enrolment.secret.replace(/(.{4})(?=.)/g, '$1 ')}
                    </span>
                  </p>
                </div>
              )}
              <TextField
                key="totp"
                label={t('login.code')}
                code
                autoFocus
                name="totp"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                value={totp}
                error={errors.totp}
                onChange={(event) => {
                  setTotp(event.target.value.replace(/\D/g, ''));
                }}
              />
              {enrolment?.passwordChange && (
                <PasswordField
                  label={t('login.newPassword')}
                  hint={t('login.newPasswordHint')}
                  name="new-password"
                  autoComplete="new-password"
                  value={newPassword}
                  error={errors.newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                  }}
                />
              )}
            </>
          )}
          <button
            type="submit"
            disabled={login.isPending}
            className={buttonClass('primary', 'h-12!')}
          >
            {t(step === 'password' ? 'login.continue' : 'login.enter')}
          </button>
          {step === 'code' && (
            <Button
              variant="quiet"
              onClick={() => {
                setStep('password');
                setPassword('');
                login.reset();
              }}
            >
              {t('login.otherAccount')}
            </Button>
          )}
        </form>
      </main>
    </div>
  );
}
