import { api, type api as Api } from '@zaki/contracts';
import {
  Box,
  Button,
  buttonClass,
  CheckField,
  CheckList,
  cx,
  DateText,
  ErrorNotice,
  Figure,
  Line,
  Link,
  LoadingLine,
  NetPanel,
  Notice,
  PageHead,
  SelectField,
  useShortcuts,
  useToast,
  Workspace,
  type Check,
} from '@zaki/ui';
import { formatCount } from '@zaki/i18n';
import { useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction } from '../api.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { useCalendar } from '../shared/calendar.js';

type Layout = Api.AttendanceLayout;
type Role = 'badge' | 'date' | 'time' | 'timeOut' | 'none';

/** Clock software in Algeria writes UTF-8, or the Windows page of the language it runs in. */
export function decodeFile(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function ImportAttendance({ month }: { month: string }) {
  const t = useT();
  const toast = useToast();
  const calendar = useCalendar();
  const [, navigate] = useLocation();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ fileName: string; content: string } | null>(null);
  const [over, setOver] = useState(false);
  const [tooBig, setTooBig] = useState(false);
  const back = `/payroll/attendance/${month}`;
  const preview = useAction(api.attendance.preview);
  const send = useAction(api.attendance.import, {
    refresh: [api.attendance.month],
    onDone: (answer) => {
      toast(t('import.done', { count: answer.days }));
      navigate(back);
    },
  });
  useShortcuts([
    {
      combo: 'F2',
      label: t('import.choose'),
      run: () => input.current?.click(),
    },
    {
      combo: 'Escape',
      label: t('action.cancel'),
      run: () => {
        navigate(back);
      },
    },
  ]);
  const read = async (chosen: File | undefined) => {
    if (!chosen) return;
    setTooBig(chosen.size > 1_500_000);
    if (chosen.size > 1_500_000) return;
    const next = { fileName: chosen.name, content: decodeFile(await chosen.arrayBuffer()) };
    setFile(next);
    preview.mutate({ body: { ...next, month } });
  };
  const answer = preview.data;
  const change = (layout: Layout) => {
    if (file) preview.mutate({ body: { ...file, month, layout } });
  };
  const ready = file !== null && answer !== undefined && answer.days > 0 && !preview.isPending;

  const checks: Check[] = answer
    ? [
        ...(answer.missingPunches > 0
          ? [
              {
                key: 'punches',
                tone: 'warn' as const,
                toneLabel: t('check.warning'),
                text: t('import.missingPunches', { count: answer.missingPunches }),
                hint: t('import.missingPunchesHint'),
              },
            ]
          : []),
        ...(answer.rejected > 0
          ? [
              {
                key: 'rejected',
                tone: 'warn' as const,
                toneLabel: t('check.warning'),
                text: t('import.rejected', { count: answer.rejected }),
                hint: t('import.rejectedHint'),
              },
            ]
          : []),
        ...(answer.silent.length > 0
          ? [
              {
                key: 'silent',
                tone: 'warn' as const,
                toneLabel: t('check.warning'),
                text: t('import.silent', { count: answer.silent.length }),
                hint: (
                  <>
                    <bdi>{answer.silent.map((person) => person.name).join(', ')}</bdi>
                    <br />
                    {t('import.silentHint')}
                  </>
                ),
              },
            ]
          : []),
      ]
    : [];

  return (
    <Workspace
      wide
      aside={
        answer && (
          <>
            <Box title={t('import.found')}>
              {answer.period && (
                <p className="mb-1 text-ink2">
                  <DateText value={answer.period.from} /> – <DateText value={answer.period.to} />
                </p>
              )}
              <Line label={t('import.lines')}>{formatCount(answer.rows)}</Line>
              <Line label={t('import.people')}>{formatCount(answer.employees)}</Line>
            </Box>
            {checks.length > 0 && (
              <Box title={t('import.toKnow')}>
                <CheckList checks={checks} />
              </Box>
            )}
            <NetPanel label={t('import.days')} below={t('import.keeps')}>
              {formatCount(answer.days)}
            </NetPanel>
          </>
        )
      }
    >
      <div className="px-6 pt-5 pb-8">
        <PageHead
          title={t('import.title')}
          below={<span className="text-ink2 first-letter:uppercase">{calendar.month(month)}</span>}
          action={
            <Link href={back} className={buttonClass('quiet')}>
              {t('action.cancel')}
            </Link>
          }
        />
        <input
          ref={input}
          type="file"
          accept=".csv,.txt,.dat,text/csv,text/plain"
          aria-label={t('import.choose')}
          className="sr-only"
          onChange={(event) => {
            void read(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <div
          className={cx(
            'mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-2 border-dashed px-5',
            file ? 'py-3' : 'min-h-[180px] flex-col justify-center py-8 text-center',
            over ? 'border-carbon bg-carbon-wash' : 'border-ink3',
          )}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => {
            setOver(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            void read(event.dataTransfer.files[0]);
          }}
        >
          {file ? (
            <p className="min-w-0 flex-1 truncate font-semibold">
              <bdi>{file.fileName}</bdi>
            </p>
          ) : (
            <div>
              <p className="text-[17px] font-semibold">{t('import.drop')}</p>
              <p className="mt-1 max-w-[56ch] text-ink2">{t('import.dropHint')}</p>
            </div>
          )}
          <Button onClick={() => input.current?.click()} combo="F2">
            {t(file ? 'import.other' : 'import.choose')}
          </Button>
        </div>
        {tooBig && (
          <Notice className="mt-4" tone="bad">
            {t('import.tooBig')}
          </Notice>
        )}
        {(preview.error ?? send.error) && (
          <ErrorNotice className="mt-4" error={preview.error ?? send.error} />
        )}
        <div className="mt-4">
          <LoadingLine active={preview.isPending} />
        </div>
        {answer && <Columns answer={answer} onChange={change} />}
        {answer && answer.rejections.length > 0 && <Rejections answer={answer} />}
      </div>
      {ready && (
        <PrimaryAction
          busy={send.isPending}
          onRun={() => {
            send.mutate({ body: { ...file, month, layout: answer.layout } });
          }}
        >
          {t('import.run')}
        </PrimaryAction>
      )}
    </Workspace>
  );
}

/** The first lines of the file, with what each column means above it. */
function Columns({
  answer,
  onChange,
}: {
  answer: Api.AttendancePreview;
  onChange: (layout: Layout) => void;
}) {
  const t = useT();
  const { layout, sample } = answer;
  const { columns } = layout;
  const width = Math.max(...sample.map((cells) => cells.length), 1);
  const roleOf = (index: number): Role =>
    index === columns.badge
      ? 'badge'
      : index === columns.date
        ? 'date'
        : index === columns.time
          ? 'time'
          : index === columns.timeOut
            ? 'timeOut'
            : 'none';
  const roles: Role[] =
    layout.kind === 'DAYS'
      ? ['none', 'badge', 'date', 'time', 'timeOut']
      : ['none', 'badge', 'date', 'time'];
  const assign = (index: number, role: Role) => {
    const next = { ...columns };
    if (index === next.time) next.time = null;
    if (index === next.timeOut) next.timeOut = null;
    if (role !== 'none') next[role] = index;
    onChange({ ...layout, columns: next });
  };
  return (
    <section className="mt-2">
      <h2 className="text-name">{t('import.columns')}</h2>
      <p className="mt-1 max-w-[70ch] text-ink2">{t('import.columnsHint')}</p>
      <div className="my-4 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] items-end gap-4">
        <SelectField
          label={t('import.kind')}
          value={layout.kind}
          options={[
            { value: 'PUNCHES', label: t('import.PUNCHES') },
            { value: 'DAYS', label: t('import.DAYS') },
          ]}
          onChange={(kind) => {
            onChange({
              ...layout,
              kind,
              columns: { ...columns, timeOut: kind === 'DAYS' ? columns.timeOut : null },
            });
          }}
        />
        <SelectField
          label={t('import.dateOrder')}
          value={layout.dateOrder}
          options={[
            { value: 'DMY', label: t('import.DMY') },
            { value: 'YMD', label: t('import.YMD') },
            { value: 'MDY', label: t('import.MDY') },
          ]}
          onChange={(dateOrder) => {
            onChange({ ...layout, dateOrder });
          }}
        />
        <SelectField
          label={t('import.delimiter')}
          value={layout.delimiter === '\t' ? 'tab' : layout.delimiter}
          options={[
            { value: ';', label: t('import.semicolon') },
            { value: ',', label: t('import.comma') },
            { value: 'tab', label: t('import.tab') },
            { value: '|', label: '|' },
          ]}
          onChange={(delimiter) => {
            onChange({ ...layout, delimiter: delimiter === 'tab' ? '\t' : delimiter });
          }}
        />
        <CheckField
          label={t('import.hasHeader')}
          checked={layout.hasHeader}
          onChange={(hasHeader) => {
            onChange({ ...layout, hasHeader });
          }}
        />
      </div>
      <div className="relative overflow-x-auto border-y border-ink">
        <table className="w-full border-separate border-spacing-0" aria-label={t('import.columns')}>
          <thead>
            <tr>
              {Array.from({ length: width }, (_, index) => {
                const role = roleOf(index);
                return (
                  <th key={index} className="border-b border-ink p-1.5 text-start">
                    <select
                      aria-label={t('import.column', { count: index + 1 })}
                      value={role}
                      className={cx(
                        'h-8 w-full min-w-[110px] rounded-paper border px-1.5 text-[13px]',
                        role === 'none'
                          ? 'border-rule text-ink2'
                          : 'border-carbon bg-carbon-wash font-semibold text-carbon-deep',
                      )}
                      onChange={(event) => {
                        assign(index, event.target.value as Role);
                      }}
                    >
                      {roles.map((item) => (
                        <option key={item} value={item}>
                          {t(
                            item === 'time' && layout.kind === 'DAYS'
                              ? 'role.timeIn'
                              : `role.${item}`,
                          )}
                        </option>
                      ))}
                    </select>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sample.slice(0, 7).map((cells, line) => (
              <tr key={line} className={cx(line === 0 && layout.hasHeader && 'text-ink3')}>
                {Array.from({ length: width }, (_, index) => (
                  <td
                    key={index}
                    className={cx(
                      'border-b border-rule2 px-2.5 py-1.5',
                      roleOf(index) === 'none' && 'text-ink3',
                    )}
                  >
                    <Figure>{cells[index] ?? ''}</Figure>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Rejections({ answer }: { answer: Api.AttendancePreview }) {
  const t = useT();
  return (
    <section className="mt-7">
      <h2 className="mb-2 text-name">{t('import.leftOut')}</h2>
      <ul className="border-t border-ink">
        {answer.rejections.slice(0, 50).map((item) => (
          <li
            key={item.line}
            className="grid grid-cols-[64px_minmax(0,1fr)_minmax(0,1.2fr)] gap-4 border-b border-rule2 py-2"
          >
            <span className="text-ink2">
              {t('import.line')} <Figure>{item.line}</Figure>
            </span>
            <span>{t(`rejection.${item.code}`)}</span>
            <span className="truncate text-ink2">
              <Figure>{item.content}</Figure>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
