import { z } from 'zod';
import type { Messaging } from '../ports.js';
import { NotDelivered, post, TIMEOUT_MS, type Message } from './channel.js';

type Bot = NonNullable<Messaging['telegram']>;

const answer = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  description: z.string().optional(),
});
async function call(bot: Bot, method: string, body: object, timeoutMs?: number): Promise<unknown> {
  const sent = await post(`${bot.url}/bot${bot.token}/${method}`, body, {}, timeoutMs);
  const read = answer.safeParse(sent.body);
  if (read.success && read.data.ok) return read.data.result;
  const detail = `Telegram ${method}: ${sent.status} ${read.data?.description ?? ''}`.trim();
  if (sent.status === 403) throw new NotDelivered('BLOCKED', detail, true);
  if (sent.status === 400) throw new NotDelivered('REFUSED', detail, true);
  throw new NotDelivered(
    sent.status === 429 || sent.status >= 500 ? 'UNREACHABLE' : 'REFUSED',
    detail,
  );
}

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export async function sendTelegram(
  bot: Bot,
  chatId: string,
  message: Pick<Message, 'company' | 'text'>,
): Promise<void> {
  const { title, lines } = message.text;
  const text = [`<b>${escape(title)}</b>`, ...lines.map(escape)];
  if (message.company) text.push('', `<i>${escape(message.company)}</i>`);
  await call(bot, 'sendMessage', {
    chat_id: chatId,
    text: text.join('\n').slice(0, 4000),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  });
}

const me = z.object({ username: z.string() });
export async function botName(bot: Bot): Promise<string> {
  return me.parse(await call(bot, 'getMe', {})).username;
}

const update = z.object({
  update_id: z.int(),
  message: z
    .object({
      text: z.string().optional(),
      chat: z.object({ id: z.union([z.int(), z.string()]), type: z.string() }),
      from: z.object({ language_code: z.string().optional() }).optional(),
    })
    .optional(),
});
export interface Start {
  readonly chatId: string;
  /** What followed `?start=` in the link. */
  readonly code: string;
  readonly locale: 'fr' | 'ar';
}
/**
 * People who pressed Start since the last call. Passing `next` back tells Telegram that the
 * earlier ones were handled. Only a private chat counts: in a group, everyone would read.
 */
export async function readStarts(
  bot: Bot,
  offset: number | undefined,
): Promise<{ readonly starts: readonly Start[]; readonly next: number | undefined }> {
  const found = z
    .array(update)
    .parse(
      await call(
        bot,
        'getUpdates',
        { offset, timeout: 0, allowed_updates: ['message'] },
        TIMEOUT_MS,
      ),
    );
  const starts = found.flatMap(({ message }) => {
    const code = /^\/start(?:\s+(\S+))?$/.exec(message?.text?.trim() ?? '');
    if (!message || !code || message.chat.type !== 'private') return [];
    const locale = message.from?.language_code?.startsWith('ar') ? 'ar' : 'fr';
    return [{ chatId: String(message.chat.id), code: code[1] ?? '', locale } as const];
  });
  const last = found.at(-1);
  return { starts, next: last ? last.update_id + 1 : offset };
}
