import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type {
  MarketplacePluginSummary,
  RegisteredMarketplace,
  SettingsResponse,
  TeamMarketplaceSummary,
} from '../core/marketplace/types.js';
import { fetchMarketplaces, fetchSettings, saveTeamMarketplace } from './api.js';
import { CopyButton } from './CopyButton.js';
import { InstalledBadge, MarketplaceOptions, NOT_INSTALLED_TEAM_ITEMS } from './TeamMarketplace.js';

type Load =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; settings: SettingsResponse; marketplaces: RegisteredMarketplace[] };

/** Radio values besides a registered marketplace's name. */
const NONE = '\u0000none';
const OTHER = '\u0000other';

/** Route `/settings`: choose the team marketplace and see what was found in it (#13). */
export function SettingsPage() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([fetchSettings(controller.signal), fetchMarketplaces(controller.signal)])
      .then(([settings, { marketplaces }]) => setLoad({ status: 'ready', settings, marketplaces }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, []);

  if (load.status === 'loading') return <p className="muted">Loading settings…</p>;
  if (load.status === 'error') return <p className="error">{load.message}</p>;

  return (
    <div className="settings">
      <h2>Settings</h2>
      <section className="settings-section">
        <h3>Team marketplace</h3>
        <p className="muted">
          One plugin marketplace your team shares. Its plugins show in the catalog with installed / not installed
          badges, and the ones you don't have come with the command to install them. It's read from Claude Code's own
          copy of the marketplace.
        </p>
        <TeamMarketplaceForm
          settings={load.settings}
          marketplaces={load.marketplaces}
          onSaved={(settings) => setLoad({ ...load, settings })}
        />
        {load.settings.team && <TeamStatus team={load.settings.team} />}
      </section>
    </div>
  );
}

function initialChoice(settings: SettingsResponse, marketplaces: RegisteredMarketplace[]): string {
  const current = settings.teamMarketplace;
  if (!current) return NONE;
  return marketplaces.some((m) => m.name === current.name) ? current.name : OTHER;
}

function TeamMarketplaceForm({
  settings,
  marketplaces,
  onSaved,
}: {
  settings: SettingsResponse;
  marketplaces: RegisteredMarketplace[];
  onSaved: (settings: SettingsResponse) => void;
}) {
  const [choice, setChoice] = useState(() => initialChoice(settings, marketplaces));
  const isOther = choice === OTHER;
  const [otherName, setOtherName] = useState(isOther ? (settings.teamMarketplace?.name ?? '') : '');
  const [otherSource, setOtherSource] = useState(isOther ? (settings.teamMarketplace?.source ?? '') : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    setSaved(false);
    try {
      const registered = marketplaces.find((m) => m.name === choice);
      const setting =
        choice === NONE
          ? null
          : registered
            ? { name: registered.name, ...(registered.source && { source: registered.source }) }
            : { name: otherName, ...(otherSource.trim() && { source: otherSource }) };
      onSaved(await saveTeamMarketplace(setting));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="settings-form" onSubmit={submit}>
      <p className="settings-current">
        {settings.firstRun
          ? 'Not chosen yet.'
          : settings.teamMarketplace
            ? (
                <>
                  Using <code>{settings.teamMarketplace.name}</code>.
                </>
              )
            : 'No team marketplace.'}
      </p>
      {marketplaces.length > 0 ? (
        <MarketplaceOptions marketplaces={marketplaces} value={choice} onChange={setChoice} name="team-marketplace" />
      ) : (
        <p className="muted">Claude Code has no plugin marketplaces registered.</p>
      )}
      <ul className="marketplace-options">
        <li>
          <label>
            <input type="radio" name="team-marketplace" checked={isOther} onChange={() => setChoice(OTHER)} />
            <span className="marketplace-option-name">Another marketplace</span>
            <span className="muted marketplace-option-source">not added to Claude Code yet</span>
          </label>
          {isOther && (
            <div className="marketplace-other">
              <label>
                Name
                <input
                  value={otherName}
                  onChange={(event) => setOtherName(event.target.value)}
                  placeholder="acme-plugins"
                  required
                />
              </label>
              <label>
                Source <span className="muted">(optional, for the add command)</span>
                <input
                  value={otherSource}
                  onChange={(event) => setOtherSource(event.target.value)}
                  placeholder="acme/claude-plugins"
                />
              </label>
            </div>
          )}
        </li>
        <li>
          <label>
            <input type="radio" name="team-marketplace" checked={choice === NONE} onChange={() => setChoice(NONE)} />
            <span className="marketplace-option-name">None</span>
          </label>
        </li>
      </ul>
      <div className="settings-actions">
        <button type="submit" className="primary-button" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        {saved && <span className="muted">Saved.</span>}
        {error && <span className="error">{error}</span>}
      </div>
    </form>
  );
}

function TeamStatus({ team }: { team: TeamMarketplaceSummary }) {
  if (team.status === 'not-added') {
    return (
      <div className="team-not-added" role="status">
        <p>
          <strong>Not added yet.</strong> {team.reason}
        </p>
        <p>Run this in Claude Code, then reload this page:</p>
        <div className="team-install">
          <code>{team.addCommand}</code>
          <CopyButton text={team.addCommand} />
        </div>
        {team.addCommand.includes('<') && (
          <p className="muted">Replace the placeholder with the marketplace's GitHub repo or git URL.</p>
        )}
      </div>
    );
  }

  const { marketplace, plugins, warnings } = team;
  const installed = plugins.filter((p) => p.installed);
  const notInstalled = plugins.filter((p) => !p.installed);
  const notInstalledItems = notInstalled.reduce((sum, p) => sum + p.itemCount, 0);
  const external = notInstalled.filter((p) => p.source.kind === 'external').length;

  return (
    <div className="team-ok">
      <p>
        <code>{marketplace.name}</code>
        {marketplace.owner && <> by {marketplace.owner}</>}
        {marketplace.description && <span className="muted"> — {marketplace.description}</span>}
      </p>
      <p>
        {plugins.length} {plugins.length === 1 ? 'plugin' : 'plugins'}: {installed.length} installed,{' '}
        {notInstalled.length} not installed.{' '}
        {notInstalledItems > 0 && (
          <Link to={NOT_INSTALLED_TEAM_ITEMS}>
            Browse {notInstalledItems} {notInstalledItems === 1 ? 'item' : 'items'} you don't have
          </Link>
        )}
        {external > 0 && (
          <span className="muted">
            {' '}
            ({external} of the plugins you don't have live in other repos, so their contents show once installed.)
          </span>
        )}
      </p>
      {warnings.length > 0 && (
        <details className="catalog-warnings">
          <summary>
            ⚠ {warnings.length} {warnings.length === 1 ? 'problem' : 'problems'} reading the marketplace
          </summary>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
      {plugins.length > 0 && (
        <details className="team-plugins">
          <summary>All plugins</summary>
          <ul>
            {[...installed, ...notInstalled].map((plugin) => (
              <PluginRow key={plugin.name} plugin={plugin} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function PluginRow({ plugin }: { plugin: MarketplacePluginSummary }) {
  return (
    <li className="team-plugin">
      <div className="team-plugin-header">
        <code className="team-plugin-name">{plugin.name}</code>
        <InstalledBadge installed={plugin.installed} />
        {plugin.itemCount > 0 && (
          <span className="muted">
            {plugin.itemCount} {plugin.itemCount === 1 ? 'item' : 'items'}
          </span>
        )}
      </div>
      {plugin.description && <p className="team-plugin-description">{plugin.description}</p>}
      {!plugin.installed && (
        <div className="team-install">
          <code>{plugin.installCommand}</code>
          <CopyButton text={plugin.installCommand} />
        </div>
      )}
      {plugin.note && !plugin.installed && <p className="muted team-plugin-note">{plugin.note}</p>}
    </li>
  );
}
