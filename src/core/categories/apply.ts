import type { CatalogScan } from '../catalog/scanner.js';
import type { CatalogItem } from '../catalog/types.js';
import { categorize } from './categories.js';

export interface CategoryContext {
  /** Manual overrides from the state file, keyed by item ID. */
  overrides?: Readonly<Record<string, string>>;
  /** Marketplace manifest categories, keyed `<plugin>@<marketplace>` (see `readPluginCategories`). */
  pluginCategories?: ReadonlyMap<string, string>;
}

/** The marketplace category of the plugin an item comes from, if its manifest gives one. */
export function marketplaceCategoryOf(item: CatalogItem, pluginCategories: ReadonlyMap<string, string>): string | undefined {
  if (item.team) return pluginCategories.get(`${item.team.plugin}@${item.team.marketplace}`);
  if (item.plugin) return pluginCategories.get(`${item.plugin.name}@${item.plugin.marketplace}`);
  return undefined;
}

/**
 * Sets `category` and `categorySource` on every item of a scan, adding the
 * Categorizer's warnings (an unknown frontmatter category) to the item's own.
 * The server applies it to the composed scan before caching it, so the
 * catalog, detail page, palette, and dashboard all see the same category.
 */
export function withCategories(scan: CatalogScan, { overrides = {}, pluginCategories = new Map() }: CategoryContext): CatalogScan {
  const items = scan.items.map((item): CatalogItem => {
    const { category, source, warnings } = categorize(item, {
      overrides,
      marketplaceCategory: marketplaceCategoryOf(item, pluginCategories),
    });
    return {
      ...item,
      category,
      categorySource: source,
      ...(warnings.length > 0 && { warnings: [...item.warnings, ...warnings] }),
    };
  });
  return { ...scan, items };
}
