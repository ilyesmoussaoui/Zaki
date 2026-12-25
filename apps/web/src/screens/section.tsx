import { cx, PAPER_CLASS, PageHead, type SurfacePage, type SurfaceSection } from '@zaki/ui';
import { useT } from '../messages.js';
import { PageLinks } from './home.js';

export function SectionScreen({ section }: { section: SurfaceSection }) {
  const t = useT();
  return (
    <div className="flex-1 bg-sheet px-6 pt-6 pb-8">
      <PageHead title={t(section.label)} />
      <div className="mt-5 max-w-[460px] border-t border-ink text-[15px]">
        <PageLinks section={section} />
      </div>
    </div>
  );
}

/** A page of the plan whose screen is not built yet. It says so instead of pretending. */
export function PlannedPage({ page }: { page: SurfacePage }) {
  const t = useT();
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      {page.paper && <div aria-hidden className={cx('h-2.5', PAPER_CLASS[page.paper])} />}
      <div className="px-6 pt-6 pb-8">
        <PageHead title={t(page.label)} />
        <p className="mt-3 max-w-[60ch] text-ink2">
          {t('planned.text')} {page.phase && t(`planned.${page.phase}`)}
        </p>
      </div>
    </div>
  );
}

export function NotFound() {
  const t = useT();
  return (
    <div className="flex-1 bg-sheet px-6 pt-6 pb-8">
      <PageHead title={t('notFound.title')} />
      <p className="mt-3 text-ink2">{t('notFound.text')}</p>
    </div>
  );
}
