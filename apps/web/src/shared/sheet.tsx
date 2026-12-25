import { cx, useCommonT } from '@zaki/ui';
import { algiersDate, formatDate, parseDateInput } from '@zaki/i18n';
import { useState, type ReactNode } from 'react';

/** The head of a paper: its name, the other party, and the ruled lines with dates and places. */

/** Label and value on one ruled line, as on the printed form. */
export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_1fr] items-baseline gap-2">
      <span className="text-[13px] text-ink2">{label}</span>
      <span className="min-w-0 truncate border-b border-rule py-[3px] font-medium">{children}</span>
    </div>
  );
}

/** A date typed day first, on the ruled line. */
export function DateFact({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (value: string) => void;
}) {
  const t = useCommonT();
  const [typed, setTyped] = useState<string | null>(null);
  const parsed = typed === null ? null : parseDateInput(typed, algiersDate(new Date()));
  const wrong = typed !== null && typed !== '' && parsed === null;
  return (
    <label className="grid grid-cols-[84px_1fr] items-baseline gap-2">
      <span className="text-[13px] text-ink2">{label}</span>
      <input
        inputMode="numeric"
        autoComplete="off"
        placeholder={t('field.datePlaceholder')}
        aria-invalid={wrong || undefined}
        value={typed ?? (value ? formatDate(value) : '')}
        className={cx(
          'figure w-full min-w-0 border-b bg-transparent py-[3px] font-medium rtl:text-right',
          wrong ? 'border-stamp text-stamp' : 'border-rule',
        )}
        onFocus={(event) => {
          event.target.select();
        }}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={() => {
          if (parsed && parsed !== value) onChange(parsed);
          setTyped(null);
        }}
      />
    </label>
  );
}

/** A short text typed on the ruled line, such as the number on the supplier's paper. */
export function TextFact({
  label,
  value,
  onChange,
  ref,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  ref?: React.Ref<HTMLInputElement>;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className="grid grid-cols-[84px_1fr] items-baseline gap-2">
      <span className="text-[13px] text-ink2">{label}</span>
      <input
        ref={ref}
        autoComplete="off"
        maxLength={80}
        value={typed ?? value}
        className="figure w-full min-w-0 border-b border-rule bg-transparent py-[3px] font-medium rtl:text-right"
        onFocus={(event) => {
          event.target.select();
        }}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={() => {
          if (typed !== null && typed.trim() !== value) onChange(typed.trim());
          setTyped(null);
        }}
      />
    </label>
  );
}

export function ChoiceFact<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  return (
    <label className="grid grid-cols-[84px_1fr] items-baseline gap-2">
      <span className="text-[13px] text-ink2">{label}</span>
      <select
        className="w-full min-w-0 border-b border-rule bg-transparent py-[3px] font-medium"
        value={value}
        onChange={(event) => {
          const chosen = options.find((option) => option.value === event.target.value);
          if (chosen) onChange(chosen.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SheetHead({
  title,
  state,
  party,
  facts,
  chain,
}: {
  title: ReactNode;
  state: ReactNode;
  /** Who the paper is for, or from. */
  party: ReactNode;
  facts: ReactNode;
  chain?: ReactNode;
}) {
  return (
    <div className="px-5 pt-4 pb-3">
      <div className="grid gap-x-8 gap-y-3 md:grid-cols-[minmax(150px,190px)_minmax(0,1fr)_minmax(0,250px)] lg:grid-cols-[minmax(170px,230px)_minmax(0,1fr)_minmax(0,330px)]">
        <div className="min-w-0">
          <h1 className="text-title">{title}</h1>
          <div className="mt-1 text-[13px] text-ink2">{state}</div>
        </div>
        {party}
        {facts}
      </div>
      {chain && <div className="mt-2">{chain}</div>}
    </div>
  );
}
