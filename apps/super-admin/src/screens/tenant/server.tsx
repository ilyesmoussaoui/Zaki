import { ApiError, nodes, type platform, type ResponseOf } from '@zaki/contracts';
import { formatInstant } from '@zaki/i18n';
import {
  Button,
  Chip,
  DataTable,
  Dialog,
  EmptyState,
  ErrorNotice,
  Facts,
  FileButton,
  InstantText,
  LoadingLine,
  Notice,
  saveFile,
  Section,
  TextField,
  useFormCheck,
  useProblemText,
  useToast,
  type Column,
} from '@zaki/ui';
import { useState } from 'react';
import { can, useAction, useApi } from '../../api.js';
import { useT } from '../../messages.js';
import { useMe } from '../../session.js';

const { servers } = nodes;
type CustomerServer = ResponseOf<typeof servers.list>['items'][number];
type WithCode = ResponseOf<typeof servers.register>;

const TONE = { PENDING: 'warn', ACTIVE: 'ok', QUARANTINED: 'bad', RETIRED: 'mute' } as const;
const GIGABYTE = 1e9;
const DAYS = /^\d+$/;
const wholeNumber = (typed: string) => (DAYS.test(typed) ? Number(typed) : typed);

/** The machine a customer works on, when it is not our cloud: its health, and its replacement. */
export function ServerTab({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const [isPreparing, setPreparing] = useState(false);
  const [ready, setReady] = useState<WithCode | null>(null);
  const list = useApi(servers.list, { params: { id: tenant.id } });
  const refresh = [servers.list];
  const renew = useAction(servers.renewCode, { refresh, onDone: setReady });
  const updateFile = useAction(servers.updateFile, { onDone: saveFile });
  const activation = useAction(servers.activationFile, {
    refresh,
    onDone: (file) => {
      saveFile(file);
      toast(t('server.fileReady'));
    },
  });
  if (list.error) {
    return (
      <div className="p-7">
        <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
      </div>
    );
  }
  if (!list.data) return <LoadingLine active />;

  const { items } = list.data;
  const current = items.find((server) => server.status === 'ACTIVE');
  const pending = items.filter((server) => server.status === 'PENDING');
  const mayManage = can(me, servers.register) && tenant.status !== 'ARCHIVED';
  const failure = renew.error ?? updateFile.error ?? activation.error;
  const columns: Column<CustomerServer>[] = [
    {
      key: 'name',
      header: t('server.name'),
      share: 1.8,
      cell: (row) => <span className="font-semibold">{row.name}</span>,
    },
    {
      key: 'code',
      header: t('server.series'),
      figure: true,
      share: 0.7,
      cell: (row) => row.code,
    },
    {
      key: 'status',
      header: t('tenants.status'),
      cell: (row) => <Chip tone={TONE[row.status]}>{t(`server.status.${row.status}`)}</Chip>,
    },
    {
      key: 'activated',
      header: t('server.activated'),
      figure: true,
      share: 1.3,
      cell: (row) => row.activatedAt && <InstantText value={row.activatedAt} />,
    },
    {
      key: 'actions',
      pinned: true,
      header: <span className="sr-only">{t('actions')}</span>,
      cell: (row) =>
        mayManage &&
        row.status === 'PENDING' && (
          <span className="flex justify-end">
            <Button
              variant="quiet"
              busy={renew.isPending}
              onClick={() => {
                renew.mutate({ params: { id: tenant.id, serverId: row.id }, body: {} });
              }}
            >
              {t('server.renew')}
            </Button>
          </span>
        ),
    },
  ];

  return (
    <div className="px-7 pt-6 pb-10">
      {failure && (
        <div className="mb-5">
          <ErrorNotice error={failure} />
        </div>
      )}
      <Section
        title={t('server.title')}
        hint={t('server.hint')}
        action={
          mayManage && (
            <Button
              variant="primary"
              onClick={() => {
                setPreparing(true);
              }}
            >
              {t(current ? 'server.replace' : 'server.prepare')}
            </Button>
          )
        }
      >
        {current ? (
          <Health
            server={current}
            {...(mayManage && {
              onUpdateFile: () => {
                updateFile.mutate({ params: { id: tenant.id, serverId: current.id } });
              },
            })}
          />
        ) : (
          <div className="pt-4">
            <EmptyState title={t('server.none')}>{t('server.noneHint')}</EmptyState>
          </div>
        )}
      </Section>
      {items.length > 0 && (
        <Section title={t('server.history')} ruled={false}>
          <DataTable
            label={t('server.history')}
            columns={columns}
            rows={items}
            rowKey={(row) => row.id}
            loading={list.isFetching}
            minWidth={820}
            empty={null}
          />
        </Section>
      )}
      {mayManage && pending.length > 0 && (
        <Section title={t('server.usb')} hint={t('server.usbHint')}>
          <div className="pt-4">
            <FileButton
              accept=".zaki"
              busy={activation.isPending}
              label={t('server.openRequest')}
              onFile={(body) => {
                activation.mutate({ body });
              }}
            />
          </div>
        </Section>
      )}
      {isPreparing && (
        <PrepareDialog
          tenant={tenant}
          replaces={current !== undefined}
          onReady={(server) => {
            setPreparing(false);
            setReady(server);
          }}
          onClose={() => {
            setPreparing(false);
          }}
        />
      )}
      {ready && (
        <CodeDialog
          server={ready}
          onClose={() => {
            setReady(null);
          }}
        />
      )}
    </div>
  );
}

function Health({ server, onUpdateFile }: { server: CustomerServer; onUpdateFile?: () => void }) {
  const t = useT();
  const text = useProblemText();
  const { report } = server;
  const when = (at: string | null | undefined) => (at ? formatInstant(at) : t('server.never'));
  const free = report?.diskFreeBytes;
  return (
    <>
      {report?.problem && (
        <Notice tone="bad" className="mt-4">
          {text(
            new ApiError({ type: 'about:blank', status: 0, code: report.problem.code as never }),
          )}
        </Notice>
      )}
      {report?.backup.failed && (
        <Notice tone="bad" className="mt-4">
          {t('server.backupFailed')}
        </Notice>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(340px,100%),1fr))] gap-x-12">
        <Facts
          items={[
            { label: t('server.name'), value: server.name },
            { label: t('server.contact'), value: when(server.lastContactAt) },
            { label: t('server.waiting'), value: report?.waitingChanges ?? t('server.unknown') },
            { label: t('server.license'), value: when(server.licenseExpiresAt) },
          ]}
        />
        <Facts
          items={[
            { label: t('server.version'), value: report?.version ?? t('server.unknown') },
            { label: t('server.backup'), value: when(report?.backup.at) },
            {
              label: t('server.disk'),
              value: free
                ? t('server.gigabytes', { size: Math.floor(free / GIGABYTE).toString() })
                : t('server.unknown'),
            },
            { label: t('server.series'), value: server.code },
          ]}
        />
      </div>
      {onUpdateFile && (
        <Button variant="quiet" className="mt-3 px-0!" onClick={onUpdateFile}>
          {t('server.updateFile')}
        </Button>
      )}
    </>
  );
}

function PrepareDialog({
  tenant,
  replaces,
  onReady,
  onClose,
}: {
  tenant: platform.Tenant;
  replaces: boolean;
  onReady: (server: WithCode) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [validDays, setValidDays] = useState('90');
  const [graceDays, setGraceDays] = useState('14');
  const form = useFormCheck(servers.register.body, {
    name,
    validDays: wholeNumber(validDays),
    graceDays: wholeNumber(graceDays),
  });
  const register = useAction(servers.register, { refresh: [servers.list], onDone: onReady });
  const title = t(replaces ? 'server.replace' : 'server.prepare');
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) register.mutate({ params: { id: tenant.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={register.isPending}>
            {title}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t(replaces ? 'server.replaceText' : 'server.prepareText')}</p>
      {register.error && <ErrorNotice error={register.error} />}
      <TextField
        autoFocus
        label={t('server.name')}
        hint={t('server.nameHint')}
        value={name}
        error={form.errors.name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          code
          inputMode="numeric"
          label={t('server.validDays')}
          value={validDays}
          error={form.errors.validDays}
          onChange={(event) => {
            setValidDays(event.target.value.trim());
          }}
        />
        <TextField
          code
          inputMode="numeric"
          label={t('server.graceDays')}
          value={graceDays}
          error={form.errors.graceDays}
          onChange={(event) => {
            setGraceDays(event.target.value.trim());
          }}
        />
      </div>
    </Dialog>
  );
}

/** Large enough to be read over the phone. The server keeps only its hash. */
function CodeDialog({ server, onClose }: { server: WithCode; onClose: () => void }) {
  const t = useT();
  const { code, expiresAt } = server.activation;
  return (
    <Dialog
      title={t('server.code')}
      onClose={onClose}
      footer={
        <>
          <Button
            onClick={() => {
              void navigator.clipboard.writeText(code);
            }}
          >
            {t('action.copy')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('action.close')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('server.codeText')}</p>
      <p
        dir="ltr"
        className="figure border border-rule bg-well px-4 py-3 text-center text-[28px] font-semibold"
      >
        {code}
      </p>
      <p className="text-ink2">{t('server.codeUntil', { date: formatInstant(expiresAt) })}</p>
    </Dialog>
  );
}
