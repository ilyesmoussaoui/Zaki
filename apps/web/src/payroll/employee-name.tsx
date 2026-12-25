import type { api as Api } from '@zaki/contracts';
import { Chip, DateText } from '@zaki/ui';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';
import { today } from '../shared/calendar.js';

export const useEmployeeName = () => {
  const name = useNames();
  return (
    person: Pick<Api.EmployeeSummary, 'lastName' | 'firstName' | 'lastNameAr' | 'firstNameAr'>,
  ): string =>
    name(
      `${person.lastName} ${person.firstName}`,
      person.lastNameAr && person.firstNameAr ? `${person.lastNameAr} ${person.firstNameAr}` : null,
    );
};

/** A contract about to end needs a decision, so it says so two months ahead. */
export function ContractChip({
  person,
}: {
  person: Pick<Api.EmployeeSummary, 'contractType' | 'contractEndsOn' | 'leftOn'>;
}) {
  const t = useT();
  if (person.leftOn)
    return (
      <Chip>
        {t('employee.leftOn')} <DateText value={person.leftOn} />
      </Chip>
    );
  if (!person.contractType) return <Chip tone="bad">{t('issue.no_contract')}</Chip>;
  const soon = new Date(`${today()}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + 60);
  const ending =
    person.contractEndsOn !== null && person.contractEndsOn <= soon.toISOString().slice(0, 10);
  return (
    <Chip tone={ending ? 'warn' : 'mute'}>
      {t(`contract.${person.contractType}`)}
      {person.contractEndsOn && (
        <>
          {t('list.comma')}
          <DateText value={person.contractEndsOn} />
        </>
      )}
    </Chip>
  );
}
