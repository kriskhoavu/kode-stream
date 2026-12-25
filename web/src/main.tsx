import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RemoteGate, takePairingCode } from './features/remote/RemoteGate';
import './styles/app.css';
import { applyTheme } from './app/theme';
import { loadAppSettings } from './features/settings/appSettings';
import { readStringPreference } from './shared/preferences/store';

// Before the first render, so no screen draws in the wrong theme or mode first.
applyTheme(loadAppSettings().theme);
document.documentElement.dataset.theme = readStringPreference('theme') === 'dark' ? 'dark' : 'light';

// Read once, before the first render, so the code leaves the address before anything else runs.
const pairingCode = takePairingCode();

function Root() {
  const [resetKey, setResetKey] = useState(0);
  useEffect(() => {
    const recover = (event: Event) => {
      const path = (event as CustomEvent<string>).detail || '/workstream';
      history.pushState(null, '', path);
      setResetKey((key) => key + 1);
    };
    window.addEventListener('kode-stream:navigate', recover);
    return () => window.removeEventListener('kode-stream:navigate', recover);
  }, []);
  return <ErrorBoundary resetKey={`${location.pathname}${location.search}:${resetKey}`}><RemoteGate pairingCode={pairingCode}><App /></RemoteGate></ErrorBoundary>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Root /></React.StrictMode>);
