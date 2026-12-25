import type { PermissionKey } from '@zaki/contracts';
import {
  Button,
  Dialog,
  ErrorNotice,
  Notice,
  problemOf,
  TextField,
  useProblemText,
} from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { session, useAction } from '../api.js';
import { useT } from '../messages.js';

/** What the supervisor is asked to let through: the refusal of the server, word for word. */
export interface ApprovalSubject {
  readonly error: unknown;
  readonly type: string;
  readonly id: string;
  /** What the supervisor agrees to, when the refusal does not carry it. */
  readonly facts?: Readonly<Record<string, string>>;
  /** The figures, for the supervisor to read before typing the code. */
  readonly figures?: ReactNode;
}

/** The permission whose holder can let this refusal pass, or `undefined` when nobody can. */
export const approvableBy = (error: unknown): PermissionKey | undefined =>
  problemOf(error).approvable as PermissionKey | undefined;

/** A supervisor lets one action through on the seller's screen, without signing in. */
export function ApprovalDialog({
  subject,
  onApproved,
  onClose,
}: {
  subject: ApprovalSubject;
  onApproved: (token: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const text = useProblemText();
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const approve = useAction(session.approve, {
    onDone: ({ token }) => {
      onApproved(token);
    },
  });
  const permission = approvableBy(subject.error);
  const facts = Object.fromEntries(
    Object.entries(subject.facts ?? problemOf(subject.error).params ?? {}).map(([key, value]) => [
      key,
      String(value),
    ]),
  );
  return (
    <Dialog
      title={t('approval.title')}
      onClose={onClose}
      onSubmit={() => {
        if (!permission || username.trim() === '' || !/^\d{6}$/.test(pin)) return;
        approve.mutate(
          {
            body: {
              username: username.trim().toLowerCase(),
              pin,
              permission,
              subjectType: subject.type,
              subjectId: subject.id,
              facts,
            },
          },
          {
            onError: () => {
              setPin('');
            },
          },
        );
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={approve.isPending}>
            {t('approval.allow')}
          </Button>
        </>
      }
    >
      <Notice tone="warn" title={text(subject.error)}>
        {subject.figures}
      </Notice>
      {approve.error && <ErrorNotice error={approve.error} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('approval.who')}
          dir="ltr"
          autoFocus
          autoCapitalize="none"
          autoComplete="off"
          value={username}
          onChange={(event) => {
            setUsername(event.target.value);
          }}
        />
        <TextField
          label={t('account.pin')}
          type="password"
          code
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          onChange={(event) => {
            setPin(event.target.value.replace(/\D/g, ''));
          }}
        />
      </div>
    </Dialog>
  );
}
