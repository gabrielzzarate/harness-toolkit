import { useEffect, useState } from 'react';
import type { Desktop } from './desktop.js';
import { installView, type InstallState } from './install-view.js';
import { setupView, type SetupCheck } from './setup-view.js';

/**
 * What shows when the page can't reach its local server: why, the one-time
 * setup steps when the server isn't registered, and an install button when
 * Claude offers one.
 */
export function SetupGate({ desktop, check, onRetry }: { desktop: Desktop | null; check: SetupCheck; onRetry: () => void }) {
  const view = setupView(check);
  return (
    <GateCard title="Harness Toolkit">
      <p>
        Your skills, commands, agents and plugins in one place. A small local server reads <code>~/.claude</code> and
        saves your favorites to <code>~/.config/harness-toolkit/state.json</code>, so the app needs no access to the rest
        of this computer.
      </p>
      <p className="muted">{view.text}</p>
      {view.showSteps && (
        <ol className="muted">
          <li>Quit the Claude desktop app (⌘Q).</li>
          <li>
            In a terminal, in your harness-toolkit folder, run <code>npm install</code>, then{' '}
            <code>npm run install:desktop</code>.
          </li>
          <li>Open Claude again, then open this app. Allow Harness Toolkit when Claude asks.</li>
        </ol>
      )}
      {view.canRetry && (
        <button type="button" className="artifact-primary" onClick={onRetry}>
          Check again
        </button>
      )}
      <InstallButton desktop={desktop} />
    </GateCard>
  );
}

/** Install as app, or Open app once installed, where Claude offers either. */
function InstallButton({ desktop }: { desktop: Desktop | null }) {
  const [state, setState] = useState<InstallState>();
  const [note, setNote] = useState('');
  useEffect(() => {
    desktop?.install.state().then(setState, () => setState('unavailable'));
  }, [desktop]);

  const view = installView({
    hasRuntime: window.claude !== undefined,
    hasDesktop: desktop !== null,
    state,
    canOpen: Boolean(desktop?.install.open),
  });
  if (view.kind !== 'install' && view.kind !== 'open') return null;
  const act = async () => {
    if (!desktop) return;
    const result = view.kind === 'open' ? await desktop.install.open!() : await desktop.install.request();
    if (result === 'installed') setNote('Installed. Open Harness Toolkit from your Dock or Launchpad.');
    else if (result === 'failed' || result === 'unavailable') setNote('That did not work. Try Install as app from the artifact menu.');
  };
  return (
    <>
      <button type="button" className="artifact-primary artifact-secondary" onClick={() => void act().catch(console.error)}>
        {view.kind === 'open' ? 'Open app' : 'Install as app'}
      </button>
      {note && <p className="muted">{note}</p>}
    </>
  );
}

export function FailedGate({ message }: { message: string }) {
  return (
    <GateCard title="Harness Toolkit couldn't start">
      <p className="muted">{message}</p>
    </GateCard>
  );
}

function GateCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="artifact-gate">
      <h1>{title}</h1>
      {children}
    </div>
  );
}
