import type { api, ResponseOf } from '@zaki/contracts';

/** Answers of the API that several of these screens share. */
export type G50Month = ResponseOf<typeof api.g50.year>['months'][number];
export type G50Return = ResponseOf<typeof api.g50.get>;
export type StatementRow = ResponseOf<typeof api.etat104.rows>['items'][number];
export type YearStatement = ResponseOf<typeof api.etat104.get>;
export type MonthStatement = ResponseOf<typeof api.clientStatements.get>;
export type Report = ResponseOf<typeof api.integrity.report>;
export type Chain = ResponseOf<typeof api.integrity.state>['chains'][number];
export type Pack = ResponseOf<typeof api.auditPacks.get>;
