import { platform } from '@zaki/contracts';
import {
  Button,
  Chip,
  EmptyState,
  ErrorNotice,
  InstantText,
  Link,
  LoadingLine,
  PageHead,
  textLink,
} from '@zaki/ui';
import { formatAmount, formatDate, formatInstant } from '@zaki/i18n';
import type { z } from 'zod';
import { useApiPages } from '../api.js';
import { useT, type T } from '../messages.js';
import { nameOf } from './tenant/change-summary.js';

type Entry = z.output<typeof platform.platformAudit.list.response>['items'][number];

export function AuditScreen() {
  const t = useT();
  return (
    <div className="px-7 pt-6 pb-10">
      <PageHead title={t('nav.audit')} />
      <p className="mt-2 mb-5 max-w-[70ch] text-ink2">{t('audit.hint')}</p>
      <AuditList />
    </div>
  );
}

/** `super-admin.tenant.suspended` → "Client suspendu", or the code when we have no words. */
function actionText(t: T, action: string): string {
  const key = `audit.${action.split('.').slice(1).join('.')}`;
  return t.has(key) ? t(key) : action;
}

export function AuditList({ tenantId }: { tenantId?: string }) {
  const t = useT();
  const list = useApiPages(platform.platformAudit.list, {
    query: tenantId ? { tenantId } : {},
  });
  if (list.error) return <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />;
  if (list.items?.length === 0) {
    return <EmptyState title={t('audit.empty')}>{t('audit.emptyHint')}</EmptyState>;
  }
  return (
    <>
      <LoadingLine active={list.isFetching} />
      <ol className="border-t border-ink">
        {list.items?.map((entry) => {
          const changes = changesOf(t, entry);
          return (
            <li
              key={entry.id}
              className="grid grid-cols-[130px_minmax(0,1fr)] gap-x-5 gap-y-1 border-b border-rule2 py-3 md:grid-cols-[130px_minmax(0,1.2fr)_minmax(0,1.6fr)]"
            >
              <InstantText value={entry.at} className="text-ink2" />
              <div>
                <p className="font-semibold">{actionText(t, entry.action)}</p>
                <p className="text-[13px] text-ink2">{entry.actor ?? t('audit.system')}</p>
                {!tenantId && entry.tenantId && (
                  <Link href={`/tenants/${entry.tenantId}`} className={`${textLink} text-[13px]`}>
                    {entry.tenantName ?? entry.tenantId.slice(0, 8)}
                  </Link>
                )}
              </div>
              <div className="col-start-2 min-w-0 md:col-start-3">
                {entry.reason && <p>{entry.reason}</p>}
                {changes.length > 0 && (
                  <ul className="mt-1 flex flex-wrap gap-1.5">
                    {changes.map((change) => (
                      <li key={change.path}>
                        <Chip>
                          <span className="max-w-[460px] truncate">{change.text}</span>
                        </Chip>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {list.hasNextPage && (
        <Button
          className="mt-4"
          busy={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('action.loadMore')}
        </Button>
      )}
    </>
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The words we have for a recorded value, or the value itself. */
function show(t: T, value: unknown): string {
  if (value === undefined || value === null) return t('value.none');
  const text = String(value as string | number | boolean);
  if (/^-?\d+\.\d{4}$/.test(text)) return formatAmount(text);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return formatDate(text);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return formatInstant(text);
  const key = [
    'status',
    'payment',
    'method',
    'audit.value',
    'value',
    'preset',
    'role',
    'cycle',
    'new.start',
  ]
    .map((group) => `${group}.${text}`)
    .find((candidate) => t.has(candidate));
  return key && t.has(key) ? t(key) : text;
}
function fieldName(t: T, path: string): string {
  const key = [`audit.field.${path}`, `quota.${path}`].find((candidate) => t.has(candidate));
  return key && t.has(key) ? t(key) : nameOf(t, path);
}

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];

/**
 * What an entry changed, in words. Fingerprints and nested values stay out of the screen:
 * the journal keeps them, and nobody reads them.
 */
function changesOf(t: T, { before, after }: Entry) {
  const [old, next] = [isRecord(before) ? before : {}, isRecord(after) ? after : {}];
  const line = (path: string, was: unknown, now: unknown) => ({
    path,
    text:
      was == null
        ? t('audit.set', { field: fieldName(t, path), after: show(t, now) })
        : t('audit.change', {
            field: fieldName(t, path),
            before: show(t, was),
            after: show(t, now),
          }),
  });
  const quotas = (Array.isArray(next.quotasChanged) ? next.quotasChanged : []).flatMap(
    (item: unknown) => (isRecord(item) ? [item] : []),
  );
  return [
    ...names(next.turnedOff).map((key) => ({
      path: key,
      text: t('change.off', { name: nameOf(t, key) }),
    })),
    ...names(next.turnedOn).map((key) => ({
      path: key,
      text: t('change.on', { name: nameOf(t, key) }),
    })),
    ...quotas.map((quota) =>
      line(
        String(quota.quota),
        quota.before ?? t('state.unlimited'),
        quota.after ?? t('state.unlimited'),
      ),
    ),
    ...[...new Set([...Object.keys(old), ...Object.keys(next)])]
      .filter(
        (path) =>
          !/sha256$|Id$|^approvedBy$/i.test(path) &&
          typeof (next[path] ?? old[path] ?? {}) !== 'object' &&
          // An action records only what it set, so a value it leaves out has not gone.
          path in next &&
          old[path] !== next[path],
      )
      .map((path) => line(path, old[path], next[path])),
  ];
}
