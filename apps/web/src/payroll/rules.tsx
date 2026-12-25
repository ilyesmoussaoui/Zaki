import { api, type api as Api } from '@zaki/contracts';
import {
  Button,
  DateField,
  DateText,
  Dialog,
  ErrorNotice,
  Facts,
  Figure,
  LoadingLine,
  omit,
  PageHead,
  Section,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { PayrollDesk } from './frame.js';
import { useT } from './messages.js';
import { useCalendar } from '../shared/calendar.js';

/** Hours, holidays and the numbers under which the company declares. */
export function PayrollRules() {
  const query = useApi(api.payrollSetup.get, {});
  return (
    <PayrollDesk>
      {query.data ? (
        <RulesForm key={query.data.version} settings={query.data} />
      ) : (
        <div className="flex-1 bg-sheet p-5">
          {query.error ? (
            <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <LoadingLine active />
          )}
        </div>
      )}
    </PayrollDesk>
  );
}

const TIERS = [50, 75, 100] as const;
const minutes = (typed: string) => (/^\d{1,3}$/.test(typed) ? Number(typed) : -1);
/** 2024 began on a Monday, which gives each weekday its name. */
const weekday = (iso: number) => `2024-01-0${iso}`;

function RulesForm({ settings }: { settings: Api.PayrollSettings }) {
  const t = useT();
  const toast = useToast();
  const calendar = useCalendar();
  const { can } = useSession();
  const [draft, setDraft] = useState(() => ({
    ...omit(settings, 'cnasEmployerNumber', 'cacobatphNumber', 'version'),
    breakMinutes: String(settings.breakMinutes),
    lateToleranceMinutes: String(settings.lateToleranceMinutes),
    cnasPaymentCentre: settings.cnasPaymentCentre ?? '',
  }));
  const [holiday, setHoliday] = useState('');
  const [numbers, setNumbers] = useState(false);
  const set = (change: Partial<typeof draft>) => {
    setDraft({ ...draft, ...change });
  };
  const form = useFormCheck(api.payrollSetup.update.body, {
    ...draft,
    breakMinutes: minutes(draft.breakMinutes),
    lateToleranceMinutes: minutes(draft.lateToleranceMinutes),
    cnasPaymentCentre: draft.cnasPaymentCentre.trim() || null,
    version: settings.version,
  });
  const save = useAction(api.payrollSetup.update, {
    refresh: [api.payrollSetup.get, api.attendance.month, api.payrollDeclarations.das],
    onDone: () => {
      toast(t('rules.saved'));
    },
  });
  const errors = { ...useServerFieldErrors(save.error), ...form.errors };
  const editable = can(api.payrollSetup.update);
  const submit = () => {
    const body = form.check();
    if (body) save.mutate({ body });
  };
  const addHoliday = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(holiday)) return;
    set({ holidays: [...new Set([...draft.holidays, holiday])].sort() });
    setHoliday('');
  };
  const tier = (key: 'overtimeWeekday' | 'overtimeNight' | 'overtimeRestDay') => (
    <SelectField
      label={t(`rules.${key}`)}
      value={String(draft[key]) as '50'}
      options={TIERS.map((value) => ({ value: String(value) as '50', label: `+${value} %` }))}
      onChange={(value) => {
        set({ [key]: Number(value) as (typeof TIERS)[number] });
      }}
    />
  );
  return (
    <form
      noValidate
      className="flex-1 bg-sheet px-6 pt-5 pb-8"
      onSubmit={(event) => {
        event.preventDefault();
        if (editable) submit();
      }}
    >
      <PageHead title={t('page.payroll.rules')} />
      {save.error && <ErrorNotice className="mt-4" error={save.error} />}
      <div className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(380px,100%),1fr))] gap-x-14 gap-y-8">
        <fieldset disabled={!editable}>
          <Section title={t('rules.time')}>
            <p className="pt-4 pb-1.5 text-label text-ink2">{t('rules.restDays')}</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('rules.restDays')}>
              {/* The Algerian week starts on Saturday. */}
              {[6, 7, 1, 2, 3, 4, 5].map((iso) => {
                const off = draft.restDays.includes(iso);
                return (
                  <button
                    key={iso}
                    type="button"
                    aria-pressed={off}
                    className={
                      off
                        ? 'h-9 rounded-paper border border-ink bg-ink px-3 font-semibold text-sheet first-letter:uppercase'
                        : 'h-9 rounded-paper border border-ink3 px-3 first-letter:uppercase hover:bg-well'
                    }
                    onClick={() => {
                      set({
                        restDays: off
                          ? draft.restDays.filter((other) => other !== iso)
                          : [...draft.restDays, iso].sort((a, b) => a - b),
                      });
                    }}
                  >
                    {calendar.weekday(weekday(iso))}
                  </button>
                );
              })}
            </div>
            <div className="mt-5 grid items-start gap-4 sm:grid-cols-2">
              <TextField
                label={t('rules.break')}
                hint={t('rules.breakHint')}
                code
                inputMode="numeric"
                value={draft.breakMinutes}
                error={errors.breakMinutes}
                onChange={(event) => {
                  set({ breakMinutes: event.target.value.replace(/\D/g, '') });
                }}
              />
              <TextField
                label={t('rules.late')}
                hint={t('rules.lateHint')}
                code
                inputMode="numeric"
                value={draft.lateToleranceMinutes}
                error={errors.lateToleranceMinutes}
                onChange={(event) => {
                  set({ lateToleranceMinutes: event.target.value.replace(/\D/g, '') });
                }}
              />
            </div>
          </Section>
          <Section title={t('rules.overtime')} hint={t('rules.overtimeHint')}>
            <div className="grid items-start gap-4 pt-4 sm:grid-cols-3">
              {tier('overtimeWeekday')}
              {tier('overtimeNight')}
              {tier('overtimeRestDay')}
            </div>
          </Section>
        </fieldset>
        <div>
          <Section
            title={t('rules.numbers')}
            action={
              can(api.company.update) && (
                <Button
                  onClick={() => {
                    setNumbers(true);
                  }}
                >
                  {t('action.edit')}
                </Button>
              )
            }
          >
            <Facts
              items={[
                {
                  label: t('missing.cnasEmployerNumber'),
                  value: <Figure>{settings.cnasEmployerNumber ?? '—'}</Figure>,
                },
                {
                  label: t('missing.cacobatphNumber'),
                  value: <Figure>{settings.cacobatphNumber ?? '—'}</Figure>,
                },
              ]}
            />
            <TextField
              className="mt-4 max-w-[230px]"
              label={t('missing.cnasPaymentCentre')}
              hint={t('rules.centreHint')}
              code
              disabled={!editable}
              inputMode="numeric"
              value={draft.cnasPaymentCentre}
              error={errors.cnasPaymentCentre}
              onChange={(event) => {
                set({ cnasPaymentCentre: event.target.value.replace(/\D/g, '').slice(0, 5) });
              }}
            />
          </Section>
          <Section title={t('rules.holidays')} hint={t('rules.holidaysHint')}>
            {editable && (
              <div className="flex items-end gap-3 pt-4">
                <DateField
                  className="w-[170px]"
                  label={t('rules.holiday')}
                  value={holiday}
                  onChange={setHoliday}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    addHoliday();
                  }}
                />
                <Button onClick={addHoliday}>{t('rules.add')}</Button>
              </div>
            )}
            <ul className="mt-3 max-h-[300px] overflow-y-auto border-t border-rule2">
              {draft.holidays.map((date) => (
                <li
                  key={date}
                  className="flex items-baseline justify-between gap-4 border-b border-rule2 py-2"
                >
                  <span>
                    <DateText value={date} className="font-semibold" />{' '}
                    <span className="ms-2 text-ink2">{calendar.weekday(date)}</span>
                  </span>
                  {editable && (
                    <button
                      type="button"
                      className="font-medium text-carbon underline underline-offset-3"
                      onClick={() => {
                        set({ holidays: draft.holidays.filter((other) => other !== date) });
                      }}
                    >
                      {t('action.remove')}
                    </button>
                  )}
                </li>
              ))}
              {draft.holidays.length === 0 && (
                <li className="py-2 text-ink2">{t('rules.noHolidays')}</li>
              )}
            </ul>
          </Section>
        </div>
      </div>
      {editable && (
        <PrimaryAction busy={save.isPending} onRun={submit}>
          {t('action.save')}
        </PrimaryAction>
      )}
      {numbers && (
        <EmployerNumbers
          onClose={() => {
            setNumbers(false);
          }}
        />
      )}
    </form>
  );
}

/** These two belong to the company itself, so they are saved with its other details. */
function EmployerNumbers({ onClose }: { onClose: () => void }) {
  const t = useT();
  const company = useApi(api.company.read, {});
  const [typed, setTyped] = useState<{ cnas?: string; cacobatph?: string }>({});
  const cnas = typed.cnas ?? company.data?.cnasEmployerNumber ?? '';
  const cacobatph = typed.cacobatph ?? company.data?.cacobatphNumber ?? '';
  const save = useAction(api.company.update, {
    refresh: [api.company.read, api.payrollSetup.get, api.payrollDeclarations.das],
    onDone: onClose,
  });
  const errors = useServerFieldErrors(save.error);
  return (
    <Dialog
      title={t('rules.numbers')}
      onClose={onClose}
      onSubmit={() => {
        if (!company.data) return;
        save.mutate({
          body: {
            version: company.data.version,
            cnasEmployerNumber: cnas.trim() || null,
            cacobatphNumber: cacobatph.trim() || null,
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!company.data}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {(company.error ?? save.error) && <ErrorNotice error={company.error ?? save.error} />}
      <TextField
        label={t('missing.cnasEmployerNumber')}
        hint={t('rules.cnasHint')}
        code
        value={cnas}
        error={errors.cnasEmployerNumber}
        onChange={(event) => {
          setTyped({ ...typed, cnas: event.target.value });
        }}
      />
      <TextField
        label={t('missing.cacobatphNumber')}
        hint={t('rules.cacobatphHint')}
        optional
        code
        value={cacobatph}
        error={errors.cacobatphNumber}
        onChange={(event) => {
          setTyped({ ...typed, cacobatph: event.target.value });
        }}
      />
    </Dialog>
  );
}
