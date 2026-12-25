import { formatCount } from './format.js';
import { DEFAULT_LOCALE, type Locale } from './locale.js';

/** `one`/`other` in French; Arabic also needs `zero`, `two`, `few` and `many`. */
export type Plural = { readonly other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;
export type Message = string | Plural;
export type Catalog = Readonly<Record<string, Message>>;

type TextOf<M> = M extends string
  ? M
  : M extends { readonly other: infer O extends string }
    ? O
    : never;
type ParamNames<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | ParamNames<Rest>
  : never;

export type ParamValue = string | number;
export type ParamsOf<M> = [ParamNames<TextOf<M>>] extends [never]
  ? []
  : [params: Record<ParamNames<TextOf<M>>, ParamValue>];

/** Every key of the French catalog, required, with the same shape of message. */
export type CompleteTranslation<Source extends Catalog> = {
  readonly [Key in keyof Source]: Source[Key] extends string ? string : Plural;
};

/** Keys whose message takes no parameter. */
type PlainKey<Source extends Catalog> = {
  [Key in keyof Source & string]: ParamsOf<Source[Key]> extends [] ? Key : never;
}[keyof Source & string];

export interface Translator<Source extends Catalog> {
  <Key extends keyof Source & string>(key: Key, ...params: ParamsOf<Source[Key]>): string;
  readonly locale: Locale;
  /** For keys built from data, such as an action code the catalog may not know yet. */
  readonly has: (key: string) => key is PlainKey<Source>;
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufefc]/;

/**
 * Isolates an inserted value when its direction may differ from the sentence, so that a
 * company name, a reference or a minus sign cannot reorder the words around it.
 */
const isolate = (value: string, locale: Locale) =>
  locale === 'ar' || RTL.test(value) ? `\u2068${value}\u2069` : value;

const pluralRules = new Map<Locale, Intl.PluralRules>();
function pluralRule(locale: Locale, count: number): Intl.LDMLPluralRule {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

export interface Catalogs<Source extends Catalog> {
  readonly fr: Source;
  readonly ar: CompleteTranslation<Source>;
  /** Optional in the brief: a missing English message falls back to French. */
  readonly en?: Partial<CompleteTranslation<Source>>;
}

export function createTranslator<const Source extends Catalog>(
  catalogs: Catalogs<Source>,
  locale: Locale,
): Translator<Source> {
  const chosen: Catalog | undefined = catalogs[locale] as Catalog | undefined;
  const translate = (key: string, params?: Record<string, ParamValue>): string => {
    const own = chosen?.[key];
    const message = own ?? (catalogs.fr as Catalog)[key];
    if (message === undefined) throw new Error(`Unknown message: ${key}`);
    let text: string;
    if (typeof message === 'string') {
      text = message;
    } else {
      const count = params?.['count'];
      if (typeof count !== 'number') throw new Error(`Message ${key} needs a numeric "count"`);
      text =
        message[pluralRule(own === undefined ? DEFAULT_LOCALE : locale, count)] ?? message.other;
    }
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = params[name];
      return value === undefined
        ? placeholder
        : isolate(typeof value === 'number' ? formatCount(value) : value, locale);
    });
  };
  return Object.assign(translate, {
    locale,
    has: (key: string) => Object.hasOwn(catalogs.fr, key),
  }) as unknown as Translator<Source>;
}
