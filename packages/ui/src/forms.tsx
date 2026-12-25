import { ApiError, type Problem } from '@zaki/contracts';
import { useState } from 'react';
import type { z } from 'zod';
import { Notice } from './feedback.js';
import { Button } from './button.js';
import { useCommonT } from './locale.js';

/** Anything a call can throw, as a problem with a known code. */
export function problemOf(error: unknown): Problem {
  if (error instanceof ApiError) return error.problem;
  // `fetch` rejects with a TypeError when the server cannot be reached.
  const code = error instanceof TypeError ? 'server.unavailable' : 'server.unexpected';
  return { type: 'about:blank', status: 0, code };
}

export function useProblemText() {
  const t = useCommonT();
  return (error: unknown): string => {
    const { code, params } = problemOf(error);
    return t.fromServer(`errors.${code}`, params);
  };
}

export function ErrorNotice({
  error,
  onRetry,
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  const t = useCommonT();
  const text = useProblemText();
  const { requestId, status } = problemOf(error);
  // The number helps support find a failure. A refusal explains itself.
  const reference = status >= 500 && requestId;
  return (
    <Notice
      tone="bad"
      {...(className ? { className } : {})}
      title={t('errors.title')}
      action={onRetry && <Button onClick={onRetry}>{t('action.retry')}</Button>}
    >
      {text(error)} {reference && <span className="figure text-label">{reference}</span>}
    </Notice>
  );
}

type Issue = Pick<z.core.$ZodIssue, 'code'> & { minimum?: unknown; maximum?: unknown };

/** Once the errors are on screen, the cursor goes to the first one: the hands stay on the keyboard. */
function focusFirstError() {
  setTimeout(() => {
    const scope = document.querySelector('dialog[open]') ?? document;
    scope.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}

/**
 * Checks a form with the same schema the API uses and turns each issue into a sentence.
 * Errors appear after the first attempt to submit, then follow the typing.
 */
export function useFormCheck<Schema extends z.ZodType>(schema: Schema, value: unknown) {
  const t = useCommonT();
  const [attempted, setAttempted] = useState(false);
  const result = schema.safeParse(value);

  const describe = (issue: Issue, typed: unknown): string => {
    if (typed === '' || typed === undefined || typed === null) return t('field.required');
    if (issue.code === 'too_small' && typeof typed === 'string')
      return t('field.tooShort', { min: Number(issue.minimum) });
    if (issue.code === 'too_big' && typeof typed === 'string')
      return t('field.tooLong', { max: Number(issue.maximum) });
    return t('field.invalid');
  };
  const at = (path: readonly PropertyKey[]): unknown =>
    path.reduce<unknown>(
      (node, key) =>
        typeof node === 'object' && node !== null
          ? (node as Record<PropertyKey, unknown>)[key]
          : undefined,
      value,
    );

  const errors: Record<string, string> = {};
  if (attempted && !result.success) {
    for (const issue of result.error.issues) {
      errors[issue.path.join('.')] ??= describe(issue as Issue, at(issue.path));
    }
  }
  return {
    errors,
    /** The parsed value when the form is right; otherwise shows what is wrong. */
    check: (): z.input<Schema> | null => {
      setAttempted(true);
      if (!result.success) focusFirstError();
      return result.success ? (value as z.input<Schema>) : null;
    },
    /** For the next step of the same form, whose fields nobody has touched yet. */
    restart: () => {
      setAttempted(false);
    },
  };
}

const FIELD_CODES = {
  'password.incorrect': 'field.passwordIncorrect',
  'password.too_common': 'field.passwordCommon',
  'password.contains_identity': 'field.passwordIdentity',
  'pin.too_simple': 'field.pinSimple',
  required: 'field.required',
} as const;
const isFieldCode = (code: string): code is keyof typeof FIELD_CODES => code in FIELD_CODES;

/** Errors the server attached to fields, for what only it can know, such as a taken name. */
export function useServerFieldErrors(error: unknown): Record<string, string> {
  const t = useCommonT();
  if (!error) return {};
  return Object.fromEntries(
    (problemOf(error).fields ?? []).map(({ path, code }) => [
      path,
      t(
        isFieldCode(code)
          ? FIELD_CODES[code]
          : /exists|taken/.test(code)
            ? 'field.taken'
            : 'field.invalid',
      ),
    ]),
  );
}
