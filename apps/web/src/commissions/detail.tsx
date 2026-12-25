import {
  Amount,
  AmountField,
  Box,
  Button,
  CheckField,
  Chip,
  cx,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Lanes,
  Line,
  LoadingLine,
  NetPanel,
  SelectField,
  TextAreaField,
  TextField,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount, formatRate, parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { add, isNegative, isZero } from '../decimal.js';
import { hrefOf } from '../sales/documents.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { COMMISSIONS, MonthNav, useMonthName } from './month-nav.js';
import { Target, TONES } from './parts.js';
import { Staircase } from './staircase.js';

type Commission = Api.CommissionDetail;

/** One rep, one month: what came in, the scale it climbs, and what it earns. */
export function Detail({ month, repId, planId }: { month: string; repId: string; planId: string }) {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [asking, setAsking] = useState<'validate' | 'pay' | null>(null);
  const params = { month, salesRepId: repId, planId };
  const page = useApi(api.commissions.detail, { params });
  // Whether the month is over is known by the list, which is usually loaded already.
  const list = useApi(api.commissions.month, { params: { month } });
  const { data } = page;
  const close = () => {
    setAsking(null);
  };
  useShortcuts([
    {
      combo: 'Escape',
      label: t('detail.back'),
      run: () => {
        navigate(`${COMMISSIONS}/${month}`);
      },
    },
  ]);
  const nav = (
    <MonthNav
      month={month}
      onChange={(next) => {
        navigate(`${COMMISSIONS}/${next}/${repId}/${planId}`);
      }}
    />
  );
  if (!data) {
    return (
      <div className="flex-1 bg-sheet">
        <LoadingLine active={page.isFetching} />
        {page.error && (
          <div className="grid gap-4 p-6">
            {nav}
            <ErrorNotice error={page.error} />
          </div>
        )}
      </div>
    );
  }
  const mayValidate =
    data.state === 'OPEN' &&
    data.blockedBy === null &&
    list.data?.canValidate === true &&
    can(api.commissions.validate);
  const mayPay = data.state === 'TO_PAY' && !data.viaPayroll && can(api.commissions.pay);
  return (
    <>
      <Statement commission={data} nav={nav} loading={page.isFetching} />
      {mayValidate && (
        <PrimaryAction
          onRun={() => {
            setAsking('validate');
          }}
        >
          {t('validate.one')}
        </PrimaryAction>
      )}
      {mayPay && (
        <PrimaryAction
          onRun={() => {
            setAsking('pay');
          }}
        >
          {t('pay.action')}
        </PrimaryAction>
      )}
      {asking === 'validate' && <ValidateDialog commission={data} onClose={close} />}
      {asking === 'pay' && <PayDialog commission={data} onClose={close} />}
    </>
  );
}

/** What a rep or a driver sees: their own months, and nothing about the others. */
export function Mine({ month }: { month: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const page = useApi(api.commissions.mine, { params: { month } }, { keepPrevious: true });
  const nav = (
    <MonthNav
      month={month}
      onChange={(next) => {
        navigate(`${COMMISSIONS}/${next}`);
      }}
    />
  );
  const items = page.data?.items ?? [];
  if (items.length > 0) {
    return (
      <div className="flex flex-1 flex-col gap-3">
        {items.map((item, index) => (
          <Statement
            key={item.plan.id}
            commission={item}
            nav={index === 0 && nav}
            loading={page.isFetching}
            mine
          />
        ))}
      </div>
    );
  }
  return (
    <div className="flex-1 bg-sheet px-6 pt-5">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-title">{t('mine.title')}</h1>
          <p className="mt-1 text-ink2">{t('mine.hint')}</p>
        </div>
        {nav}
      </div>
      <LoadingLine active={page.isFetching} />
      {page.error ? (
        <ErrorNotice error={page.error} />
      ) : (
        page.data && <EmptyState title={t('mine.none')}>{t('mine.noneHint')}</EmptyState>
      )}
    </div>
  );
}

function Statement({
  commission: c,
  nav,
  loading,
  mine = false,
}: {
  commission: Commission;
  nav: React.ReactNode;
  loading: boolean;
  mine?: boolean;
}) {
  const t = useT();
  return (
    <Workspace aside={<Sum commission={c} mine={mine} />}>
      <LoadingLine active={loading} />
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-4 pb-4">
        <div className="min-w-0">
          {!mine && (
            <p className="mb-1">
              <GoLink href={`${COMMISSIONS}/${c.month}`}>{t('detail.back')}</GoLink>
            </p>
          )}
          <h1 className="text-title">{mine ? t('mine.title') : <bdi>{c.rep.fullName}</bdi>}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink2">
            <bdi>{c.plan.name}</bdi>
            <Chip tone={TONES[c.state]}>{t(`state.${c.state}`)}</Chip>
          </p>
        </div>
        {nav}
      </div>
      {c.ladders.length > 0 && <Scales commission={c} />}
      <Money commission={c} />
    </Workspace>
  );
}

function Scales({ commission: { ladders, tierMode, basis } }: { commission: Commission }) {
  const t = useT();
  const name = useNames();
  const alone = ladders.length === 1;
  return (
    <section className="border-t border-ink px-6 pt-4 pb-5">
      <h2 className="sr-only">{t('scale.title')}</h2>
      <p className="mb-4 text-ink2">
        {t('pair', { first: t(`basis.${basis}`), second: t(`mode.${tierMode}`).toLowerCase() })}
      </p>
      <div className={cx('grid gap-x-10 gap-y-7', !alone && 'min-[900px]:grid-cols-2')}>
        {ladders.map((ladder) => (
          <div key={ladder.family?.id ?? 'general'} className={cx(alone && 'max-w-[760px]')}>
            {!alone && (
              <h3 className="mb-2 text-[15px]">
                {ladder.family
                  ? name(ladder.family.nameFr, ladder.family.nameAr)
                  : t('scale.others')}
              </h3>
            )}
            <Staircase steps={ladder.tiers} mode={tierMode} base={ladder.base} />
            <table className="mt-3 w-full">
              <thead className="sr-only">
                <tr>
                  <th>{t('scale.base')}</th>
                  <th>{t('scale.rate')}</th>
                  <th>{t('scale.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {ladder.slices.map((slice) => (
                  <tr key={slice.from} className="border-t border-rule2">
                    <td className="py-1.5">{slice.base && <Amount value={slice.base} />}</td>
                    <td className="text-ink2">
                      <Figure>× {formatRate(slice.rate)}</Figure>
                    </td>
                    <td className="figure-cell font-semibold">
                      <Amount value={slice.amount} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </section>
  );
}

type View = 'lines' | 'pending';
function Money({ commission: c }: { commission: Commission }) {
  const t = useT();
  const nameOf = useMonthName();
  const { can } = useSession();
  const [view, setView] = useState<View>('lines');
  const document = ({ id, number, type }: Commission['lines'][number]['document']) =>
    can(api.salesDocuments.get) ? (
      <GoLink href={hrefOf({ id, type })}>
        <Figure>{number}</Figure>
      </GoLink>
    ) : (
      <Figure>{number}</Figure>
    );
  const lines: Column<Commission['lines'][number]>[] = [
    {
      key: 'date',
      header: t('line.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'kind',
      header: t('line.kind'),
      share: 1.7,
      cell: (row) => (
        <span className={cx(row.kind !== 'COLLECTED' && 'text-stamp')}>
          {t(`kind.${row.kind}`)}
          {row.month !== c.month && (
            <span className="block text-label text-ink2">
              {t('line.for', { month: nameOf(row.month) })}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'document',
      header: t('line.document'),
      share: 1.5,
      cell: (row) => document(row.document),
    },
    {
      key: 'client',
      header: t('line.client'),
      share: 2.2,
      cell: (row) => <bdi>{row.client}</bdi>,
    },
    {
      key: 'collected',
      header: t('month.collected'),
      figure: true,
      share: 1.2,
      cell: (row) => <Amount value={row.collected} className="font-semibold" />,
    },
    ...(c.basis === 'COLLECTED_AMOUNT' || c.base === null
      ? []
      : [
          {
            key: 'base',
            header: t(`basis.${c.basis}`),
            figure: true,
            share: 1.3,
            cell: (row: Commission['lines'][number]) => row.base && <Amount value={row.base} />,
          },
        ]),
  ];
  const pending: Column<Commission['pending'][number]>[] = [
    { key: 'reason', header: t('line.kind'), share: 2, cell: (row) => t(`reason.${row.reason}`) },
    {
      key: 'document',
      header: t('line.document'),
      share: 1.5,
      cell: (row) => document(row.document),
    },
    {
      key: 'client',
      header: t('line.client'),
      share: 2.2,
      cell: (row) => <bdi>{row.client}</bdi>,
    },
    {
      key: 'amount',
      header: t('month.collected'),
      figure: true,
      share: 1.2,
      cell: (row) => <Amount value={row.amount} />,
    },
  ];
  return (
    <>
      <Lanes<View>
        label={t('detail.view')}
        value={view}
        onChange={setView}
        lanes={[
          {
            key: 'lines',
            label: t('detail.lines'),
            count: c.lines.length,
            amount: formatAmount(c.collected),
          },
          {
            key: 'pending',
            label: t('detail.pending'),
            count: c.pending.length,
            amount: formatAmount(c.waiting),
          },
        ]}
      />
      <div className="px-6 pb-8">
        {view === 'lines' ? (
          <DataTable
            label={t('detail.lines')}
            columns={lines}
            rows={c.lines}
            rowKey={(row) => `${row.document.id} ${row.date} ${row.kind} ${row.collected}`}
            empty={
              <div className="pt-4">
                <EmptyState title={t('detail.none')}>{t('detail.noneHint')}</EmptyState>
              </div>
            }
          />
        ) : (
          <DataTable
            label={t('detail.pending')}
            columns={pending}
            rows={c.pending}
            rowKey={(row) => `${row.document.id} ${row.reason} ${row.amount}`}
            empty={
              <div className="pt-4">
                <EmptyState title={t('detail.nonePending')} />
              </div>
            }
          />
        )}
      </div>
    </>
  );
}

function Sum({ commission: c, mine }: { commission: Commission; mine: boolean }) {
  const t = useT();
  const nameOf = useMonthName();
  return (
    <>
      <Box title={t('sum.title')}>
        <Line label={t('sum.month', { month: nameOf(c.month) })}>
          <Amount value={c.commission} />
        </Line>
        {c.adjustments.map((fix) => (
          <Line
            key={fix.month}
            label={t('sum.fix', { month: nameOf(fix.month) })}
            note={t('sum.fixNote', {
              before: formatAmount(fix.before),
              after: formatAmount(fix.after),
            })}
          >
            <Amount value={fix.amount} className={cx(isNegative(fix.amount) && 'text-stamp')} />
          </Line>
        ))}
        {!isZero(c.carriedIn) && (
          <Line label={t('sum.carried')}>
            <Amount value={c.carriedIn} className="text-stamp" />
          </Line>
        )}
        {!isZero(c.correction) && (
          <Line label={t('sum.correction')} note={c.correctionReason}>
            <Amount value={c.correction} />
          </Line>
        )}
        <Line label={t('month.total')} strong ruled>
          <Amount value={c.total} />
        </Line>
      </Box>
      {c.target && (
        <Box title={t('sum.target')}>
          <p className="mb-2">
            <Amount value={c.target} unit />
          </p>
          <Target done={c.collected} target={c.target} />
        </Box>
      )}
      {(c.validatedAt ?? c.viaPayroll) && (
        <Box title={t('paid.title')}>
          {c.validatedAt && (
            <Line label={t('paid.validated')}>
              <InstantText value={c.validatedAt} />
            </Line>
          )}
          {c.validatedBy && (
            <Line label={t('paid.by')}>
              <bdi>{c.validatedBy}</bdi>
            </Line>
          )}
          {c.paidBy && <Line label={t('paid.how')}>{t(`paid.${c.paidBy}`)}</Line>}
          {c.viaPayroll && !c.paidBy && <p className="text-ink2">{t('paid.withPayroll')}</p>}
        </Box>
      )}
      <NetPanel
        label={t(mine ? 'month.total' : 'sum.payable')}
        below={isNegative(c.total) ? t('sum.nextMonth') : t('net.currency')}
      >
        {formatAmount(c.payable)}
      </NetPanel>
    </>
  );
}

const SHORTEST_REASON = 5;
const REFRESH = [api.commissions.month, api.commissions.detail];

function ValidateDialog({
  commission: c,
  onClose,
}: {
  commission: Commission;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const nameOf = useMonthName();
  const [fixing, setFixing] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const amount = parseDecimalInput(typed);
  const amountOk = amount !== null && !isZero(amount);
  const reasonOk = reason.trim().length >= SHORTEST_REASON;
  const validate = useAction(api.commissions.validate, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t('validate.done'));
    },
  });
  return (
    <Dialog
      title={t('pair', { first: c.rep.fullName, second: nameOf(c.month) })}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (fixing && !(amountOk && reasonOk)) return;
        validate.mutate({
          params: { month: c.month },
          body: {
            items: [
              {
                salesRepId: c.rep.id,
                planId: c.plan.id,
                expected: c.total,
                ...(fixing && amount ? { correction: { amount, reason: reason.trim() } } : {}),
              },
            ],
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={validate.isPending} autoFocus>
            {t('validate.one')}
          </Button>
        </>
      }
    >
      {validate.error && <ErrorNotice error={validate.error} />}
      <Line label={t('month.total')} strong>
        <Amount value={c.total} />
      </Line>
      <p className="text-ink2">{t('month.validateLate')}</p>
      <CheckField label={t('validate.fix')} checked={fixing} onChange={setFixing} />
      {fixing && (
        <>
          <AmountField
            autoFocus
            label={t('validate.amount')}
            hint={t('validate.fixHint')}
            value={typed}
            error={tried && !amountOk ? t('error.amount') : undefined}
            onChange={setTyped}
          />
          <TextAreaField
            label={t('field.reason')}
            hint={t('field.reasonHint')}
            maxLength={500}
            value={reason}
            error={tried && !reasonOk ? t('field.tooShort', { min: SHORTEST_REASON }) : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          <Line label={t('validate.total')} strong ruled>
            <Amount value={add(c.total, amount ?? '0')} />
          </Line>
        </>
      )}
    </Dialog>
  );
}

function PayDialog({ commission: c, onClose }: { commission: Commission; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const name = useNames();
  const accounts = useApi(api.treasuryAccounts.list, { query: {} });
  const categories = useApi(api.expenseCategories.list, { query: {} });
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [reference, setReference] = useState('');
  const [tried, setTried] = useState(false);
  const usable = accounts.data?.items.filter(
    ({ kind, archived }) => !archived && (kind === 'BANK' || kind === 'CASHBOX'),
  );
  const account = usable?.find(({ id }) => id === accountId);
  const mode = account?.kind === 'CASHBOX' ? 'CASH' : 'BANK_TRANSFER';
  const needsReference = account !== undefined && mode === 'BANK_TRANSFER';
  const complete =
    account !== undefined && categoryId !== '' && !(needsReference && !reference.trim());
  const missing = (empty: boolean) => (tried && empty ? t('field.required') : undefined);
  const pay = useAction(api.commissions.pay, {
    refresh: [...REFRESH, api.treasuryAccounts.list, api.expenses.list],
    onDone: () => {
      onClose();
      toast(t('pay.done'));
    },
  });
  const failure = pay.error ?? accounts.error ?? categories.error;
  return (
    <Dialog
      title={t('pay.title', { name: c.rep.fullName })}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!complete || !c.statementId) return;
        pay.mutate({
          params: { id: c.statementId },
          body: {
            accountId,
            categoryId,
            mode,
            ...(reference.trim() ? { reference: reference.trim() } : {}),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={pay.isPending}>
            {t('pay.action')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <Line label={t('sum.payable')} strong>
        <Amount value={c.payable} unit />
      </Line>
      <SelectField
        label={t('pay.account')}
        value={accountId}
        placeholder={t('pay.choose')}
        error={missing(accountId === '')}
        hint={account && t(`pay.${mode}`)}
        options={(usable ?? []).map((item) => ({
          value: item.id,
          label: `${name(item.name, item.nameAr)} (${formatAmount(item.balance)})`,
        }))}
        onChange={setAccountId}
      />
      <SelectField
        label={t('pay.category')}
        value={categoryId}
        placeholder={t('pay.choose')}
        error={missing(categoryId === '')}
        hint={categories.data?.items.length === 0 ? t('pay.noCategory') : undefined}
        options={(categories.data?.items ?? []).map((item) => ({
          value: item.id,
          label: name(item.nameFr, item.nameAr),
        }))}
        onChange={setCategoryId}
      />
      {needsReference && (
        <TextField
          code
          label={t('pay.reference')}
          maxLength={120}
          value={reference}
          error={missing(!reference.trim())}
          onChange={(event) => {
            setReference(event.target.value);
          }}
        />
      )}
    </Dialog>
  );
}
