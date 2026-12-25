import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../shared/api';
import { remotePairingRequiredEvent } from '../../shared/api/http';
import './remote.css';

const pairPrefix = '#pair=';

// The pairing code arrives in the fragment, which a browser sends to no server. Taking it clears the address, so the
// code stays out of the history and of every later request.
export function takePairingCode(): string {
  const hash = window.location.hash;
  if (!hash.startsWith(pairPrefix)) return '';
  history.replaceState(history.state, '', window.location.pathname + window.location.search);
  return hash.slice(pairPrefix.length);
}

type Phase =
  | { name: 'app'; paired?: string }
  | { name: 'pairing' }
  | { name: 'unpaired'; error?: string };

// RemoteGate stands in front of the app. A browser that arrives with a pairing code redeems it first. A remote browser
// with no session sees how to pair and nothing else.
export function RemoteGate({ pairingCode, children }: { pairingCode: string; children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>(pairingCode ? { name: 'pairing' } : { name: 'app' });
  const redeemed = useRef(false);

  useEffect(() => {
    // A code works once, so it is sent once, even when React runs this effect twice.
    if (!pairingCode || redeemed.current) return;
    redeemed.current = true;
    api.pairRemoteBrowser(pairingCode)
      .then((result) => setPhase({ name: 'app', paired: `This browser is paired as ${result.login}${result.deviceName ? ` on ${result.deviceName}` : ''}.` }))
      .catch((caught) => setPhase({ name: 'unpaired', error: caught instanceof Error ? caught.message : 'The pairing failed.' }));
  }, [pairingCode]);

  useEffect(() => {
    const required = () => setPhase((current) => current.name === 'pairing' ? current : { name: 'unpaired' });
    window.addEventListener(remotePairingRequiredEvent, required);
    return () => window.removeEventListener(remotePairingRequiredEvent, required);
  }, []);

  if (phase.name === 'pairing') return <main className="remote-gate" role="status"><h1>Kode Stream</h1><p>Pairing this browser...</p></main>;
  if (phase.name === 'unpaired') return (
    <main className="remote-gate">
      <h1>Kode Stream</h1>
      <h2>This browser is not paired</h2>
      {phase.error && <p className="remote-gate-error" role="alert">{phase.error}</p>}
      <ol>
        <li>Go to the machine that runs Kode Stream.</li>
        <li>Open Settings, then Remote access.</li>
        <li>Create a pairing.</li>
        <li>Scan the code with this device, or open the link in this browser.</li>
      </ol>
      <p>A pairing link works once, for five minutes.</p>
    </main>
  );
  return <>
    {phase.paired && <p className="remote-paired-note" role="status">{phase.paired} <button type="button" onClick={() => setPhase({ name: 'app' })}>Dismiss</button></p>}
    {children}
  </>;
}
