import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/app.css';
import { applyTheme } from './app/theme';
import { loadAppSettings } from './features/settings/appSettings';
import { readStringPreference } from './shared/preferences/store';

// Before the first render, so no screen draws in the wrong theme or mode first.
applyTheme(loadAppSettings().theme);
document.documentElement.dataset.theme = readStringPreference('theme') === 'dark' ? 'dark' : 'light';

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
  return <ErrorBoundary resetKey={`${location.pathname}${location.search}:${resetKey}`}><App /></ErrorBoundary>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Root /></React.StrictMode>);
