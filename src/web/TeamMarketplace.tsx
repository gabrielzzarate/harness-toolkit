import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { CatalogItem } from '../core/catalog/types.js';
import type { RegisteredMarketplace } from '../core/marketplace/types.js';
import { fetchMarketplaces, fetchSettings, saveTeamMarketplace } from './api.js';
import { CopyButton } from './CopyButton.js';

/** Catalog link to the team marketplace's items that aren't installed yet. */
export const NOT_INSTALLED_TEAM_ITEMS = '/catalog?source=team&installed=no';

/**
 * A catalog card's team marketplace status: an installed / not installed
 * badge and, when not installed, the install command ready to copy.
 */
export function TeamCardStatus({ item }: { item: CatalogItem }) {
  if (!item.team) return null;
  const { installed, plugin, installCommand } = item.team;
  return (
    <>
      <p className="team-status">
        <InstalledBadge installed={installed} />
        {!installed && (
          <span className="card-origin muted">
            <span className="card-origin-kind">team</span> {plugin}
          </span>
        )}
      </p>
      {!installed && (
        <div className="team-install">
          <code>{installCommand}</code>
          <CopyButton text={installCommand} />
        </div>
      )}
    </>
  );
}

export function InstalledBadge({ installed }: { installed: boolean }) {
  return (
    <span className={installed ? 'badge badge-installed' : 'badge badge-not-installed'}>
      {installed ? 'installed' : 'not installed'}
    </span>
  );
}

/**
 * The detail page's install section for team marketplace items: leads with
 * the install command for a plugin that isn't installed yet.
 */
export function TeamInstallSection({ item }: { item: CatalogItem }) {
  if (!item.team) return null;
  const { installed, plugin, marketplace, installCommand } = item.team;
  if (installed) {
    return (
      <p className="team-detail-installed">
        <InstalledBadge installed /> From your team marketplace <code>{marketplace}</code>.
      </p>
    );
  }
  return (
    <section className="detail-trigger team-detail-install" aria-label="Install command">
      <p className="team-detail-heading">
        <InstalledBadge installed={false} /> The <code>{plugin}</code> plugin from your team marketplace{' '}
        <code>{marketplace}</code> isn't installed. Install it in Claude Code:
      </p>
      <div className="detail-trigger-row">
        <code>{installCommand}</code>
        <CopyButton text={installCommand} />
      </div>
    </section>
  );
}

/**
 * The marketplaces Claude Code has registered, as radio buttons. Shared by
 * the first-run picker and the Settings page.
 */
export function MarketplaceOptions({
  marketplaces,
  value,
  onChange,
  name,
}: {
  marketplaces: RegisteredMarketplace[];
  value: string;
  onChange: (name: string) => void;
  /** The radio group's name. */
  name: string;
}) {
  return (
    <ul className="marketplace-options">
      {marketplaces.map((marketplace) => (
        <li key={marketplace.name}>
          <label>
            <input
              type="radio"
              name={name}
              value={marketplace.name}
              checked={value === marketplace.name}
              onChange={() => onChange(marketplace.name)}
            />
            <span className="marketplace-option-name">{marketplace.name}</span>
            {marketplace.source && <span className="muted marketplace-option-source">{marketplace.source}</span>}
          </label>
        </li>
      ))}
    </ul>
  );
}

/**
 * Asks once, on first run, which registered marketplace is the team's, or to
 * skip. Either answer is saved, so it never asks again; Settings changes it.
 * Escape dismisses it for this visit only.
 */
export function FirstRunPicker() {
  const [marketplaces, setMarketplaces] = useState<RegisteredMarketplace[] | null>(null);
  const [choice, setChoice] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    fetchSettings(controller.signal)
      .then(async (settings) => {
        if (!settings.firstRun) return;
        const { marketplaces } = await fetchMarketplaces(controller.signal);
        setMarketplaces(marketplaces);
        setChoice(marketplaces[0]?.name ?? '');
      })
      .catch(() => {
        // Without settings there's nothing to ask; Settings shows the error.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (marketplaces && !dialog.current?.open) dialog.current?.showModal();
  }, [marketplaces]);

  if (!marketplaces) return null;

  async function save(pick: string | null) {
    setSaving(true);
    setError(undefined);
    try {
      const registered = marketplaces?.find((m) => m.name === pick);
      await saveTeamMarketplace(
        registered ? { name: registered.name, ...(registered.source && { source: registered.source }) } : null,
      );
      dialog.current?.close();
      setMarketplaces(null);
      // The save waits for the catalog rescan, and live events refresh the other views, so no reload:
      // a full page load leaves the Mac app, whose page has no /catalog path.
      if (registered) void navigate(NOT_INSTALLED_TEAM_ITEMS);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="first-run" aria-labelledby="first-run-title" onClose={() => setMarketplaces(null)}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          void save(choice || null);
        }}
      >
        <h2 id="first-run-title">Pick your team marketplace</h2>
        <p className="muted">
          harness-toolkit can list your team's shared plugins, show which ones you have installed, and give you the
          command to install the rest. You can change this later in Settings.
        </p>
        {marketplaces.length > 0 ? (
          <MarketplaceOptions marketplaces={marketplaces} value={choice} onChange={setChoice} name="first-run" />
        ) : (
          <p>
            Claude Code has no plugin marketplaces registered yet. Add your team's with{' '}
            <code>/plugin marketplace add &lt;owner/repo&gt;</code>, then pick it in Settings.
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="first-run-actions">
          <button type="button" onClick={() => void save(null)} disabled={saving}>
            Skip
          </button>
          {marketplaces.length > 0 && (
            <button type="submit" className="primary-button" disabled={saving || !choice} autoFocus>
              Use {choice || 'marketplace'}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
