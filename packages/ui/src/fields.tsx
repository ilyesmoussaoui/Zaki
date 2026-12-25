import { algiersDate, formatDate, parseDateInput, parseDecimalInput } from '@zaki/i18n';
import { useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { cx } from './cx.js';
import { Kbd } from './text.js';
import { useCommonT } from './locale.js';
import { useShortcuts } from './keyboard/shortcuts.js';

/** `warning` lets the person continue; `error` blocks. The typed value always stays. */
export interface FieldNotes {
  hint?: ReactNode;
  warning?: ReactNode;
  error?: ReactNode;
}

interface FieldShellProps extends FieldNotes {
  label: ReactNode;
  optional?: boolean;
  className?: string | undefined;
}

const CONTROL =
  'h-(--control) w-full min-w-0 rounded-paper border border-ink3 bg-sheet px-2.5 text-[15px] placeholder:text-ink3 disabled:bg-well disabled:text-ink2';

const noteTone = ({ error, warning }: FieldNotes) =>
  error
    ? 'outline-2 -outline-offset-1 outline-stamp border-transparent'
    : warning
      ? 'outline-2 -outline-offset-1 outline-warn border-transparent'
      : '';

function FieldShell({
  id,
  label,
  optional,
  hint,
  warning,
  error,
  className,
  children,
}: FieldShellProps & { id: string; children: ReactNode }) {
  const t = useCommonT();
  const note = error ?? warning ?? hint;
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-label text-ink2">
        {label}
        {optional && <span className="text-ink3"> ({t('field.optional')})</span>}
      </label>
      {children}
      {note != null && note !== false && (
        <p
          id={`${id}-note`}
          role={error ? 'alert' : undefined}
          className={cx(
            'mt-1 text-label',
            error ? 'text-stamp' : warning ? 'text-warn' : 'text-ink2',
          )}
        >
          {note}
        </p>
      )}
    </div>
  );
}

const describe = (id: string, { hint, warning, error }: FieldNotes) => ({
  'aria-describedby': (error ?? warning ?? hint) ? `${id}-note` : undefined,
  'aria-invalid': error ? true : undefined,
});

type TextFieldProps = FieldShellProps &
  Omit<ComponentProps<'input'>, 'className' | 'children'> & {
    /** Identifiers and codes: condensed figures, left-to-right even in Arabic. */
    code?: boolean;
    end?: ReactNode;
  };

export function TextField({
  label,
  optional = false,
  hint,
  warning,
  error,
  className,
  code = false,
  end,
  id: givenId,
  ...input
}: TextFieldProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  const notes = { hint, warning, error };
  return (
    <FieldShell id={id} label={label} optional={optional} className={className} {...notes}>
      <div className="relative" dir={input.dir}>
        <input
          id={id}
          {...describe(id, notes)}
          {...input}
          dir={code ? 'ltr' : input.dir}
          className={cx(
            CONTROL,
            code && 'font-figure text-[17px] tabular-nums rtl:text-right',
            Boolean(end) && 'pe-20',
            noteTone(notes),
          )}
        />
        {end && <span className="absolute inset-y-0 end-0 flex items-center pe-2.5">{end}</span>}
      </div>
    </FieldShell>
  );
}

export function PasswordField(props: Omit<TextFieldProps, 'type' | 'end'>) {
  const t = useCommonT();
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      dir="ltr"
      warning={props.warning ?? (capsLock ? t('field.capsLock') : undefined)}
      onKeyUp={(event) => {
        setCapsLock(event.getModifierState('CapsLock'));
      }}
      end={
        <button
          type="button"
          className="text-label font-medium text-carbon underline underline-offset-3"
          aria-pressed={visible}
          onClick={() => {
            setVisible(!visible);
          }}
        >
          {t(visible ? 'field.hidePassword' : 'field.showPassword')}
        </button>
      }
    />
  );
}

/**
 * The search box above a list, reached with F2 from anywhere on the screen. `quiet` where F2
 * already belongs to something else.
 */
export function SearchField({
  label,
  value,
  onChange,
  quiet = false,
}: {
  label: string;
  value: string;
  onChange: (typed: string) => void;
  quiet?: boolean;
}) {
  const t = useCommonT();
  const input = useRef<HTMLInputElement>(null);
  useShortcuts(
    quiet
      ? []
      : [{ combo: 'F2', label: t('action.search'), run: () => input.current?.focus() }],
  );
  return (
    <label className="relative min-w-[240px] flex-1">
      <span className="sr-only">{label}</span>
      <input
        ref={input}
        type="search"
        value={value}
        placeholder={label}
        className={cx(CONTROL, 'ps-3', !quiet && 'pe-12')}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {!quiet && (
        <span className="pointer-events-none absolute inset-y-0 end-2.5 flex items-center">
          <Kbd combo="F2" />
        </span>
      )}
    </label>
  );
}

type AmountFieldProps = Omit<TextFieldProps, 'value' | 'onChange' | 'code' | 'type'> & {
  /** What the person typed, kept as is until it parses. */
  value: string;
  /** `wire` is `null` while the text is not a valid decimal. */
  onChange: (typed: string, wire: string | null) => void;
};

export function AmountField({ value, onChange, ...rest }: AmountFieldProps) {
  return (
    <TextField
      {...rest}
      code
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(event) => {
        onChange(event.target.value, parseDecimalInput(event.target.value));
      }}
    />
  );
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A date typed day first, whatever the language of the browser: its own date field shows the
 * month first on an English computer, which turns 3 January into 1 March.
 */
export function DateField({
  value,
  onChange,
  ...rest
}: Omit<TextFieldProps, 'value' | 'onChange' | 'code' | 'type'> & {
  /** `YYYY-MM-DD`, or the text as typed while it is not a date yet. */
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useCommonT();
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <TextField
      {...rest}
      code
      inputMode="numeric"
      autoComplete="off"
      placeholder={t('field.datePlaceholder')}
      value={typed ?? (ISO_DATE.test(value) ? formatDate(value) : value)}
      onChange={(event) => {
        setTyped(event.target.value);
        onChange(parseDateInput(event.target.value, algiersDate(new Date())) ?? event.target.value);
      }}
      onBlur={() => {
        setTyped(null);
      }}
    />
  );
}

export interface Option<Value extends string> {
  value: Value;
  label: string;
}

type SelectFieldProps<Value extends string> = FieldShellProps & {
  value: Value | '';
  options: readonly Option<Value>[];
  onChange: (value: Value) => void;
  placeholder?: string;
  name?: string;
  disabled?: boolean;
};

export function SelectField<Value extends string>({
  label,
  optional = false,
  hint,
  warning,
  error,
  className,
  value,
  options,
  onChange,
  placeholder,
  ...rest
}: SelectFieldProps<Value>) {
  const id = useId();
  const notes = { hint, warning, error };
  return (
    <FieldShell id={id} label={label} optional={optional} className={className} {...notes}>
      <select
        id={id}
        {...describe(id, notes)}
        {...rest}
        value={value}
        onChange={(event) => {
          const chosen = options.find((option) => option.value === event.target.value);
          if (chosen) onChange(chosen.value);
        }}
        className={cx(CONTROL, 'pe-8', noteTone(notes))}
      >
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

type TextAreaFieldProps = FieldShellProps & Omit<ComponentProps<'textarea'>, 'className'>;

export function TextAreaField({
  label,
  optional = false,
  hint,
  warning,
  error,
  className,
  ...rest
}: TextAreaFieldProps) {
  const id = useId();
  const notes = { hint, warning, error };
  return (
    <FieldShell id={id} label={label} optional={optional} className={className} {...notes}>
      <textarea
        id={id}
        rows={3}
        {...describe(id, notes)}
        {...rest}
        className={cx(CONTROL, 'h-auto py-2 leading-normal', noteTone(notes))}
      />
    </FieldShell>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  locked = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Shown but not changeable, for what nobody may switch off. Still readable by keyboard. */
  locked?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={locked || undefined}
      aria-label={label}
      className={cx(
        'grid h-11 w-[52px] shrink-0 place-items-center justify-items-end',
        locked && 'cursor-default!',
      )}
      onClick={() => {
        if (!locked) onChange(!checked);
      }}
    >
      <span className="switch-track" aria-hidden />
    </button>
  );
}

export function CheckField({
  label,
  hint,
  checked,
  onChange,
  disabled = false,
}: {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 py-1.5">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        className="mt-px size-[18px] shrink-0 accent-carbon"
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="min-w-0">
        {label}
        {hint != null && <span className="block text-label text-ink2">{hint}</span>}
      </span>
    </label>
  );
}

/** A choice between a few options, all visible. Arrow keys move, as in any radio group. */
export function Segmented<Value extends string>({
  label,
  value,
  options,
  onChange,
  tone = 'light',
}: {
  label: string;
  value: Value;
  options: readonly (Option<Value> & { lang?: string })[];
  onChange: (value: Value) => void;
  tone?: 'light' | 'dark';
}) {
  const name = useId();
  const dark = tone === 'dark';
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        'flex w-fit rounded-paper border',
        dark ? 'border-carbon-wash/50' : 'border-ink3',
      )}
    >
      {options.map((option) => (
        <label
          key={option.value}
          lang={option.lang}
          className={cx(
            'flex h-7 cursor-pointer items-center px-2.5 text-[13px] leading-none has-focus-visible:outline-2 has-focus-visible:outline-offset-2',
            dark ? 'has-focus-visible:outline-bl' : 'has-focus-visible:outline-carbon',
            option.value === value
              ? dark
                ? 'bg-sheet font-semibold text-carbon-deep'
                : 'bg-ink font-semibold text-sheet'
              : dark
                ? 'text-carbon-wash'
                : 'text-ink2',
          )}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            className="sr-only"
            onChange={() => {
              onChange(option.value);
            }}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
