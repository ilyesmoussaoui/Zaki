import './zod-setup.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import { hearDesktopScans } from './desk/desktop.js';
import './styles.css';

// Sample data in the browser, for design work without a server. Never part of a real build.
if (import.meta.env.MODE === 'mock') (await import('../mock/install.js')).install();

void hearDesktopScans();

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
