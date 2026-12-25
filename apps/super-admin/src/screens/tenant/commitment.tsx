import { platform, UPLOAD_MAX_BYTES, type ResponseOf } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import {
  Button,
  DataTable,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  FileButton,
  Notice,
  saveFile,
  Section,
  TextField,
  useFormCheck,
  useToast,
  type Column,
} from '@zaki/ui';
import { useState } from 'react';
import { can, useAction, useApi } from '../../api.js';
import { useT } from '../../messages.js';
import { useMe } from '../../session.js';

const { publisherCommitments } = platform;
type Commitment = ResponseOf<typeof publisherCommitments.list>['items'][number];

/**
 * The integrity commitment that the publisher owes each customer (LF 2026, art. 58). A lawyer
 * writes it and the publisher signs it: this page only files the PDF, and never offers a text.
 */
export function CommitmentTab({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const me = useMe();
  const [isIssuing, setIssuing] = useState(false);
  const list = useApi(publisherCommitments.list, { params: { id: tenant.id } });
  const download = useAction(publisherCommitments.document, { onDone: saveFile });
  const mayIssue = can(me, publisherCommitments.issue) && tenant.status !== 'ARCHIVED';
  const { data } = list;
  const isCurrentMissing =
    data !== undefined && !data.items.some((item) => item.appVersion === data.currentVersion);
  const columns: Column<Commitment>[] = [
    {
      key: 'version',
      header: t('commitment.version'),
      share: 0.8,
      cell: (row) => <bdi className="figure font-semibold">{row.appVersion}</bdi>,
    },
    {
      key: 'issued',
      header: t('commitment.signedOn'),
      figure: true,
      share: 0.9,
      cell: (row) => <DateText value={row.issuedOn} />,
    },
    {
      key: 'by',
      header: t('commitment.issuedBy'),
      share: 1.3,
      cell: (row) => row.issuedBy && <bdi>{row.issuedBy}</bdi>,
    },
    {
      key: 'hash',
      header: t('commitment.hash'),
      share: 1.4,
      cell: (row) => (
        <span className="figure text-ink2" title={row.sha256}>
          {row.sha256.slice(0, 16)}
        </span>
      ),
    },
    {
      key: 'actions',
      pinned: true,
      header: <span className="sr-only">{t('actions')}</span>,
      share: 1.1,
      cell: (row) => (
        <span className="flex justify-end">
          <Button
            variant="quiet"
            aria-label={t('commitment.downloadOf', { version: row.appVersion })}
            onClick={() => {
              download.mutate({ params: { id: tenant.id, commitmentId: row.id } });
            }}
          >
            {t('commitment.download')}
          </Button>
        </span>
      ),
    },
  ];
  return (
    <div className="px-7 pt-6 pb-10">
      {download.error && <ErrorNotice className="mb-5" error={download.error} />}
      <Section
        title={t('commitment.title')}
        hint={t('commitment.hint')}
        ruled={false}
        action={
          mayIssue &&
          data && (
            <Button
              variant="primary"
              onClick={() => {
                setIssuing(true);
              }}
            >
              {t('commitment.issue')}
            </Button>
          )
        }
      >
        {isCurrentMissing && data.items.length > 0 && (
          <Notice tone="warn" className="mb-4">
            {t('commitment.currentMissing', { version: data.currentVersion })}
          </Notice>
        )}
        {list.error ? (
          <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <DataTable
            label={t('commitment.title')}
            columns={columns}
            rows={data?.items}
            rowKey={(row) => row.id}
            loading={list.isFetching}
            minWidth={760}
            empty={
              <EmptyState title={t('commitment.empty')}>{t('commitment.emptyHint')}</EmptyState>
            }
          />
        )}
      </Section>
      {isIssuing && data && (
        <IssueDialog
          tenant={tenant}
          version={isCurrentMissing ? data.currentVersion : ''}
          issued={data.items}
          onClose={() => {
            setIssuing(false);
          }}
        />
      )}
    </div>
  );
}

interface Picked {
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}
const isPdf = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';

function IssueDialog({
  tenant,
  version,
  issued,
  onClose,
}: {
  tenant: platform.Tenant;
  version: string;
  issued: readonly Commitment[];
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [today] = useState(() => algiersDate(new Date()));
  const [appVersion, setAppVersion] = useState(version);
  const [issuedOn, setIssuedOn] = useState(today);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [isTried, setTried] = useState(false);
  const form = useFormCheck(publisherCommitments.issue.query, { appVersion, issuedOn });
  const issue = useAction(publisherCommitments.issue, {
    refresh: [publisherCommitments.list],
    onDone: () => {
      toast(t('commitment.issued'));
      onClose();
    },
  });
  const isTaken = issued.some((item) => item.appVersion === appVersion.trim());
  const isFuture = issuedOn > today;
  const fileProblem = !picked
    ? isTried && t('commitment.fileMissing')
    : !isPdf(picked.bytes)
      ? t('commitment.fileNotPdf')
      : picked.bytes.length > UPLOAD_MAX_BYTES && t('commitment.fileTooBig');
  return (
    <Dialog
      title={t('commitment.issue')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        const query = form.check();
        if (!query || !picked || fileProblem || isTaken || isFuture) return;
        issue.mutate({ params: { id: tenant.id }, query, body: picked.bytes });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={issue.isPending}>
            {t('commitment.issue')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('commitment.issueText', { name: tenant.displayName })}</p>
      {issue.error && <ErrorNotice error={issue.error} />}
      <div>
        <p className="mb-1.5 font-medium">{t('commitment.file')}</p>
        <div className="flex items-center gap-4">
          <FileButton
            accept=".pdf"
            busy={false}
            label={t(picked ? 'commitment.otherFile' : 'commitment.chooseFile')}
            onFile={(bytes, name) => {
              setPicked({ bytes, name });
            }}
          />
          {picked && <bdi className="min-w-0 truncate">{picked.name}</bdi>}
        </div>
        {fileProblem && (
          <p role="alert" className="mt-1.5 text-stamp">
            {fileProblem}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          code
          label={t('commitment.version')}
          value={appVersion}
          error={form.errors.appVersion ?? (isTaken ? t('commitment.taken') : undefined)}
          onChange={(event) => {
            setAppVersion(event.target.value.trim());
          }}
        />
        <DateField
          label={t('commitment.signedOn')}
          value={issuedOn}
          error={form.errors.issuedOn ?? (isFuture ? t('commitment.future') : undefined)}
          onChange={setIssuedOn}
        />
      </div>
      <Notice tone="warn">{t('commitment.final')}</Notice>
    </Dialog>
  );
}
