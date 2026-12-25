import type { ReactNode } from 'react';

/** What the full-page forms have in common. */

/** Where a form was opened from, if it is a page of ours. */
export const wayBack = (search: string): string | null => {
  const back = new URLSearchParams(search).get('back');
  return back && /^\/[a-z]/.test(back) ? back : null;
};
/** That page again, told what was created meanwhile. */
export function backWith(search: string, key: string, id: string): string | null {
  const back = wayBack(search);
  return back && `${back}${back.includes('?') ? '&' : '?'}${key}=${id}`;
}

/** One subject of a form: its name at the side, its fields on six columns. */
export function Part({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="border-t border-ink pt-3">
      <legend className="sr-only">{title}</legend>
      <div className="grid gap-x-6 gap-y-3 min-[900px]:grid-cols-[150px_1fr]">
        <p aria-hidden className="text-name leading-tight">
          {title}
        </p>
        <div className="grid grid-cols-2 content-start gap-x-4 gap-y-3 min-[700px]:grid-cols-6">
          {children}
        </div>
      </div>
    </fieldset>
  );
}
export const HALF = 'col-span-2 min-[700px]:col-span-3';
export const THIRD = 'min-[700px]:col-span-2';
export const FULL = 'col-span-2 min-[700px]:col-span-6';

/** Only what was changed. What a person may not touch is then never sent. */
export function changesOf<Body extends object>(before: Body, after: Partial<Body>): Partial<Body> {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof Body]),
    ),
  ) as Partial<Body>;
}
