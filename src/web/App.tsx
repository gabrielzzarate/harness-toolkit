import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router';
import { CatalogPage } from './CatalogPage.js';
import { ItemDetailPage } from './ItemDetailPage.js';

/**
 * Routes (from the PRD):
 *   /            Dashboard (default; until it exists, redirects to the catalog)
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
            <NavLink to="/catalog">Catalog</NavLink>
          </nav>
        </header>
        <main>
          <Routes>
            <Route path="/" element={<Navigate to="/catalog" replace />} />
            <Route path="/catalog" element={<CatalogPage />} />
            <Route path="/items/:id" element={<ItemDetailPage />} />
            <Route path="*" element={<p className="muted">Page not found.</p>} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}
