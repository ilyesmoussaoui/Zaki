import {
  Box,
  Button,
  cx,
  DataTable,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Line,
  LoadingLine,
  Notice,
  saveFile,
  Section,
  TextField,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, ApiError } from '@zaki/contracts';
import { formatAmount, formatCount, formatDate } from '@zaki/i18n';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import type { Chain, Report } from './types.js';

type Finding = Report['findings'][number];
/** Values come as they were hashed: quoted, with four decimals. */
const readable = (value: string) => {
  const text = value.replace(/^"(.*)"$/, '$1');
  return /^-?\d+\.\d{4}$/.test(text) ? formatAmount(text) : text;
};
const count = (position: string) => formatCount(BigInt(position));

/** Whether anything was changed behind the software's back, and how to be sure of it. */
export function Integrity() {
  const t = useT();
  const { can } = useSession();
  const toast = useToast();
  const state = useApi(api.integrity.state, {});
  const verify = useAction(api.integrity.verify, {
    refresh: [api.integrity.state, api.integrity.report],
    onDone: ({ reports }) => {
      const broken = reports.some((report) => report.result === 'BROKEN');
      toast(t(broken ? 'integrity.toastBroken' : 'integrity.toastValid'), broken ? 'bad' : 'ok');
    },
  });
  const { data } = state;
  const broken = data?.chains.filter((chain) => chain.lastVerification?.result === 'BROKEN') ?? [];
  const checked = data?.chains.every((chain) => chain.lastVerification) ?? false;
  const empty = data?.chains.length === 0;
  const verdict = empty ? 'empty' : broken.length > 0 ? 'broken' : checked ? 'valid' : 'unknown';
  return (
    <Workspace
      wide
      aside={
        data && (
          <>
            <Box title={t('integrity.seal')}>
              {data.lastSeal ? (
                <>
                  <Line label={t('integrity.sealNo')}>{count(data.lastSeal.sealNo)}</Line>
                  <Line label={t('integrity.sealedAt')}>
                    <InstantText value={data.lastSeal.sealedAt} />
                  </Line>
                  <Hash value={data.lastSeal.sealHash} />
                </>
              ) : (
                <p className="text-ink2">{t('integrity.noSeal')}</p>
              )}
              <p className="mt-2 text-label text-ink2">
                {data.lastCountersignedSeal
                  ? t('integrity.countersigned', {
                      number: count(data.lastCountersignedSeal.sealNo),
                    })
                  : t('integrity.notCountersigned')}
              </p>
            </Box>
            <Commitments />
            <Lookup />
          </>
        )
      }
    >
      <div className="px-6 pt-5 pb-4">
        <h1 className="text-title">{t('page.fiscal.integrity')}</h1>
        <p className="mt-1 max-w-[70ch] text-ink2">{t('integrity.hint')}</p>
      </div>
      <LoadingLine active={state.isFetching || verify.isPending} />
      <div className="px-6 pb-8">
        {(state.error ?? verify.error) && (
          <ErrorNotice className="mb-6" error={state.error ?? verify.error} />
        )}
        {data && (
          <>
            <div
              role="status"
              className={cx(
                'mb-6 border-t-[3px] px-4 py-3',
                verdict === 'valid' && 'border-ok bg-ok-wash text-ok',
                verdict === 'broken' && 'border-stamp bg-stamp-wash text-stamp',
                verdict === 'unknown' && 'border-warn bg-warn-wash text-warn',
                verdict === 'empty' && 'border-rule bg-well',
              )}
            >
              <p className="text-name font-semibold">{t(`integrity.${verdict}`)}</p>
              <p className="mt-0.5 max-w-[75ch] text-ink">{t(`integrity.${verdict}.hint`)}</p>
            </div>
            {!empty && <Chains chains={data.chains} />}
            {broken.map(
              (chain) =>
                chain.lastVerification && (
                  <Findings
                    key={chain.id}
                    id={chain.lastVerification.id}
                    name={chain.node.name}
                    several={data.chains.length > 1}
                  />
                ),
            )}
          </>
        )}
      </div>
      {data && !empty && can(api.integrity.verify) && (
        <PrimaryAction
          busy={verify.isPending}
          onRun={() => {
            verify.mutate({});
          }}
        >
          {t('integrity.verify')}
        </PrimaryAction>
      )}
    </Workspace>
  );
}

const Hash = ({ value }: { value: string }) => (
  <Figure className="block! text-label break-all whitespace-normal! text-ink2 rtl:text-right">
    {value}
  </Figure>
);

function Chains({ chains }: { chains: readonly Chain[] }) {
  const t = useT();
  const columns: Column<Chain>[] = [
    {
      key: 'node',
      header: t('integrity.station'),
      share: 2.2,
      cell: (row) => (
        <span className="font-semibold">
          <bdi>{row.node.name}</bdi>
          {row.status !== 'ACTIVE' && (
            <span className="ms-2 text-label font-normal text-ink2">
              {t(`chain.${row.status}`)}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'length',
      header: t('integrity.records'),
      figure: true,
      share: 1,
      cell: (row) => <Figure>{count(row.length)}</Figure>,
    },
    {
      key: 'last',
      header: t('integrity.lastRecord'),
      share: 1.5,
      cell: (row) => row.lastRecordAt && <InstantText value={row.lastRecordAt} />,
    },
    {
      key: 'checked',
      header: t('integrity.lastCheck'),
      share: 2.2,
      cell: ({ lastVerification: last }) =>
        last ? (
          <>
            <InstantText value={last.at} />
            <span className="ms-2 text-label text-ink2">
              <bdi>{last.by ?? t('integrity.nightly')}</bdi>
            </span>
          </>
        ) : (
          <span className="text-warn">{t('integrity.never')}</span>
        ),
    },
    {
      key: 'result',
      header: t('integrity.result'),
      share: 1.2,
      cell: ({ lastVerification: last }) =>
        last && (
          <span className={cx('font-semibold', last.result === 'VALID' ? 'text-ok' : 'text-stamp')}>
            {last.result === 'VALID'
              ? t('integrity.intact')
              : t('integrity.anomalies', { count: last.findingsCount })}
          </span>
        ),
    },
  ];
  return (
    <DataTable
      label={t('integrity.stations')}
      minWidth={820}
      columns={columns}
      rows={chains}
      rowKey={(row) => row.id}
      rowTone={(row) => (row.lastVerification?.result === 'BROKEN' ? 'bad' : undefined)}
      empty={null}
    />
  );
}

/** What the last check found, in the order of the chain. */
function Findings({ id, name, several }: { id: string; name: string; several: boolean }) {
  const t = useT();
  const report = useApi(api.integrity.report, { params: { id } });
  const { data } = report;
  const columns: Column<Finding & { key: string }>[] = [
    {
      key: 'position',
      header: t('integrity.position'),
      share: 0.8,
      cell: (row) => (row.sequenceNo ? <Figure>{count(row.sequenceNo)}</Figure> : '–'),
    },
    {
      key: 'record',
      header: t('integrity.record'),
      share: 2.6,
      cell: (row) => (
        <>
          {row.detail['document'] && (
            <span className="block truncate">
              <Figure>{row.detail['document']}</Figure>
            </span>
          )}
          {row.recordType && (
            <span className="block truncate text-label text-ink2">
              {t(`record.${row.recordType}`)}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'what',
      header: t('integrity.what'),
      share: 3.4,
      cell: (row) => <span className="font-medium text-stamp">{t(`finding.${row.code}`)}</span>,
    },
    {
      key: 'detail',
      header: t('integrity.detail'),
      share: 3,
      cell: ({ detail }) => {
        const { field, expected, found } = detail;
        const title = [field, expected, found].filter(Boolean).join(' · ');
        return (
          <span title={title}>
            {field && (
              <span className="me-2">
                <Figure>{field}</Figure>
              </span>
            )}
            {expected !== undefined && found !== undefined && (
              <>
                <Figure>{readable(found)}</Figure>{' '}
                <span className="text-label text-ink2">{t('integrity.insteadOf')}</span>{' '}
                <Figure>{readable(expected)}</Figure>
              </>
            )}
          </span>
        );
      },
    },
  ];
  return (
    <Section
      className="mt-8"
      ruled={false}
      title={several ? t('integrity.findingsOf', { name }) : t('integrity.findings')}
      hint={t('integrity.findingsHint')}
    >
      {report.error && <ErrorNotice error={report.error} />}
      <DataTable
        label={t('integrity.findings')}
        minWidth={820}
        columns={columns}
        rows={data?.findings.map((item, index) => ({ ...item, key: String(index) }))}
        rowKey={(row) => row.key}
        loading={report.isFetching}
        empty={<EmptyState title={t('integrity.intact')} />}
      />
      {data && data.findingsCount > data.findings.length && (
        <p className="mt-3 text-ink2">
          {t('integrity.more', { count: data.findingsCount - data.findings.length })}
        </p>
      )}
    </Section>
  );
}

/** What the software publisher signed for this company. Its text is theirs, never ours. */
function Commitments() {
  const t = useT();
  const list = useApi(api.integrity.commitments, {});
  const download = useAction(api.integrity.commitmentDocument, { onDone: saveFile });
  const { error } = download;
  const isAbsent = error instanceof ApiError && error.problem.status === 404;
  return (
    <Box title={t('commitment.title')}>
      {list.error && <ErrorNotice error={list.error} />}
      {list.data?.items.length === 0 && <p className="text-ink2">{t('commitment.none')}</p>}
      {list.data?.items.map((item) => (
        <div key={item.id} className="flex items-baseline justify-between gap-3 py-1">
          <span>
            {t('commitment.version', { version: item.appVersion })}
            <span className="block text-label text-ink2">
              {t('commitment.signedOn', { date: formatDate(item.issuedOn) })}
            </span>
          </span>
          <Button
            variant="quiet"
            aria-label={t('commitment.downloadOf', { version: item.appVersion })}
            onClick={() => {
              download.mutate({ params: { id: item.id } });
            }}
          >
            {t('commitment.download')}
          </Button>
        </div>
      ))}
      {isAbsent ? (
        <p role="alert" className="mt-2 text-warn">
          {t('commitment.absent')}
        </p>
      ) : (
        error && <ErrorNotice className="mt-2" error={error} />
      )}
    </Box>
  );
}

/** A printed document carries its hash. This finds what it really was. */
function Lookup() {
  const t = useT();
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const hash = typed.replace(/\s/g, '').toLowerCase();
  const valid = /^[0-9a-f]{16,64}$/.test(hash);
  const found = useApi(
    api.integrity.lookup,
    { query: { recordHash: asked ?? '' } },
    { enabled: asked !== null },
  );
  const missing = found.error instanceof ApiError && found.error.problem.status === 404;
  const { data } = found;
  return (
    <Box title={t('lookup.title')}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (valid) setAsked(hash);
        }}
      >
        <TextField
          code
          label={t('lookup.hash')}
          hint={t('lookup.hint')}
          autoComplete="off"
          spellCheck={false}
          value={typed}
          error={tried && !valid ? t('lookup.invalid') : undefined}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <Button type="submit" className="mt-3" busy={found.isFetching}>
          {t('lookup.find')}
        </Button>
      </form>
      {missing && (
        <Notice tone="bad" className="mt-3" title={t('lookup.none')}>
          {t('lookup.noneHint')}
        </Notice>
      )}
      {found.error && !missing && <ErrorNotice className="mt-3" error={found.error} />}
      {data && (
        <div className="mt-3 border-t border-ink pt-2">
          <Line label={t(`record.${data.recordType}`)}>{data.documentNumber ?? '–'}</Line>
          <Line label={t('integrity.position')}>{count(data.sequenceNo)}</Line>
          <Line label={t('lookup.at')}>
            <InstantText value={data.occurredAt} />
          </Line>
          {RECORD_PAGES[data.recordType] && (
            <GoLink href={`${RECORD_PAGES[data.recordType] ?? ''}/${data.recordId}`}>
              {t('lookup.open')}
            </GoLink>
          )}
        </div>
      )}
    </Box>
  );
}

const RECORD_PAGES: Partial<Record<NonNullable<Finding['recordType']>, string>> = {
  SALES_DOCUMENT: '/sales/invoices',
  PURCHASE_DOCUMENT: '/purchases/invoices',
};
