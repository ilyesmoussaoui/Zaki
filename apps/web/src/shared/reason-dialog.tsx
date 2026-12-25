import { Button, Dialog, ErrorNotice, TextAreaField } from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useT } from '../messages.js';

const SHORTEST = 5;

/** An action that the journal must be able to explain later. */
export function ReasonDialog({
  title,
  confirm,
  children,
  error,
  busy = false,
  danger = false,
  onConfirm,
  onClose,
}: {
  title: ReactNode;
  confirm: ReactNode;
  children?: ReactNode;
  error?: unknown;
  busy?: boolean;
  danger?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const [tried, setTried] = useState(false);
  const reason = typed.trim();
  const valid = reason.length >= SHORTEST;
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (valid) onConfirm(reason);
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>
            {confirm}
          </Button>
        </>
      }
    >
      {error != null && <ErrorNotice error={error} />}
      {children}
      <TextAreaField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        autoFocus
        maxLength={500}
        value={typed}
        error={tried && !valid ? t('field.tooShort', { min: SHORTEST }) : undefined}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
    </Dialog>
  );
}
