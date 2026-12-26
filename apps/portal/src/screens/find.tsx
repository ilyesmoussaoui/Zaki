import { Notice, TextField } from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useT } from '../messages.js';
import { placeOf } from '../place.js';
import { Door } from '../ui/door.js';
import { touchButton } from '../ui/kit.js';

/** Reached without a link, or with a wrong one. */
export function FindScreen({ isUnknown = false }: { isUnknown?: boolean }) {
  const t = useT();
  const [, navigate] = useLocation();
  const [code, setCode] = useState('');
  const [isTried, setTried] = useState(false);
  // People paste the whole link as often as the code.
  const place = placeOf(`/${code.trim().replace(/^.*portail\//, '')}`);
  return (
    <Door>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (place) navigate(`/${place.tenant}${place.company ? `/${place.company}` : ''}`);
        }}
      >
        <div>
          <h2 className="text-title">{t('find.title')}</h2>
          <p className="mt-1 text-ink2">{t('find.below')}</p>
        </div>
        {isUnknown && <Notice tone="bad">{t('find.none')}</Notice>}
        <TextField
          label={t('find.code')}
          hint={t('find.hint')}
          error={isTried && !place ? t('field.invalid') : undefined}
          dir="ltr"
          autoCapitalize="none"
          autoCorrect="off"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
        <button type="submit" className={touchButton('primary')}>
          {t('find.go')}
        </button>
      </form>
    </Door>
  );
}
