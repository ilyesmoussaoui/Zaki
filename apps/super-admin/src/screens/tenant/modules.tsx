import {
  FLAG_KEYS,
  FLAGS,
  MODULE_KEYS,
  MODULES,
  platform,
  PRESET_CODES,
  QUOTA_KEYS,
  type FlagKey,
  type ModuleKey,
  type QuotaKey,
} from '@zaki/contracts';
import { algiersDate, formatDate } from '@zaki/i18n';
import {
  Button,
  Chip,
  cx,
  Dialog,
  EmptyState,
  ErrorNotice,
  LoadingLine,
  Meter,
  Section,
  Switch,
  useToast,
  DateField,
  omit,
} from '@zaki/ui';
import { useEffect, useState } from 'react';
import { can, useAction, useApi } from '../../api.js';
import { ClientPreview } from '../../client-preview.js';
import { useT } from '../../messages.js';
import { useMe } from '../../session.js';
import {
  EMPTY_DRAFT,
  flip,
  isEmpty,
  isQuotaText,
  rowOf,
  toChange,
  withSetting,
  type Draft,
  type Row,
} from './change.js';
import { ChangeSummary } from './change-summary.js';
import { OpenTenant } from './open.js';

type Tenant = platform.Tenant;

/** End of the chosen day in Algiers, which has no daylight saving time. */
const endOfDay = (date: string) => new Date(`${date}T23:59:59+01:00`).toISOString();

export function ModulesTab({ tenant }: { tenant: Tenant }) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const params = { id: tenant.id };
  const { data: view, error } = useApi(platform.entitlements.get, { params });
  const presets = useApi(platform.entitlements.listPresets, {});
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [trialFor, setTrialFor] = useState<ModuleKey | null>(null);

  const change = toChange(draft);
  const signature = change && !isEmpty(draft) ? JSON.stringify(change) : null;
  const preview = usePreview(tenant.id, signature);

  const apply = useAction(platform.entitlements.apply, {
    refresh: [platform.entitlements.get, platform.tenants.get, platform.tenants.list],
    onDone: () => {
      setDraft(EMPTY_DRAFT);
      setReason('');
      setAttempted(false);
      toast(t('modules.applied'));
    },
  });

  if (error ?? presets.error) {
    return (
      <div className="p-7">
        <ErrorNotice error={error ?? presets.error} />
      </div>
    );
  }
  if (!view || !presets.data) return <LoadingLine active />;
  if (!view.snapshot) {
    if (tenant.actions.includes('OPEN') && can(me, platform.tenants.open)) {
      return <OpenTenant tenant={tenant} />;
    }
    return (
      <div className="p-7">
        <EmptyState title={t('modules.prospect')}>{t('modules.prospectHint')}</EmptyState>
      </div>
    );
  }

  const editable = can(me, platform.entitlements.apply) && tenant.status !== 'ARCHIVED';
  const source = { view, presets: presets.data.items, draft };
  const after = preview.data?.after ?? view.snapshot;
  const presetCode = draft.preset ?? view.presetCode;
  const moduleRow = (key: ModuleKey) => rowOf('modules', key, source);
  const setModule = (key: ModuleKey, next: Row['setting']) => {
    setDraft((current) => ({
      ...current,
      modules: withSetting(current.modules, key, next, view.modules[key].override),
    }));
  };

  /** A module that is wanted but held back by another one that is off. */
  const missing = (key: ModuleKey) =>
    (preview.data?.missingDependencies ?? [])
      .filter((item) => item.module === key)
      .map((item) => item.requires);

  const quotas = QUOTA_KEYS.filter((key) => {
    if (key === 'max_cash_vans') return moduleRow('cash_van_dsd').on;
    if (key === 'max_warehouses') return moduleRow('multi_warehouse').on;
    return true;
  });

  return (
    <div className="flex flex-1 flex-wrap">
      <div className="min-w-0 flex-[999_1_600px] px-7 pt-6 pb-10">
        <Section title={t('modules.preset')} hint={t('modules.presetHint')} ruled={false}>
          <div
            role="group"
            aria-label={t('modules.preset')}
            className="grid grid-cols-[repeat(auto-fit,minmax(min(190px,100%),1fr))] ps-px pt-px"
          >
            {PRESET_CODES.map((code) => {
              const on = presetCode === code;
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={on}
                  disabled={!editable}
                  className={cx(
                    '-ms-px -mt-px min-h-[84px] border px-3.5 py-3 text-start',
                    on
                      ? 'z-1 border-carbon bg-carbon text-sheet'
                      : 'border-ink3 bg-sheet enabled:hover:bg-well',
                  )}
                  onClick={() => {
                    const rest = omit(draft, 'preset');
                    setDraft(code === view.presetCode ? rest : { ...rest, preset: code });
                  }}
                >
                  <b className="block text-figure font-semibold">{t(`preset.${code}`)}</b>
                  <span className={cx('text-[13px]', on ? 'text-carbon-wash' : 'text-ink2')}>
                    {t(`preset.${code}.note`)}
                  </span>
                </button>
              );
            })}
          </div>
        </Section>

        <Section title={t('modules.title')} hint={t('modules.hint')}>
          {MODULE_KEYS.map((key) => {
            const row = moduleRow(key);
            const fixed = 'core' in MODULES[key] || MODULES[key].availability === 'PLANNED';
            const requires = missing(key);
            return (
              <div
                key={key}
                className="grid min-h-[54px] grid-cols-[minmax(0,1fr)_auto_52px] items-center gap-x-3.5 border-b border-rule2 py-1"
              >
                <div className="min-w-0">
                  <span
                    className={cx(
                      'text-[15px]',
                      row.on ? 'font-semibold' : 'font-medium text-ink2',
                    )}
                  >
                    {t(`module.${key}`)}
                  </span>{' '}
                  <span className="figure text-[13px] text-ink3">{key}</span>
                  <p className="text-[13px] text-ink2">{t(`module.${key}.note`)}</p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  {editable && row.setting.state === 'ON' && (
                    <button
                      type="button"
                      className="text-label text-carbon underline underline-offset-3"
                      onClick={() => {
                        setTrialFor(key);
                      }}
                    >
                      {t(row.setting.expiresAt ? 'modules.changeEnd' : 'modules.setEnd')}
                    </button>
                  )}
                  <ModuleTag row={row} moduleKey={key} requires={requires} />
                </div>
                <Switch
                  label={t(`module.${key}`)}
                  checked={row.on}
                  locked={fixed || !editable}
                  onChange={() => {
                    setModule(key, flip(row));
                  }}
                />
              </div>
            );
          })}
        </Section>

        <Section title={t('flags.title')} hint={t('flags.hint')}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-x-8">
            {FLAG_KEYS.filter((key) => moduleRow(FLAGS[key].module).on).map((key: FlagKey) => {
              const row = rowOf('flags', key, source);
              return (
                <div
                  key={key}
                  className="grid min-h-[54px] grid-cols-[minmax(0,1fr)_52px] items-center gap-3 border-b border-rule2"
                >
                  <span className="text-[15px] font-medium">{t(`flag.${key}`)}</span>
                  <Switch
                    label={t(`flag.${key}`)}
                    checked={row.on}
                    locked={!editable}
                    onChange={() => {
                      setDraft((current) => ({
                        ...current,
                        flags: withSetting(current.flags, key, flip(row), view.flags[key].override),
                      }));
                    }}
                  />
                </div>
              );
            })}
          </div>
        </Section>

        <Section title={t('quotas.title')} hint={t('quotas.hint')}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-x-8">
            {quotas.map((key) => {
              const presetLimit =
                presets.data.items.find((item) => item.code === presetCode)?.resolved.quotas[key]
                  .limit ?? null;
              const typed = draft.quotas[key];
              const saved = view.quotas[key];
              const limit =
                typed === undefined
                  ? saved.override
                    ? saved.override.limit
                    : presetLimit
                  : typed === null
                    ? presetLimit
                    : typed === '' || !isQuotaText(typed)
                      ? null
                      : Number(typed);
              return (
                <QuotaField
                  key={key}
                  quotaKey={key}
                  used={saved.used}
                  limit={limit}
                  text={typed ?? (limit === null ? '' : String(limit))}
                  custom={typed === undefined ? saved.override !== null : typed !== null}
                  editable={editable}
                  onType={(text) => {
                    setDraft((current) => ({
                      ...current,
                      quotas: { ...current.quotas, [key]: text },
                    }));
                  }}
                  onReset={() => {
                    setDraft((current) => {
                      const rest = omit(current.quotas, key);
                      return {
                        ...current,
                        quotas: saved.override ? { ...rest, [key]: null } : rest,
                      };
                    });
                  }}
                />
              );
            })}
          </div>
        </Section>
      </div>

      <aside className="min-w-0 flex-[1_1_390px] bg-desk px-7 pt-6 pb-10">
        <div className="sticky top-6">
          <h2 className="text-name">{t('preview.title')}</h2>
          <p className="mt-1 mb-3 text-ink2">{t('preview.hint')}</p>
          <ClientPreview snapshot={after} />
          <LoadingLine active={preview.isFetching} />
          <ChangeSummary
            dirty={!isEmpty(draft)}
            invalid={change === null}
            newPreset={draft.preset}
            preview={signature ? preview.data : undefined}
            previewError={preview.error}
            editable={editable}
            reason={reason}
            reasonMissing={attempted && reason.trim().length < 5}
            onReason={setReason}
            applying={apply.isPending}
            applyError={apply.error}
            onAlsoEnable={(key) => {
              const row = moduleRow(key);
              if (!row.on) setModule(key, flip(row));
            }}
            onApply={() => {
              setAttempted(true);
              if (!change || !preview.data || reason.trim().length < 5) return;
              apply.mutate(
                {
                  params,
                  body: {
                    ...change,
                    previewToken: preview.data.previewToken,
                    reason: reason.trim(),
                  },
                },
                { onError: () => void preview.refetch() },
              );
            }}
            onReset={() => {
              setDraft(EMPTY_DRAFT);
              setAttempted(false);
              apply.reset();
            }}
          />
        </div>
      </aside>

      {trialFor && (
        <TrialDialog
          name={t(`module.${trialFor}`)}
          current={moduleRow(trialFor).setting.expiresAt}
          onClose={() => {
            setTrialFor(null);
          }}
          onSave={(date) => {
            setModule(trialFor, { state: 'ON', expiresAt: date && endOfDay(date) });
            setTrialFor(null);
          }}
        />
      )}
    </div>
  );
}

/** Asks the server for the effect of the draft, once typing or clicking pauses. */
function usePreview(id: string, signature: string | null) {
  const [settled, setSettled] = useState(signature);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(signature);
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [signature]);
  const body = settled ? (JSON.parse(settled) as object) : {};
  const query = useApi(
    platform.entitlements.preview,
    { params: { id }, body },
    { enabled: settled !== null && settled === signature, keepPrevious: true },
  );
  // A preview of an earlier draft must not be applied as if it were this one.
  const current = settled === signature && !query.isPlaceholderData;
  return {
    ...query,
    data: signature === null ? undefined : query.data,
    isFetching: query.isFetching || !current,
  };
}

function ModuleTag({
  row,
  moduleKey: key,
  requires,
}: {
  row: Row;
  moduleKey: ModuleKey;
  requires: readonly ModuleKey[];
}) {
  const t = useT();
  if ('core' in MODULES[key]) return <Chip>{t('modules.core')}</Chip>;
  if (MODULES[key].availability === 'PLANNED') return <Chip>{t('modules.planned')}</Chip>;
  if (requires[0]) {
    return <Chip tone="warn">{t('modules.requires', { module: t(`module.${requires[0]}`) })}</Chip>;
  }
  if (row.setting.state === 'ON' && row.setting.expiresAt) {
    return (
      <Chip tone="sel">
        {t('modules.trialUntil', { date: formatDate(algiersDate(row.setting.expiresAt)) })}
      </Chip>
    );
  }
  if (row.on === row.base) return <Chip>{t('modules.fromPreset')}</Chip>;
  return <Chip tone="sel">{t(row.on ? 'modules.added' : 'modules.removed')}</Chip>;
}

function QuotaField({
  quotaKey: key,
  used,
  limit,
  text,
  custom,
  editable,
  onType,
  onReset,
}: {
  quotaKey: QuotaKey;
  used: number;
  limit: number | null;
  text: string;
  custom: boolean;
  editable: boolean;
  onType: (text: string) => void;
  onReset: () => void;
}) {
  const t = useT();
  const id = `quota-${key}`;
  const over = limit !== null && used > limit;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_104px] items-center gap-x-3 border-b border-rule2 py-2">
      <div className="min-w-0">
        <label htmlFor={id}>{t(`quota.${key}`)}</label>
        <p className={cx('text-[13px]', over ? 'font-medium text-stamp' : 'text-ink2')}>
          {t('quotas.used', { count: used })}
          {over && `, ${t('quotas.over')}`}
          {custom && editable && (
            <button
              type="button"
              className="ms-2 text-carbon underline underline-offset-3"
              onClick={onReset}
            >
              {t('quotas.reset')}
            </button>
          )}
        </p>
        <div className="mt-1.5">
          <Meter used={used} limit={limit} label={t(`quota.${key}`)} />
        </div>
      </div>
      <input
        id={id}
        dir="ltr"
        inputMode="numeric"
        disabled={!editable}
        value={text}
        placeholder="∞"
        aria-invalid={!isQuotaText(text) || undefined}
        className={cx(
          'h-(--control) w-full rounded-paper border border-ink3 px-2.5 font-figure text-[17px] font-semibold tabular-nums disabled:bg-well',
          'figure-cell aria-invalid:border-transparent aria-invalid:outline-2 aria-invalid:outline-stamp',
        )}
        onChange={(event) => {
          onType(event.target.value.trim());
        }}
      />
    </div>
  );
}

function TrialDialog({
  name,
  current,
  onClose,
  onSave,
}: {
  name: string;
  current: string | null;
  onClose: () => void;
  onSave: (date: string | null) => void;
}) {
  const t = useT();
  const today = algiersDate(new Date());
  const [date, setDate] = useState(current ? algiersDate(current) : '');
  // Text that is not a date yet is as wrong as a day gone by.
  const past = date !== '' && !(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today);
  return (
    <Dialog
      title={t('trial.title', { module: name })}
      onClose={onClose}
      onSubmit={() => {
        if (!past) onSave(date || null);
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button variant="primary" type="submit">
            {t('action.confirm')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('trial.text')}</p>
      <DateField
        label={t('trial.date')}
        hint={t('trial.dateHint')}
        value={date}
        error={past ? t('trial.past') : undefined}
        onChange={setDate}
      />
    </Dialog>
  );
}
