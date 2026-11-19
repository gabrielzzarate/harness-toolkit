import { Hono } from 'hono';
import type { CatalogItem, WorkflowStep } from '../core/catalog/types.js';
import {
  createWorkflow,
  deleteWorkflow,
  nextWorkflowName,
  personalWorkflowId,
  StateOperationError,
  updateWorkflow,
  type WorkflowInput,
} from '../core/state/operations.js';
import { StateVersionError, type StateStore } from '../core/state/store.js';
import type { WorkflowSaved } from '../core/state/types.js';
import { serializeWorkflow } from '../core/workflows/parser.js';
import { readBody } from './favorites.js';

export interface WorkflowRoutesOptions {
  store: StateStore;
  /** Returns the current catalog, to answer with the saved workflow's catalog item. */
  items: () => Promise<CatalogItem[]>;
  /**
   * Called after each successful change, before responding: rescan the
   * catalog (personal workflows are part of it) and notify other tabs.
   */
  onChange?: () => Promise<void> | void;
}

/**
 * Personal workflows (#15).
 *
 *   POST   /api/workflows              body: { title, description?, body?, steps: [{ use, notes? }], name? }
 *   PUT    /api/workflows/:name        body: any of { title, description, body, steps }; each replaces the stored one
 *   DELETE /api/workflows/:name        also removes it from the dashboard
 *   GET    /api/workflows/:name/export the team workflow file, as a `<name>.md` download
 *
 * Create and update answer `{ name, id, item }` (201 / 200); delete answers
 * `{ name, id }`. Errors: 400 invalid workflow, 404 unknown name, 409 name
 * taken or a newer state file.
 */
export function workflowRoutes({ store, items, onChange }: WorkflowRoutesOptions): Hono {
  const app = new Hono();

  async function saved(name: string): Promise<WorkflowSaved> {
    await onChange?.();
    const id = personalWorkflowId(name);
    const item = (await items()).find((candidate) => candidate.id === id);
    return { name, id, ...(item && { item }) };
  }

  app.post('/api/workflows', async (c) => {
    const body = await readBody(c);
    const requested = body.name;
    if (requested !== undefined && typeof requested !== 'string') throw invalid('"name" must be a string');
    let name = '';
    await store.update((state) => {
      // Decided inside the update, so two concurrent creates can't pick the same name.
      name = requested ?? nextWorkflowName(state, workflowInput(body).title);
      return createWorkflow(state, workflowInput(body), { name });
    });
    return c.json(await saved(name), 201);
  });

  app.put('/api/workflows/:name', async (c) => {
    const name = c.req.param('name');
    const change = workflowChange(await readBody(c));
    await store.update((state) => updateWorkflow(state, name, change));
    return c.json(await saved(name));
  });

  app.delete('/api/workflows/:name', async (c) => {
    const name = c.req.param('name');
    await store.update((state) => deleteWorkflow(state, name));
    await onChange?.();
    return c.json({ name, id: personalWorkflowId(name) });
  });

  app.get('/api/workflows/:name/export', async (c) => {
    const name = c.req.param('name');
    const { workflows = {} } = await store.read();
    const workflow = Object.hasOwn(workflows, name) ? workflows[name] : undefined;
    if (!workflow) {
      throw new StateOperationError('not-found', `No personal workflow named ${name}`);
    }
    // Names are slugs, so the file name needs no escaping.
    return c.body(serializeWorkflow(workflow), 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}.md"`,
    });
  });

  app.onError((err, c) => {
    if (err instanceof StateOperationError) {
      const status = err.code === 'not-found' ? 404 : err.code === 'conflict' ? 409 : 400;
      return c.json({ error: err.message }, status);
    }
    if (err instanceof StateVersionError) return c.json({ error: err.message }, 409);
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}

function invalid(message: string): StateOperationError {
  return new StateOperationError('invalid', message);
}

/** The full workflow from a create body. Field types are checked by the State Store's validation. */
function workflowInput(body: Record<string, unknown>): WorkflowInput {
  return {
    title: body.title as string,
    description: body.description as string | undefined,
    body: body.body as string | undefined,
    steps: body.steps as WorkflowStep[],
  };
}

/** The fields present in an update body. */
function workflowChange(body: Record<string, unknown>): Partial<WorkflowInput> {
  const change: Partial<WorkflowInput> = {};
  if (body.title !== undefined) change.title = body.title as string;
  if (body.description !== undefined) change.description = body.description as string;
  if (body.body !== undefined) change.body = body.body as string;
  if (body.steps !== undefined) change.steps = body.steps as WorkflowStep[];
  if (Object.keys(change).length === 0) throw invalid('Expected any of "title", "description", "body", "steps"');
  return change;
}
