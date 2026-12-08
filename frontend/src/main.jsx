import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource-variable/inter';
import './styles/global.css';
import { App } from './app/App.jsx';
import { applyTheme, useUi } from './stores/miscStores.js';

applyTheme(useUi.getState().theme);
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(useUi.getState().theme));

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
