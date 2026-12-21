import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then(async registration => {
    await navigator.serviceWorker.ready;
    // Ready means an installed worker finished precaching; never infer it from online alone.
    if (registration.active) {
      document.documentElement.dataset.offlineReady = 'true';
      window.dispatchEvent(new Event('launcher-offline-ready'));
    }
  }).catch(error => { console.warn('离线资源安装未完成', error); window.dispatchEvent(new Event('launcher-offline-error')); });
}
