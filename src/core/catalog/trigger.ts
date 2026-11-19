import type { CatalogItem } from './types.js';

/**
 * The exact text you type in Claude Code to use an item, or undefined if the
 * item can't be triggered directly (workflows are recipes, not commands).
 *
 * - skills and commands: `/name`
 * - agents: `@agent-name`, the @-mention form Claude Code uses for subagents
 */
export function triggerSyntax(item: Pick<CatalogItem, 'type' | 'invocationName'>): string | undefined {
  switch (item.type) {
    case 'skill':
    case 'command':
      return `/${item.invocationName}`;
    case 'agent':
      return `@agent-${item.invocationName}`;
    case 'workflow':
      return undefined;
  }
}
