import { platform } from '@zaki/contracts';
import {
  Button,
  Chip,
  buttonClass,
  Count,
  DataTable,
  Dialog,
  EmptyState,
  ErrorNotice,
  InstantText,
  Notice,
  Section,
  SelectField,
  TextField,
  useFormCheck,
  useToast,
  type Column,
} from '@zaki/ui';
import { useState } from 'react';
import type { z } from 'zod';
import { can, useAction, useApi } from '../../api.js';
import { useT } from '../../messages.js';
import { ReasonDialog } from '../../reason-dialog.js';
import { useMe } from '../../session.js';

type License = z.output<typeof platform.license>;

export function LicensesTab({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const [issuing, setIssuing] = useState(false);
  const [revoking, setRevoking] = useState<License | null>(null);
  const list = useApi(platform.licenses.list, { params: { id: tenant.id } });
  const revoke = useAction(platform.licenses.revoke, {
    refresh: [platform.licenses.list],
    onDone: () => {
      setRevoking(null);
      toast(t('license.revoked'));
    },
  });
  const servers = tenant.nodes.filter(
    (node) =>
      node.kind === 'LOCAL_SERVER' && node.fingerprint !== null && node.status !== 'RETIRED',
  );
  const mayIssue = can(me, platform.licenses.issue) && tenant.status !== 'ARCHIVED';
  const now = new Date().toISOString();
  const columns: Column<License>[] = [
    {
      key: 'serial',
      header: t('license.serial'),
      share: 1.7,
      cell: (row) => <span className="figure font-semibold">{row.serial}</span>,
    },
    {
      key: 'node',
      header: t('license.server'),
      share: 1.3,
      cell: (row) => <span className="figure text-ink2">{row.nodeFingerprint.slice(0, 16)}</span>,
    },
    {
      key: 'state',
      header: t('tenants.status'),
      cell: (row) =>
        row.revokedAt ? (
          <Chip tone="bad">{t('license.stateRevoked')}</Chip>
        ) : row.expiresAt < now ? (
          <Chip tone="warn">{t('license.stateExpired')}</Chip>
        ) : (
          <Chip tone="ok">{t('license.stateValid')}</Chip>
        ),
    },
    {
      key: 'version',
      header: t('tenant.version'),
      figure: true,
      share: 0.9,
      cell: (row) => <Count value={row.snapshotVersion} />,
    },
    {
      key: 'issued',
      header: t('license.issuedAt'),
      figure: true,
      share: 1.3,
      cell: (row) => <InstantText value={row.issuedAt} />,
    },
    {
      key: 'expires',
      header: t('license.expiresAt'),
      figure: true,
      share: 1.3,
      cell: (row) => <InstantText value={row.expiresAt} />,
    },
    {
      key: 'grace',
      header: t('license.grace'),
      figure: true,
      share: 0.9,
      cell: (row) => t('days', { count: row.graceDays }),
    },
    ...(can(me, platform.licenses.revoke)
      ? [
          {
            key: 'actions',
            pinned: true,
            header: <span className="sr-only">{t('actions')}</span>,
            share: 0.9,
            cell: (row: License) =>
              row.revokedAt ? null : (
                <span className="flex justify-end">
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setRevoking(row);
                    }}
                  >
                    {t('license.revoke')}
                  </Button>
                </span>
              ),
          },
        ]
      : []),
  ];
  return (
    <div className="px-7 pt-6 pb-10">
      <Section
        title={t('tab.licenses')}
        hint={t('license.hint')}
        ruled={false}
        action={
          mayIssue &&
          servers.length > 0 && (
            <Button
              variant="primary"
              onClick={() => {
                setIssuing(true);
              }}
            >
              {t('license.issue')}
            </Button>
          )
        }
      >
        {mayIssue && servers.length === 0 && (
          <Notice tone="info" className="mb-4">
            {t('license.noServer')}
          </Notice>
        )}
        {list.error ? (
          <ErrorNotice error={list.error} />
        ) : (
          <DataTable
            label={t('tab.licenses')}
            columns={columns}
            rows={list.data?.items}
            rowKey={(row) => row.id}
            loading={list.isFetching}
            minWidth={980}
            empty={<EmptyState title={t('license.empty')}>{t('license.emptyHint')}</EmptyState>}
          />
        )}
      </Section>
      {issuing && (
        <IssueDialog
          tenant={tenant}
          servers={servers}
          onClose={() => {
            setIssuing(false);
          }}
        />
      )}
      {revoking && (
        <ReasonDialog
          title={t('license.revokeTitle')}
          text={t('license.revokeText')}
          confirm={t('license.revoke')}
          danger
          busy={revoke.isPending}
          error={revoke.error}
          onClose={() => {
            setRevoking(null);
          }}
          onConfirm={(reason) => {
            revoke.mutate({ params: { id: revoking.id }, body: { reason } });
          }}
        />
      )}
    </div>
  );
}

const wholeNumber = (typed: string) => (/^\d+$/.test(typed) ? Number(typed) : typed);

/** The file is offered once, from the answer itself: the server keeps no copy to download. */
function IssueDialog({
  tenant,
  servers,
  onClose,
}: {
  tenant: platform.Tenant;
  servers: platform.Tenant['nodes'];
  onClose: () => void;
}) {
  const t = useT();
  const [nodeId, setNodeId] = useState(servers[0]?.id ?? '');
  const [validDays, setValidDays] = useState('35');
  const [graceDays, setGraceDays] = useState('14');
  const form = useFormCheck(platform.licenses.issue.body, {
    nodeId,
    validDays: wholeNumber(validDays),
    graceDays: wholeNumber(graceDays),
  });
  const issue = useAction(platform.licenses.issue, { refresh: [platform.licenses.list] });
  if (issue.data) {
    return (
      <Dialog
        title={t('license.ready')}
        onClose={onClose}
        footer={
          <>
            <Button onClick={onClose}>{t('action.close')}</Button>
            <a
              className={buttonClass('primary')}
              download="license.jwt"
              href={`data:application/jwt,${encodeURIComponent(issue.data.token)}`}
            >
              {t('license.download')}
            </a>
          </>
        }
      >
        <p className="text-ink2">{t('license.readyText')}</p>
        <p className="figure text-[20px] font-semibold">{issue.data.serial}</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      title={t('license.issue')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) issue.mutate({ params: { id: tenant.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={issue.isPending}>
            {t('license.issue')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('license.issueText')}</p>
      {issue.error && <ErrorNotice error={issue.error} />}
      <SelectField
        label={t('license.server')}
        value={nodeId}
        options={servers.map((node) => ({ value: node.id, label: `${node.name} (${node.code})` }))}
        onChange={setNodeId}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          code
          inputMode="numeric"
          label={t('license.validDays')}
          value={validDays}
          error={form.errors.validDays}
          onChange={(event) => {
            setValidDays(event.target.value.trim());
          }}
        />
        <TextField
          code
          inputMode="numeric"
          label={t('license.graceDays')}
          hint={t('license.graceHint')}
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
