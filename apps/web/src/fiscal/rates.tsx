import {
  Amount,
  Box,
  Button,
  cx,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Facts,
  Figure,
  Line,
  LoadingLine,
  Quantity,
  Rate,
  Section,
  TextField,
  Workspace,
} from '@zaki/ui';
import { api, ApiError, type ResponseOf } from '@zaki/contracts';
import { algiersDate, formatAmount, formatCount } from '@zaki/i18n';
import { useState, type ReactNode } from 'react';
import { useAction, useApi } from '../api.js';
import { typing } from '../decimal.js';
import { useSession } from '../session.js';
import { useT } from './messages.js';

type Rules = ResponseOf<typeof api.legalRates.forDate>;
type Parameter = Rules['content']['parameters'][number];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The rules a merchant meets. Those of the payroll are shown with the payroll. */
const SHOWN = [
  'stamp_exempt_up_to',
  'stamp_minimum',
  'stamp_maximum',
  'supplier_cash_limit_ttc',
  'g50_due_day',
  'client_statement_monthly',
  'publisher_commitment_required',
] as const;
type Shown = (typeof SHOWN)[number];

/** What the law says on a day, as published for this software. Nobody edits it here. */
export function Rates() {
  const t = useT();
  const { can } = useSession();
  const today = algiersDate(new Date());
  const [date, setDate] = useState(today);
  const rules = useApi(
    api.legalRates.forDate,
    { query: { date } },
    { enabled: DAY.test(date), keepPrevious: true },
  );
  const unpublished =
    rules.error instanceof ApiError && rules.error.problem.code === 'fiscal.ruleset_missing';
  const { data } = rules;
  return (
    <Workspace
      aside={can(api.tvaProrata.get) ? <Prorata year={Number(today.slice(0, 4))} /> : undefined}
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-5 pb-4">
        <div>
          <h1 className="text-title">{t('page.fiscal.rates')}</h1>
          <p className="mt-1 max-w-[62ch] text-ink2">{t('rates.hint')}</p>
        </div>
        <DateField className="w-[150px]" label={t('rates.on')} value={date} onChange={setDate} />
      </div>
      <LoadingLine active={rules.isFetching} />
      <div className="px-6 pb-8">
        {unpublished ? (
          <EmptyState title={t('rates.none')}>{t('rates.noneHint')}</EmptyState>
        ) : rules.error ? (
          <ErrorNotice error={rules.error} onRetry={() => void rules.refetch()} />
        ) : (
          data && <Content rules={data} />
        )}
      </div>
    </Workspace>
  );
}

const Table = ({ head, children }: { head: readonly string[]; children: ReactNode }) => (
  <table className="w-full border-separate border-spacing-0">
    <thead>
      <tr className="text-label text-ink2">
        {head.map((label, index) => (
          <th
            key={label}
            scope="col"
            className={cx(
              'h-[30px] border-b border-ink font-medium',
              index === head.length - 1 ? 'figure-cell' : 'text-start',
            )}
          >
            {label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody className="[&_td]:h-9 [&_td]:border-b [&_td]:border-rule2">{children}</tbody>
  </table>
);

function Content({ rules }: { rules: Rules }) {
  const t = useT();
  const { content } = rules;
  const byKey = new Map(content.parameters.map((item) => [item.key, item]));
  const tranche = byKey.get('stamp_tranche_size')?.valueNumeric;
  const brackets = content.stampBrackets;
  const valueOf = (key: Shown, item: Parameter): ReactNode => {
    if (key === 'g50_due_day') return item.valueNumeric && <Quantity value={item.valueNumeric} />;
    if (key === 'client_statement_monthly' || key === 'publisher_commitment_required')
      return t(isYes(item) ? 'state.yes' : 'state.no');
    return item.valueNumeric === null ? (
      t('rates.noLimit')
    ) : (
      <Amount value={item.valueNumeric} unit />
    );
  };
  return (
    <>
      <Facts
        columns
        items={[
          {
            label: t('rates.ruleset'),
            value: (
              <Figure>
                {rules.code} v{formatCount(rules.version)}
              </Figure>
            ),
          },
          {
            label: t('rates.period'),
            value: rules.effectiveTo ? (
              <>
                <DateText value={rules.effectiveFrom} /> – <DateText value={rules.effectiveTo} />
              </>
            ) : (
              <DateText value={rules.effectiveFrom} />
            ),
          },
          { label: t('rates.source'), value: <bdi>{rules.legalReference}</bdi> },
        ]}
      />
      <div className="mt-6 grid gap-x-10 min-[900px]:grid-cols-2">
        <Section title={t('rates.tva')} ruled={false}>
          <Table head={[t('rates.code'), t('rates.rate')]}>
            {content.tvaRates.map((rate) => (
              <tr key={rate.code}>
                <td>
                  <Figure className="font-semibold">{rate.code}</Figure>
                  {rate.isExempt && (
                    <span className="ms-2 text-label text-ink2">{t('rates.exempt')}</span>
                  )}
                </td>
                <td className="figure-cell text-figure">
                  <Rate value={rate.rate} />
                </td>
              </tr>
            ))}
          </Table>
        </Section>
        <Section title={t('rates.stamp')} ruled={false}>
          <Table
            head={[
              t('rates.cashAmount'),
              tranche ? t('rates.perTranche', { amount: typing(tranche) }) : t('rates.duty'),
            ]}
          >
            {brackets.map((bracket) => (
              <tr key={bracket.lowerExclusive}>
                <td>
                  {bracket.upperInclusive
                    ? t('rates.between', {
                        from: formatAmount(bracket.lowerExclusive),
                        to: formatAmount(bracket.upperInclusive),
                      })
                    : t('rates.above', { from: formatAmount(bracket.lowerExclusive) })}
                </td>
                <td className="figure-cell text-figure">
                  <Amount value={bracket.dutyPerTranche} />
                </td>
              </tr>
            ))}
          </Table>
        </Section>
      </div>
      <Section title={t('rates.rules')}>
        <dl>
          {SHOWN.flatMap((key) => {
            const item = byKey.get(key);
            return item
              ? [
                  <div
                    key={key}
                    className="grid grid-cols-[1fr_auto] items-baseline gap-x-6 border-b border-rule2 py-2"
                  >
                    <dt>
                      {t(`rule.${key}`)}
                      <span className="block text-label text-ink2">
                        {item.legalReference && (
                          <>
                            <bdi>{item.legalReference}</bdi>
                            {'. '}
                          </>
                        )}
                        {item.confidence !== 'A' && t(`confidence.${item.confidence}`)}
                      </span>
                    </dt>
                    <dd className="font-medium">{valueOf(key, item)}</dd>
                  </div>,
                ]
              : [];
          })}
        </dl>
      </Section>
    </>
  );
}

const isYes = ({ valueNumeric, valueText }: Parameter) =>
  valueText === null
    ? valueNumeric !== null && !/^0(\.0+)?$/.test(valueNumeric)
    : /^(true|1)$/i.test(valueText);

/** The share of TVA a company may take back when part of what it sells is exempt. */
function Prorata({ year }: { year: number }) {
  const t = useT();
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const prorata = useApi(api.tvaProrata.get, { params: { year } });
  const { data } = prorata;
  return (
    <Box title={t('prorata.title', { year: String(year) })}>
      {prorata.error && <ErrorNotice error={prorata.error} />}
      {data && (
        <>
          <Line label={t('prorata.rate')} strong>
            {data.rate === null ? t('prorata.all') : <Rate value={data.rate} />}
          </Line>
          {data.proposedRate !== null && (
            <Line
              label={t('prorata.proposed')}
              note={t('prorata.proposedHint', { year: String(year - 1) })}
            >
              <Rate value={data.proposedRate} />
            </Line>
          )}
          <p className="mt-2 text-label text-ink2">{t('prorata.hint')}</p>
          {can(api.tvaProrata.set) && (
            <Button
              className="mt-3"
              onClick={() => {
                setOpen(true);
              }}
            >
              {t('prorata.set')}
            </Button>
          )}
          {open && (
            <ProrataDialog
              year={year}
              start={data.rate ?? data.proposedRate ?? '100'}
              onClose={() => {
                setOpen(false);
              }}
            />
          )}
        </>
      )}
    </Box>
  );
}

function ProrataDialog({
  year,
  start,
  onClose,
}: {
  year: number;
  start: string;
  onClose: () => void;
}) {
  const t = useT();
  const [typed, setTyped] = useState(typing(start));
  const [tried, setTried] = useState(false);
  const rate = typed.replace(/[\s%]/g, '');
  const valid = /^(\d{1,2}|100)$/.test(rate);
  const save = useAction(api.tvaProrata.set, {
    refresh: [api.tvaProrata.get, api.g50.get],
    onDone: onClose,
  });
  return (
    <Dialog
      title={t('prorata.title', { year: String(year) })}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (valid) save.mutate({ params: { year }, body: { rate } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {save.error && <ErrorNotice error={save.error} />}
      <TextField
        code
        autoFocus
        inputMode="numeric"
        label={t('prorata.percent')}
        hint={t('prorata.setHint')}
        value={typed}
        error={tried && !valid ? t('prorata.invalid') : undefined}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
    </Dialog>
  );
}
