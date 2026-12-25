import { cx, Kbd, Link, PAPER_CLASS, type SurfaceSection } from '@zaki/ui';
import { useT } from '../messages.js';
import { useSession } from '../session.js';
import { sectionCombo } from '../shell/section-key.js';

/** The table of contents of what this person can open. */
export function HomeScreen({ sections }: { sections: readonly SurfaceSection[] }) {
  const t = useT();
  const { me } = useSession();
  return (
    <div className="flex-1 bg-sheet px-6 pt-6 pb-8">
      <h1 className="text-title">{me.tenant.displayName}</h1>
      <div className="mt-6 columns-[250px] gap-x-10">
        {sections.map((section, index) => {
          const combo = sectionCombo(section, index);
          return (
            <section key={section.key} className="break-inside-avoid pb-7">
              <h2 className="flex items-center justify-between gap-3 border-b border-ink pb-1.5 text-name">
                <Link href={`/${section.key}`} className="hover:text-carbon">
                  {t(section.label)}
                </Link>
                {combo && <Kbd combo={combo} />}
              </h2>
              <PageLinks section={section} />
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function PageLinks({ section }: { section: SurfaceSection }) {
  const t = useT();
  return (
    <ul>
      {section.pages.map((page) => (
        <li key={page.path} className="border-b border-rule2">
          <Link
            href={page.path}
            className="flex min-h-9 items-center gap-2.5 py-1.5 hover:text-carbon hover:underline"
          >
            {page.paper && (
              <span
                aria-hidden
                className={cx('h-4 w-3 shrink-0 border border-ink/30', PAPER_CLASS[page.paper])}
              />
            )}
            {t(page.label)}
          </Link>
        </li>
      ))}
    </ul>
  );
}
