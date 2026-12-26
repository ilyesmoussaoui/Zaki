import { useServerFieldErrors } from '@zaki/ui';
import { useState } from 'react';
import { useT } from '../messages.js';

/** The server's own rule. Said here first, so nobody waits for a refusal to read it. */
const SHORTEST = 10;

/** A password chosen twice. */
export function useNewPassword(path: string, serverError: unknown) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [isTried, setTried] = useState(false);
  const refused = useServerFieldErrors(serverError);
  const isShort = [...password].length < SHORTEST;
  return {
    password,
    setPassword,
    again,
    setAgain,
    error: isTried && isShort ? t('field.tooShort', { min: SHORTEST }) : refused[path],
    errorAgain: isTried && !isShort && again !== password ? t('invite.differs') : undefined,
    check: (): string | null => {
      setTried(true);
      return isShort || again !== password ? null : password;
    },
  };
}
