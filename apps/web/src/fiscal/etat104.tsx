import {
  Amount,
  Box,
  cx,
  EmptyState,
  ErrorNotice,
  Line,
  LoadingLine,
  NetPanel,
  useToast,
  Workspace,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { algiersDate, formatAmount, formatDate } from '@zaki/i18n';
import { useState } from 'react';
import { useRoute } from 'wouter';
import { useAction, useApi, useApiPages } from '../api.js';
import { isZero } from '../decimal.js';
import { useSession } from '../session.js';
import { useDownload } from '../shared/download.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { DeclarationChecks } from './checks.js';
import { DepositBox } from './deposit-box.js';
import { FilingDialog } from './filing.js';
import { YearStep } from './months.js';
import { useT } from './messages.js';
import { showLines, StatementLines, useRowQuery } from './statement.js';

const PATH = '/fiscal/etat-104';

export function Etat104() {
  const [, params] = useRoute(`${PATH}/:year`);
  const today = algiersDate(new Date());
  const thisYear = Number(today.slice(0, 4));
  // Due in April for the year before. In autumn, what matters is the year being filled.
  const usual = today.slice(5) <= '06-30' ? thisYear - 1 : thisYear;
  const asked = Number(params?.year);
  const year = asked >= 2000 && asked <= thisYear ? asked : usual;
  return <Statement key={year} year={year} thisYear={thisYear} />;
}

function Statement({ year, thisYear }: { year: number; thisYear: number }) {
  const t = useT();
  const { can } = useSession();
  const toast = useToast();
  const { busy, download } = useDownload();
  const [open, setOpen] = useState<'file' | 'rectify' | null>(null);
  const filters = useRowQuery();
  const params = { year };
  const summary = useApi(api.etat104.get, { params });
  const rows = useApiPages(api.etat104.rows, { params, query: filters.query });
  const done = {
    refresh: [api.etat104.get, api.etat104.rows],
    onDone: () => {
      setOpen(null);
    },
  };
  const file = useAction(api.etat104.file, done);
  const rectify = useAction(api.etat104.rectify, done);
  const { data } = summary;
  const match = data?.reconciliation;
  const close = () => {
    setOpen(null);
  };
  return (
    <Workspace
      wide
      aside={
        data &&
        match && (
          <>
            {data.checks.length > 0 && (
              <Box title={t(data.status === 'FILED' ? 'g50.since' : 'statement.checks')}>
                <DeclarationChecks
                  checks={data.checks}
                  period={String(year)}
                  onShow={showLines(filters)}
                />
              </Box>
            )}
            <Box title={t('match.title')}>
              <Line label={t('match.statement')}>
                <Amount value={match.statementTva} />
              </Line>
              <Line label={t('match.outside')}>
                <Amount value={match.outsideTva} />
              </Line>
              {!isZero(match.otherYearsTva) && (
                <Line label={t('match.otherYears')}>
                  <Amount value={match.otherYearsTva} />
                </Line>
              )}
              <Line label={t('match.g50')}>
                <Amount value={match.g50Tva} />
              </Line>
              <Line label={t('match.gap')} strong ruled>
                <Amount
                  value={match.gap}
                  className={cx(isZero(match.gap) ? 'text-ok' : 'text-stamp')}
                />
              </Line>
            </Box>
            <DepositBox
              summary={data}
              hint={t('etat.depositHint')}
              fileEndpoint={api.etat104.file}
              rectifyEndpoint={api.etat104.rectify}
              onFile={() => {
                setOpen('file');
              }}
              onRectify={() => {
                setOpen('rectify');
              }}
            />
            <NetPanel
              label={t('etat.total', { count: data.rows })}
              below={
                data.status === 'FILED' || !data.dueDate
                  ? t('g50.dinars')
                  : t('etat.before', { date: formatDate(data.dueDate) })
              }
            >
              {formatAmount(data.totalHt)}
            </NetPanel>
          </>
        )
      }
    >
      <div className="flex items-end justify-between gap-6 px-6 pt-5 pb-3">
        <div>
          <h1 className="text-title">{t('page.fiscal.etat-104')}</h1>
          <p className="mt-1 text-ink2">{t('etat.hint')}</p>
        </div>
        <YearStep year={year} latest={thisYear} hrefOf={(other) => `${PATH}/${other}`} />
      </div>
      <LoadingLine active={summary.isFetching} />
      {summary.error ? (
        <ErrorNotice className="m-6" error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <StatementLines
          label={t('page.fiscal.etat-104')}
          summary={data}
          filters={filters}
          pages={rows}
          empty={<EmptyState title={t('etat.none')}>{t('etat.noneHint')}</EmptyState>}
        />
      )}
      {data && data.rows > 0 && can(api.etat104.export) && (
        <PrimaryAction
          busy={busy}
          onRun={() => {
            if (data.status !== 'FILED' && data.toCorrect > 0) {
              filters.setFilter('TO_CORRECT');
              toast(t('statement.blocked', { count: data.toCorrect }), 'bad');
            } else {
              void download(api.etat104.export, { params });
            }
          }}
        >
          {t('action.excel')}
        </PrimaryAction>
      )}
      {match && open === 'file' && (
        <FilingDialog
          title={t('etat.fileTitle', { year: String(year) })}
          needsExplanation={!isZero(match.gap)}
          busy={file.isPending}
          error={file.error}
          onClose={close}
          onFile={(body) => {
            file.mutate({ params, body });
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
