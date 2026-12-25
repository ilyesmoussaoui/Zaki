import { directionOf } from '@zaki/i18n';
import { Notice, TextField, textLink, useLocale } from '@zaki/ui';
import { useState } from 'react';
import { Link } from 'wouter';
import type { VanDatabase } from '../engine/index.js';
import { LanguageChoice } from '../language.js';
import { useT } from '../messages.js';
import { OWNER_PATH } from '../owner/place.js';
import { isWeakPin, PIN_LENGTH } from '../sync/pin.js';
import { Big, Screen } from '../ui/kit.js';
import { enrolDevice } from '../van.js';

export function EnrolScreen({ db }: { db: VanDatabase }) {
  const t = useT();
  const { locale } = useLocale();
  const [form, setForm] = useState({ tenant: '', code: '', pin: '', again: '' });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => {
    const { value } = event.target;
    setProblem(null);
    setForm((f) => ({
      ...f,
      [key]: key === 'pin' || key === 'again' ? value.replace(/\D/g, '') : value,
    }));
  };
  const weak = form.pin.length === PIN_LENGTH && isWeakPin(form.pin);
  const differs = form.again.length === PIN_LENGTH && form.again !== form.pin;
  const ready =
    form.tenant.trim() !== '' &&
    form.code.replace(/[^0-9a-z]/gi, '').length === 10 &&
    form.pin.length === PIN_LENGTH &&
    !weak &&
    form.pin === form.again;
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const refused = await enrolDevice(db, {
      tenant: form.tenant.trim().toLowerCase(),
      code: form.code,
      pin: form.pin,
    }).catch(() => 'offline' as const);
    setBusy(false);
    if (refused) setProblem(t(refused === 'offline' ? 'enrol.offline' : 'enrol.refused'));
  };
  return (
    <form
      dir={directionOf(locale)}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Screen
        title={t('enrol.title')}
        below={t('enrol.below')}
        end={<LanguageChoice />}
        footer={
          <Big type="submit" disabled={!ready} busy={busy}>
            {t('enrol.go')}
          </Big>
        }
      >
        <div className="grid gap-5 p-4">
          {problem && <Notice tone="bad">{problem}</Notice>}
          <TextField
            label={t('enrol.tenant')}
            code
            autoCapitalize="none"
            autoCorrect="off"
            value={form.tenant}
            onChange={set('tenant')}
          />
          <TextField
            label={t('enrol.code')}
            hint={t('enrol.codeHint')}
            code
            autoCapitalize="characters"
            autoComplete="off"
            value={form.code}
            onChange={set('code')}
          />
          <TextField
            label={t('enrol.pin')}
            hint={t('enrol.pinHint')}
            error={weak ? t('field.pinSimple') : undefined}
            code
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={PIN_LENGTH}
            value={form.pin}
            onChange={set('pin')}
          />
          <TextField
            label={t('enrol.pinAgain')}
            error={differs ? t('enrol.pinDiffers') : undefined}
            code
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={PIN_LENGTH}
            value={form.again}
            onChange={set('again')}
          />
          <p className="border-t border-rule2 pt-4">
            <Link href={OWNER_PATH} className={`${textLink} inline-block py-2`}>
              {t('enrol.owner')}
            </Link>
          </p>
        </div>
      </Screen>
    </form>
  );
}
