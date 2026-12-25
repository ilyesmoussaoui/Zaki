import {
  Button,
  Dialog,
  ErrorNotice,
  Figure,
  InstantText,
  Segmented,
  TextAreaField,
  TextField,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { useT } from './messages.js';
import { VerificationChip } from './status.js';

export type NumberKind = 'RC' | 'NIF';
type Known = Pick<Api.ClientSummary, 'id' | 'rc' | 'nif' | 'verification'>;

export const numberOf = (client: Known, kind: NumberKind) =>
  kind === 'RC'
    ? { value: client.rc, state: client.verification.rc }
    : { value: client.nif, state: client.verification.nif };

/** Where the administration answers. The person looks there and records what it said. */
const SOURCES: Record<NumberKind, { name: string; href: string }> = {
  RC: { name: 'sidjilcom.cnrc.dz', href: 'https://sidjilcom.cnrc.dz' },
  NIF: { name: 'nif.mfdgi.gov.dz', href: 'https://nif.mfdgi.gov.dz' },
};

/** The two numbers the law asks to check before invoicing, and what was found. */
export function NumberChecks({ client }: { client: Known }) {
  const t = useT();
  const { can } = useSession();
  const [open, setOpen] = useState<NumberKind | null>(null);
  const done = useApi(api.clients.verifications, { params: { id: client.id } });
  return (
    <>
      {(['RC', 'NIF'] as const).map((kind) => {
        const { value, state } = numberOf(client, kind);
        const last = done.data?.items.find((item) => item.kind === kind && item.isCurrent);
        return (
          <div key={kind} className="border-b border-rule2 py-2 last:border-0 last:pb-0">
            <div className="flex items-center justify-between gap-2">
              <span>
                <b className="font-semibold">{kind}</b>{' '}
                <Figure className="text-ink2">{value ?? t('verify.missing')}</Figure>
              </span>
              <VerificationChip state={state} />
            </div>
            <div className="mt-0.5 flex min-h-6 items-baseline justify-between gap-2 text-label text-ink2">
              <span className="min-w-0">
                {last && (
                  <>
                    <InstantText value={last.checkedAt} />
                    {last.checkedBy && (
                      <>
                        , <bdi>{last.checkedBy}</bdi>
                      </>
                    )}
                  </>
                )}
              </span>
              {value && can(api.clients.verify) && (
                <button
                  type="button"
                  className="shrink-0 font-medium text-carbon underline underline-offset-3"
                  onClick={() => {
                    setOpen(kind);
                  }}
                >
                  {t('verify.do')}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {open && (
        <VerifyDialog
          client={client}
          kind={open}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

export function VerifyDialog({
  client,
  kind,
  onClose,
}: {
  client: Known;
  kind: NumberKind;
  onClose: () => void;
}) {
  const t = useT();
  const source = SOURCES[kind];
  const [status, setStatus] = useState<'VERIFIED' | 'INVALID'>('VERIFIED');
  const [method, setMethod] = useState(source.name);
  const [note, setNote] = useState('');
  const { value } = numberOf(client, kind);
  const verify = useAction(api.clients.verify, {
    refresh: [api.clients.get, api.clients.list, api.clients.verifications],
    onDone: onClose,
  });
  const valid = method.trim().length >= 2;
  return (
    <Dialog
      title={t('verify.title', { kind })}
      onClose={onClose}
      onSubmit={() => {
        if (!value || !valid) return;
        verify.mutate({
          params: { id: client.id },
          body: {
            kind,
            status,
            checkedValue: value,
            method: method.trim(),
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={verify.isPending}>
            {t('verify.record')}
          </Button>
        </>
      }
    >
      {verify.error && <ErrorNotice error={verify.error} />}
      <p>
        {t('verify.text')}{' '}
        <a
          href={source.href}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-carbon underline underline-offset-3"
          dir="ltr"
        >
          {source.name}
        </a>
      </p>
      <p>
        <Figure className="text-[24px] font-semibold select-all">{value}</Figure>
      </p>
      <Segmented
        label={t('verify.result')}
        value={status}
        options={(['VERIFIED', 'INVALID'] as const).map((item) => ({
          value: item,
          label: t(`verify.${item}`),
        }))}
        onChange={setStatus}
      />
      <TextField
        label={t('verify.method')}
        dir="ltr"
        maxLength={80}
        value={method}
        error={valid ? undefined : t('field.required')}
        onChange={(event) => {
          setMethod(event.target.value);
        }}
      />
      <TextAreaField
        label={t('verify.note')}
        optional
        rows={2}
        maxLength={1000}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </Dialog>
  );
}
