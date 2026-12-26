import { ApiError, nodes, type ResponseOf } from '@zaki/contracts';
import { formatInstant } from '@zaki/i18n';
import {
  Button,
  cx,
  Dialog,
  ErrorNotice,
  Facts,
  FileButton,
  Notice,
  useProblemText,
  useToast,
} from '@zaki/ui';
import { useEffect, useState } from 'react';
import { useAction, useApi } from '../api.js';
import { useT } from './messages.js';
import { useSession } from '../session.js';

type ServerSync = NonNullable<ResponseOf<typeof nodes.serverSync.read>['sync']>;
const LOOK_AGAIN_MS = 60_000;
/** What is being sent is usually gone by then, and the sign must not say otherwise for a minute. */
const WHILE_SENDING_MS = 5_000;

const DOT: Record<ServerSync['state'], string> = {
  UP_TO_DATE: 'bg-devis',
  SENDING: 'bg-bc',
  OFFLINE: 'bg-bl',
  BLOCKED: 'bg-avoir',
};

/** In the header of a company with its own server: is the cloud's copy up to date? */
export function SyncSign() {
  const t = useT();
  const { data: answer, refetch } = useApi(nodes.serverSync.read, {});
  const [isOpen, setOpen] = useState(false);
  const data = answer?.sync;
  const absent = data === null;
  const isSending = data?.state === 'SENDING';
  useEffect(() => {
    if (absent) return;
    const timer = setInterval(() => void refetch(), isSending ? WHILE_SENDING_MS : LOOK_AGAIN_MS);
    return () => {
      clearInterval(timer);
    };
  }, [absent, isSending, refetch]);
  if (!data) return null;
  return (
    <>
      <button
        type="button"
        className="flex items-center gap-2 text-carbon-wash hover:text-sheet"
        onClick={() => {
          setOpen(true);
        }}
      >
        <span aria-hidden className={cx('size-2.5 rounded-full', DOT[data.state])} />
        {/* On a narrow screen the colour is enough while all is well. */}
        <span className={cx(data.state === 'UP_TO_DATE' && 'max-[1440px]:sr-only')}>
          {t(data.side === 'COPY' ? 'sync.copy' : `sync.${data.state}`)}
        </span>
      </button>
      {isOpen && (
        <SyncDialog
          sync={data}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function SyncDialog({ sync, onClose }: { sync: ServerSync; onClose: () => void }) {
  const t = useT();
  const text = useProblemText();
  const toast = useToast();
  const { can } = useSession();
  const { importUpdate } = nodes.serverSync;
  const update = useAction(importUpdate, {
    onDone: () => {
      toast(t('sync.updated'));
      onClose();
    },
  });
  const isCopy = sync.side === 'COPY';
  const { backup, problem } = sync;
  return (
    <Dialog
      title={t('sync.title')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('action.close')}</Button>}
    >
      <p className="mb-4 max-w-[56ch] text-ink2">
        {t(isCopy ? 'sync.copyHint' : 'sync.serverHint')}
      </p>
      {problem && (
        <Notice tone="bad" className="mb-4">
          {text(new ApiError({ type: 'about:blank', status: 0, code: problem.code as never }))}
        </Notice>
      )}
      <Facts
        items={[
          { label: t('sync.server'), value: sync.server.name },
          {
            label: t('sync.lastContact'),
            value: sync.lastContactAt ? formatInstant(sync.lastContactAt) : t('sync.never'),
          },
          ...(sync.waitingChanges === null
            ? []
            : [{ label: t('sync.waiting'), value: String(sync.waitingChanges) }]),
          ...(backup
            ? [
                {
                  label: t('sync.backup'),
                  value: backup.at ? formatInstant(backup.at) : t('sync.never'),
                },
              ]
            : []),
        ]}
      />
      {backup?.failed && (
        <Notice tone="bad" className="mt-4">
          {t('sync.backupFailed')}
        </Notice>
      )}
      {!isCopy && can(importUpdate) && (
        <div className="mt-5 grid justify-items-start gap-2 border-t border-rule pt-4">
          <p className="text-ink2">{t('sync.usbHint')}</p>
          {update.error && <ErrorNotice error={update.error} />}
          <FileButton
            accept=".zaki"
            busy={update.isPending}
            label={t('sync.usb')}
            onFile={(body) => {
              update.mutate({ body });
            }}
          />
        </div>
      )}
    </Dialog>
  );
}
