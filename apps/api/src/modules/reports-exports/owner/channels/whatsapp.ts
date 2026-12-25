import { z } from 'zod';
import type { Messaging } from '../ports.js';
import { NotDelivered, post, type Message } from './channel.js';

type Account = NonNullable<Messaging['whatsapp']>;

/**
 * A company may write first only with a template that Meta approved. Both exist in French and
 * in Arabic, and their texts are in this module's README.
 */
export const TEMPLATES = { alert: 'zaki_alerte', code: 'zaki_code' } as const;

/** Meta: this number has no WhatsApp, or may not be written to. */
const FINAL = new Set([131021, 131026, 131030, 131045, 131050]);
const refusal = z.object({ error: z.object({ code: z.int(), message: z.string() }) });

async function sendTemplate(
  account: Account,
  phone: string,
  template: { readonly name: string; readonly locale: string; readonly components: object[] },
): Promise<void> {
  const { status, body } = await post(
    `${account.url}/${account.phoneNumberId}/messages`,
    {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phone.replace('+', ''),
      type: 'template',
      template: {
        name: template.name,
        language: { code: template.locale },
        components: template.components,
      },
    },
    { authorization: `Bearer ${account.token}` },
  );
  if (status >= 200 && status < 300) return;
  const read = refusal.safeParse(body);
  const code = read.data?.error.code;
  const detail = `WhatsApp: ${status} ${code ?? ''} ${read.data?.error.message ?? ''}`.trim();
  if (code === 131050) throw new NotDelivered('BLOCKED', detail, true);
  if (code !== undefined && FINAL.has(code)) throw new NotDelivered('REFUSED', detail, true);
  throw new NotDelivered(status === 429 || status >= 500 ? 'UNREACHABLE' : 'REFUSED', detail);
}

/** A template's value may hold neither a new line nor a tab, and 1024 characters in all. */
const oneLine = (parts: readonly string[], limit: number) => {
  const text = parts.join(' • ').replace(/\s+/g, ' ');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};
const parameter = (text: string) => ({ type: 'text', text });

export const sendWhatsapp = (account: Account, phone: string, message: Message): Promise<void> =>
  sendTemplate(account, phone, {
    name: TEMPLATES.alert,
    locale: message.locale,
    components: [
      {
        type: 'body',
        parameters: [
          parameter(oneLine([message.company], 120)),
          parameter(oneLine([message.text.title], 160)),
          parameter(oneLine(message.text.lines, 640)),
        ],
      },
    ],
  });

export const sendCode = (
  account: Account,
  phone: string,
  code: string,
  locale: 'fr' | 'ar',
): Promise<void> =>
  sendTemplate(account, phone, {
    name: TEMPLATES.code,
    locale,
    components: [
      { type: 'body', parameters: [parameter(code)] },
      // Meta wants the code a second time, for the "copy" button.
      { type: 'button', sub_type: 'url', index: '0', parameters: [parameter(code)] },
    ],
  });
