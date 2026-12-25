import { Button, Dialog, ErrorNotice, TextAreaField } from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useT } from './messages.js';

/** Asks why, for every action the audit log must explain. */
export function ReasonDialog({
  title,
  text,
  confirm,
  danger = false,
  minimum = 5,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  text: ReactNode;
  confirm: string;
  danger?: boolean;
  minimum?: number;
  busy: boolean;
  error: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const short = reason.trim().length < minimum;
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => {
        setAttempted(true);
        if (!short) onConfirm(reason.trim());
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
      <div className="text-ink2">{text}</div>
      {Boolean(error) && <ErrorNotice error={error} />}
      <TextAreaField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        autoFocus
        value={reason}
        error={attempted && short ? t('field.tooShort', { min: minimum }) : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </Dialog>
  );
}
