import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { CatalogItem, ResolvedStep, WorkflowStep } from '../core/catalog/types.js';
import { buildSearchIndex, originLabel, search } from '../core/search/search.js';
import { personalWorkflowId, type WorkflowInput } from '../core/state/operations.js';
import { resolveSteps } from '../core/workflows/resolve.js';
import { addStep, moveStep, removeStep, stepReference, updateStep } from '../core/workflows/steps.js';
import { createWorkflow, fetchItem, ItemNotFoundError, updateWorkflow } from './api.js';
import { useConfirm } from './ConfirmDialog.js';
import { Markdown } from './Markdown.js';
import { useCatalog } from './useCatalog.js';
import { itemPath, workflowOfItem } from './Workflows.js';

/**
 * The personal workflow editor (#15):
 *   /workflows/new          create one
 *   /workflows/:name/edit   edit one (personal workflows only)
 *
 * Steps are picked from the catalog with the palette's search, and each
 * step's resolution is shown live as you edit its reference.
 */

/** A step in the editor, with a stable key for React and drag-and-drop. */
interface DraftStep extends WorkflowStep {
  key: string;
}

interface Draft {
  title: string;
  description: string;
  body: string;
  steps: DraftStep[];
}

let nextKey = 0;
const keyed = (step: WorkflowStep): DraftStep => ({ ...step, key: `step-${++nextKey}` });

const EMPTY: Draft = { title: '', description: '', body: '', steps: [] };

export function NewWorkflowPage() {
  return <WorkflowEditor initial={EMPTY} />;
}

type EditLoad =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'ready'; draft: Draft };

export function EditWorkflowPage() {
  const name = useParams().name ?? '';
  const [load, setLoad] = useState<EditLoad>({ status: 'loading' });

  // Loaded once: a live refetch would overwrite what you're typing.
  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: 'loading' });
    fetchItem(personalWorkflowId(name), controller.signal)
      .then((item) => {
        const { title, description, body, steps } = workflowOfItem(item);
        setLoad({ status: 'ready', draft: { title, description, body, steps: steps.map(keyed) } });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ItemNotFoundError) setLoad({ status: 'not-found' });
        else setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, [name]);

  if (load.status === 'loading') return <p className="muted">Loading…</p>;
  if (load.status === 'error') return <p className="error">{load.message}</p>;
  if (load.status === 'not-found') {
    return (
      <section className="detail-empty">
        <h2>Workflow not found</h2>
        <p className="muted">
          You have no personal workflow named <code>{name}</code>. <Link to="/workflows/new">Create one</Link>.
        </p>
      </section>
    );
  }
  return <WorkflowEditor key={name} name={name} initial={load.draft} />;
}

function toInput(draft: Draft): WorkflowInput {
  return {
    title: draft.title,
    description: draft.description,
    body: draft.body,
    steps: draft.steps.map(({ use, notes }) => (notes?.trim() ? { use, notes } : { use })),
  };
}

function problemsOf(draft: Draft): string[] {
  const problems: string[] = [];
  if (!draft.title.trim()) problems.push('Give the workflow a title.');
  if (draft.steps.length === 0) problems.push('Add at least one step.');
  draft.steps.forEach((step, index) => {
    if (!step.use.trim()) problems.push(`Step ${index + 1} needs an item to use.`);
  });
  return problems;
}

function WorkflowEditor({ name, initial }: { name?: string; initial: Draft }) {
  const navigate = useNavigate();
  const catalog = useCatalog();
  const [draft, setDraft] = useState(initial);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string>();
  const [previewBody, setPreviewBody] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  const titleId = useId();

  const savedJson = useRef(JSON.stringify(toInput(initial)));
  const dirty = JSON.stringify(toInput(draft)) !== savedJson.current;

  // Leaving the page (reload, closing the tab) with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const selfId = name ? personalWorkflowId(name) : undefined;
  const items = useMemo(
    () => (catalog.status === 'ready' ? catalog.catalog.items.filter((item) => item.id !== selfId) : []),
    [catalog, selfId],
  );
  const resolved = useMemo(
    () => (catalog.status === 'ready' ? resolveSteps({ steps: draft.steps }, items) : undefined),
    [catalog.status, items, draft.steps],
  );

  const problems = problemsOf(draft);
  const setSteps = (change: (steps: DraftStep[]) => DraftStep[]) =>
    setDraft((prev) => ({ ...prev, steps: change(prev.steps) }));

  function move(index: number, to: number) {
    const step = draft.steps[index];
    if (!step || to < 0 || to >= draft.steps.length) return;
    setSteps((steps) => moveStep(steps, index, to));
    setAnnouncement(`Moved step ${index + 1} to position ${to + 1}.`);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = draft.steps.findIndex((step) => step.key === active.id);
    const to = draft.steps.findIndex((step) => step.key === over.id);
    if (from !== -1 && to !== -1) setSteps((steps) => moveStep(steps, from, to));
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (problems.length > 0 || saving) return;
    setSaving(true);
    setServerError(undefined);
    try {
      const input = toInput(draft);
      const saved = name ? await updateWorkflow(name, input) : await createWorkflow(input);
      savedJson.current = JSON.stringify(input);
      void navigate(itemPath(saved.id));
    } catch (err) {
      setServerError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  async function cancel() {
    if (dirty && !(await confirm({ message: 'Discard your changes to this workflow?', confirmLabel: 'Discard' }))) {
      return;
    }
    if (name) void navigate(itemPath(personalWorkflowId(name)));
    else void navigate(-1);
  }

  return (
    <form className="workflow-editor" onSubmit={submit} noValidate aria-labelledby={titleId}>
      <header className="workflow-editor-header">
        <h2 id={titleId}>{name ? `Edit ${initial.title || name}` : 'New workflow'}</h2>
        {name && (
          <p className="muted">
            Saved as <code>workflow:personal/{name}</code>. The name stays the same when you change the title.
          </p>
        )}
      </header>

      <label className="editor-field">
        <span className="editor-label">Title</span>
        <input
          value={draft.title}
          onChange={(event) => setDraft((prev) => ({ ...prev, title: event.target.value }))}
          placeholder="Plan to issues"
          aria-invalid={attempted && !draft.title.trim()}
          autoFocus={!name}
        />
      </label>

      <label className="editor-field">
        <span className="editor-label">
          Description <span className="muted">(one line, optional)</span>
        </span>
        <input
          value={draft.description}
          onChange={(event) => setDraft((prev) => ({ ...prev, description: event.target.value }))}
          placeholder="Turn a rough idea into a PRD and grabbable issues."
        />
      </label>

      <div className="editor-field">
        <div className="editor-label-row">
          <label className="editor-label" htmlFor={`${titleId}-body`}>
            When and why to use it <span className="muted">(markdown, optional)</span>
          </label>
          <div className="editor-tabs" role="group" aria-label="Prose view">
            <button
              type="button"
              className={previewBody ? 'editor-tab' : 'editor-tab is-active'}
              aria-pressed={!previewBody}
              onClick={() => setPreviewBody(false)}
            >
              Write
            </button>
            <button
              type="button"
              className={previewBody ? 'editor-tab is-active' : 'editor-tab'}
              aria-pressed={previewBody}
              onClick={() => setPreviewBody(true)}
            >
              Preview
            </button>
          </div>
        </div>
        {previewBody ? (
          draft.body.trim() ? (
            <Markdown source={draft.body} />
          ) : (
            <p className="muted editor-preview-empty">Nothing to preview.</p>
          )
        ) : (
          <textarea
            id={`${titleId}-body`}
            rows={6}
            value={draft.body}
            onChange={(event) => setDraft((prev) => ({ ...prev, body: event.target.value }))}
            placeholder="Use this when an idea is still fuzzy and you want it on the tracker by the end of the session."
          />
        )}
      </div>

      <section className="editor-field" aria-labelledby={`${titleId}-steps`}>
        <h3 id={`${titleId}-steps`} className="editor-label">
          Steps <span className="muted">({draft.steps.length})</span>
        </h3>
        {draft.steps.length === 0 ? (
          <p className={attempted ? 'editor-steps-empty error' : 'editor-steps-empty muted'}>
            No steps yet. Search the catalog below to add the first one.
          </p>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={draft.steps.map((step) => step.key)} strategy={verticalListSortingStrategy}>
              <ol className="editor-steps">
                {draft.steps.map((step, index) => (
                  <EditorStep
                    key={step.key}
                    step={step}
                    index={index}
                    count={draft.steps.length}
                    resolved={resolved?.[index]}
                    invalid={attempted && !step.use.trim()}
                    onChange={(change) => setSteps((steps) => updateStep(steps, index, change))}
                    onMove={(to) => move(index, to)}
                    onRemove={() => {
                      setSteps((steps) => removeStep(steps, index));
                      setAnnouncement(`Removed step ${index + 1}.`);
                    }}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
        <StepPicker
          items={items}
          loading={catalog.status === 'loading'}
          onPick={(use, label) => {
            setSteps((steps) => addStep(steps, keyed({ use })));
            setAnnouncement(`Added ${label} as step ${draft.steps.length + 1}.`);
          }}
        />
      </section>

      {attempted && problems.length > 0 && (
        <ul className="editor-problems error" role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      {serverError && (
        <p className="error" role="alert">
          {serverError}
        </p>
      )}

      <div className="editor-actions">
        <button type="submit" className="section-action primary" disabled={saving}>
          {saving ? 'Saving…' : name ? 'Save changes' : 'Create workflow'}
        </button>
        <button type="button" className="section-action" onClick={() => void cancel()}>
          Cancel
        </button>
        {dirty && <span className="muted editor-dirty">Unsaved changes</span>}
      </div>
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
      {confirmDialog}
    </form>
  );
}

function EditorStep({
  step,
  index,
  count,
  resolved,
  invalid,
  onChange,
  onMove,
  onRemove,
}: {
  step: DraftStep;
  index: number;
  count: number;
  resolved: ResolvedStep | undefined;
  invalid: boolean;
  onChange: (change: Partial<WorkflowStep>) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const sortable = useSortable({ id: step.key });
  const number = index + 1;
  return (
    <li
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={`editor-step${sortable.isDragging ? ' is-dragging' : ''}${resolved ? ` is-${resolved.status}` : ''}`}
    >
      <div className="editor-step-rail">
        <button
          type="button"
          className="drag-handle"
          aria-label={`Drag step ${number}`}
          title="Drag to reorder"
          ref={sortable.setActivatorNodeRef}
          {...sortable.attributes}
          {...sortable.listeners}
        >
          <span aria-hidden="true">⠿</span>
        </button>
        <span className="workflow-step-number" aria-hidden="true">
          {number}
        </span>
      </div>
      <div className="editor-step-body">
        <div className="editor-step-head">
          <input
            className="editor-step-use"
            value={step.use}
            onChange={(event) => onChange({ use: event.target.value })}
            aria-label={`Step ${number}: item to use`}
            aria-invalid={invalid}
            spellCheck={false}
          />
          <div className="editor-step-buttons">
            <button
              type="button"
              className="section-action"
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
              aria-label={`Move step ${number} up`}
              title="Move up"
            >
              ↑
            </button>
            <button
              type="button"
              className="section-action"
              disabled={index === count - 1}
              onClick={() => onMove(index + 1)}
              aria-label={`Move step ${number} down`}
              title="Move down"
            >
              ↓
            </button>
            <button
              type="button"
              className="section-action danger"
              onClick={onRemove}
              aria-label={`Remove step ${number}`}
              title="Remove step"
            >
              Remove
            </button>
          </div>
        </div>
        <StepStatus resolved={resolved} />
        <textarea
          className="editor-step-notes"
          rows={2}
          value={step.notes ?? ''}
          onChange={(event) => onChange({ notes: event.target.value })}
          aria-label={`Step ${number}: notes`}
          placeholder="Notes (markdown, optional): what to do, what to pass, what to look for."
        />
      </div>
    </li>
  );
}

/** What the step's reference resolves to right now, as on the detail page. */
function StepStatus({ resolved }: { resolved: ResolvedStep | undefined }) {
  if (!resolved) return <p className="editor-step-status muted">Checking…</p>;
  if (!resolved.use.trim()) return <p className="editor-step-status muted">Type a reference, like /grill-me.</p>;
  if (resolved.status === 'not-found') {
    return (
      <p className="editor-step-status">
        <span className="badge badge-unavailable">not found</span>{' '}
        <span className="muted">Nothing in your catalog matches this reference.</span>
      </p>
    );
  }
  return (
    <p className="editor-step-status">
      {resolved.status === 'available' ? (
        <span className="badge badge-installed">available</span>
      ) : (
        <span className="badge badge-not-installed">not installed</span>
      )}{' '}
      <Link to={itemPath(resolved.item.id)} target="_blank" rel="noreferrer" className="editor-step-target">
        {resolved.item.displayName}
      </Link>{' '}
      <span className="muted">
        {resolved.item.type} · {resolved.item.scope}
      </span>
      {resolved.status === 'not-installed' && resolved.installCommand && (
        <>
          {' '}
          <span className="muted">· install with</span> <code>{resolved.installCommand}</code>
        </>
      )}
    </p>
  );
}

const PICKER_LIMIT = 8;

/**
 * Type to search the catalog (the ⌘K palette's ranking), then pick an item
 * to append it as a step. The last option adds what you typed as written,
 * for a reference to something you don't have.
 */
function StepPicker({
  items,
  loading,
  onPick,
}: {
  items: CatalogItem[];
  loading: boolean;
  onPick: (use: string, label: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const index = useMemo(() => buildSearchIndex(items), [items]);
  const trimmed = query.trim();

  const options = useMemo(() => {
    if (!trimmed) return [];
    const found: { key: string; use: string; label: string; render: ReactNode }[] = search(index, trimmed, {
      limit: PICKER_LIMIT,
    }).results.map(({ item }) => {
      const use = stepReference(item);
      return {
        key: item.id,
        use,
        label: item.displayName,
        render: (
          <>
            <span className="picker-main">
              <code className="picker-use">{use}</code>
              {item.displayName !== item.invocationName && !item.invocationName.endsWith(`:${item.displayName}`) && (
                <span className="muted">{item.displayName}</span>
              )}
              {item.description && <span className="picker-description muted">{item.description}</span>}
            </span>
            <span className="picker-meta">
              <span className="badge">{item.type}</span>
              <span className="muted">{originLabel(item)}</span>
            </span>
          </>
        ),
      };
    });
    found.push({
      key: '__as-written__',
      use: trimmed,
      label: trimmed,
      render: (
        <span className="picker-main">
          <span>
            Add <code className="picker-use">{trimmed}</code> as written
          </span>
        </span>
      ),
    });
    return found;
  }, [index, trimmed]);

  useEffect(() => setActive(0), [trimmed]);
  const shown = open && options.length > 0;

  function pick(option: (typeof options)[number]) {
    onPick(option.use, option.label);
    setQuery('');
  }

  return (
    <div className="step-picker">
      <input
        type="text"
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown ? `${listId}-${active}` : undefined}
        aria-label="Add a step: search skills, commands, agents, and workflows"
        placeholder={loading ? 'Loading catalog…' : '+ Add a step: search skills, commands, agents, workflows…'}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (options.length === 0) return;
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            setActive((current) => (current + delta + options.length) % options.length);
            setOpen(true);
          } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            // Never submit the form from here.
            event.preventDefault();
            const option = options[active];
            if (shown && option) pick(option);
          } else if (event.key === 'Escape' && shown) {
            event.preventDefault();
            setOpen(false);
          }
        }}
      />
      {shown && (
        <ul id={listId} role="listbox" className="picker-results" aria-label="Catalog items">
          {options.map((option, i) => (
            <li
              key={option.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="picker-option"
              // Keep focus in the search box.
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(option)}
            >
              {option.render}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
