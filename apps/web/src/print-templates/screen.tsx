import {
  api,
  PAPERS_OF_KIND,
  TEMPLATE_KINDS,
  type Paper,
  type ResponseOf,
  type TemplateKind,
} from '@zaki/contracts';
import { DateText, ErrorNotice, Link, LoadingLine, textLink } from '@zaki/ui';
import { algiersDate } from '@zaki/i18n';
import { useRoute } from 'wouter';
import { useApi } from '../api.js';
import { SettingsSheet } from '../screens/settings-tabs.js';
import { useSession } from '../session.js';
import { TemplatePage } from './editor.js';
import { useT } from './messages.js';

export const TEMPLATES = '/settings/templates';
type Template = ResponseOf<typeof api.printTemplates.list>['items'][number];

export function PrintTemplatesScreen() {
  const [, params] = useRoute(`${TEMPLATES}/:id`);
  return params ? <TemplatePage key={params.id} id={params.id} /> : <TemplateList />;
}

/** Every document on every paper, with the layout that will print it. */
function TemplateList() {
  const t = useT();
  const list = useApi(api.printTemplates.list, {});
  return (
    <SettingsSheet>
      <p className="mb-5 max-w-[78ch] text-ink2">{t('list.intro')}</p>
      <LoadingLine active={list.isFetching} />
      {list.error && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && (
        <div className="relative overflow-x-auto">
          <table aria-label={t('list.label')} className="w-full min-w-[680px] border-collapse">
            <thead>
              <tr>
                {(['document', 'paper', 'inUse', 'others'] as const).map((key) => (
                  <th
                    key={key}
                    scope="col"
                    className="h-[30px] border-y border-ink pe-4 text-start text-label font-medium text-ink2"
                  >
                    {t(`list.${key}`)}
                  </th>
                ))}
                <th scope="col" className="border-y border-ink">
                  <span className="sr-only">{t('list.create')}</span>
                </th>
              </tr>
            </thead>
            {TEMPLATE_KINDS.map((kind) => (
              <KindRows
                key={kind}
                kind={kind}
                templates={list.data.items.filter((item) => item.kind === kind)}
              />
            ))}
          </table>
        </div>
      )}
    </SettingsSheet>
  );
}

function KindRows({ kind, templates }: { kind: TemplateKind; templates: readonly Template[] }) {
  const t = useT();
  const { can } = useSession();
  const papers = PAPERS_OF_KIND[kind];
  return (
    <tbody className="border-b border-ink3">
      {papers.map((paper, index) => {
        const mine = templates.filter((item) => item.paper === paper);
        const used = inUse(mine);
        const others = mine.filter((item) => item !== used);
        return (
          <tr key={paper} className="hover:bg-well">
            {index === 0 && (
              <th
                scope="rowgroup"
                rowSpan={papers.length}
                className="bg-sheet py-2.5 pe-4 text-start align-top font-semibold"
              >
                {t(`kind.${kind}`)}
              </th>
            )}
            <td className={cell(index)}>{t(`paper.${paper}`)}</td>
            <td className={cell(index)}>
              {used ? (
                <TemplateLink template={used} />
              ) : (
                <span className="text-ink2">{t('list.standard')}</span>
              )}
            </td>
            <td className={cell(index)}>
              <span className="flex flex-wrap gap-x-4">
                {others.map((item) => (
                  <TemplateLink key={item.id} template={item} />
                ))}
              </span>
            </td>
            <td className={`${cell(index)} pe-0! text-end`}>
              {can(api.printTemplates.create) && (
                <Link
                  href={newTemplate(kind, paper)}
                  className="text-ink2 underline underline-offset-3 hover:text-carbon"
                  aria-label={t('list.createFor', {
                    document: t(`kind.${kind}`),
                    paper: t(`paper.${paper}`),
                  })}
                >
                  {t('list.create')}
                </Link>
              )}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}
const cell = (index: number) => `h-11 pe-4 ${index === 0 ? '' : 'border-t border-rule2'}`;

/** A company's own default comes before the one shared by all. Same rule as the API. */
const inUse = (templates: readonly Template[]) => {
  const defaults = templates.filter((item) => item.isDefault);
  return defaults.find((item) => item.dossierId !== null) ?? defaults[0];
};

function TemplateLink({ template }: { template: Template }) {
  return (
    <span className="whitespace-nowrap">
      <Link href={`${TEMPLATES}/${template.id}`} className={`${textLink} font-semibold`}>
        <bdi>{template.name}</bdi>
      </Link>{' '}
      <span className="text-label text-ink2">
        <DateText value={algiersDate(new Date(template.updatedAt))} />
      </span>
    </span>
  );
}

export const newTemplate = (kind: TemplateKind, paper: Paper, from?: string) =>
  `${TEMPLATES}/new?kind=${kind}&paper=${paper}${from ? `&from=${from}` : ''}`;
