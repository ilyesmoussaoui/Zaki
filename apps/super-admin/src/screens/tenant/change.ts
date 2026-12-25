import type { FlagKey, ModuleKey, platform, PresetCode, QuotaKey } from '@zaki/contracts';
import { omit } from '@zaki/ui';
import type { z } from 'zod';

type View = platform.EntitlementView;
type Preset = z.output<typeof platform.preset>;

/** What the operator has changed on screen and not applied yet. */
export interface Draft {
  preset?: PresetCode;
  modules: Partial<Record<ModuleKey, Setting>>;
  flags: Partial<Record<FlagKey, Setting>>;
  /** Text while it is being typed. Empty means unlimited; `null` returns to the preset. */
  quotas: Partial<Record<QuotaKey, string | null>>;
}
export interface Setting {
  state: 'INHERIT' | 'ON' | 'OFF';
  expiresAt: string | null;
}
export const EMPTY_DRAFT: Draft = { modules: {}, flags: {}, quotas: {} };

export const isEmpty = (draft: Draft): boolean =>
  draft.preset === undefined &&
  [draft.modules, draft.flags, draft.quotas].every((part) => Object.keys(part).length === 0);

export interface Row {
  on: boolean;
  /** What the preset alone would give. */
  base: boolean;
  setting: Setting;
}

/**
 * What a switch shows. It only reads the values the server already resolved for each preset:
 * the effects of a change (dependencies, blockers, final rights) come from the preview call.
 */
export function rowOf(
  kind: 'modules' | 'flags',
  key: ModuleKey | FlagKey,
  { view, presets, draft }: { view: View; presets: readonly Preset[]; draft: Draft },
): Row {
  const code = draft.preset ?? view.presetCode;
  const resolved = presets.find((preset) => preset.code === code)?.resolved;
  const base =
    (kind === 'modules' ? resolved?.modules[key as ModuleKey] : resolved?.flags[key as FlagKey])
      ?.enabled ?? false;
  const saved = kind === 'modules' ? view.modules[key as ModuleKey] : view.flags[key as FlagKey];
  const setting = (draft[kind] as Partial<Record<string, Setting>>)[key] ??
    saved.override ?? { state: 'INHERIT' as const, expiresAt: null };
  return {
    base,
    on: setting.state === 'INHERIT' ? base : setting.state === 'ON',
    setting: { state: setting.state, expiresAt: setting.expiresAt },
  };
}

/** Flipping back to the preset's value removes the override instead of pinning it. */
export const flip = (row: Row): Setting => ({
  state: !row.on === row.base ? 'INHERIT' : row.on ? 'OFF' : 'ON',
  expiresAt: null,
});

/** Drops a setting that is the saved one again, so "1 change" never counts a round trip. */
export function withSetting<Key extends string>(
  part: Partial<Record<Key, Setting>>,
  key: Key,
  next: Setting,
  saved: { state: string; expiresAt: string | null } | null,
): Partial<Record<Key, Setting>> {
  const rest = omit(part, key);
  const before = saved ?? { state: 'INHERIT', expiresAt: null };
  const same = before.state === next.state && before.expiresAt === next.expiresAt;
  return (same ? rest : { ...rest, [key]: next }) as Partial<Record<Key, Setting>>;
}

const LIMIT = /^\d{1,9}$/;
export const isQuotaText = (text: string): boolean => text === '' || LIMIT.test(text);

/** The draft as the API takes it, or `null` while a limit is not a number. */
export function toChange(draft: Draft): z.input<typeof platform.entitlementChange> | null {
  const quotas: NonNullable<z.input<typeof platform.entitlementChange>['quotas']> = {};
  for (const [key, text] of Object.entries(draft.quotas) as [QuotaKey, string | null][]) {
    if (text === null) quotas[key] = 'INHERIT';
    else if (!isQuotaText(text)) return null;
    else quotas[key] = { limit: text === '' ? null : Number(text) };
  }
  return {
    ...(draft.preset ? { preset: draft.preset } : {}),
    modules: draft.modules,
    flags: draft.flags,
    quotas,
  };
}
