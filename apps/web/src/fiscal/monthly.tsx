import {
  Box,
  EmptyState,
  ErrorNotice,
  Line,
  LoadingLine,
  Amount,
  NetPanel,
  Notice,
  Segmented,
  useToast,
  Workspace,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { algiersDate, formatAmount, formatDate } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi, useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { useDownload } from '../shared/download.js';
import { monthBefore } from '../shared/period.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { DeclarationChecks } from './checks.js';
import { DepositBox } from './deposit-box.js';
import { FilingDialog } from './filing.js';
import { MonthStrip, monthName, YearStep } from './months.js';
import { useT } from './messages.js';
import { showLines, StatementLines, useRowQuery } from './statement.js';

const PATH = '/fiscal/statements';
type Kind = 'clients' | 'suppliers';
const ENDPOINTS = { clients: api.clientStatements, suppliers: api.supplierStatements } as const;

/** `/fiscal/statements/suppliers/2026-12` */
export function MonthlyStatements() {
  const [, params] = useRoute(`${PATH}/:kind/:month`);
  const today = algiersDate(new Date());
  const kind: Kind = params?.kind === 'suppliers' ? 'suppliers' : 'clients';
  const latest = today.slice(0, 7);
  const month =
    params && /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month) && params.month <= latest
      ? params.month
      : monthBefore(today, 1);
  return <Statement key={`${kind}${month}`} kind={kind} month={month} latest={latest} />;
}

function Statement({ kind, month, latest }: { kind: Kind; month: string; latest: string }) {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const toast = useToast();
  const { busy, download } = useDownload();
  const [open, setOpen] = useState<'file' | 'rectify' | null>(null);
  const filters = useRowQuery();
  const endpoints = ENDPOINTS[kind];
  const params = { month };
  const summary = useApi(endpoints.get, { params });
  const rows = useApiPages(endpoints.rows, { params, query: filters.query });
  const done = {
    refresh: [endpoints.get, endpoints.rows],
    onDone: () => {
      setOpen(null);
    },
  };
  const file = useAction(endpoints.file, done);
  const rectify = useAction(endpoints.rectify, done);
  const { data } = summary;
  const year = Number(month.slice(0, 4));
  const close = () => {
    setOpen(null);
  };
  return (
    <Workspace
      aside={
        data && (
          <>
            {data.checks.length > 0 && (
              <Box title={t(data.status === 'FILED' ? 'g50.since' : 'statement.checks')}>
                <DeclarationChecks
                  checks={data.checks}
                  period={month}
                  onShow={showLines(filters)}
                />
              </Box>
            )}
            <DepositBox
              summary={data}
              hint={t(`monthly.${kind}.deposit`)}
              fileEndpoint={endpoints.file}
              rectifyEndpoint={endpoints.rectify}
              onFile={() => {
                setOpen('file');
              }}
              onRectify={() => {
                setOpen('rectify');
              }}
            />
            <Box>
              <Line label={t('statement.tva')}>
                <Amount value={data.totalTva} />
              </Line>
            </Box>
            <NetPanel
              label={t('monthly.total', { count: data.rows })}
              below={
                data.status === 'FILED' || !data.dueDate
                  ? t('g50.dinars')
                  : t('monthly.before', { date: formatDate(data.dueDate) })
              }
            >
              {formatAmount(data.totalHt)}
            </NetPanel>
          </>
        )
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-6 pt-5 pb-3">
        <div>
          <h1 className="text-title">{t('page.fiscal.statements')}</h1>
          <p className="mt-1 text-ink2">{t(`monthly.${kind}.hint`)}</p>
        </div>
        <div className="flex items-center gap-4">
          <Segmented<Kind>
            label={t('monthly.kind')}
            value={kind}
            options={(['clients', 'suppliers'] as const).map((value) => ({
              value,
              label: t(`monthly.${value}`),
            }))}
            onChange={(value) => {
              navigate(`${PATH}/${value}/${month}`);
            }}
          />
          <YearStep
            year={year}
            latest={Number(latest.slice(0, 4))}
            hrefOf={(other) => {
              const same = `${other}${month.slice(4)}`;
              return `${PATH}/${kind}/${same > latest ? latest : same}`;
            }}
          />
        </div>
      </div>
      <MonthStrip
        year={year}
        current={month}
        hrefOf={(other) => `${PATH}/${kind}/${other}`}
        stateOf={(other) => (other <= latest ? { text: null } : null)}
      />
      {data?.isRequired === false && <Notice tone="info">{t('monthly.notRequired')}</Notice>}
      <LoadingLine active={summary.isFetching} />
      {summary.error ? (
        <ErrorNotice className="m-6" error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <StatementLines
          label={t(`monthly.${kind}`)}
          invoices
          suppliers={kind === 'suppliers'}
          summary={data}
          filters={filters}
          pages={rows}
          empty={
            <EmptyState title={t('monthly.none', { month: monthName(month, t.locale) })}>
              {t(`monthly.${kind}.none`)}
            </EmptyState>
          }
        />
      )}
      {data && data.rows > 0 && can(endpoints.export) && (
        <PrimaryAction
          busy={busy}
          onRun={() => {
            if (data.status !== 'FILED' && data.toCorrect > 0) {
              filters.setFilter('TO_CORRECT');
              toast(t('statement.blocked', { count: data.toCorrect }), 'bad');
            } else {
              void download(endpoints.export, { params });
            }
          }}
        >
          {t('action.excel')}
        </PrimaryAction>
      )}
      {open === 'file' && (
        <FilingDialog
          title={t(`monthly.${kind}.file`, { month: monthName(month, t.locale) })}
          busy={file.isPending}
          error={file.error}
          onClose={close}
          onFile={({ filedOn, reference }) => {
            file.mutate({ params, body: { filedOn, reference } });
          }}
        />
      )}
      {open === 'rectify' && (
        <ReasonDialog
          title={t('filing.rectify')}
          confirm={t('filing.rectifyDo')}
          busy={rectify.isPending}
          error={rectify.error}
          onClose={close}
          onConfirm={(reason) => {
            rectify.mutate({ params, body: { reason } });
          }}
        >
          <p>{t('statement.rectifyHint')}</p>
        </ReasonDialog>
      )}
    </Workspace>
  );
}
