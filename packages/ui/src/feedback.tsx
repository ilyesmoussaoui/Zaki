import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { cx } from './cx.js';
import { useCommonT } from './locale.js';

/** A message about the whole screen. `offline` is the yellow one of the design. */
export type NoticeTone = 'offline' | 'warn' | 'bad' | 'ok' | 'info';

const NOTICE: Record<NoticeTone, string> = {
  offline: 'bg-bl text-ink',
  warn: 'bg-warn-wash text-warn',
  bad: 'bg-stamp-wash text-stamp',
  ok: 'bg-ok-wash text-ok',
  info: 'bg-carbon-wash text-carbon-deep',
};

export function Notice({
  tone,
  title,
  children,
  action,
  className,
}: {
  tone: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      className={cx(
        'flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-2.5',
        NOTICE[tone],
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cx(!title && 'font-medium')}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

/** One sentence on what will fill the list. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="border border-rule p-4">
      <p className="font-semibold">{title}</p>
      {children && <p className="mt-0.5 max-w-[62ch] text-ink2">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** Keeps its two pixels whether it runs or not, so rows never jump. */
export function LoadingLine({ active }: { active: boolean }) {
  const t = useCommonT();
  return (
    <div className="h-0.5" role="progressbar" aria-label={t('state.loading')} aria-hidden={!active}>
      {active && <div className="loading-line" />}
    </div>
  );
}

interface Toast {
  id: number;
  tone: 'ok' | 'bad';
  text: string;
}
const ToastContext = createContext<((text: string, tone?: Toast['tone']) => void) | null>(null);

/** Confirms an action whose result is not visible where the person is looking. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly Toast[]>([]);
  const nextId = useRef(1);
  const show = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = nextId.current++;
    setToasts((current) => [...current.slice(-2), { id, tone, text }]);
    setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 5000);
  }, []);
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext value={value}>
      {children}
      <div aria-live="polite" className="fixed end-4 bottom-16 z-50 grid justify-items-end gap-2">
        {toasts.map((toast) => (
          <p
            key={toast.id}
            className={cx(
              'max-w-[380px] rounded-paper px-4 py-3 font-medium text-sheet shadow-list',
              toast.tone === 'ok' ? 'bg-ink' : 'bg-stamp',
            )}
          >
            {toast.text}
          </p>
        ))}
      </div>
    </ToastContext>
  );
}

export function useToast() {
  const show = use(ToastContext);
  if (!show) throw new Error('useToast needs a ToastProvider');
  return show;
}
