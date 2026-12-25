import { alertText } from '@zaki/i18n';
import { NotDelivered } from '../channels/channel.js';
import { readStarts, sendTelegram, type Start } from '../channels/telegram.js';
import type { OwnerDeps } from '../ports.js';
import { hashOfLink, isKindOpen, languageOf } from './channels.js';

/** The customer named in a link, or null when the text is not one of ours. */
function tenantOf(code: string): string | null {
  const bytes = Buffer.from(code, 'base64url');
  if (bytes.length !== 34) return null;
  return bytes
    .toString('hex', 0, 16)
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

async function link(deps: OwnerDeps, { code, chatId }: Start) {
  const tenantId = tenantOf(code);
  if (!tenantId) return null;
  const now = deps.clock();
  const found = await deps.db.withTenant({ tenantId }, async (tx) => {
    const where = {
      kind: 'TELEGRAM' as const,
      isActive: true,
      linkCodeHash: hashOfLink(code),
      linkExpiresAt: { gt: now },
    };
    const row = await tx.alertChannel.findFirst({ where, include: { user: true } });
    if (!row) return null;
    const { count } = await tx.alertChannel.updateMany({
      where: { ...where, id: row.id },
      data: { target: chatId, verifiedAt: now, linkCodeHash: null, linkExpiresAt: null },
    });
    return count > 0 ? { locale: languageOf(row.user?.locale) } : null;
  });
  if (!found) return null;
  const isOpen = isKindOpen('TELEGRAM', await deps.snapshots.current(tenantId, now));
  return isOpen ? found : null;
}

/**
 * Reads who pressed Start. Telegram gives each update again until the next call confirms it,
 * so a worker that stops in the middle loses nobody. Two workers at once are told apart by
 * Telegram itself, which refuses one of them until the next turn.
 */
export function telegramLinks(deps: OwnerDeps): () => Promise<void> {
  const { telegram } = deps.messaging;
  let offset: number | undefined;
  return async () => {
    if (!telegram) return;
    try {
      const { starts, next } = await readStarts(telegram, offset);
      for (const start of starts) {
        const linked = await link(deps, start);
        const text = linked
          ? alertText('LINKED', linked.locale)
          : alertText('BAD_LINK', start.locale);
        await sendTelegram(telegram, start.chatId, { company: '', text }).catch(ignoreRefusal);
      }
      offset = next;
    } catch (error) {
      ignoreRefusal(error);
      deps.log.info({ reason: (error as Error).message }, 'Telegram was not read');
    }
  };
}
const ignoreRefusal = (error: unknown) => {
  if (!(error instanceof NotDelivered)) throw error;
};
