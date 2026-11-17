import { BrowserRouter, NavLink, Route, Routes } from 'react-router';
import { CatalogPage } from './CatalogPage.js';
import { DashboardPage } from './DashboardPage.js';

/**
 * Routes (from the PRD):
 *   /            Dashboard (default)
 *   /catalog     Catalog grid
 *   /items/:id   Item detail (ID is URL-encoded)
 */
export function App() {
  return (
    <BrowserRouter>
      <div className="app">
        <header className="app-header">
          <h1>harness-toolkit</h1>
          <nav className="app-nav">
            <NavLink to="/" end>
              Dashboard
            </NavLink>
            <NavLink to="/catalog">Catalog</NavLink>
          </nav>
        </header>
        <main>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/catalog" element={<CatalogPage />} />
            <Route path="*" element={<p className="muted">Page not found.</p>} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}
