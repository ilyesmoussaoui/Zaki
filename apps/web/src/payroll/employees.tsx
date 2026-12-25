import { api, type api as Api } from '@zaki/contracts';
import {
  Amount,
  Button,
  Chip,
  DataTable,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  PageHead,
  SearchField,
  Segmented,
  type Column,
} from '@zaki/ui';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { EditEmployee, NewEmployee } from './employee-form.js';
import { EmployeeFile } from './employee.js';
import { PayrollDesk } from './frame.js';
import { useT } from './messages.js';
import { today } from './period.js';

const HOME = '/payroll/employees';

export function Employees() {
  const [, file] = useRoute(`${HOME}/:id`);
  const [, edit] = useRoute(`${HOME}/:id/edit`);
  const id = edit?.id ?? file?.id;
  return (
    <PayrollDesk>
      {id === 'new' ? (
        <NewEmployee />
      ) : edit ? (
        <EditEmployee key={edit.id} id={edit.id} />
      ) : id ? (
        <EmployeeFile key={id} id={id} />
      ) : (
        <Directory />
      )}
    </PayrollDesk>
  );
}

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

type Status = 'PRESENT' | 'LEFT' | 'ALL';

function Directory() {
  const t = useT();
  const nameOf = useEmployeeName();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState<Status>('PRESENT');
  const q = useDeferredValue(typed.trim());
  const list = useApiPages(api.employees.list, { query: { status, ...(q ? { q } : {}) } });
  const counts = list.data?.pages[0] as { present: number; left: number } | undefined;
  // Without the right to see salaries the whole column goes, not only its figures.
  const paid = list.items?.some((person) => person.baseSalary !== null);

  const columns: Column<Api.EmployeeSummary>[] = [
    {
      key: 'name',
      header: t('column.employee'),
      share: 2.6,
      cell: (person) => <bdi>{nameOf(person)}</bdi>,
    },
    {
      key: 'code',
      header: t('field.code'),
      share: 0.9,
      cell: (person) => <Figure>{person.code}</Figure>,
    },
    {
      key: 'job',
      header: t('field.jobTitle'),
      share: 2.1,
      cell: (person) => person.jobTitle && <bdi>{person.jobTitle}</bdi>,
    },
    {
      key: 'department',
      header: t('field.department'),
      share: 1.4,
      cell: (person) => person.department && <bdi>{person.department}</bdi>,
    },
    {
      key: 'contract',
      header: t('field.contract'),
      share: 1.9,
      cell: (person) => <ContractChip person={person} />,
    },
    {
      key: 'hired',
      header: t('field.hiredOn'),
      share: 1.1,
      cell: (person) => <DateText value={person.hiredOn} />,
    },
    {
      key: 'file',
      header: t('employee.fileState'),
      share: 1.4,
      cell: (person) =>
        person.missing.length > 0 ? (
          <Chip tone="warn">{t('employee.toComplete', { count: person.missing.length })}</Chip>
        ) : (
          <span className="text-ok">{t('employee.complete')}</span>
        ),
    },
    ...(paid
      ? [
          {
            key: 'salary',
            header: t('field.baseSalary'),
            share: 1.3,
            figure: true,
            cell: (person: Api.EmployeeSummary) =>
              person.baseSalary && <Amount value={person.baseSalary} />,
          },
        ]
      : []),
  ];
  return (
    <div className="flex-1 bg-sheet px-6 pt-5 pb-8">
      <PageHead title={t('page.payroll.employees')} />
      <div className="mt-4 mb-4 flex flex-wrap items-center gap-3">
        <SearchField label={t('employee.search')} value={typed} onChange={setTyped} />
        <Segmented
          label={t('employee.status')}
          value={status}
          options={[
            {
              value: 'PRESENT',
              label: `${t('employee.present')}${counts ? ` (${counts.present})` : ''}`,
            },
            { value: 'LEFT', label: `${t('employee.left')}${counts ? ` (${counts.left})` : ''}` },
            { value: 'ALL', label: t('employee.all') },
          ]}
          onChange={setStatus}
        />
      </div>
      {list.error ? (
        <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <DataTable
          minWidth={980}
          label={t('page.payroll.employees')}
          columns={columns}
          rows={list.items}
          rowKey={(person) => person.id}
          rowHref={(person) => `${HOME}/${person.id}`}
          loading={list.isFetching}
          empty={<EmptyState title={t('employee.none')}>{t('employee.noneHint')}</EmptyState>}
        />
      )}
      {list.hasNextPage && (
        <Button
          className="mt-4"
          busy={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('action.loadMore')}
        </Button>
      )}
      {can(api.employees.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${HOME}/new`);
          }}
        >
          {t('employee.new')}
        </PrimaryAction>
      )}
    </div>
  );
}
