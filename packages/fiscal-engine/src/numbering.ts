export interface NumberedSeries {
  /** FAC, BL, AV */
  readonly prefix: string;
  /** `MAIN` is not printed. */
  readonly seriesCode: string;
  readonly fiscalYear: number;
  readonly padding: number;
}

/** `FAC-2027-000001`, or `BL-V03-2027-000001` in a van's own series. */
export const formatNumber = (series: NumberedSeries, value: bigint): string =>
  [
    series.prefix,
    ...(series.seriesCode === 'MAIN' ? [] : [series.seriesCode]),
    `${series.fiscalYear}`,
    value.toString().padStart(series.padding, '0'),
  ].join('-');
