import { PAPERS, type Paper } from '@zaki/contracts';

/**
 * How this desk prints each kind of paper. It stays on the computer, because it depends on the
 * printers that stand next to it and not on who is signed in.
 */
export interface PrintChoice {
  readonly paper: Paper;
  readonly locale: 'fr' | 'ar';
}

const keyOf = (kind: string) => `zaki.print.${kind}`;
const WITH_VALIDATION = 'zaki.print.withValidation';

export function choiceFor(
  kind: string,
  papers: readonly [Paper, ...Paper[]],
  /** Of the screen, the first time. */
  locale: string,
): PrintChoice {
  const [paper, language] = (localStorage.getItem(keyOf(kind)) ?? '').split(' ');
  return {
    paper: PAPERS.find((item) => item === paper && papers.includes(item)) ?? papers[0],
    locale: language === 'fr' || language === 'ar' ? language : locale === 'ar' ? 'ar' : 'fr',
  };
}
export const keepChoice = (kind: string, { paper, locale }: PrintChoice) => {
  localStorage.setItem(keyOf(kind), `${paper} ${locale}`);
};

/** F9 validates and prints, unless this desk turned the printing off. */
export const printsWithValidation = () => localStorage.getItem(WITH_VALIDATION) !== 'no';
export const setPrintsWithValidation = (on: boolean) => {
  if (on) localStorage.removeItem(WITH_VALIDATION);
  else localStorage.setItem(WITH_VALIDATION, 'no');
};
