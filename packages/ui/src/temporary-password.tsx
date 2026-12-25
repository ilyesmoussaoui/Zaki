import { useState } from 'react';
import { Button } from './button.js';
import { Dialog } from './dialog.js';
import { useCommonT } from './locale.js';

// Without 0 O 1 l I: this password is read aloud over the phone.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Four groups of four, about 93 bits. Rejection sampling keeps every character equally likely. */
export function randomPassword(): string {
  const characters: string[] = [];
  const limit = 256 - (256 % ALPHABET.length);
  while (characters.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      const character = ALPHABET[byte % ALPHABET.length];
      if (byte < limit && character && characters.length < 16) characters.push(character);
    }
  }
  return characters.join('').replace(/(.{4})(?=.)/g, '$1-');
}

/** Shown once. Closing it is the only way on, so nobody loses it by a stray Escape. */
export function TemporaryPasswordDialog({
  login,
  password,
  days,
  onDone,
}: {
  login: string;
  password: string;
  /** How long the server accepts it. */
  days: number;
  onDone: () => void;
}) {
  const t = useCommonT();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      title={t('tempPassword.title')}
      onClose={() => undefined}
      onSubmit={onDone}
      footer={
        <>
          <Button
            onClick={() => {
              void navigator.clipboard.writeText(`${login}\n${password}`).then(() => {
                setCopied(true);
              });
            }}
          >
            {t(copied ? 'action.copied' : 'action.copy')}
          </Button>
          <Button type="submit" variant="primary">
            {t('tempPassword.done')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('tempPassword.text', { count: days })}</p>
      <dl className="grid gap-3 bg-well p-4">
        <div>
          <dt className="text-label text-ink2">{t('tempPassword.login')}</dt>
          <dd className="figure w-fit text-[17px] font-semibold">{login}</dd>
        </div>
        <div>
          <dt className="text-label text-ink2">{t('field.password')}</dt>
          <dd className="figure w-fit text-[24px] font-semibold">{password}</dd>
        </div>
      </dl>
    </Dialog>
  );
}
