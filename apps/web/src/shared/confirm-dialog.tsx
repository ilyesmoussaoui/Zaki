import { Button, Dialog, ErrorNotice } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useT } from '../messages.js';

/** Asks once more before something that is not undone by a second click. */
export function ConfirmDialog({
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
  /** What the button does, in a verb. */
  confirm: ReactNode;
  children?: ReactNode;
  error?: unknown;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={onConfirm}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy} autoFocus>
            {confirm}
          </Button>
        </>
      }
    >
      {error != null && <ErrorNotice error={error} />}
      {children}
    </Dialog>
  );
}
