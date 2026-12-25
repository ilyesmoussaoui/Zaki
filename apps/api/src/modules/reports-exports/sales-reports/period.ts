/** The days of a report, and the same days of the period before. Pure: `today` comes in. */
export interface Range {
  readonly from: string;
  readonly to: string;
}
export interface ReportPeriod {
  readonly year: string;
  /** What one bar of the chart covers. */
  readonly step: 'day' | 'month';
  readonly range: Range;
  readonly previous: Range;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (year: number, month: number, day: number) => iso(new Date(Date.UTC(year, month, day)));
const min = (a: string, b: string) => (a < b ? a : b);

export function reportPeriodOf(period: string, today: string): ReportPeriod {
  const year = Number(period.slice(0, 4));
  if (period.length === 4) {
    const end = `${period}-12-31`;
    const running = today >= `${period}-01-01` && today < end;
    // On 29 February the year before stops on the 28th.
    const sameDay = today.endsWith('02-29') ? '02-28' : today.slice(5);
    return {
      year: period,
      step: 'month',
      range: { from: `${period}-01-01`, to: running ? today : end },
      previous: { from: `${year - 1}-01-01`, to: `${year - 1}-${running ? sameDay : '12-31'}` },
    };
  }
  const month = Number(period.slice(5)) - 1;
  const from = utc(year, month, 1);
  const end = utc(year, month + 1, 0);
  const running = today >= from && today < end;
  const endBefore = utc(year, month, 0);
  const sameDay = `${endBefore.slice(0, 8)}${today.slice(8)}`;
  return {
    year: period.slice(0, 4),
    step: 'day',
    range: { from, to: running ? today : end },
    // `2026-02-30` sorts after the 28th, so the shorter month simply ends.
    previous: { from: utc(year, month - 1, 1), to: running ? min(sameDay, endBefore) : endBefore },
  };
}
