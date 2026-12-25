import { platform } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import {
  Button,
  Chip,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Notice,
  PageHead,
  SelectField,
  TextField,
  useFormCheck,
  useLocale,
  type Column,
  type Tone,
  DateField,
} from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import type { z } from 'zod';
import { can, useAction, useApi } from '../api.js';
import { useT } from '../messages.js';
import { useMe } from '../session.js';

export type Ruleset = z.output<typeof platform.legalRuleset>;

export const RULESET_TONE: Record<Ruleset['status'], Tone> = {
  DRAFT: 'warn',
  PUBLISHED: 'ok',
  SUPERSEDED: 'mute',
};

export function RulesetsScreen() {
  const t = useT();
  const me = useMe();
  const { locale } = useLocale();
  const [creating, setCreating] = useState(false);
  const { data, error, isFetching, refetch } = useApi(platform.legalRulesets.list, {});
  const today = algiersDate(new Date());
  const covers = (date: string) =>
    data?.items.some(
      (item) =>
        item.status === 'PUBLISHED' &&
        item.effectiveFrom <= date &&
        (item.effectiveTo === null || item.effectiveTo >= date),
    );
  // Validation stops on the first day without a published ruleset, for every customer at once.
  const nextYear = `${Number(today.slice(0, 4)) + 1}-01-01`;
  const uncovered = data && today.slice(5) >= '12-01' && !covers(nextYear);

  const columns: Column<Ruleset>[] = [
    {
      key: 'code',
      header: t('ruleset.code'),
      share: 1.2,
      cell: (row) => <span className="figure">{row.code}</span>,
    },
    {
      key: 'title',
      header: t('ruleset.name'),
      share: 3.4,
      cell: (row) => (
        <span className="font-normal">{locale === 'ar' ? row.titleAr : row.titleFr}</span>
      ),
    },
    {
      key: 'version',
      header: t('ruleset.version'),
      figure: true,
      share: 0.7,
      cell: (row) => <span className="figure">{row.version}</span>,
    },
    {
      key: 'from',
      header: t('ruleset.from'),
      figure: true,
      share: 1.1,
      cell: (row) => <DateText value={row.effectiveFrom} />,
    },
    {
      key: 'to',
      header: t('ruleset.to'),
      figure: true,
      share: 1.1,
      cell: (row) => (row.effectiveTo ? <DateText value={row.effectiveTo} /> : t('ruleset.open')),
    },
    {
      key: 'status',
      header: t('tenants.status'),
      share: 1.1,
      cell: (row) => <Chip tone={RULESET_TONE[row.status]}>{t(`ruleset.${row.status}`)}</Chip>,
    },
  ];
  return (
    <div className="px-7 pt-6 pb-10">
      <PageHead
        title={t('nav.rulesets')}
        action={
          can(me, platform.legalRulesets.createDraft) &&
          data && (
            <Button
              variant="primary"
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('ruleset.create')}
            </Button>
          )
        }
      />
      <p className="mt-2 mb-5 max-w-[72ch] text-ink2">{t('ruleset.hint')}</p>
      {uncovered && (
        <Notice
          tone="warn"
          className="mb-5"
          title={t('ruleset.uncovered', { year: nextYear.slice(0, 4) })}
        >
          {t('ruleset.uncoveredHint')}
        </Notice>
      )}
      {error ? (
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      ) : (
        <DataTable
          label={t('nav.rulesets')}
          columns={columns}
          rows={data?.items}
          rowKey={(row) => row.id}
          rowHref={(row) => `/rulesets/${row.id}`}
          loading={isFetching}
          minWidth={820}
          empty={<EmptyState title={t('ruleset.empty')} />}
        />
      )}
      {creating && data && (
        <CreateDraft
          rulesets={data.items}
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

function CreateDraft({ rulesets, onClose }: { rulesets: readonly Ruleset[]; onClose: () => void }) {
  const t = useT();
  const [, navigate] = useLocation();
  const latest = [...rulesets].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const year = latest ? Number(latest.effectiveFrom.slice(0, 4)) + 1 : 2027;
  const [cloneFromId, setClone] = useState(latest?.id ?? '');
  const [code, setCode] = useState(`DZ-${year}`);
  const [titleFr, setTitleFr] = useState(`Loi de finances ${year}`);
  const [titleAr, setTitleAr] = useState(`قانون المالية ${year}`);
  const [legalReference, setReference] = useState('');
  const [effectiveFrom, setFrom] = useState(`${year}-01-01`);
  const form = useFormCheck(platform.legalRulesets.createDraft.body, {
    cloneFromId,
    code,
    titleFr,
    titleAr,
    legalReference,
    effectiveFrom,
    effectiveTo: null,
  });
  const create = useAction(platform.legalRulesets.createDraft, {
    refresh: [platform.legalRulesets.list],
    onDone: (answer) => {
      navigate(`/rulesets/${answer.id}`);
    },
  });
  return (
    <Dialog
      title={t('ruleset.create')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) create.mutate({ body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('ruleset.create')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('ruleset.createHint')}</p>
      {create.error && <ErrorNotice error={create.error} />}
      <SelectField
        label={t('ruleset.cloneFrom')}
        value={cloneFromId}
        options={rulesets.map((item) => ({
          value: item.id,
          label: `${item.code}, v${item.version}`,
        }))}
        onChange={setClone}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          code
          label={t('ruleset.code')}
          value={code}
          error={form.errors.code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
        <DateField
          label={t('ruleset.from')}
          value={effectiveFrom}
          error={form.errors.effectiveFrom}
          onChange={setFrom}
        />
      </div>
      <TextField
        label={t('ruleset.titleFr')}
        value={titleFr}
        error={form.errors.titleFr}
        onChange={(event) => {
          setTitleFr(event.target.value);
        }}
      />
      <TextField
        dir="rtl"
        lang="ar"
        label={t('ruleset.titleAr')}
        value={titleAr}
        error={form.errors.titleAr}
        onChange={(event) => {
          setTitleAr(event.target.value);
        }}
      />
      <TextField
        label={t('ruleset.reference')}
        hint={t('ruleset.referenceHint')}
        value={legalReference}
        error={form.errors.legalReference}
        onChange={(event) => {
          setReference(event.target.value);
        }}
      />
    </Dialog>
  );
}
