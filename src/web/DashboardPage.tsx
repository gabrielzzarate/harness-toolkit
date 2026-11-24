import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { createContext, useContext, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { categoryLabel } from '../core/categories/categories.js';
import type { DashboardCard as Card, Dashboard, DashboardSection } from '../core/dashboard/resolver.js';
import { DEFAULT_SECTION_ID, DEFAULT_SECTION_NAME } from '../core/state/types.js';
import { CopyButton } from './CopyButton.js';
import { DashboardItemModal, usageLine, useItemModal } from './DashboardItemModal.js';
import { useFavorites } from './favorites.js';
import { StarButton } from './StarButton.js';
import { SuggestedFavorites } from './SuggestedFavorites.js';
import { useUsage, type UsageLoad } from './usage.js';
import { stepCountLabel } from './Workflows.js';

/** Usage stats for the cards' footers, loaded once for the whole dashboard. */
const UsageContext = createContext<UsageLoad>({ status: 'loading' });

export function DashboardPage() {
  const { load } = useFavorites();
  const usage = useUsage();
  if (load.status === 'loading') return <p className="muted">Loading dashboard…</p>;
  if (load.status === 'error') return <p className="error">{load.message}</p>;

  const { sections, favoriteIds } = load.dashboard;
  if (sections.length === 0) {
    return (
      <>
        <EmptyDashboard />
        <AddSectionForm />
      </>
    );
  }

  return (
    <UsageContext.Provider value={usage}>
      {favoriteIds.length === 0 && <EmptyDashboard />}
      <SuggestedFavorites />
      <DashboardBoard dashboard={load.dashboard} />
      <AddSectionForm />
      <DashboardItemModal dashboard={load.dashboard} usage={usage} />
    </UsageContext.Provider>
  );
}

function EmptyDashboard() {
  return (
    <div className="dashboard-empty">
      <h2>Your dashboard is empty</h2>
      <p className="muted">
        Star items in the <Link to="/catalog">catalog</Link> to keep them here, with their trigger ready to copy.
      </p>
    </div>
  );
}

// Drag-and-drop IDs. Card IDs are catalog item IDs (`type:scope/name`), so the
// prefixes below can't collide with them.
const sectionDragId = (sectionId: string) => `section::${sectionId}`;
const cardsDropId = (sectionId: string) => `cards::${sectionId}`;

type DragData =
  | { kind: 'section'; sectionId: string }
  | { kind: 'card'; cardId: string }
  | { kind: 'cards'; sectionId: string };

function dragData(entry: { data: { current?: unknown } } | null | undefined): DragData | undefined {
  return entry?.data.current as DragData | undefined;
}

/**
 * Sections dragged only collide with sections; cards collide with cards
 * (preferred) or a section's card area, so a card can be dropped into an
 * empty section. Pointer position first, nearest corners for the keyboard.
 */
const collisionDetection: CollisionDetection = (args) => {
  const kind = dragData(args.active)?.kind;
  const droppableContainers = args.droppableContainers.filter((container) =>
    kind === 'section' ? dragData(container)?.kind === 'section' : dragData(container)?.kind !== 'section',
  );
  const scoped = { ...args, droppableContainers };
  if (kind === 'section') return closestCenter(scoped);
  const hits = pointerWithin(scoped);
  if (hits.length > 0) {
    const cards = hits.filter((hit) => dragData(droppableContainers.find((c) => c.id === hit.id))?.kind === 'card');
    return cards.length > 0 ? cards : hits;
  }
  return closestCorners(scoped);
};

function sectionOfCard(sections: DashboardSection[], cardId: UniqueIdentifier): DashboardSection | undefined {
  return sections.find((section) => section.cards.some((card) => card.id === cardId));
}

/**
 * The sections with drag-and-drop: drag a section by its handle to reorder
 * sections, and a card by its handle to reorder it or move it to another
 * section. Keyboard: focus a handle, Space to pick up, arrows to move,
 * Space to drop, Escape to cancel.
 */
function DashboardBoard({ dashboard }: { dashboard: Dashboard }) {
  const { moveFavorite, moveSection } = useFavorites();
  // While a card is dragged, its tentative placement lives here so it can
  // hop between sections; the server is told only on drop.
  const [dragSections, setDragSections] = useState<DashboardSection[] | null>(null);
  const [active, setActive] = useState<DragData | null>(null);
  const sections = dragSections ?? dashboard.sections;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const names = useMemo(() => {
    const map = new Map<UniqueIdentifier, string>();
    for (const section of dashboard.sections) {
      map.set(sectionDragId(section.id), `section ${section.name}`);
      map.set(cardsDropId(section.id), `section ${section.name}`);
      for (const card of section.cards) map.set(card.id, card.displayName);
    }
    return map;
  }, [dashboard]);
  const nameOf = (id: UniqueIdentifier | undefined) => (id === undefined ? '' : (names.get(id) ?? String(id)));
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${nameOf(active.id)} is over ${nameOf(over.id)}.` : `${nameOf(active.id)} is no longer over a drop target.`,
    onDragEnd: ({ active, over }) =>
      over ? `${nameOf(active.id)} was dropped on ${nameOf(over.id)}.` : `${nameOf(active.id)} was dropped.`,
    onDragCancel: ({ active }) => `Moving ${nameOf(active.id)} was cancelled.`,
  };

  function onDragStart({ active }: DragStartEvent) {
    setActive(dragData(active) ?? null);
    setDragSections(dashboard.sections);
  }

  function onDragOver({ active, over }: DragOverEvent) {
    if (dragData(active)?.kind !== 'card' || !over) return;
    setDragSections((current) => {
      if (!current) return current;
      const from = sectionOfCard(current, active.id);
      const overData = dragData(over);
      const to =
        overData?.kind === 'cards'
          ? current.find((section) => section.id === overData.sectionId)
          : sectionOfCard(current, over.id);
      if (!from || !to || from.id === to.id) return current;

      const card = from.cards.find((c) => c.id === active.id)!;
      const overIndex = to.cards.findIndex((c) => c.id === over.id);
      const index = overIndex === -1 ? to.cards.length : overIndex;
      return current.map((section) => {
        if (section.id === from.id) return { ...section, cards: section.cards.filter((c) => c.id !== active.id) };
        if (section.id === to.id) {
          const cards = [...section.cards];
          cards.splice(index, 0, card);
          return { ...section, cards };
        }
        return section;
      });
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const data = dragData(active);
    const current = dragSections ?? dashboard.sections;
    setActive(null);
    setDragSections(null);
    if (!data || !over) return;

    if (data.kind === 'section') {
      const overData = dragData(over);
      if (overData?.kind !== 'section' || overData.sectionId === data.sectionId) return;
      const position = dashboard.sections.findIndex((s) => s.id === overData.sectionId);
      void moveSection(data.sectionId, position);
      return;
    }

    if (data.kind !== 'card') return;
    const section = sectionOfCard(current, active.id);
    if (!section) return;
    let position = section.cards.findIndex((c) => c.id === active.id);
    const overIndex = section.cards.findIndex((c) => c.id === over.id);
    if (overIndex !== -1 && overIndex !== position) {
      position = arrayMove(section.cards, position, overIndex).findIndex((c) => c.id === active.id);
    }
    const origin = sectionOfCard(dashboard.sections, active.id);
    const originIndex = origin?.cards.findIndex((c) => c.id === active.id);
    if (origin?.id === section.id && originIndex === position) return;
    void moveFavorite(data.cardId, section.id, position);
  }

  function onDragCancel() {
    setActive(null);
    setDragSections(null);
  }

  const activeCard =
    active?.kind === 'card' ? sections.flatMap((s) => s.cards).find((c) => c.id === active.cardId) : undefined;
  const activeSection = active?.kind === 'section' ? sections.find((s) => s.id === active.sectionId) : undefined;
  const defaultName = dashboard.sections.find((s) => s.id === DEFAULT_SECTION_ID)?.name ?? DEFAULT_SECTION_NAME;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      accessibility={{ announcements }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      <SortableContext items={sections.map((s) => sectionDragId(s.id))} strategy={verticalListSortingStrategy}>
        <div className="dashboard">
          {sections.map((section) => (
            <SortableSection
              key={section.id}
              section={section}
              defaultName={defaultName}
              activeKind={active?.kind}
            />
          ))}
        </div>
      </SortableContext>
      <DragOverlay>
        {activeCard && <DashboardCard card={activeCard} overlay />}
        {activeSection && <div className="dashboard-section-overlay">{activeSection.name}</div>}
      </DragOverlay>
    </DndContext>
  );
}

function SortableSection({
  section,
  defaultName,
  activeKind,
}: {
  section: DashboardSection;
  defaultName: string;
  /** What's being dragged, so only matching targets accept drops (this also keeps keyboard moves on track). */
  activeKind: DragData['kind'] | undefined;
}) {
  const sortable = useSortable({
    id: sectionDragId(section.id),
    data: { kind: 'section', sectionId: section.id } satisfies DragData,
    disabled: { draggable: false, droppable: activeKind === 'card' },
  });
  const droppable = useDroppable({
    id: cardsDropId(section.id),
    data: { kind: 'cards', sectionId: section.id } satisfies DragData,
    disabled: activeKind === 'section',
  });

  return (
    <section
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={sortable.isDragging ? 'dashboard-section is-dragging' : 'dashboard-section'}
      aria-labelledby={`section-${section.id}`}
    >
      <SectionHeader
        section={section}
        defaultName={defaultName}
        handle={
          <button
            type="button"
            className="drag-handle"
            aria-label={`Reorder section ${section.name}`}
            title="Drag to reorder section"
            ref={sortable.setActivatorNodeRef}
            {...sortable.attributes}
            {...sortable.listeners}
          >
            <span aria-hidden="true">⠿</span>
          </button>
        }
      />
      <div ref={droppable.setNodeRef} className={droppable.isOver ? 'dashboard-cards is-over' : 'dashboard-cards'}>
        <SortableContext items={section.cards.map((card) => card.id)} strategy={rectSortingStrategy}>
          {section.cards.length === 0 ? (
            <p className="muted dashboard-drop-hint">No favorites in this section. Drag cards here.</p>
          ) : (
            <ul className="catalog-grid">
              {section.cards.map((card) => (
                <SortableCard key={card.id} card={card} droppable={activeKind !== 'section'} />
              ))}
            </ul>
          )}
        </SortableContext>
      </div>
    </section>
  );
}

function SectionHeader({
  section,
  defaultName,
  handle,
}: {
  section: DashboardSection;
  defaultName: string;
  handle: ReactNode;
}) {
  const { renameSection, deleteSection } = useFavorites();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(section.name);
  const isDefault = section.id === DEFAULT_SECTION_ID;
  const count = section.cards.length;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim() && draft.trim() !== section.name) await renameSection(section.id, draft);
    setEditing(false);
  }

  function remove() {
    if (count > 0) {
      const ok = window.confirm(
        `Delete "${section.name}"? Its ${count} favorite${count === 1 ? '' : 's'} will move to "${defaultName}".`,
      );
      if (!ok) return;
    }
    void deleteSection(section.id);
  }

  return (
    <header className="dashboard-section-header">
      {handle}
      {editing ? (
        <form className="section-rename" onSubmit={submit}>
          <input
            aria-label={`New name for ${section.name}`}
            value={draft}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setEditing(false);
            }}
          />
          <button type="submit" className="section-action" disabled={!draft.trim()}>
            Save
          </button>
          <button type="button" className="section-action" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <h2 id={`section-${section.id}`} className="dashboard-section-name">
            {section.name}
          </h2>
          <span className="dashboard-section-count muted">{count}</span>
          <div className="section-actions">
            <button
              type="button"
              className="section-action"
              onClick={() => {
                setDraft(section.name);
                setEditing(true);
              }}
            >
              Rename
            </button>
            {/* The default section can be deleted only while empty. */}
            {(!isDefault || count === 0) && (
              <button type="button" className="section-action danger" onClick={remove}>
                Delete
              </button>
            )}
          </div>
        </>
      )}
    </header>
  );
}

function AddSectionForm() {
  const { createSection } = useFavorites();
  const [name, setName] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    if (await createSection(name)) setName('');
  }

  return (
    <form className="add-section" onSubmit={submit}>
      <input
        aria-label="New section name"
        placeholder="New section name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit" className="section-action" disabled={!name.trim()}>
        Add section
      </button>
    </form>
  );
}

function SortableCard({ card, droppable }: { card: Card; droppable: boolean }) {
  const sortable = useSortable({
    id: card.id,
    data: { kind: 'card', cardId: card.id } satisfies DragData,
    disabled: { draggable: false, droppable: !droppable },
  });
  return (
    <li
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={sortable.isDragging ? 'is-dragging' : undefined}
    >
      <DashboardCard
        card={card}
        handle={
          <button
            type="button"
            className="drag-handle"
            aria-label={`Move ${card.displayName}`}
            title="Drag to move"
            ref={sortable.setActivatorNodeRef}
            {...sortable.attributes}
            {...sortable.listeners}
          >
            <span aria-hidden="true">⠿</span>
          </button>
        }
      />
    </li>
  );
}

function DashboardCard({ card, handle, overlay }: { card: Card; handle?: ReactNode; overlay?: boolean }) {
  const usage = useContext(UsageContext);
  if (card.missing) return <GhostCard card={card} handle={handle} overlay={overlay} />;
  const usageText = usageLine(card, usage);
  return (
    <article className={overlay ? 'card dashboard-card is-overlay' : 'card dashboard-card'}>
      <header className="card-header">
        {handle ?? (
          <span className="drag-handle" aria-hidden="true">
            ⠿
          </span>
        )}
        <CardName card={card} overlay={overlay} />
        <span className="badge">{card.type}</span>
        <StarButton id={card.id} name={card.displayName} />
      </header>
      {card.source && <p className="dashboard-card-source">from {card.source}</p>}
      <p
        className={card.description ? 'dashboard-card-description' : 'dashboard-card-description muted'}
        title={card.description || undefined}
      >
        {card.description || 'No description'}
      </p>
      {card.trigger && (
        <div className="dashboard-card-trigger">
          <code>{card.trigger}</code>
          <CopyButton text={card.trigger} />
        </div>
      )}
      {card.stepCount !== undefined && (
        <p className="dashboard-card-trigger dashboard-card-steps">{stepCountLabel(card.stepCount)}</p>
      )}
      {(usageText || card.category) && (
        <footer className="dashboard-card-footer">
          <span className={usageText === 'Never used' ? 'muted' : undefined}>{usageText}</span>
          {card.category && <span className="category-tag">{categoryLabel(card.category)}</span>}
        </footer>
      )}
    </article>
  );
}

/**
 * The card's title. Outside a drag overlay it's a button that opens the
 * details modal, stretched over the whole card so a click anywhere opens it.
 */
function CardName({ card, overlay }: { card: Card; overlay?: boolean }) {
  const { open } = useItemModal();
  return (
    <h3 className="dashboard-card-name">
      {overlay ? (
        card.displayName
      ) : (
        <button
          type="button"
          className="dashboard-card-open"
          aria-haspopup="dialog"
          title={`Show details for ${card.displayName}`}
          onClick={() => open(card.id)}
        >
          {card.displayName}
        </button>
      )}
    </h3>
  );
}

/**
 * A favorite that's no longer in the catalog: greyed out, with its
 * last-known name and origin, how to get it back, and an explicit Remove.
 * No copy action, since the trigger wouldn't work. Still draggable.
 */
function GhostCard({ card, handle, overlay }: { card: Card; handle?: ReactNode; overlay?: boolean }) {
  const { toggle, isPending } = useFavorites();
  const info = card.unavailable;
  return (
    <article
      className={overlay ? 'card dashboard-card is-unavailable is-overlay' : 'card dashboard-card is-unavailable'}
      aria-label={`${card.displayName} (unavailable)`}
    >
      <header className="card-header">
        {handle ?? (
          <span className="drag-handle" aria-hidden="true">
            ⠿
          </span>
        )}
        <CardName card={card} overlay={overlay} />
        <span className="badge">{card.type}</span>
      </header>
      <p className="unavailable-status">
        <span className="badge badge-unavailable">Unavailable</span>
        {info?.origin && <span className="muted">{info.origin}</span>}
      </p>
      {info?.hint && <p className="unavailable-hint">{info.hint}</p>}
      {info?.command && <code className="unavailable-command">{info.command}</code>}
      <div className="dashboard-card-trigger">
        {card.trigger ? <code className="muted">{card.trigger}</code> : <span />}
        <button
          type="button"
          className="section-action danger"
          disabled={isPending(card.id)}
          onClick={() => void toggle(card.id)}
          aria-label={`Remove ${card.displayName} from the dashboard`}
        >
          Remove
        </button>
      </div>
    </article>
  );
}
