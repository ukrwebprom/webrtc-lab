import React from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { theme } from './theme.js';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { registerServiceWorker } from './push.js';

const admin = /^\/admin\/?$/.test(location.pathname);
const Admin = React.lazy(() => import('./Admin.jsx'));
if (!admin) registerServiceWorker().catch(() => { /* The app remains usable without Web Push. */ });

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      {admin ? <React.Suspense fallback={null}><Admin /></React.Suspense> : <App />}
    </ThemeProvider>
  </React.StrictMode>,
);
