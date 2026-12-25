import { useState } from 'react';
import { useVan } from '../day.js';
import { useT } from '../messages.js';
import { Row, Sheet } from '../ui/kit.js';

/** Everything that is not the next client. */
export function MenuButton() {
  const { day } = useVan();
  const t = useT();
  const [open, setOpen] = useState(false);
  const running = day.state?.phase === 'OPEN';
  return (
    <>
      <button
        type="button"
        aria-label={t('menu.title')}
        aria-haspopup="dialog"
        className="-me-2.5 -my-1.5 grid size-(--touch) shrink-0 place-items-center"
        onClick={() => {
          setOpen(true);
        }}
      >
        <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
          <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.2" />
        </svg>
      </button>
      {open && (
        <Sheet
          title={t('menu.title')}
          onClose={() => {
            setOpen(false);
          }}
        >
          <div className="pb-[max(12px,env(safe-area-inset-bottom))]">
            {running && (
              <>
                <Row title={t('tour.addClient')} href="/clients" />
                <Row title={t('stock.title')} href="/stock" />
                <Row title={t('expense.title')} href="/depense" />
              </>
            )}
            {day.state?.phase && <Row title={t('journal.title')} href="/documents" />}
            {running && (
              <>
                <Row title={t('close.dayMenu')} href="/caisse" />
                <Row title={t('tour.allDone')} href="/cloture" />
              </>
            )}
            <Row title={t('set.title')} href="/reglages" />
          </div>
        </Sheet>
      )}
    </>
  );
}
