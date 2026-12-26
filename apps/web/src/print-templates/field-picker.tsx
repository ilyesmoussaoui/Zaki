import type { api, ResponseOf } from '@zaki/contracts';
import { Chip, SearchField } from '@zaki/ui';
import { useState } from 'react';
import { fold } from '../messages.js';
import { CODE_FONT } from './code-area.js';
import { useT, type T } from './messages.js';

type Field = ResponseOf<typeof api.printTemplates.starter>['fields'][number];

const GROUPS = {
  document: 'group.document',
  seller: 'group.seller',
  company: 'group.seller',
  buyer: 'group.buyer',
  customer: 'group.buyer',
  partner: 'group.partner',
  lines: 'group.lines',
  taxes: 'group.taxes',
  words: 'group.words',
  payment: 'group.payment',
  transport: 'group.transport',
  custom: 'group.custom',
  customFields: 'group.custom',
  deposits: 'group.deposits',
  cash: 'group.cash',
} as const satisfies Record<string, Parameters<T>[0]>;
/** Totals stand alone in the data, but people look for them next to the taxes. */
const TOTALS =
  /^(total|linesTotal|globalDiscount|stamp|net|prepaid|leftToPay|prepayments|exemptions|hasDiscounts)/;
const DELIVERY = /^(delivery|from$|to$|route$|tourNumber$)/;

function groupOf(path: string): (typeof GROUPS)[keyof typeof GROUPS] {
  const [first = ''] = path.split('.');
  if (Object.hasOwn(GROUPS, first)) return GROUPS[first as keyof typeof GROUPS];
  if (TOTALS.test(path)) return 'group.taxes';
  return DELIVERY.test(first) ? 'group.transport' : 'group.document';
}
const SLOTS = ['logo', 'proof', 'signatures'] as const;

/** What to write in the template for a field. */
export function snippetOf({ path, use }: Pick<Field, 'path' | 'use'>, lists: readonly string[]) {
  if (use === 'condition') return ` data-if="${path}"`;
  // Inside a repeated element, its fields are named alone.
  const list = lists
    .filter((item) => path.startsWith(`${item}.`))
    .sort((a, b) => b.length - a.length)[0];
  const local = list ? path.slice(list.length + 1) : path;
  return use === 'list' ? `<p data-each="${local}"></p>` : `{{${local}}}`;
}

export function FieldPicker({
  fields,
  onInsert,
}: {
  fields: readonly Field[];
  onInsert: (snippet: string) => void;
}) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const words = fold(typed).split(/\s+/).filter(Boolean);
  const isFound = (...texts: (string | null)[]) => {
    const text = fold(texts.join(' '));
    return words.every((word) => text.includes(word));
  };
  const lists = fields.filter((field) => field.use === 'list').map((field) => field.path);
  const found = fields.filter((field) =>
    isFound(
      field.path,
      field.example,
      t(groupOf(field.path)),
      field.isLegal ? t('fields.legal') : null,
    ),
  );
  const groups = Map.groupBy(found, (field) => groupOf(field.path));
  const slots = SLOTS.filter((slot) => isFound(slot, t(`slot.${slot}`), t('group.blocks')));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex">
        <SearchField label={t('fields.search')} value={typed} onChange={setTyped} />
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {found.length === 0 && slots.length === 0 && (
          <p className="py-2 text-ink2">{t('fields.none')}</p>
        )}
        {[...groups].map(([group, items]) => (
          <Group key={group} title={t(group)}>
            {items.map((field) => (
              <Item
                key={field.path}
                code={field.path}
                note={
                  field.use === 'list'
                    ? t('fields.list')
                    : field.use === 'condition'
                      ? t('fields.condition')
                      : (field.example ?? t('fields.noExample'))
                }
                isLegal={field.isLegal}
                onPick={() => {
                  onInsert(snippetOf(field, lists));
                }}
              />
            ))}
          </Group>
        ))}
        {slots.length > 0 && (
          <Group title={t('group.blocks')}>
            {slots.map((slot) => (
              <Item
                key={slot}
                code={slot}
                note={t(`slot.${slot}`)}
                isLegal={false}
                onPick={() => {
                  onInsert(`<div data-slot="${slot}"></div>`);
                }}
              />
            ))}
          </Group>
        )}
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-3">
      <h3 className="sticky top-0 z-1 border-b border-ink bg-sheet py-1 text-label font-semibold">
        {title}
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

function Item({
  code,
  note,
  isLegal,
  onPick,
}: {
  code: string;
  note: string;
  isLegal: boolean;
  onPick: () => void;
}) {
  const t = useT();
  return (
    <li className="border-b border-rule2">
      <button
        type="button"
        className="block w-full px-1 py-1.5 text-start hover:bg-carbon-wash"
        // The cursor stays in the code, where the field goes.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={onPick}
      >
        <span className="flex items-center justify-between gap-2">
          <bdi dir="ltr" style={CODE_FONT} className="truncate text-[13px]">
            {code}
          </bdi>
          {isLegal && (
            <span title={t('fields.legalHint')} className="shrink-0">
              <Chip tone="warn">{t('fields.legal')}</Chip>
            </span>
          )}
        </span>
        <span dir="auto" className="block truncate text-label text-ink2">
          {note}
        </span>
      </button>
    </li>
  );
}
