import type { api } from '@zaki/contracts';

type InstrumentStatus = api.InstrumentStatus;

export type InstrumentDirection = 'RECEIVED' | 'ISSUED';

/** SPEC.md, section 8. */
const RECEIVED: Record<InstrumentStatus, readonly InstrumentStatus[]> = {
  RECU: ['REMIS_EN_BANQUE', 'ENDOSSE', 'RESTITUE', 'ANNULE'],
  REMIS_EN_BANQUE: ['ENCAISSE', 'IMPAYE'],
  ENDOSSE: ['IMPAYE'],
  IMPAYE: ['REMIS_EN_BANQUE', 'RESTITUE'],
  ENCAISSE: [],
  RESTITUE: [],
  ANNULE: [],
};

/** Our own check in a supplier's hands. `RECU` means given and not debited yet. */
const ISSUED: Record<InstrumentStatus, readonly InstrumentStatus[]> = {
  RECU: ['ENCAISSE', 'IMPAYE', 'ANNULE'],
  REMIS_EN_BANQUE: [],
  ENDOSSE: [],
  IMPAYE: [],
  ENCAISSE: [],
  RESTITUE: [],
  ANNULE: [],
};

export const nextStatuses = (
  direction: InstrumentDirection,
  status: InstrumentStatus,
): readonly InstrumentStatus[] => (direction === 'RECEIVED' ? RECEIVED : ISSUED)[status];

export const mayBecome = (
  instrument: { readonly direction: InstrumentDirection; readonly status: InstrumentStatus },
  to: InstrumentStatus,
): boolean => nextStatuses(instrument.direction, instrument.status).includes(to);
