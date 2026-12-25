import type { FlagKey, ModuleKey, platform, PresetCode } from '@zaki/contracts';
import { FLAG_KEYS, MODULE_KEYS } from '@zaki/contracts';
import { formatCount } from '@zaki/i18n';
import { Button, Chip, ErrorNotice, TextField } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useT, type T } from '../../messages.js';
import { preflightText } from '../../preflight.js';

type Preview = platform.EntitlementPreview;

export const nameOf = (t: T, key: string): string => {
  const module = MODULE_KEYS.find((item): item is ModuleKey => item === key);
  if (module) return t(`module.${module}`);
  const flag = FLAG_KEYS.find((item): item is FlagKey => item === key);
  return flag ? t(`flag.${flag}`) : key;
};

/** Every effect the server announces, in words, then the button. */
export function ChangeSummary({
  dirty,
  invalid,
  newPreset,
  preview,
  previewError,
  editable,
  reason,
  reasonMissing,
  onReason,
  applying,
  applyError,
  onAlsoEnable,
  onApply,
  onReset,
}: {
  dirty: boolean;
  invalid: boolean;
  newPreset: PresetCode | undefined;
  preview: Preview | undefined;
  previewError: unknown;
  editable: boolean;
  reason: string;
  reasonMissing: boolean;
  onReason: (reason: string) => void;
  applying: boolean;
  applyError: unknown;
  onAlsoEnable: (key: ModuleKey) => void;
  onApply: () => void;
  onReset: () => void;
}) {
  const t = useT();
  if (!editable) return null;
  if (!dirty) {
    return (
      <div className="mt-6">
        <h2 className="text-name">{t('change.none')}</h2>
        <p className="mt-1 text-ink2">{t('change.noneHint')}</p>
      </div>
    );
  }
  const limit = (value: number | null) =>
    value === null ? t('state.unlimited') : formatCount(value);
  const issues = (key: string) => ({
    blockers: preview?.preflight.blockers.filter((issue) => issue.module === key) ?? [],
    warnings: preview?.preflight.warnings.filter((issue) => issue.module === key) ?? [],
  });
  const count = preview
    ? preview.turnedOn.length +
      preview.turnedOff.length +
      preview.quotasChanged.length +
      (newPreset ? 1 : 0)
    : 0;
  const blocked =
    invalid ||
    !preview ||
    preview.preflight.blockers.length > 0 ||
    preview.missingDependencies.length > 0;

  return (
    <div className="mt-6" aria-live="polite">
      <h2 className="text-name">
        {preview ? t('change.count', { count }) : t('change.computing')}
      </h2>
      <p className="mt-1 mb-3 text-ink2">
        {t(blocked && preview ? 'change.blocked' : 'change.effect')}
      </p>
      {Boolean(previewError) && <ErrorNotice error={previewError} className="mb-2" />}
      {preview && (
        <ul className="mb-3 grid gap-2">
          {newPreset && (
            <Change title={t('change.preset', { preset: t(`preset.${newPreset}`) })}>
              {t('change.presetHint')}
            </Change>
          )}
          {preview.missingDependencies.map(({ module, requires }) => (
            <Change
              key={`${module}-${requires}`}
              tone="blocked"
              title={t('modules.requires', { module: t(`module.${requires}`) })}
            >
              {t('change.requires', { module: t(`module.${module}`) })}
              <Button
                variant="quiet"
                className="h-auto! px-0! text-carbon!"
                onClick={() => {
                  onAlsoEnable(requires);
                }}
              >
                {t('change.alsoEnable', { module: t(`module.${requires}`) })}
              </Button>
            </Change>
          ))}
          {preview.turnedOff.map((key) => {
            const { blockers, warnings } = issues(key);
            return (
              <Change
                key={key}
                title={t('change.off', { name: nameOf(t, key) })}
                tone={blockers.length ? 'blocked' : undefined}
              >
                {blockers.map((issue) => (
                  <span key={issue.code} className="block font-medium text-stamp">
                    {preflightText(t, issue)}
                  </span>
                ))}
                {warnings.map((issue) => (
                  <span key={issue.code} className="block text-warn">
                    {preflightText(t, issue)}
                  </span>
                ))}
                {t('change.dataKept')}
              </Change>
            );
          })}
          {preview.turnedOn.map((key) => (
            <Change key={key} title={t('change.on', { name: nameOf(t, key) })}>
              {t('change.onHint')}
            </Change>
          ))}
          {preview.quotasChanged.map(({ quota, before, after }) => {
            const exceeded = preview.quotasExceeded.find((item) => item.quota === quota);
            return (
              <Change key={quota} title={t(`quota.${quota}`)}>
                {t('change.quota', { before: limit(before), after: limit(after) })}
                {exceeded && (
                  <span className="block text-warn">
                    {t('change.exceeded', { count: exceeded.used })}
                  </span>
                )}
              </Change>
            );
          })}
        </ul>
      )}
      {Boolean(applyError) && <ErrorNotice error={applyError} className="mb-3" />}
      <TextField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        value={reason}
        error={reasonMissing ? t('field.tooShort', { min: 5 }) : undefined}
        onChange={(event) => {
          onReason(event.target.value);
        }}
      />
      <Button
        variant="primary"
        className="mt-3 h-[52px]! w-full text-[16px]!"
        disabled={blocked}
        busy={applying}
        onClick={onApply}
      >
        {t(blocked && preview ? 'change.liftFirst' : 'change.apply')}
      </Button>
      <Button variant="quiet" className="mt-1 w-full" onClick={onReset}>
        {t('change.reset')}
      </Button>
    </div>
  );
}

function Change({
  title,
  tone,
  children,
}: {
  title: string;
  tone?: 'blocked' | undefined;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <li className="bg-sheet px-3.5 py-3">
      <p className="flex items-start justify-between gap-3 font-semibold">
        {title}
        {tone === 'blocked' && <Chip tone="bad">{t('change.blockedTag')}</Chip>}
      </p>
      <div className="text-[13.5px] text-ink2">{children}</div>
    </li>
  );
}
