import type { ComponentType, ReactNode } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router';
import { CatalogPage } from './CatalogPage.js';
import { ItemDetailPage } from './ItemDetailPage.js';
import { DashboardPage } from './DashboardPage.js';
import { CommandPalette } from './CommandPalette.js';
import { UsagePage } from './UsagePage.js';
import { SettingsPage } from './SettingsPage.js';
import { FirstRunPicker } from './TeamMarketplace.js';
import { useRescanProjectsOnFocus } from './projects.js';
import { WelcomeButton, WelcomeModal, useWelcome } from './WelcomeModal.js';
import { EditWorkflowPage, NewWorkflowPage } from './WorkflowEditor.js';

/**
 * Routes (from the PRD):
 *   /            Dashboard (default)
 *   /catalog     Catalog grid
 *   /items/:id   Item detail (ID is URL-encoded)
 *   /workflows/new          New personal workflow
 *   /workflows/:name/edit   Edit a personal workflow
 *   /usage       Usage stats from prompt history
 *   /settings    Settings (team marketplace)
 */
export function App({ Router = BrowserRouter }: { Router?: ComponentType<{ children?: ReactNode }> }) {
  useRescanProjectsOnFocus();
  const welcome = useWelcome();
  return (
    <Router>
      <div className="app">
        <header className="app-header">
          <h1>harness-toolkit</h1>
          <nav className="app-nav">
            <NavLink to="/" end>
              Dashboard
            </NavLink>
            <NavLink to="/catalog">Catalog</NavLink>
            <NavLink to="/workflows/new">New workflow</NavLink>
            <NavLink to="/usage">Usage</NavLink>
            <NavLink to="/settings">Settings</NavLink>
          </nav>
          <CommandPalette />
          <WelcomeButton onClick={welcome.show} />
        </header>
        <main>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/catalog" element={<CatalogPage />} />
            <Route path="/items/:id" element={<ItemDetailPage />} />
            <Route path="/workflows/new" element={<NewWorkflowPage />} />
            <Route path="/workflows/:name/edit" element={<EditWorkflowPage />} />
            <Route path="/usage" element={<UsagePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<p className="muted">Page not found.</p>} />
          </Routes>
        </main>
        <WelcomeModal open={welcome.open} onClose={welcome.close} />
        {/* After the welcome, so the two first-run dialogs never stack. */}
        {welcome.settled && <FirstRunPicker />}
      </div>
    </Router>
  );
}
