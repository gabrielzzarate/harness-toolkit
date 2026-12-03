import { useEffect, useState } from 'react';
import type { Desktop, DesktopPermissionState } from './desktop.js';

/**
 * What shows before the app can read your files: an install button outside
 * the installed app, and a one-time access request inside it. The desktop
 * app asks for full access because the toolkit reads ~/.claude and writes its
 * own state file without a file picker.
 */
type InstallState = 'available' | 'installed' | 'unavailable';

export function InstallGate({ desktop }: { desktop: Desktop | null }) {
  const [state, setState] = useState<InstallState | 'loading'>('loading');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!desktop) return setState('unavailable');
    desktop.install.state().then(setState, () => setState('unavailable'));
  }, [desktop]);

  const canOpen = state === 'installed' && Boolean(desktop?.install.open);
  const act = async () => {
    if (!desktop) return;
    const result = canOpen ? await desktop.install.open!() : await desktop.install.request();
    if (result === 'installed') setNote('Installed. Open Harness Toolkit from your Dock or Launchpad.');
    else if (result === 'failed' || result === 'unavailable') setNote('That did not work. Try Install as app from the artifact menu.');
  };

  return (
    <GateCard title="Harness Toolkit">
      <p>
        Your skills, commands, agents and plugins in one place, read straight from <code>~/.claude</code>. It runs as
        an app installed from Claude, so it can read those files.
      </p>
      {state === 'available' || canOpen ? (
        <button type="button" className="artifact-primary" onClick={() => void act().catch(console.error)}>
          {canOpen ? 'Open app' : 'Install as app'}
        </button>
      ) : state === 'loading' ? null : (
        <p className="muted">Open this page in the Claude desktop app on a Mac, then choose Install as app.</p>
      )}
      {note && <p className="muted">{note}</p>}
    </GateCard>
  );
}

export function AccessGate({ desktop, initial, onGranted }: { desktop: Desktop; initial: DesktopPermissionState; onGranted: () => void }) {
  const [state, setState] = useState(initial);
  const ask = async () => {
    const result = (await desktop.permissions.request(['full-access']))['full-access'] ?? 'unavailable';
    if (result === 'granted') onGranted();
    else setState(result);
  };
  return (
    <GateCard title="Allow access to your Claude setup">
      <p>
        Harness Toolkit reads <code>~/.claude</code> (skills, commands, agents, plugins and prompt history) and saves
        your favorites to <code>~/.config/harness-toolkit/state.json</code>, the same file the command-line version
        uses. It never sends them anywhere.
      </p>
      {state === 'prompt' && (
        <button type="button" className="artifact-primary" onClick={() => void ask().catch(console.error)}>
          Allow access
        </button>
      )}
      {state === 'denied' && (
        <>
          <p className="muted">Access was turned off. Turn it on in the app's permissions to continue.</p>
          <button type="button" className="artifact-primary" onClick={() => void desktop.permissions.manage().then(ask)}>
            Open permissions
          </button>
        </>
      )}
      {state === 'unavailable' && (
        <p className="muted">
          Full access isn't available for this app here. It's only offered for artifacts from your own organization.
        </p>
      )}
    </GateCard>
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
