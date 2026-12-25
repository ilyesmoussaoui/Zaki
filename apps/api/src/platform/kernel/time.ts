const algiers = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Algiers',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The calendar date in Algiers, `YYYY-MM-DD`. A sale at 23:30 UTC belongs to the next day. */
export const fiscalDateOf = (instant: Date): string => algiers.format(instant);
