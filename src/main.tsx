import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { validateEnv } from './config/env';
import './index.css';
import { reportWebVitals } from './utils/reportWebVitals';

validateEnv();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Report Web Vitals performance metrics
reportWebVitals();
