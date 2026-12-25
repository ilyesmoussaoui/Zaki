import { api, type api as Api } from '@zaki/contracts';
import {
  Button,
  DateField,
  Dialog,
  ErrorNotice,
  Figure,
  Lookup,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
} from '@zaki/ui';
import { useDeferredValue, useState } from 'react';
import { useAction, useApi } from '../api.js';
import { useEmployeeName } from './employee-name.js';
import { useT } from './messages.js';
import { today } from '../shared/calendar.js';

export const LEAVE_KINDS = [
  'ANNUAL',
  'SICK',
  'MATERNITY',
  'UNPAID',
  'EXCEPTIONAL',
  'RECUPERATION',
] as const satisfies readonly Api.LeaveRequest['kind'][];

export function RequestLeave({
  employeeId,
  onClose,
}: {
  /** Known when the request starts from the person's own file. */
  employeeId?: string;
  onClose: () => void;
}) {
  const t = useT();
  const nameOf = useEmployeeName();
  const [person, setPerson] = useState<Api.EmployeeSummary | null>(null);
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const people = useApi(
    api.employees.list,
    { query: { q } },
    { enabled: q !== '' && person === null, keepPrevious: true },
  );
  const [kind, setKind] = useState<Api.LeaveRequest['kind']>('ANNUAL');
  const [startsOn, setStartsOn] = useState(today());
  const [endsOn, setEndsOn] = useState(today());
  const [note, setNote] = useState('');
  const form = useFormCheck(api.leaves.request.body, {
    employeeId: employeeId ?? person?.id ?? '',
    kind,
    startsOn,
    endsOn,
    note: note.trim() || null,
  });
  const request = useAction(api.leaves.request, {
    refresh: [api.leaves.list, api.attendance.month, api.employees.get],
    onDone: onClose,
  });
  const errors = { ...useServerFieldErrors(request.error), ...form.errors };
  return (
    <Dialog
      title={t('leave.request')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) request.mutate({ body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={request.isPending}>
            {t('leave.record')}
          </Button>
        </>
      }
    >
      {request.error && <ErrorNotice error={request.error} />}
      {employeeId === undefined && (
        <div>
          <p className="mb-1 text-label text-ink2">{t('column.employee')}</p>
          {person ? (
            <p className="flex h-(--control) items-center justify-between gap-3 border-b border-ink font-semibold">
              <bdi>{nameOf(person)}</bdi>
              <button
                type="button"
                className="font-medium text-carbon underline underline-offset-3"
                onClick={() => {
                  setPerson(null);
                }}
              >
                {t('action.edit')}
              </button>
            </p>
          ) : (
            <div className="rounded-paper border border-ink3">
              <Lookup
                fit
                inputClass="px-3"
                autoFocus
                label={t('employee.search')}
                placeholder={t('employee.search')}
                typed={typed}
                onType={setTyped}
                items={people.data?.items}
                loading={people.isFetching}
                itemKey={(item) => item.id}
                columns={[
                  {
                    key: 'code',
                    header: t('field.code'),
                    width: '80px',
                    cell: (item) => <Figure>{item.code}</Figure>,
                  },
                  {
                    key: 'name',
                    header: t('column.employee'),
                    width: '1fr',
                    cell: (item) => <bdi>{nameOf(item)}</bdi>,
                  },
                ]}
                empty={t('employee.none')}
                onChoose={(item) => {
                  setPerson(item);
                  setTyped('');
                }}
              />
            </div>
          )}
          {errors.employeeId && (
            <p role="alert" className="mt-1 text-label text-stamp">
              {t('field.required')}
            </p>
          )}
        </div>
      )}
      <SelectField
        label={t('leave.kind')}
        value={kind}
        options={LEAVE_KINDS.map((value) => ({ value, label: t(`leaveKind.${value}`) }))}
        onChange={setKind}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <DateField
          label={t('leave.first')}
          value={startsOn}
          error={errors.startsOn}
          onChange={setStartsOn}
        />
        <DateField
          label={t('leave.last')}
          value={endsOn}
          error={errors.endsOn}
          onChange={setEndsOn}
        />
      </div>
      <TextField
        label={t('field.note')}
        optional
        value={note}
        error={errors.note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
      <p className="text-ink2">{t('leave.hint')}</p>
    </Dialog>
  );
}
