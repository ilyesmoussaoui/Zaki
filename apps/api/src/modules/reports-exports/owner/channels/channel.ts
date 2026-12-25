import type { AlertText } from '@zaki/i18n';

/** One message, ready to go. */
export interface Message {
  /** The same on every attempt, so that the other side can ignore a repeat. */
  readonly id: string;
  readonly company: string;
  readonly locale: 'fr' | 'ar';
  readonly text: AlertText;
  /** For machines: a webhook receives the figures too. */
  readonly alert: {
    readonly code: string;
    readonly severity: string;
    readonly at: string;
    readonly data: unknown;
  };
}

/** BLOCKED: the person no longer wants messages. REFUSED: the other side said no. */
export type Problem = 'REFUSED' | 'UNREACHABLE' | 'BLOCKED';
export class NotDelivered extends Error {
  constructor(
    readonly problem: Problem,
    /** For the journal of the installation. Holds no token and no address. */
    detail: string,
    /** Trying again would change nothing. */
    readonly isFinal = false,
  ) {
    super(detail);
    this.name = 'NotDelivered';
  }
}

export const TIMEOUT_MS = 10_000;

/** Posts JSON to a service that answers JSON. The error names the host only: Telegram's path holds the token. */
export async function post(
  url: string,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
  timeoutMs = TIMEOUT_MS,
): Promise<{ readonly status: number; readonly body: unknown }> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    return { status: response.status, body: parsed(text) };
  } catch {
    throw new NotDelivered('UNREACHABLE', `${new URL(url).host} did not answer`);
  }
}
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
