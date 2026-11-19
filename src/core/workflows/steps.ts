import { triggerSyntax } from '../catalog/trigger.js';
import type { CatalogItem, WorkflowStep } from '../catalog/types.js';

/**
 * Editing a workflow's step list (#15). Pure and generic over the step type,
 * so the editor can carry its own fields (like a React key) on each step.
 * Each returns a new list and never mutates its input; an index outside the
 * list leaves it unchanged. The State Store saves the resulting list with
 * `updateWorkflow`.
 */

/**
 * What a step should `use` to refer to `item`: its trigger syntax (`/name`,
 * `/plugin:name`, `@agent-name`), which is what you'd type and resolves the
 * same for every teammate, or its full ID for items without one (workflows).
 */
export function stepReference(item: Pick<CatalogItem, 'id' | 'type' | 'invocationName'>): string {
  return triggerSyntax(item) ?? item.id;
}

/** Inserts `step` at `position` (clamped), or appends it. */
export function addStep<T extends WorkflowStep>(steps: readonly T[], step: T, position = steps.length): T[] {
  const next = [...steps];
  next.splice(clampIndex(position, steps.length), 0, step);
  return next;
}

export function removeStep<T extends WorkflowStep>(steps: readonly T[], index: number): T[] {
  if (!inRange(steps, index)) return [...steps];
  return steps.filter((_, i) => i !== index);
}

/** Moves the step at `from` so it ends up at index `to` (clamped). */
export function moveStep<T extends WorkflowStep>(steps: readonly T[], from: number, to: number): T[] {
  const next = [...steps];
  if (!inRange(steps, from)) return next;
  const [moved] = next.splice(from, 1);
  next.splice(clampIndex(to, next.length), 0, moved!);
  return next;
}

/**
 * Changes one step's reference and/or notes. Blank notes are removed, so a
 * step without notes has no `notes` key (as the parser produces).
 */
export function updateStep<T extends WorkflowStep>(
  steps: readonly T[],
  index: number,
  change: Partial<WorkflowStep>,
): T[] {
  if (!inRange(steps, index)) return [...steps];
  return steps.map((step, i) => {
    if (i !== index) return step;
    const next = { ...step, ...change };
    if (change.notes !== undefined && !change.notes.trim()) delete next.notes;
    return next;
  });
}

function inRange(list: readonly unknown[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < list.length;
}

function clampIndex(index: number, max: number): number {
  const n = Number.isFinite(index) ? Math.trunc(index) : index > 0 ? max : 0;
  return Math.min(max, Math.max(0, Number.isNaN(n) ? 0 : n));
}
