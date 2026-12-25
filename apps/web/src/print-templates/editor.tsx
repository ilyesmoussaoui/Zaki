import {
  api,
  PAPERS_OF_KIND,
  TEMPLATE_KINDS,
  type Paper,
  type ResponseOf,
  type TemplateIssue,
  type TemplateKind,
} from '@zaki/contracts';
import {
  Button,
  Chip,
  ErrorNotice,
  LoadingLine,
  Segmented,
  useLocale,
  useShortcuts,
  useToast,
} from '@zaki/ui';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { newTemplate, TEMPLATES } from './addresses.js';
import { CodeArea, type CodeAreaHandle } from './code-area.js';
import { FieldPicker, snippetOf } from './field-picker.js';
import { useT } from './messages.js';
import { PagePreview } from './preview.js';
import { SettingsDialog, type TemplateDetail, type TemplateSettings } from './settings-dialog.js';

interface Source {
  html: string;
  css: string;
}
type Starter = ResponseOf<typeof api.printTemplates.starter>;

/** Opens a saved layout, or a new one started from the standard or from another layout. */
export function TemplatePage({ id }: { id: string }) {
  const isNew = id === 'new';
  const [asked] = useState(() => readAddress(window.location.search));
  const from = isNew ? asked.from : id;
  const template = useApi(
    api.printTemplates.get,
    { params: { id: from ?? '' } },
    { enabled: from !== null },
  );
  const kind = from === null ? asked.kind : template.data?.kind;
  const paper = from === null ? asked.paper : template.data?.paper;
  const starter = useApi(
    api.printTemplates.starter,
    { query: { kind: kind ?? 'FACTURE', paper: paper ?? 'A4' } },
    { enabled: kind !== undefined },
  );
  const error = template.error ?? starter.error;
  if (error) {
    return (
      <div className="flex-1 bg-sheet p-5">
        <ErrorNotice error={error} />
      </div>
    );
  }
  if (!starter.data || !kind || !paper || (from !== null && !template.data)) {
    return (
      <div className="flex-1 bg-sheet">
        <LoadingLine active />
      </div>
    );
  }
  const { html, css } = template.data ?? starter.data;
  return (
    <Editor
      kind={kind}
      paper={paper}
      start={{ html, css }}
      fields={starter.data.fields}
      template={isNew ? null : (template.data ?? null)}
      copied={isNew ? (template.data?.name ?? null) : null}
    />
  );
}

function readAddress(search: string): { kind: TemplateKind; paper: Paper; from: string | null } {
  const query = new URLSearchParams(search);
  const kind = TEMPLATE_KINDS.find((item) => item === query.get('kind')) ?? 'FACTURE';
  const papers = PAPERS_OF_KIND[kind];
  const paper = papers.find((item) => item === query.get('paper')) ?? papers[0] ?? 'A4';
  return { kind, paper, from: query.get('from') };
}

/** The value once the typing has paused. */
function useSettled<Value>(value: Value, delay: number): Value {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);
  return settled;
}

const REFRESH = [api.printTemplates.list, api.printTemplates.get];

function Editor({
  kind,
  paper,
  start,
  fields,
  template,
  copied,
}: {
  kind: TemplateKind;
  paper: Paper;
  start: Source;
  fields: Starter['fields'];
  template: TemplateDetail | null;
  copied: string | null;
}) {
  const t = useT();
  const toast = useToast();
  const { locale } = useLocale();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [saved, setSaved] = useState(start);
  const [source, setSource] = useState(start);
  const [part, setPart] = useState<'html' | 'css'>('html');
  const [language, setLanguage] = useState(locale === 'ar' ? 'ar' : 'fr');
  const [open, setOpen] = useState<'leave' | 'settings' | null>(null);
  const code = useRef<CodeAreaHandle>(null);
  const [target, setTarget] = useState<number | null>(null);
  const isDirty = source.html !== saved.html || source.css !== saved.css;
  const mayEdit = can(api.printTemplates.publish);

  const settled = useSettled(source, 400);
  const preview = useApi(
    api.printTemplates.preview,
    { body: { kind, paper, ...settled, locale: language === 'ar' ? 'ar' : 'fr' } },
    { keepPrevious: true },
  );
  const issues = preview.data?.issues ?? [];
  // While something is wrong, the last page that was right stays in view.
  const [lastPage, setLastPage] = useState<string | null>(null);
  const page = preview.data?.page ?? null;
  if (page !== null && page !== lastPage) setLastPage(page);

  const publish = useAction(api.printTemplates.publish, {
    refresh: REFRESH,
    onDone: ({ html, css }) => {
      setSaved({ html, css });
      toast(t('edit.published'));
    },
  });
  const create = useAction(api.printTemplates.create, {
    refresh: REFRESH,
    onDone: ({ id }) => {
      toast(t('edit.published'));
      navigate(`${TEMPLATES}/${id}`, { replace: true });
    },
  });
  const update = useAction(api.printTemplates.update, {
    refresh: REFRESH,
    onDone: () => {
      setOpen(null);
      toast(t('settings.saved'));
    },
  });
  const archive = useAction(api.printTemplates.archive, {
    refresh: [api.printTemplates.list],
    onDone: () => {
      toast(t('settings.archived'));
      navigate(TEMPLATES, { replace: true });
    },
  });

  const run = () => {
    if (issues.length > 0) {
      const [first] = issues;
      if (first) show(first);
    } else if (!template) setOpen('settings');
    else if (isDirty) {
      publish.mutate({
        params: { id: template.id },
        body: { ...source, version: template.version },
      });
    }
  };
  const save = (settings: TemplateSettings) => {
    if (!template) create.mutate({ body: { kind, paper, ...source, ...settings } });
    else {
      const { name, isDefault } = settings;
      update.mutate({
        params: { id: template.id },
        body: { name, isDefault, version: template.version },
      });
    }
  };
  const leave = () => {
    if (isDirty) setOpen('leave');
    else navigate(TEMPLATES);
  };
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);

  const show = (issue: TemplateIssue) => {
    setPart(issue.source);
    // The other part is not on screen yet.
    setTarget(issue.line ?? 1);
  };
  useEffect(() => {
    if (target === null) return;
    code.current?.goTo(target);
    setTarget(null);
  }, [target, part]);

  const lists = fields.filter((field) => field.use === 'list').map((field) => field.path);
  const marked = new Set(
    issues.flatMap((issue) => (issue.source === part && issue.line !== null ? [issue.line] : [])),
  );
  const title = template?.name ?? copied ?? t('edit.new');

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-sheet">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-ink px-6 py-4">
        <div className="min-w-0">
          <h1 className="truncate text-title leading-tight">
            <bdi>{title}</bdi>
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-ink2">
            <span>
              {t(`kind.${kind}`)} · {t(`paper.${paper}`)}
              {template && ` · ${t('edit.version', { n: template.versionNo })}`}
            </span>
            {template?.isDefault && <Chip tone="ok">{t('edit.default')}</Chip>}
            {template?.dossierId === null && <Chip>{t('edit.shared')}</Chip>}
            {isDirty && <Chip tone="warn">{t('edit.unsaved')}</Chip>}
          </div>
        </div>
        {template && mayEdit && (
          <Button
            onClick={() => {
              setOpen('settings');
            }}
          >
            {t('edit.settings')}
          </Button>
        )}
      </header>
      {publish.error && <ErrorNotice className="mx-6 mt-3" error={publish.error} />}

      <div className="grid min-h-0 gap-x-4 gap-y-5 px-6 pt-4 pb-5 min-[1100px]:h-[max(440px,calc(100dvh-286px))] min-[1100px]:grid-cols-[minmax(0,1.15fr)_250px_minmax(0,1fr)]">
        <section className="flex min-h-0 flex-col gap-2">
          <Segmented
            label={t('edit.part')}
            value={part}
            options={[
              { value: 'html', label: t('edit.html') },
              { value: 'css', label: t('edit.css') },
            ]}
            onChange={setPart}
          />
          <CodeArea
            key={part}
            ref={code}
            label={t(`edit.${part}`)}
            value={source[part]}
            readOnly={!mayEdit}
            marked={marked}
            onChange={(value) => {
              setSource((current) => ({ ...current, [part]: value }));
            }}
          />
          <Issues
            issues={issues}
            onShow={show}
            onInsert={(path) => {
              code.current?.insert(snippetOf({ path, use: 'text' }, lists));
            }}
            canInsert={part === 'html' && mayEdit}
          />
        </section>

        <section
          aria-label={t('fields.title')}
          className="flex min-h-0 flex-col max-[1099px]:max-h-[340px]"
        >
          <h2 className="mb-2 flex h-7 items-center font-semibold">{t('fields.title')}</h2>
          <FieldPicker
            fields={fields}
            onInsert={(snippet) => {
              if (!mayEdit) return;
              if (part === 'html') code.current?.insert(snippet);
              else setPart('html');
            }}
          />
        </section>

        <section className="flex min-h-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 className="text-label text-ink2">{t('preview.title')}</h2>
            <Segmented
              label={t('preview.language')}
              value={language}
              options={[
                { value: 'fr', label: t('language.fr'), lang: 'fr' },
                { value: 'ar', label: t('language.ar'), lang: 'ar' },
              ]}
              onChange={setLanguage}
            />
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <LoadingLine active={preview.isFetching} />
            {preview.error ? (
              <ErrorNotice error={preview.error} onRetry={() => void preview.refetch()} />
            ) : lastPage === null ? (
              <p className="p-4 text-ink2">{issues.length > 0 && t('preview.waiting')}</p>
            ) : (
              <PagePreview page={lastPage} paper={paper} title={t('preview.title')} />
            )}
            {issues.length > 0 && lastPage !== null && (
              <p className="absolute inset-x-0 bottom-0 bg-warn-wash px-3 py-1.5 text-label font-medium text-warn">
                {t('preview.stale')}
              </p>
            )}
          </div>
        </section>
      </div>

      {mayEdit && (isDirty || !template) && (
        <PrimaryAction busy={publish.isPending || create.isPending} onRun={run}>
          {t('edit.publish')}
        </PrimaryAction>
      )}
      {open === 'leave' && (
        <ConfirmDialog
          danger
          title={t('edit.leave')}
          confirm={t('edit.leaveYes')}
          onClose={() => {
            setOpen(null);
          }}
          onConfirm={() => {
            navigate(TEMPLATES);
          }}
        >
          <p>{t('edit.leaveText')}</p>
        </ConfirmDialog>
      )}
      {open === 'settings' && (
        <SettingsDialog
          template={template}
          suggested={copied ? `${copied} 2` : `${t(`kind.${kind}`)} ${t(`paper.${paper}`)}`}
          error={create.error ?? update.error ?? archive.error}
          busy={create.isPending || update.isPending || archive.isPending}
          onSave={save}
          onClose={() => {
            setOpen(null);
          }}
          {...(template
            ? {
                onArchive: () => {
                  archive.mutate({
                    params: { id: template.id },
                    body: { version: template.version },
                  });
                },
              }
            : {})}
          {...(template && !isDirty
            ? {
                onCopy: () => {
                  navigate(newTemplate(kind, paper, template.id));
                },
              }
            : {})}
        />
      )}
    </div>
  );
}

function Issues({
  issues,
  canInsert,
  onShow,
  onInsert,
}: {
  issues: readonly TemplateIssue[];
  canInsert: boolean;
  onShow: (issue: TemplateIssue) => void;
  onInsert: (path: string) => void;
}) {
  const t = useT();
  if (issues.length === 0) return null;
  return (
    <section aria-live="polite" className="shrink-0">
      <h2 className="border-b border-ink pb-1 text-label font-semibold text-stamp">
        {t('issues.title', { count: issues.length })}
      </h2>
      <ul className="max-h-[132px] overflow-y-auto">
        {issues.map((issue, index) => {
          // Any one of several fields may satisfy the law.
          const missing =
            issue.code === 'LEGAL_FIELD_MISSING' ? issue.detail.split('|')[0] : undefined;
          return (
            <li
              key={`${issue.code} ${issue.detail} ${index}`}
              className="flex items-baseline justify-between gap-4 border-b border-rule2 py-1.5"
            >
              <span className="min-w-0 break-words">
                {t(`issue.${issue.code}`, {
                  // Code reads left to right inside an Arabic sentence too.
                  detail: `\u2066${issue.detail.replaceAll('|', ' / ')}\u2069`,
                })}
              </span>
              {missing !== undefined && canInsert ? (
                <Button
                  variant="quiet"
                  className="h-6! shrink-0"
                  onClick={() => {
                    onInsert(missing);
                  }}
                >
                  {t('issues.insert')}
                </Button>
              ) : (
                issue.line !== null && (
                  <Button
                    variant="quiet"
                    className="h-6! shrink-0"
                    aria-label={t('issues.go', { n: issue.line })}
                    onClick={() => {
                      onShow(issue);
                    }}
                  >
                    {t('issues.line', { n: issue.line })}
                  </Button>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
