import './shims/process.js';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { join } from 'pathe';
import { createApp } from '../server/app.js';
import { createEventHub } from '../server/events.js';
import { defaultStatePath } from '../core/state/store.js';
import { App } from '../web/App.js';
import { FavoritesProvider } from '../web/favorites.js';
import { useInPageEvents } from '../web/live.js';
import { routeApiToApp } from './bridge.js';
import type { Desktop } from './desktop.js';
import { AccessGate, FailedGate, InstallGate } from './Gate.js';
import { drawIcon } from './icon.js';
import { setHost } from './shims/host.js';
import '../web/styles.css';
import './artifact.css';

/**
 * The artifact build's entry. The same React UI and the same Hono API as the
 * server build run together in this page: Node's file APIs are shimmed onto
 * the Claude desktop app's (src/artifact/shims), `fetch('/api/...')` is routed
 * to the API in-page, and live events skip SSE. Outside the installed app it
 * shows an install button instead.
 */
const root = createRoot(document.getElementById('root')!);
const render = (node: ReactNode) => root.render(<StrictMode>{node}</StrictMode>);

async function boot() {
  const desktop = (await window.claude?.use('desktop').catch(() => null)) ?? null;
  if (!desktop?.fs) return render(<InstallGate desktop={desktop} />);
  desktop.app.dock.setIcon(drawIcon()).catch(console.error);
  const access = await desktop.permissions.state('full-access');
  if (access === 'granted') return start(desktop);
  render(<AccessGate desktop={desktop} initial={access} onGranted={() => void start(desktop)} />);
}

async function start(desktop: Desktop) {
  try {
    const home = await desktop.os.homedir();
    setHost({ fs: desktop.fs!, home });
    const hub = createEventHub();
    const app = createApp({
      claudeDir: join(home, '.claude'),
      statePath: defaultStatePath({}, home),
      watch: true,
      hub,
    });
    routeApiToApp(app);
    useInPageEvents((fire) => hub.subscribe({ send: (event) => fire(event.event), end: () => {} }));
    render(
      <FavoritesProvider>
        <App Router={MemoryRouter} />
      </FavoritesProvider>,
    );
  } catch (err) {
    render(<FailedGate message={(err as Error).message} />);
  }
}

boot().catch((err) => render(<FailedGate message={(err as Error).message} />));
