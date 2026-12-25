import { api } from '@zaki/contracts';
import { formatInstant } from '@zaki/i18n';
import { Button, Chip, useProblemText, useToast } from '@zaki/ui';
import { useState } from 'react';
import { useAction } from '../api.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { AddTelegram, AddWebhook, AddWhatsapp, EnterCode, ShowSecret } from './add-recipient.js';
import { useT } from './messages.js';

type Channel = api.AlertChannel;
type Kind = api.AlertChannelKind;

const ADD = {
  TELEGRAM: { endpoint: api.alertChannels.addTelegram, Form: AddTelegram },
  WHATSAPP: { endpoint: api.alertChannels.addWhatsapp, Form: AddWhatsapp },
  WEBHOOK: { endpoint: api.alertChannels.addWebhook, Form: AddWebhook },
} as const;

/** Who is told. Only what this installation can really send with is offered. */
export function Recipients({
  items,
  available,
}: {
  items: readonly Channel[];
  available: readonly Kind[];
}) {
  const t = useT();
  const { can, access } = useSession();
  const [adding, setAdding] = useState<Kind | null>(null);
  const seesCosts = access.permissions?.has('inventory.cost.read') ?? true;
  const kinds = available.filter((kind) => can(ADD[kind].endpoint));
  const Form = adding && ADD[adding].Form;
  return (
    <>
      <h2 className="border-b-2 border-ink pb-2.5 text-[17px]">{t('channels.title')}</h2>
      {items.length === 0 && <p className="py-3 text-ink2">{t('channels.none')}</p>}
      <ul>
        {items.map((channel) => (
          <Recipient key={channel.id} channel={channel} />
        ))}
      </ul>
      {seesCosts ? (
        <div className="mt-4 grid justify-items-stretch gap-2">
          {kinds.map((kind) => (
            <Button
              key={kind}
              onClick={() => {
                setAdding(kind);
              }}
            >
              {t(`add.${kind}`)}
            </Button>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-ink2">{t('channels.costs')}</p>
      )}
      {Form && (
        <Form
          onClose={() => {
            setAdding(null);
          }}
        />
      )}
    </>
  );
}

function Recipient({ channel }: { channel: Channel }) {
  const t = useT();
  const toast = useToast();
  const text = useProblemText();
  const { can } = useSession();
  const [open, setOpen] = useState<'remove' | 'secret' | 'code' | null>(null);
  const close = () => {
    setOpen(null);
  };
  const refresh = [api.alertChannels.list, api.alertRules.list];
  const test = useAction(api.alertChannels.test, {
    refresh,
    onDone: () => {
      toast(t('channel.tested', { name: channel.label }));
    },
  });
  const remove = useAction(api.alertChannels.remove, { refresh, onDone: close });
  return (
    <li className="border-b border-rule py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0">
          <bdi className="block truncate text-[15px] font-semibold">{channel.label}</bdi>
          <span className="block text-[13px] text-ink2">{t(`kind.${channel.kind}`)}</span>
        </p>
        {!channel.isConfirmed ? (
          <Chip tone="warn">{t('channel.waiting')}</Chip>
        ) : (
          channel.problem && <Chip tone="bad">{t(`problem.${channel.problem}`)}</Chip>
        )}
      </div>
      {channel.target && (
        <p className="truncate text-[13px] text-ink2" title={channel.target}>
          <bdi dir="ltr">{channel.target}</bdi>
        </p>
      )}
      {channel.isConfirmed && (
        <p className="mt-0.5 text-[13px] text-ink2">
          {channel.lastSentAt
            ? t('channel.sent', { at: formatInstant(channel.lastSentAt) })
            : t('channel.never')}
        </p>
      )}
      <div className="mt-1 flex flex-wrap gap-x-4">
        {channel.isConfirmed && can(api.alertChannels.test) && (
          <Small
            busy={test.isPending}
            onClick={() => {
              test.mutate({ params: { id: channel.id } });
            }}
          >
            {t('channel.test')}
          </Small>
        )}
        {channel.kind === 'WHATSAPP' && !channel.isConfirmed && can(api.alertChannels.confirm) && (
          <Small
            onClick={() => {
              setOpen('code');
            }}
          >
            {t('channel.enterCode')}
          </Small>
        )}
        {channel.kind === 'WEBHOOK' && can(api.alertChannels.secret) && (
          <Small
            onClick={() => {
              setOpen('secret');
            }}
          >
            {t('channel.secret')}
          </Small>
        )}
        {can(api.alertChannels.remove) && (
          <Small
            onClick={() => {
              setOpen('remove');
            }}
          >
            {t('action.remove')}
          </Small>
        )}
      </div>
      {test.error && (
        <p role="alert" className="mt-1 text-stamp">
          {text(test.error)}
        </p>
      )}
      {open === 'code' && <EnterCode channel={channel} onClose={close} />}
      {open === 'secret' && <ShowSecret channel={channel} onClose={close} />}
      {open === 'remove' && (
        <ConfirmDialog
          title={t('channel.removeTitle', { name: channel.label })}
          confirm={t('action.remove')}
          danger
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() => {
            remove.mutate({ params: { id: channel.id } });
          }}
          onClose={close}
        >
          <p>{t('channel.removeText')}</p>
        </ConfirmDialog>
      )}
    </li>
  );
}

const Small = (props: React.ComponentProps<typeof Button>) => (
  <Button variant="quiet" className="h-8! px-0! text-[13px]!" {...props} />
);
