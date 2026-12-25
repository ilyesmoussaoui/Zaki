import { api } from '@zaki/contracts';
import { formatInstant } from '@zaki/i18n';
import {
  Button,
  buttonClass,
  Dialog,
  ErrorNotice,
  Notice,
  TextField,
  useFormCheck,
} from '@zaki/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { renderSVG } from 'uqr';
import { useAction, useApi } from '../api.js';
import { useT } from './messages.js';

type Channel = api.AlertChannel;
interface Closing {
  onClose: () => void;
}
const LISTS = [api.alertChannels.list, api.alertRules.list];

/** `0550 12 34 56` and `00213 550…` are how people write it. The network wants `+213550…`. */
export function internationalPhone(typed: string): string {
  const digits = typed.replace(/[^\d+]/g, '');
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (/^0\d{9}$/.test(digits)) return `+213${digits.slice(1)}`;
  return digits;
}

/** The first step of every kind: a form, its error, and one button. */
function Step({
  title,
  busy,
  error,
  onSubmit,
  onClose,
  children,
}: Closing & {
  title: string;
  busy: boolean;
  error: Error | null;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {t('form.continue')}
          </Button>
        </>
      }
    >
      {error && <ErrorNotice error={error} />}
      {children}
    </Dialog>
  );
}

function LabelField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const t = useT();
  return (
    <TextField
      label={t('form.label')}
      hint={t('form.labelHint')}
      error={error}
      value={value}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

export function AddTelegram({ onClose }: Closing) {
  const t = useT();
  const [label, setLabel] = useState('');
  const form = useFormCheck(api.alertChannels.addTelegram.body, { label });
  const add = useAction(api.alertChannels.addTelegram, { refresh: LISTS });
  if (add.data) return <LinkTelegram {...add.data} onClose={onClose} />;
  return (
    <Step
      title={t('add.TELEGRAM')}
      busy={add.isPending}
      error={add.error}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) add.mutate({ body });
      }}
    >
      <LabelField value={label} error={form.errors.label} onChange={setLabel} />
    </Step>
  );
}

/** Waits for the phone to answer, so nobody has to say "done". */
function LinkTelegram({
  channel,
  link,
  expiresAt,
  onClose,
}: Closing & { channel: Channel; link: string; expiresAt: string }) {
  const t = useT();
  const list = useApi(api.alertChannels.list, {}, { every: 3000 });
  const done = list.data?.items.some(({ id, isConfirmed }) => id === channel.id && isConfirmed);
  return (
    <Dialog
      title={channel.label}
      onClose={onClose}
      onSubmit={onClose}
      footer={
        <Button type="submit" variant={done ? 'primary' : 'outline'}>
          {t(done ? 'form.done' : 'action.close')}
        </Button>
      }
    >
      {done ? (
        <Notice tone="ok">{t('telegram.done')}</Notice>
      ) : (
        <>
          <p>{t('telegram.scan')}</p>
          <div className="flex flex-wrap items-center gap-5">
            <div
              className="size-[176px] shrink-0"
              // Drawn here. No outside service sees the link.
              dangerouslySetInnerHTML={{ __html: renderSVG(link, { border: 1 }) }}
            />
            <a href={link} target="_blank" rel="noreferrer" className={buttonClass()}>
              {t('telegram.open')}
            </a>
          </div>
          <p role="status" className="text-ink2">
            {t('telegram.waiting', { time: formatInstant(expiresAt).slice(-5) })}
          </p>
        </>
      )}
    </Dialog>
  );
}

export function AddWhatsapp({ onClose }: Closing) {
  const t = useT();
  const [label, setLabel] = useState('');
  const [typed, setTyped] = useState('');
  const phone = internationalPhone(typed);
  const form = useFormCheck(api.alertChannels.addWhatsapp.body, { label, phone });
  const add = useAction(api.alertChannels.addWhatsapp, { refresh: LISTS });
  if (add.data) return <EnterCode channel={add.data.channel} onClose={onClose} />;
  return (
    <Step
      title={t('add.WHATSAPP')}
      busy={add.isPending}
      error={add.error}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) add.mutate({ body });
      }}
    >
      <LabelField value={label} error={form.errors.label} onChange={setLabel} />
      <TextField
        label={t('form.phone')}
        hint={t('form.phoneHint')}
        error={form.errors.phone}
        code
        type="tel"
        autoComplete="tel"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
    </Step>
  );
}

export function EnterCode({ channel, onClose }: Closing & { channel: Channel }) {
  const t = useT();
  const [code, setCode] = useState('');
  const form = useFormCheck(api.alertChannels.confirm.body, { code });
  const confirm = useAction(api.alertChannels.confirm, { refresh: LISTS, onDone: onClose });
  return (
    <Step
      title={channel.label}
      busy={confirm.isPending}
      error={confirm.error}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) confirm.mutate({ params: { id: channel.id }, body });
      }}
    >
      <p>{t('form.codeSent', { phone: channel.target ?? '' })}</p>
      <TextField
        label={t('form.code')}
        error={form.errors.code}
        code
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        onChange={(event) => {
          setCode(event.target.value.replace(/\D/g, ''));
        }}
      />
    </Step>
  );
}

export function AddWebhook({ onClose }: Closing) {
  const t = useT();
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const form = useFormCheck(api.alertChannels.addWebhook.body, { label, url });
  const add = useAction(api.alertChannels.addWebhook, { refresh: LISTS });
  if (add.data) {
    return <Secret title={add.data.channel.label} secret={add.data.secret} onClose={onClose} />;
  }
  return (
    <Step
      title={t('add.WEBHOOK')}
      busy={add.isPending}
      error={add.error}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) add.mutate({ body });
      }}
    >
      <LabelField value={label} error={form.errors.label} onChange={setLabel} />
      <TextField
        label={t('form.url')}
        hint={t('form.urlHint')}
        error={form.errors.url}
        type="url"
        dir="ltr"
        value={url}
        onChange={(event) => {
          setUrl(event.target.value.trim());
        }}
      />
    </Step>
  );
}

export function ShowSecret({ channel, onClose }: Closing & { channel: Channel }) {
  // Reading it is recorded, so it is asked for once, when the dialog opens.
  const read = useAction(api.alertChannels.secret);
  const { mutate } = read;
  useEffect(() => {
    mutate({ params: { id: channel.id } });
  }, [mutate, channel.id]);
  return (
    <Secret title={channel.label} secret={read.data?.secret} error={read.error} onClose={onClose} />
  );
}

function Secret({
  title,
  secret,
  error = null,
  onClose,
}: Closing & { title: string; secret: string | undefined; error?: Error | null }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={onClose}
      footer={
        <>
          <Button
            disabled={secret === undefined}
            onClick={() => {
              void navigator.clipboard.writeText(secret ?? '').then(() => {
                setCopied(true);
              });
            }}
          >
            {t(copied ? 'action.copied' : 'action.copy')}
          </Button>
          <Button type="submit" variant="primary">
            {t('form.done')}
          </Button>
        </>
      }
    >
      {error && <ErrorNotice error={error} />}
      <div className="bg-well p-4">
        <p className="text-label text-ink2">{t('webhook.secret')}</p>
        <p className="figure mt-0.5 min-h-6 text-[17px] font-semibold whitespace-normal! break-all">
          {secret}
        </p>
      </div>
      <p className="text-ink2">{t('webhook.secretHint')}</p>
    </Dialog>
  );
}
