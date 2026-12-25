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
  type PresetCode,
  type QuotaKey,
} from '@zaki/contracts';
import {
  Button,
  Count,
  cx,
  ErrorNotice,
  LoadingLine,
  PageHead,
  Switch,
  TextField,
  useToast,
  omit,
} from '@zaki/ui';
import { Fragment, useState, type ReactNode } from 'react';
import type { z } from 'zod';
import { can, useAction, useApi } from '../api.js';
import { useT } from '../messages.js';
import { preflightText } from '../preflight.js';
import { useMe } from '../session.js';
import { isQuotaText } from './tenant/change.js';
import { nameOf } from './tenant/change-summary.js';

type Preset = z.output<typeof platform.preset>;
interface Edit {
  code: PresetCode;
  modules: Partial<Record<ModuleKey, boolean>>;
  flags: Partial<Record<FlagKey, boolean>>;
  quotas: Partial<Record<QuotaKey, string>>;
}

/** The four packages side by side. One column can be edited at a time. */
export function PresetsScreen() {
  const t = useT();
  const me = useMe();
  const { data, error, refetch } = useApi(platform.entitlements.listPresets, {});
  const [edit, setEdit] = useState<Edit | null>(null);
  if (error) {
    return (
      <div className="p-7">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (!data) return <LoadingLine active />;
  const presets = PRESET_CODES.flatMap((code) => data.items.filter((item) => item.code === code));
  const mayEdit = can(me, platform.entitlements.updatePreset);

  const head = (label: string) => (
    <tr>
      <th
        scope="colgroup"
        colSpan={presets.length + 1}
        className="border-b border-ink pt-7 pb-2 text-start text-name font-semibold"
      >
        {label}
      </th>
    </tr>
  );
  const cell = (preset: Preset, key: string, content: ReactNode, end = false) => (
    <td
      key={preset.code}
      className={cx(
        'h-11 border-b border-rule2 px-4',
        edit?.code === preset.code && 'bg-carbon-wash',
        end && 'figure-cell',
      )}
      data-key={key}
    >
      {content}
    </td>
  );
  const origin = (preset: Preset, from: string | null) =>
    from && from !== preset.code ? (
      <span className="ms-2 text-label text-ink3">
        {t('presets.from', { preset: t(`preset.${from as PresetCode}`) })}
      </span>
    ) : null;
  const mark = (on: boolean) =>
    on ? (
      <span className="font-semibold text-ink">{t('state.yes')}</span>
    ) : (
      <span className="text-ink3">–</span>
    );

  return (
    <div className="flex flex-1 flex-wrap">
      <div className="min-w-0 flex-[999_1_640px] px-7 pt-6 pb-10">
        <PageHead title={t('nav.presets')} />
        <p className="mt-2 max-w-[70ch] text-ink2">{t('presets.hint')}</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[860px] table-fixed border-separate border-spacing-0">
            <colgroup>
              <col className="w-[30%]" />
              {presets.map((preset) => (
                <col key={preset.code} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <td />
                {presets.map((preset) => (
                  <th
                    key={preset.code}
                    scope="col"
                    className={cx(
                      'px-4 py-3 text-start align-top font-normal',
                      edit?.code === preset.code && 'bg-carbon-wash',
                    )}
                  >
                    <span className="block text-[17px] font-semibold">
                      {t(`preset.${preset.code}`)}
                    </span>
                    <span className="block text-[13px] text-ink2">
                      {t('presets.tenants', { count: preset.tenantCount })}
                    </span>
                    {mayEdit && (
                      <Button
                        variant="quiet"
                        className="mt-1 h-auto! px-0! text-carbon!"
                        aria-pressed={edit?.code === preset.code}
                        onClick={() => {
                          setEdit(
                            edit?.code === preset.code
                              ? null
                              : { code: preset.code, modules: {}, flags: {}, quotas: {} },
                          );
                        }}
                      >
                        {t(edit?.code === preset.code ? 'action.cancel' : 'presets.edit')}
                      </Button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {head(t('modules.title'))}
              {MODULE_KEYS.map((key) => (
                <tr key={key}>
                  <th scope="row" className="border-b border-rule2 pe-4 text-start font-medium">
                    {t(`module.${key}`)}
                  </th>
                  {presets.map((preset) => {
                    const { enabled, fromPreset } = preset.resolved.modules[key];
                    if (edit?.code !== preset.code) {
                      return cell(
                        preset,
                        key,
                        <>
                          {mark(enabled)}
                          {enabled && origin(preset, fromPreset)}
                        </>,
                      );
                    }
                    const on = edit.modules[key] ?? enabled;
                    const fixed = 'core' in MODULES[key] || MODULES[key].availability === 'PLANNED';
                    return cell(
                      preset,
                      key,
                      <span className="flex justify-start">
                        <Switch
                          label={t(`module.${key}`)}
                          checked={on}
                          locked={fixed}
                          onChange={(next) => {
                            setEdit({
                              ...edit,
                              modules: toggled(edit.modules, key, next, enabled),
                            });
                          }}
                        />
                      </span>,
                    );
                  })}
                </tr>
              ))}
              {head(t('flags.title'))}
              {FLAG_KEYS.map((key) => (
                <tr key={key}>
                  <th scope="row" className="border-b border-rule2 pe-4 text-start font-medium">
                    {t(`flag.${key}`)}
                  </th>
                  {presets.map((preset) => {
                    const { enabled, fromPreset } = preset.resolved.flags[key];
                    const editing = edit?.code === preset.code;
                    const owner = FLAGS[key].module;
                    const moduleOn =
                      (editing ? edit.modules[owner] : undefined) ??
                      preset.resolved.modules[owner].enabled;
                    // A setting of a module that is off has no meaning, so it has no switch.
                    if (!moduleOn) return cell(preset, key, null);
                    if (!editing) {
                      return cell(
                        preset,
                        key,
                        <>
                          {mark(enabled)}
                          {enabled && origin(preset, fromPreset)}
                        </>,
                      );
                    }
                    return cell(
                      preset,
                      key,
                      <span className="flex justify-start">
                        <Switch
                          label={t(`flag.${key}`)}
                          checked={edit.flags[key] ?? enabled}
                          onChange={(next) => {
                            setEdit({ ...edit, flags: toggled(edit.flags, key, next, enabled) });
                          }}
                        />
                      </span>,
                    );
                  })}
                </tr>
              ))}
              {head(t('quotas.title'))}
              {QUOTA_KEYS.map((key) => (
                <tr key={key}>
                  <th scope="row" className="border-b border-rule2 pe-4 text-start font-medium">
                    {t(`quota.${key}`)}
                  </th>
                  {presets.map((preset) => {
                    const { limit } = preset.resolved.quotas[key];
                    if (edit?.code !== preset.code) {
                      return cell(
                        preset,
                        key,
                        limit === null ? (
                          t('state.unlimited')
                        ) : (
                          <Count value={limit} className="text-figure" />
                        ),
                      );
                    }
                    const text = edit.quotas[key] ?? (limit === null ? '' : String(limit));
                    return cell(
                      preset,
                      key,
                      <input
                        dir="ltr"
                        inputMode="numeric"
                        aria-label={t(`quota.${key}`)}
                        aria-invalid={!isQuotaText(text) || undefined}
                        placeholder="∞"
                        value={text}
                        className="figure-cell h-8 w-full rounded-paper border border-ink3 bg-sheet px-2 font-figure text-figure font-semibold aria-invalid:outline-2 aria-invalid:outline-stamp"
                        onChange={(event) => {
                          setEdit({
                            ...edit,
                            quotas: { ...edit.quotas, [key]: event.target.value.trim() },
                          });
                        }}
                      />,
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {edit && (
        <PresetEffect
          edit={edit}
          onDone={() => {
            setEdit(null);
          }}
        />
      )}
    </div>
  );
}

/** Drops a value that is the current one again. */
function toggled<Key extends string>(
  part: Partial<Record<Key, boolean>>,
  key: Key,
  next: boolean,
  current: boolean,
): Partial<Record<Key, boolean>> {
  const rest = omit(part, key);
  return (next === current ? rest : { ...rest, [key]: next }) as Partial<Record<Key, boolean>>;
}

/** Which customers change, before anything is saved. */
function PresetEffect({ edit, onDone }: { edit: Edit; onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const valid = Object.values(edit.quotas).every(isQuotaText);
  const body = {
    modules: edit.modules,
    flags: edit.flags,
    quotas: Object.fromEntries(
      Object.entries(edit.quotas).map(([key, text]) => [key, text === '' ? null : Number(text)]),
    ),
  };
  const dirty = [edit.modules, edit.flags, edit.quotas].some(
    (part) => Object.keys(part).length > 0,
  );
  const params = { code: edit.code };
  const preview = useApi(
    platform.entitlements.previewPreset,
    { params, body },
    { enabled: dirty && valid, keepPrevious: true },
  );
  const save = useAction(platform.entitlements.updatePreset, {
    refresh: [platform.entitlements.listPresets, platform.entitlements.get, platform.tenants.list],
    onDone: () => {
      onDone();
      toast(t('presets.saved'));
    },
  });
  const affected = preview.data?.affected ?? [];
  const blocked = affected.some((item) => item.preflight.blockers.length > 0);
  const short = reason.trim().length < 5;
  return (
    <aside className="min-w-0 flex-[1_1_340px] bg-desk px-6 pt-6 pb-10">
      <div className="sticky top-6">
        <h2 className="text-name">{t('presets.effect', { preset: t(`preset.${edit.code}`) })}</h2>
        {!dirty ? (
          <p className="mt-1 text-ink2">{t('presets.effectNone')}</p>
        ) : (
          <>
            <p className="mt-1 mb-2 text-ink2">
              {preview.data && t('presets.affected', { count: affected.length })}
            </p>
            <LoadingLine active={preview.isFetching} />
            {preview.error && <ErrorNotice error={preview.error} />}
            <ul className="mt-2 mb-4 grid max-h-[48vh] gap-2 overflow-y-auto">
              {affected.map((item) => (
                <li key={item.tenantId} className="bg-sheet px-3.5 py-3">
                  <p className="font-semibold">{item.displayName}</p>
                  <div className="text-[13.5px] text-ink2">
                    {item.turnedOn.map((key) => (
                      <Fragment key={key}>
                        <span className="block">{t('change.on', { name: nameOf(t, key) })}</span>
                      </Fragment>
                    ))}
                    {item.turnedOff.map((key) => (
                      <span key={key} className="block">
                        {t('change.off', { name: nameOf(t, key) })}
                      </span>
                    ))}
                    {item.quotasChanged.map(({ quota }) => (
                      <span key={quota} className="block">
                        {t(`quota.${quota}`)}
                      </span>
                    ))}
                    {item.preflight.blockers.map((issue) => (
                      <span key={issue.code} className="block font-medium text-stamp">
                        {preflightText(t, issue)}
                      </span>
                    ))}
                    {item.preflight.warnings.map((issue) => (
                      <span key={issue.code} className="block text-warn">
                        {preflightText(t, issue)}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            {save.error && <ErrorNotice error={save.error} className="mb-3" />}
            <TextField
              label={t('field.reason')}
              hint={t('field.reasonHint')}
              value={reason}
              error={attempted && short ? t('field.tooShort', { min: 5 }) : undefined}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
            <Button
              variant="primary"
              className="mt-3 h-[52px]! w-full"
              disabled={!valid || blocked || !preview.data || preview.isPlaceholderData}
              busy={save.isPending}
              onClick={() => {
                setAttempted(true);
                if (short || !preview.data) return;
                save.mutate(
                  {
                    params,
                    body: {
                      ...body,
                      previewToken: preview.data.previewToken,
                      reason: reason.trim(),
                    },
                  },
                  { onError: () => void preview.refetch() },
                );
              }}
            >
              {t(blocked ? 'change.liftFirst' : 'presets.save')}
            </Button>
          </>
        )}
      </div>
    </aside>
  );
}
