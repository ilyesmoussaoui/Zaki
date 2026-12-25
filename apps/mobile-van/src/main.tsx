import './zod-setup.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import { VanDatabase } from './engine/index.js';
import './styles.css';
import { registerOfflineApp } from './update.js';

const db = new VanDatabase();
// An invented day in the browser, for design work without a server. Never part of a real build.
if (import.meta.env.MODE === 'mock') (await import('../mock/install.js')).installMock();
registerOfflineApp();

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <App db={db} />
  </StrictMode>,
);
