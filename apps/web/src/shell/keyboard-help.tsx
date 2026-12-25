import { Button, Dialog, Kbd, useLiveShortcuts } from '@zaki/ui';
import { useState } from 'react';
import { useT } from '../messages.js';

/** The keys of the screen underneath, taken before this window silences them. */
export function KeyboardHelp({ onClose }: { onClose: () => void }) {
  const t = useT();
  const live = useLiveShortcuts();
  const [keys] = useState(live);
  const always = [
    { combo: 'Enter', label: t('keys.enter') },
    { combo: 'Tab', label: t('keys.tab') },
    { combo: 'Escape', label: t('keys.escape') },
  ];
  return (
    <Dialog
      title={t('shell.keys')}
      onClose={onClose}
      onSubmit={onClose}
      footer={
        <Button type="submit" variant="primary">
          {t('action.close')}
        </Button>
      }
    >
      <ul className="columns-2 gap-x-8">
        {[...keys, ...always].map((shortcut) => (
          <li
            key={shortcut.combo}
            className="flex break-inside-avoid items-center justify-between gap-3 border-b border-rule2 py-2"
          >
            {shortcut.label}
            <Kbd combo={shortcut.combo} />
          </li>
        ))}
      </ul>
      <p className="text-label text-ink2">{t('keys.scanner')}</p>
    </Dialog>
  );
}
