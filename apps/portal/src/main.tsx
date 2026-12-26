import './zod-setup.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import './styles.css';

// An invented wholesaler in the browser, for design work without a server. Never in a real build.
if (import.meta.env.MODE === 'mock') (await import('../mock/install.js')).installMock();

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
