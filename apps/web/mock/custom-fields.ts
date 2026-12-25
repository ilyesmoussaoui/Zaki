import { api, type CustomField, type CustomFieldEntity } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { found, uuid, type MockArea } from './kit.js';

const field = (
  entity: CustomFieldEntity,
  type: CustomField['type'],
  key: string,
  labelFr: string,
  labelAr: string,
  more: Partial<CustomField> = {},
): CustomField => ({
  ...{ id: uuid(), entity, key, type, labelFr, labelAr, options: [], defaultValue: null },
  rules: { min: null, max: null, maxLength: null },
  ...{ isRequired: false, showOnPrint: false, isArchived: false, version: 1 },
  ...more,
});
const option = (value: string, labelFr: string, labelAr: string) => ({ value, labelFr, labelAr });

const sample = (): CustomField[] => [
  field('PRODUCT', 'SELECT', 'conservation', 'Conservation', 'طريقة الحفظ', {
    isRequired: true,
    showOnPrint: true,
    defaultValue: 'ambiante',
    options: [
      option('ambiante', 'Température ambiante', 'حرارة عادية'),
      option('frais', 'Frais, 2 à 6 °C', 'مبرد، من 2 إلى 6 درجات'),
      option('surgele', 'Surgelé', 'مجمد'),
    ],
  }),
  field('PRODUCT', 'TEXT', 'allee', 'Allée et rayonnage', 'الممر والرف'),
  field('PRODUCT', 'DECIMAL', 'poids_carton', 'Poids du carton (kg)', 'وزن الكرتون (كغ)', {
    rules: { min: '0', max: '80', maxLength: null },
  }),
  field('PRODUCT', 'TEXT', 'ancien_code', 'Ancien code', 'الرمز القديم', { isArchived: true }),
  field('PARTNER', 'SELECT', 'jour_tournee', 'Jour de tournée', 'يوم الجولة', {
    showOnPrint: true,
    options: [
      option('dimanche', 'Dimanche', 'الأحد'),
      option('mardi', 'Mardi', 'الثلاثاء'),
      option('jeudi', 'Jeudi', 'الخميس'),
    ],
  }),
  field('PARTNER', 'MULTI_SELECT', 'rayons', 'Rayons vendus', 'الأجنحة المباعة', {
    options: [
      option('epicerie', 'Épicerie', 'بقالة'),
      option('frais', 'Frais', 'طازج'),
      option('hygiene', 'Hygiène', 'نظافة'),
    ],
  }),
  field('PARTNER', 'INTEGER', 'surface', 'Surface du magasin (m²)', 'مساحة المحل (م²)', {
    rules: { min: '1', max: null, maxLength: null },
  }),
  field('SALES_DOCUMENT', 'TEXT', 'quai', 'Quai de chargement', 'رصيف الشحن', {
    showOnPrint: true,
  }),
  field('SALES_DOCUMENT', 'DATE', 'livraison_souhaitee', 'Livraison souhaitée', 'التسليم المطلوب', {
    showOnPrint: true,
  }),
  field('SALES_DOCUMENT', 'BOOLEAN', 'fragile', 'Marchandise fragile', 'بضاعة هشة'),
];

const keyOf = (label: string) =>
  label
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'champ';

/** Sample definitions, each open application with its own. */
export const customFields: MockArea = () => {
  let fields = sample();
  const list = (entity?: CustomFieldEntity, archived = false) => {
    const mine = fields.filter((item) => !entity || item.entity === entity);
    return {
      items: [
        ...mine.filter((item) => !item.isArchived),
        ...(archived ? mine.filter((item) => item.isArchived) : []),
      ],
    };
  };
  const change = (id: string, version: number, next: Partial<CustomField>) => {
    const item = found(fields.find((one) => one.id === id));
    if (item.version !== version) throw new MockProblem('resource.version_conflict');
    const after = { ...item, ...next, version: version + 1 };
    fields = fields.map((one) => (one === item ? after : one));
    return after;
  };
  type Options = readonly { value?: string | undefined; labelFr: string; labelAr: string }[];
  const withValues = (options: Options) =>
    options.map((item) => ({ ...item, value: item.value ?? keyOf(item.labelFr) }));
  return [
    route(api.customFields.list, ({ query }) => list(query.entity, query.archived === 'true')),
    route(api.customFields.create, ({ body }) => {
      const { entity, type, labelFr, labelAr, key, options, rules, ...rest } = body;
      const created = field(entity, type, key ?? keyOf(labelFr), labelFr, labelAr, {
        options: withValues(options ?? []),
        ...(rules
          ? {
              rules: {
                min: rules.min ?? null,
                max: rules.max ?? null,
                maxLength: rules.maxLength ?? null,
              },
            }
          : {}),
        defaultValue: rest.defaultValue ?? null,
        isRequired: rest.isRequired ?? false,
        showOnPrint: rest.showOnPrint ?? false,
      });
      fields = [...fields, created];
      return created;
    }),
    route(api.customFields.update, ({ params, body }) => {
      const { version, options, ...rest } = body;
      return change(params.id, version, {
        ...(rest as Partial<CustomField>),
        ...(options ? { options: withValues(options) } : {}),
      });
    }),
    route(api.customFields.reorder, ({ body }) => {
      const moved = body.ids.map((id) => found(fields.find((item) => item.id === id)));
      fields = [...moved, ...fields.filter((item) => !body.ids.includes(item.id))];
      return list(body.entity);
    }),
    route(api.customFields.archive, ({ params, body }) =>
      change(params.id, body.version, { isArchived: true }),
    ),
    route(api.customFields.restore, ({ params, body }) =>
      change(params.id, body.version, { isArchived: false }),
    ),
  ];
};
