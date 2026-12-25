import type { Locale } from '@zaki/i18n';
import { Liasse, LocaleProvider, Segmented } from '@zaki/ui';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FirstStart } from './first-start.js';
import './styles.css';

function App() {
  const [locale, setLocale] = useState<Locale>(navigator.language.startsWith('ar') ? 'ar' : 'fr');
  return (
    <LocaleProvider locale={locale} onChange={setLocale}>
      <Liasse
        corner={
          <Segmented
            tone="light"
            label="Langue / اللغة"
            value={locale === 'ar' ? 'ar' : 'fr'}
            options={[
              { value: 'fr', label: 'FR', lang: 'fr' },
              { value: 'ar', label: 'عربي', lang: 'ar' },
            ]}
            onChange={setLocale}
          />
        }
      >
        <FirstStart />
      </Liasse>
    </LocaleProvider>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
