import type { SurfaceSection } from '@zaki/ui';

/** The sections after the ninth have no digit left. */
const LETTERS: Readonly<Record<string, string>> = {
  fiscal: 'F',
  reports: 'R',
  owner: 'P',
  portal: 'C',
};

/** The combination that opens a section from anywhere, by its place in the menu. */
export function sectionCombo({ key }: Pick<SurfaceSection, 'key'>, index: number): string | null {
  const place = index < 9 ? String(index + 1) : LETTERS[key];
  return place === undefined ? null : `Alt+${place}`;
}
