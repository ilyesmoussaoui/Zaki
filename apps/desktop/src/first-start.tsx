import { invoke } from '@tauri-apps/api/core';
import { Button, CheckField, Notice, TextField } from '@zaki/ui';
import { useState, type SyntheticEvent } from 'react';
import { useT } from './messages.js';

interface Found {
  readonly address: string;
  readonly company: string | null;
  readonly fingerprint: string | null;
}

/** The code of a refused command. The sentence comes from the catalog. */
const codeOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : 'desktop.failed';

/** Which server is ours? Asked once, then never again on this computer. */
export function FirstStart() {
  const t = useT();
  const [address, setAddress] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [isSame, setSame] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (refusal) {
      setError(codeOf(refusal));
    } finally {
      setBusy(false);
    }
  };
  const search = (event: SyntheticEvent) => {
    event.preventDefault();
    void attempt(async () => {
      setSame(false);
      setFound(await invoke<Found>('find_server', { address }));
    });
  };
  const open = (server: Found) => (event: SyntheticEvent) => {
    event.preventDefault();
    const { address: at, fingerprint } = server;
    // On success this window closes and the application opens.
    void attempt(() => invoke('use_server', { address: at, fingerprint }));
  };
  const refusal = error && <Notice tone="bad">{t(t.has(error) ? error : 'desktop.failed')}</Notice>;

  if (!found) {
    return (
      <form noValidate className="grid gap-5" onSubmit={search}>
        <div>
          <h1 className="text-title">{t('start.title')}</h1>
          <p className="mt-1 text-ink2">{t('start.hint')}</p>
        </div>
        {refusal}
        <TextField
          code
          autoFocus
          autoCapitalize="none"
          spellCheck={false}
          label={t('start.address')}
          hint={t('start.addressHint')}
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
          }}
        />
        <Button
          type="submit"
          variant="primary"
          className="h-12!"
          busy={isBusy}
          disabled={address.trim() === ''}
        >
          {t('start.search')}
        </Button>
      </form>
    );
  }

  const mustCompare = found.fingerprint !== null;
  return (
    <form className="grid gap-5" onSubmit={open(found)}>
      <h1 className="text-title">{t('start.found')}</h1>
      {refusal}
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-6 border-y border-rule">
        <dt className="py-2.5 text-ink2">{t('start.company')}</dt>
        <dd className="py-2.5 text-lead font-semibold">
          <bdi>{found.company ?? t(mustCompare ? 'start.noCompany' : 'start.cloud')}</bdi>
        </dd>
        <dt className="border-t border-rule2 py-2.5 text-ink2">{t('start.address')}</dt>
        <dd className="border-t border-rule2 py-2.5">
          <bdi dir="ltr" className="figure text-figure">
            {found.address.replace('https://', '')}
          </bdi>
        </dd>
      </dl>
      {mustCompare ? (
        <div className="grid gap-3">
          <div className="border border-rule bg-well px-4 py-3">
            <p className="text-label text-ink2">{t('start.code')}</p>
            <p
              dir="ltr"
              className="figure mt-0.5 text-[26px] font-semibold tracking-wide rtl:text-right"
            >
              {found.fingerprint}
            </p>
          </div>
          <p className="text-ink2">{t('start.compare')}</p>
          <CheckField label={t('start.same')} checked={isSame} onChange={setSame} />
        </div>
      ) : (
        <p className="text-ink2">{t('start.verified')}</p>
      )}
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <Button
          type="submit"
          variant="primary"
          className="h-12!"
          busy={isBusy}
          disabled={mustCompare && !isSame}
        >
          {t('start.open')}
        </Button>
        <Button
          className="h-12!"
          disabled={isBusy}
          onClick={() => {
            setFound(null);
            setError(null);
          }}
        >
          {t('start.other')}
        </Button>
      </div>
    </form>
  );
}
