import { platform, type ResponseOf } from '@zaki/contracts';
import { formatAmount, formatRate, parseDecimalInput } from '@zaki/i18n';
import {
  Amount,
  Button,
  Chip,
  DateText,
  Dialog,
  ErrorNotice,
  Facts,
  Figure,
  LoadingLine,
  Notice,
  PageHead,
  Section,
  TextAreaField,
  TextField,
  cx,
  useFormCheck,
  useLocale,
  useToast,
  omit,
} from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import type { z } from 'zod';
import { can, useAction, useApi } from '../api.js';
import { useT, type T } from '../messages.js';
import { useMe } from '../session.js';
import { RULESET_TONE } from './rulesets.js';

type Detail = ResponseOf<typeof platform.legalRulesets.get>;
type Content = z.output<typeof platform.rulesetContent>;
const REFRESH = [
  platform.legalRulesets.get,
  platform.legalRulesets.list,
  platform.legalRulesets.impact,
];

export function RulesetScreen({ id }: { id: string }) {
  const { data, error, refetch } = useApi(platform.legalRulesets.get, { params: { id } });
  if (error) {
    return (
      <div className="p-7">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (!data) return <LoadingLine active />;
  // A saved draft has a new hash: start again from what the server kept.
  return <RulesetDetail key={data.currentSha256} ruleset={data} />;
}

/** Our name for a code of the ruleset, or the code itself when a new law brings one we lack. */
const named = <Fallback extends ReactNode>(t: T, key: string, fallback: Fallback) =>
  t.has(key) ? t(key) : fallback;

/**
 * Where a remark or a change is, in words: `parameters.g50_due_day`, `irgBrackets.2` (a rank),
 * `stampBrackets.300.0000.dutyPerTranche` (a threshold), `contributionRates.CNAS.EMPLOYER.rate`.
 */
function placeText(t: T, path: string): string {
  const [, group = path, rest = ''] = /^(\w+)\.(.+)$/.exec(path) ?? [];
  const name = named(t, `group.${group}`, group);
  const threshold = /^\d+\.\d{4}/.exec(rest)?.[0];
  if (threshold) return `${name} ${t('ruleset.above', { amount: formatAmount(threshold) })}`;
  if (/^\d+$/.test(rest)) return `${name} ${Number(rest) + 1}`;
  const [item = '', payer = ''] = rest.split(/[.:]/);
  if (group === 'parameters') return named(t, `parameter.${item}`, item);
  const label = named(
    t,
    `tva.${item}`,
    named(t, `scheme.${item}`, named(t, `method.${item}`, item)),
  );
  return [name, label, named(t, `payer.${payer}`, '')].filter(Boolean).join(' · ');
}

const valueText = (t: T, value: string | null): ReactNode =>
  value === null ? (
    t('value.none')
  ) : /^-?\d+(\.\d+)?$/.test(value) ? (
    <Figure>{formatAmount(value)}</Figure>
  ) : (
    named(t, `value.${value}`, <Figure>{value}</Figure>)
  );

/** Typed text of the changed figures, by path such as `stampBrackets.0.dutyPerTranche`. */
type Edits = Record<string, string>;

function withEdits(content: Content, edits: Edits): Content | null {
  const next = structuredClone(content) as unknown as Record<string, Record<string, unknown>[]>;
  for (const [path, typed] of Object.entries(edits)) {
    const [list = '', index = '', field = ''] = path.split('.');
    const row = next[list]?.[Number(index)];
    if (!row) return null;
    const nullable = field === 'valueNumeric' || field === 'upperInclusive';
    const wire = nullable && typed.trim() === '' ? null : parseDecimalInput(typed);
    if (wire === null && !(nullable && typed.trim() === '')) return null;
    row[field] = wire;
  }
  const parsed = platform.rulesetContent.safeParse(next);
  return parsed.success ? parsed.data : null;
}

function RulesetDetail({ ruleset }: { ruleset: Detail }) {
  const t = useT();
  const me = useMe();
  const { locale } = useLocale();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [edits, setEdits] = useState<Edits>({});
  const [dialog, setDialog] = useState<'approve' | 'publish' | 'discard' | null>(null);
  const { content } = ruleset;
  const draft = ruleset.status === 'DRAFT';
  const editable = draft && can(me, platform.legalRulesets.updateDraft);
  const params = { id: ruleset.id };
  const next = withEdits(content, edits);
  const dirty = Object.keys(edits).length > 0;

  const save = useAction(platform.legalRulesets.updateDraft, {
    refresh: REFRESH,
    onDone: () => {
      toast(t('ruleset.saved'));
    },
  });
  const discard = useAction(platform.legalRulesets.discardDraft, {
    refresh: [platform.legalRulesets.list],
    onDone: () => {
      navigate('/rulesets');
    },
  });

  const figure = (path: string, value: string | null, kind: 'amount' | 'rate') => {
    const shown =
      value === null
        ? t('state.unlimited')
        : kind === 'rate'
          ? formatRate(value)
          : // Days and round thresholds read better without the empty decimals.
            formatAmount(value).replace(/,00$/, '');
    if (!editable) return <Figure className="text-figure">{shown}</Figure>;
    const plain = value === null ? '' : value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    const typed = edits[path] ?? plain.replace('.', ',');
    const changed = path in edits;
    const wrong = changed && !withEdits(content, { [path]: typed });
    return (
      <input
        dir="ltr"
        inputMode="decimal"
        aria-label={path}
        aria-invalid={wrong || undefined}
        placeholder={t('state.unlimited')}
        value={typed}
        className={cx(
          'figure-cell h-8 w-[132px] rounded-paper border px-2 font-figure text-figure tabular-nums',
          changed ? 'border-carbon bg-carbon-wash font-semibold' : 'border-rule bg-sheet',
          'aria-invalid:border-transparent aria-invalid:outline-2 aria-invalid:outline-stamp',
        )}
        onChange={(event) => {
          const text = event.target.value;
          setEdits((current) => {
            const rest = omit(current, path);
            return text === plain.replace('.', ',') ? rest : { ...rest, [path]: text };
          });
        }}
      />
    );
  };
  const range = (lower: string, upper: string | null) => (
    <span className="text-ink">
      {upper === null
        ? t('ruleset.above', { amount: formatAmount(lower) })
        : t('ruleset.between', { from: formatAmount(lower), to: formatAmount(upper) })}
    </span>
  );

  return (
    <div className="flex flex-1 flex-wrap">
      <div className="min-w-0 flex-[999_1_600px] px-7 pt-6 pb-10">
        <PageHead
          title={locale === 'ar' ? ruleset.titleAr : ruleset.titleFr}
          below={
            <>
              <Chip tone={RULESET_TONE[ruleset.status]}>{t(`ruleset.${ruleset.status}`)}</Chip>
              <Chip>
                <Figure>
                  {ruleset.code} v{ruleset.version}
                </Figure>
              </Chip>
            </>
          }
          action={
            <Facts
              columns
              items={[
                { label: t('ruleset.from'), value: <DateText value={ruleset.effectiveFrom} /> },
                {
                  label: t('ruleset.to'),
                  value: ruleset.effectiveTo ? (
                    <DateText value={ruleset.effectiveTo} />
                  ) : (
                    t('ruleset.open')
                  ),
                },
              ]}
            />
          }
        />
        <p className="mt-3 mb-7 max-w-[80ch] text-ink2">{ruleset.legalReference}</p>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(380px,100%),1fr))] gap-x-10">
          <Section title={t('ruleset.tva')}>
            {content.tvaRates.map((rate, index) => (
              <Line
                key={rate.code}
                label={named(
                  t,
                  `tva.${rate.code}`,
                  t(rate.isExempt ? 'ruleset.exempt' : 'ruleset.rate'),
                )}
                code={rate.code}
              >
                {rate.isExempt ? (
                  <Figure className="text-figure">{formatRate(rate.rate)}</Figure>
                ) : (
                  figure(`tvaRates.${index}.rate`, rate.rate, 'rate')
                )}
              </Line>
            ))}
          </Section>
          <Section title={t('ruleset.stamp')} hint={t('ruleset.stampHint')}>
            {content.stampBrackets.map((bracket, index) => (
              <Line
                key={bracket.lowerExclusive}
                label={range(bracket.lowerExclusive, bracket.upperInclusive)}
              >
                {figure(`stampBrackets.${index}.dutyPerTranche`, bracket.dutyPerTranche, 'amount')}
              </Line>
            ))}
          </Section>
          <Section title={t('ruleset.irg')} hint={t('ruleset.irgHint')}>
            {content.irgBrackets.map((bracket, index) => (
              <Line
                key={bracket.lowerExclusive}
                label={range(bracket.lowerExclusive, bracket.upperInclusive)}
              >
                {figure(`irgBrackets.${index}.rate`, bracket.rate, 'rate')}
              </Line>
            ))}
          </Section>
          <Section title={t('ruleset.contributions')} className="mb-8!">
            {content.contributionRates.map((rate, index) => (
              <Line
                key={`${rate.scheme}-${rate.payer}`}
                label={t('payer.of', {
                  scheme: named(t, `scheme.${rate.scheme}`, rate.scheme),
                  payer: t(`payer.${rate.payer}`),
                })}
              >
                {figure(`contributionRates.${index}.rate`, rate.rate, 'rate')}
              </Line>
            ))}
          </Section>
        </div>
        <Section title={t('ruleset.parameters')} hint={t('ruleset.parametersHint')}>
          {content.parameters.map((parameter, index) => {
            const key = `parameter.${parameter.key}`;
            return (
              <Line
                key={parameter.key}
                label={named(t, key, parameter.key)}
                code={parameter.key}
                note={
                  <Chip
                    tone={
                      parameter.confidence === 'A'
                        ? 'ok'
                        : parameter.confidence === 'B'
                          ? 'warn'
                          : 'bad'
                    }
                  >
                    {t(`confidence.${parameter.confidence}`)}
                  </Chip>
                }
              >
                {parameter.valueText === null ? (
                  figure(`parameters.${index}.valueNumeric`, parameter.valueNumeric, 'amount')
                ) : (
                  <span className="font-medium">{valueText(t, parameter.valueText)}</span>
                )}
              </Line>
            );
          })}
        </Section>
      </div>

      <aside className="min-w-0 flex-[1_1_390px] bg-desk px-7 pt-6 pb-10">
        <div className="sticky top-6 grid gap-6">
          {dirty && (
            <div>
              <h2 className="text-name">
                {t('ruleset.unsaved', { count: Object.keys(edits).length })}
              </h2>
              <p className="mt-1 mb-3 text-ink2">{t('ruleset.unsavedHint')}</p>
              {save.error && <ErrorNotice error={save.error} className="mb-3" />}
              <Button
                variant="primary"
                className="w-full"
                disabled={!next}
                busy={save.isPending}
                onClick={() => {
                  if (!next) return;
                  save.mutate({
                    params,
                    body: {
                      titleFr: ruleset.titleFr,
                      titleAr: ruleset.titleAr,
                      legalReference: ruleset.legalReference,
                      effectiveFrom: ruleset.effectiveFrom,
                      effectiveTo: ruleset.effectiveTo,
                      content: next,
                      expectedSha256: ruleset.currentSha256,
                    },
                  });
                }}
              >
                {t('ruleset.save')}
              </Button>
              <Button
                variant="quiet"
                className="mt-1 w-full"
                onClick={() => {
                  setEdits({});
                }}
              >
                {t('change.reset')}
              </Button>
            </div>
          )}
          {ruleset.issues.length > 0 && (
            <div className="grid gap-2">
              {ruleset.issues.map((issue) => {
                const key = `issue.${issue.code}`;
                return (
                  <Notice
                    key={`${issue.path}-${issue.code}`}
                    tone={issue.severity === 'ERROR' ? 'bad' : 'warn'}
                  >
                    <b className="block font-semibold">{placeText(t, issue.path)}</b>
                    {named(t, key, issue.code)}
                  </Notice>
                );
              })}
            </div>
          )}
          <Impact id={ruleset.id} draft={draft} />
          {draft && !dirty && (
            <Steps
              ruleset={ruleset}
              onApprove={() => {
                setDialog('approve');
              }}
              onPublish={() => {
                setDialog('publish');
              }}
              onDiscard={() => {
                setDialog('discard');
              }}
            />
          )}
        </div>
      </aside>

      {dialog === 'approve' && (
        <ApproveDialog
          ruleset={ruleset}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'publish' && (
        <PublishDialog
          ruleset={ruleset}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'discard' && (
        <Dialog
          title={t('ruleset.discard')}
          onClose={() => {
            setDialog(null);
          }}
          onSubmit={() => {
            discard.mutate({ params });
          }}
          footer={
            <>
              <Button
                onClick={() => {
                  setDialog(null);
                }}
              >
                {t('action.cancel')}
              </Button>
              <Button type="submit" variant="danger" busy={discard.isPending}>
                {t('ruleset.discard')}
              </Button>
            </>
          }
        >
          {discard.error && <ErrorNotice error={discard.error} />}
          <p className="text-ink2">{t('ruleset.discardText')}</p>
        </Dialog>
      )}
    </div>
  );
}

function Line({
  label,
  code,
  note,
  children,
}: {
  label: ReactNode;
  code?: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 border-b border-rule2 py-1.5">
      <span className="min-w-0">
        {label} {code && <Figure className="text-[13px] text-ink3">{code}</Figure>}
      </span>
      <span className="flex shrink-0 items-center gap-3">
        {note}
        {children}
      </span>
    </div>
  );
}

function Impact({ id, draft }: { id: string; draft: boolean }) {
  const t = useT();
  const { data, error, isFetching } = useApi(platform.legalRulesets.impact, { params: { id } });
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <LoadingLine active={isFetching} />;
  return (
    <div>
      <h2 className="text-name">{t(draft ? 'impact.title' : 'impact.titlePublished')}</h2>
      <p className="mt-1 mb-3 text-ink2">
        {data.comparedWith
          ? t('impact.compared', { code: data.comparedWith.code, count: data.changes.length })
          : t('impact.first')}
      </p>
      {data.conflictsWith && (
        <Notice tone="bad" className="mb-2">
          {t('impact.conflict', { code: data.conflictsWith.code })}
        </Notice>
      )}
      <div className="bg-sheet px-4 py-3">
        {data.changes.map((change) => {
          return (
            <div key={change.path} className="border-b border-rule2 py-2 last:border-0">
              <p className="font-medium">{placeText(t, change.path)}</p>
              <p className="text-ink2">
                {valueText(t, change.before)} {t('impact.becomes')}{' '}
                <span className="font-semibold text-ink">{valueText(t, change.after)}</span>
              </p>
            </div>
          );
        })}
        <table className="mt-1 w-full border-separate border-spacing-0">
          <caption className="pt-2 pb-1 text-start font-medium">{t('impact.stamp')}</caption>
          <thead className="text-label text-ink2">
            <tr>
              <th scope="col" className="figure-cell border-b border-ink py-1 font-medium">
                {t('impact.received')}
              </th>
              <th scope="col" className="figure-cell border-b border-ink py-1 font-medium">
                {t('impact.before')}
              </th>
              <th scope="col" className="figure-cell border-b border-ink py-1 font-medium">
                {t('impact.after')}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.stampSamples.map((sample) => (
              <tr key={sample.received}>
                <td className="figure-cell border-b border-rule2 py-1.5">
                  <Amount value={sample.received} />
                </td>
                <td className="figure-cell border-b border-rule2 py-1.5 text-ink2">
                  {sample.before && <Amount value={sample.before} />}
                </td>
                <td
                  className={cx(
                    'figure-cell border-b border-rule2 py-1.5',
                    sample.before !== sample.after && 'font-semibold text-carbon',
                  )}
                >
                  <Amount value={sample.after} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.replaces.map((item) => (
        <p key={item.id} className="mt-2 text-ink2">
          {t(`impact.${item.effect}`, { code: `${item.code} v${item.version}` })}
        </p>
      ))}
    </div>
  );
}

/** Two people, two codes. The page says whose turn it is. */
function Steps({
  ruleset,
  onApprove,
  onPublish,
  onDiscard,
}: {
  ruleset: Detail;
  onApprove: () => void;
  onPublish: () => void;
  onDiscard: () => void;
}) {
  const t = useT();
  const me = useMe();
  const blocked = ruleset.issues.some((issue) => issue.severity === 'ERROR');
  const { approval } = ruleset;
  return (
    <div>
      <h2 className="text-name">{t('steps.title')}</h2>
      <p className="mt-1 mb-3 text-ink2">{t(`steps.${ruleset.approvalNeededFrom}`)}</p>
      <div className="grid gap-3 bg-sheet p-4">
        {approval ? (
          <div>
            <Chip tone="ok">{t('steps.approved')}</Chip>
            <p className="mt-1.5">{t('steps.approvedBy', { name: approval.by })}</p>
            <p className="text-[13px] text-ink2">{approval.sourceChecked}</p>
          </div>
        ) : (
          can(me, platform.legalRulesets.approve) && (
            <Button variant="primary" disabled={blocked} onClick={onApprove}>
              {t('steps.approve')}
            </Button>
          )
        )}
        {approval && can(me, platform.legalRulesets.publish) && (
          <Button variant="primary" disabled={blocked} onClick={onPublish}>
            {t('steps.publish')}
          </Button>
        )}
        {can(me, platform.legalRulesets.discardDraft) && (
          <Button variant="quiet" onClick={onDiscard}>
            {t('ruleset.discard')}
          </Button>
        )}
      </div>
    </div>
  );
}

function CodeField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | undefined;
  onChange: (code: string) => void;
}) {
  const t = useT();
  return (
    <TextField
      code
      className="max-w-[180px]"
      label={t('login.code')}
      hint={t('steps.codeHint')}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      value={value}
      error={error}
      onChange={(event) => {
        onChange(event.target.value.replace(/\D/g, ''));
      }}
    />
  );
}

function ApproveDialog({ ruleset, onClose }: { ruleset: Detail; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [totp, setTotp] = useState('');
  const [sourceChecked, setSource] = useState('');
  const form = useFormCheck(platform.legalRulesets.approve.body, {
    totp,
    sourceChecked,
    sha256: ruleset.currentSha256,
  });
  const approve = useAction(platform.legalRulesets.approve, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t('steps.approvedToast'));
    },
  });
  return (
    <Dialog
      title={t('steps.approve')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) approve.mutate({ params: { id: ruleset.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={approve.isPending}>
            {t('steps.approve')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('steps.approveText')}</p>
      {approve.error && <ErrorNotice error={approve.error} />}
      <TextAreaField
        label={t('steps.source')}
        hint={t('steps.sourceHint')}
        value={sourceChecked}
        error={form.errors.sourceChecked}
        onChange={(event) => {
          setSource(event.target.value);
        }}
      />
      <CodeField value={totp} error={form.errors.totp} onChange={setTotp} />
    </Dialog>
  );
}

function PublishDialog({ ruleset, onClose }: { ruleset: Detail; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [totp, setTotp] = useState('');
  const form = useFormCheck(platform.legalRulesets.publish.body, {
    totp,
    sha256: ruleset.currentSha256,
  });
  const publish = useAction(platform.legalRulesets.publish, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t('steps.publishedToast'));
    },
  });
  return (
    <Dialog
      title={t('steps.publishTitle', { code: ruleset.code })}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) publish.mutate({ params: { id: ruleset.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={publish.isPending}>
            {t('steps.publish')}
          </Button>
        </>
      }
    >
      <Notice tone="warn">{t('steps.publishText')}</Notice>
      {publish.error && <ErrorNotice error={publish.error} />}
      <CodeField value={totp} error={form.errors.totp} onChange={setTotp} />
    </Dialog>
  );
}
