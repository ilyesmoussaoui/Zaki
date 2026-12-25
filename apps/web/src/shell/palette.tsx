import { cx, ShortcutScope, type SurfaceSection } from '@zaki/ui';
import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { fold, useT } from '../messages.js';

/** Every page this person can open, a few letters away. */
export function Palette({
  sections,
  onClose,
}: {
  sections: readonly SurfaceSection[];
  onClose: () => void;
}) {
  const t = useT();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const listId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  const words = fold(typed).split(/\s+/).filter(Boolean);
  const found = sections
    .flatMap((section) =>
      section.pages.map((page) => ({
        path: page.path,
        page: t(page.label),
        section: t(section.label),
      })),
    )
    .filter((item) => words.every((word) => fold(`${item.section} ${item.page}`).includes(word)));
  const go = (path: string | undefined) => {
    if (!path) return;
    onClose();
    navigate(path);
  };
  const move = (step: number) => {
    if (found.length) setActive((active + step + found.length) % found.length);
  };

  return (
    <dialog
      ref={dialog}
      aria-label={t('shell.goTo')}
      className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-[560px] border-2 border-carbon bg-sheet shadow-list"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <ShortcutScope modal>
        <input
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={found[active] ? `${listId}-${active}` : undefined}
          aria-label={t('shell.goTo')}
          autoFocus
          value={typed}
          placeholder={t('shell.goToHint')}
          className="h-[52px] w-full bg-sheet px-4 text-[17px] outline-none placeholder:text-ink3"
          onChange={(event) => {
            setTyped(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') move(1);
            else if (event.key === 'ArrowUp') move(-1);
            else if (event.key === 'Enter') go(found[active]?.path);
            else return;
            event.preventDefault();
          }}
        />
        <ul
          id={listId}
          role="listbox"
          aria-label={t('shell.goTo')}
          className="max-h-[46vh] overflow-y-auto border-t border-ink"
        >
          {found.map((item, index) => (
            <li
              key={item.path}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              ref={(element) => {
                if (index === active) element?.scrollIntoView({ block: 'nearest' });
              }}
              className={cx(
                'flex cursor-pointer items-baseline justify-between gap-4 px-4 py-2',
                index === active ? 'bg-carbon text-sheet' : 'hover:bg-well',
              )}
              onClick={() => {
                go(item.path);
              }}
            >
              <span className="font-medium">{item.page}</span>
              <span
                className={cx('text-label', index === active ? 'text-carbon-wash' : 'text-ink2')}
              >
                {item.section}
              </span>
            </li>
          ))}
        </ul>
        {found.length === 0 && <p className="px-4 py-3 text-ink2">{t('shell.goToNone')}</p>}
      </ShortcutScope>
    </dialog>
  );
}
