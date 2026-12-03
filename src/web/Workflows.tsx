import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { CatalogItem, ResolvedStep } from '../core/catalog/types.js';
import { serializeWorkflow, type Workflow } from '../core/workflows/parser.js';
import { workflowsUsing } from '../core/workflows/resolve.js';
import { deleteWorkflow, workflowExportUrl } from './api.js';
import { CategoryControl } from './CategoryControl.js';
import { useConfirm } from './ConfirmDialog.js';
import { CopyButton } from './CopyButton.js';
import { FavoriteControl } from './FavoriteControl.js';
import { useFavorites } from './favorites.js';
import { Markdown } from './Markdown.js';
import { InstalledBadge } from './TeamMarketplace.js';
import { useCatalog } from './useCatalog.js';

/** Workflows in the UI (#14): the detail page, the "used in" list, and card summaries. */

export function itemPath(id: string): string {
  return `/items/${encodeURIComponent(id)}`;
}

export function stepCountLabel(count: number): string {
  return `${count} step${count === 1 ? '' : 's'}`;
}

/** A catalog card's line for a workflow: where it's from and how many steps it has. */
export function WorkflowCardSummary({ item }: { item: CatalogItem }) {
  if (!item.workflow) return null;
  const { steps, marketplace } = item.workflow;
  const missing = steps.filter((step) => step.status !== 'available').length;
  return (
    <p className="card-origin muted workflow-card-summary">
      <span className="card-origin-kind">{item.scope}</span>
      {marketplace ? <> {marketplace} · </> : ' '}
      {stepCountLabel(steps.length)}
      {missing > 0 && <span className="workflow-card-missing"> · {missing} unavailable</span>}
    </p>
  );
}

/** The detail page for a workflow: when/why prose, then its ordered steps. */
export function WorkflowDetail({ item }: { item: CatalogItem }) {
  const steps = item.workflow?.steps ?? [];
  const notInstalled = steps.filter((step) => step.status === 'not-installed').length;
  const notFound = steps.filter((step) => step.status === 'not-found').length;

  return (
    <article className="detail workflow-detail">
      <header className="detail-header">
        <div className="detail-title">
          <h2>{item.displayName}</h2>
          <span className="badge">workflow</span>
        </div>
        {item.description && <p className="detail-description">{item.description}</p>}
        <FavoriteControl id={item.id} name={item.displayName} />
      </header>

      {item.scope === 'personal' && <PersonalWorkflowActions item={item} />}

      {item.warnings.length > 0 && (
        <section className="detail-warnings" role="alert">
          <h3>Parse warnings</h3>
          <ul>
            {item.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      )}

      {item.body.trim() && (
        <section>
          <h3 className="detail-section-title">When to use it</h3>
          <Markdown source={item.body} />
        </section>
      )}

      <section aria-labelledby="workflow-steps-title">
        <h3 id="workflow-steps-title" className="detail-section-title">
          {stepCountLabel(steps.length)}
          {notInstalled > 0 && <> · {notInstalled} to install</>}
          {notFound > 0 && <> · {notFound} not found</>}
        </h3>
        {steps.length === 0 ? (
          <p className="muted">This workflow lists no steps.</p>
        ) : (
          <ol className="workflow-steps">
            {steps.map((step, index) => (
              <WorkflowStepRow key={index} step={step} number={index + 1} />
            ))}
          </ol>
        )}
      </section>

      <dl className="detail-meta">
        <dt>Origin</dt>
        <dd>
          {item.scope === 'team' ? 'Team marketplace' : 'Personal workflow'}
          {item.workflow?.marketplace && (
            <>
              {' '}
              <code>{item.workflow.marketplace}</code>
            </>
          )}
        </dd>
        <dt>Category</dt>
        <dd>
          <CategoryControl item={item} />
        </dd>
        <dt>{item.scope === 'personal' ? 'Stored in' : 'Source'}</dt>
        <dd>
          <code className="detail-path">{item.sourcePath}</code>
        </dd>
        <dt>ID</dt>
        <dd>
          <code className="detail-path">{item.id}</code>
        </dd>
      </dl>
    </article>
  );
}

/** The workflow a catalog item was made from, for exporting it in the team file format. */
export function workflowOfItem(item: CatalogItem): Workflow {
  return {
    title: item.displayName,
    description: item.description,
    body: item.body,
    steps: (item.workflow?.steps ?? []).map(({ use, notes }) => (notes ? { use, notes } : { use })),
  };
}

/** Edit, export, and delete for a personal workflow (#15), plus where an export goes. */
function PersonalWorkflowActions({ item }: { item: CatalogItem }) {
  const navigate = useNavigate();
  const { isFavorite } = useFavorites();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  const [confirm, confirmDialog] = useConfirm();
  const name = item.invocationName;
  const markdown = serializeWorkflow(workflowOfItem(item));

  async function remove() {
    const onDashboard = isFavorite(item.id) ? ' It will also be removed from your dashboard.' : '';
    const message = `Delete the workflow "${item.displayName}"?${onDashboard} This can't be undone.`;
    if (!(await confirm({ message, confirmLabel: 'Delete' }))) return;
    setDeleting(true);
    setError(undefined);
    try {
      await deleteWorkflow(name);
      void navigate('/catalog?type=workflow');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  }

  return (
    <section className="personal-workflow-actions" aria-label="Personal workflow">
      <div className="personal-workflow-buttons">
        <Link to={`/workflows/${encodeURIComponent(name)}/edit`} className="section-action primary">
          Edit
        </Link>
        <a href={workflowExportUrl(name)} download={`${name}.md`} className="section-action">
          Download .md
        </a>
        <CopyButton text={markdown} label="Copy markdown" title="Copy the workflow file's markdown" />
        <button type="button" className="section-action danger" disabled={deleting} onClick={() => void remove()}>
          {deleting ? 'Deleting…' : 'Delete'}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="muted personal-workflow-hint">
        To share it, add the file as <code>workflows/{name}.md</code> in your team marketplace repo and open a PR. It is
        already in the team workflow format; teammates see it after <code>/plugin marketplace update</code>.
      </p>
      {confirmDialog}
    </section>
  );
}

export function WorkflowStepRow({ step, number }: { step: ResolvedStep; number: number }) {
  return (
    <li className={`workflow-step is-${step.status}`}>
      <span className="workflow-step-number" aria-hidden="true">
        {number}
      </span>
      <div className="workflow-step-body">
        {step.status === 'not-found' ? (
          <>
            <div className="workflow-step-head">
              <code className="workflow-step-ref">{step.use}</code>
              <span className="badge badge-unavailable">not found</span>
            </div>
            <p className="muted workflow-step-hint">
              Nothing in your catalog matches this reference. It may be misspelled, renamed, or from a plugin outside
              your team marketplace.
            </p>
          </>
        ) : (
          <>
            <div className="workflow-step-head">
              <Link to={itemPath(step.item.id)} className="workflow-step-name">
                {step.item.displayName}
              </Link>
              <span className="badge">{step.item.type}</span>
              {step.status === 'not-installed' && <InstalledBadge installed={false} />}
            </div>
            {step.item.trigger && (
              <div className="detail-trigger-row workflow-step-trigger">
                <code className={step.status === 'available' ? undefined : 'muted'}>{step.item.trigger}</code>
                <CopyButton text={step.item.trigger} />
              </div>
            )}
            {step.status === 'not-installed' &&
              (step.installCommand ? (
                <div className="team-install workflow-step-install">
                  <span className="muted">Install first:</span>
                  <code>{step.installCommand}</code>
                  <CopyButton text={step.installCommand} />
                </div>
              ) : (
                <p className="muted workflow-step-hint">Install its plugin from your team marketplace first.</p>
              ))}
          </>
        )}
        {step.notes && (
          <div className="workflow-step-notes">
            <Markdown source={step.notes} />
          </div>
        )}
      </div>
    </li>
  );
}

/** An item detail page's list of the workflows with a step that uses the item. Hidden when there are none. */
export function UsedInWorkflows({ itemId }: { itemId: string }) {
  const load = useCatalog(itemId);
  if (load.status !== 'ready') return null;
  const workflows = workflowsUsing(itemId, load.catalog.items);
  if (workflows.length === 0) return null;

  return (
    <section aria-labelledby="used-in-workflows-title">
      <h3 id="used-in-workflows-title" className="detail-section-title">
        Used in workflows
      </h3>
      <ul className="used-in-workflows">
        {workflows.map((workflow) => {
          const steps = workflow.workflow?.steps ?? [];
          const positions = steps.flatMap((step, index) =>
            step.status !== 'not-found' && step.item.id === itemId ? [index + 1] : [],
          );
          return (
            <li key={workflow.id}>
              <Link to={itemPath(workflow.id)}>{workflow.displayName}</Link>{' '}
              <span className="muted">
                step {positions.join(', ')} of {steps.length}
              </span>
              {workflow.description && <p className="muted used-in-description">{workflow.description}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
