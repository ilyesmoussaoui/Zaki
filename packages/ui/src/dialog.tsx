import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx.js';
import { ShortcutScope } from './keyboard/shortcuts.js';

/**
 * A native modal: the browser traps focus, makes the page inert and returns focus on close.
 * Mount it to open it. It lives outside the page's own forms, because a form inside another
 * one submits the wrong one. Keys of the page below do not fire while it is open.
 */
export function Dialog({
  title,
  onClose,
  onSubmit,
  children,
  footer,
  wide = false,
}: {
  title: ReactNode;
  onClose: () => void;
  /** Makes the body a form, so Enter submits it. */
  onSubmit?: () => void;
  children: ReactNode;
  footer: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // The browser goes to the first control, which is often the way out. A button that asked for
    // the focus could not take it while the dialog was still closed.
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => dialog.close();
  }, []);

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={cx(
        'm-auto w-[calc(100%-2rem)] rounded-paper bg-sheet text-ink shadow-list',
        wide ? 'max-w-[760px]' : 'max-w-[480px]',
      )}
      onCancel={(event) => {
        // Escape: let the owner unmount it, so its state and the element never disagree.
        event.preventDefault();
        onClose();
      }}
    >
      <ShortcutScope modal>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            // React sends events to the parent component, wherever the element is.
            event.stopPropagation();
            onSubmit?.();
          }}
        >
          <h2 id={titleId} className="border-b border-ink px-5 pt-5 pb-3 text-name">
            {title}
          </h2>
          <div className="grid gap-4 px-5 py-4">{children}</div>
          <div className="flex flex-wrap justify-end gap-3 bg-well px-5 py-3">{footer}</div>
        </form>
      </ShortcutScope>
    </dialog>,
    document.body,
  );
}
