import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Box, Button, Center, Checkbox, Group, Loader, NavLink, ScrollArea, Text, TextInput } from "@mantine/core";
import { IconFolder, IconGripVertical, IconPin, IconPinnedOff } from "@tabler/icons-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { SidebarOrderEntry, SidebarOrderSection } from "../../sidebar-order.ts";
import { parseSidebarOrderEntries } from "../../sidebar-order.ts";
import { api, messageOf } from "../api";
import {
  applySidebarOrder,
  countOrderedSidebar,
  retainedSidebarOrder,
  sidebarNavItems,
  sidebarStatus,
  type OrderedSidebar,
  type SidebarGroup,
  type SidebarGroupDef,
  type SidebarItem,
  type SidebarSections,
} from "./sidebar-list";

const ZONE_PINNED = "zone:pinned";
const ZONE_AUTO = "zone:auto";

function sortableId(entry: SidebarOrderEntry): string {
  return entry.t === "item" ? `i:${entry.id}` : `f:${entry.name}`;
}

function entryFromId(id: string): SidebarOrderEntry | null {
  if (id.startsWith("i:")) {
    const itemId = id.slice(2);
    return itemId ? { t: "item", id: itemId } : null;
  }
  if (id.startsWith("f:")) {
    const name = id.slice(2);
    return name ? { t: "folder", name } : null;
  }
  return null;
}

function insertEntry(entries: readonly SidebarOrderEntry[], entry: SidebarOrderEntry, index: number): SidebarOrderEntry[] {
  const id = sortableId(entry);
  const next = entries.filter((item) => sortableId(item) !== id);
  const at = Math.max(0, Math.min(index, next.length));
  next.splice(at, 0, entry);
  return next;
}

const preferRow: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const rows = hits.filter((hit) => hit.id !== ZONE_PINNED && hit.id !== ZONE_AUTO);
  if (rows.length > 0) return rows;
  if (hits.length > 0) return hits;
  return closestCenter(args);
};

export function renderSidebarSections<T extends SidebarItem>(
  sections: SidebarSections<T>,
  renderItem: (item: T) => ReactNode,
  groupIcon: (group: SidebarGroup<T>) => ReactNode,
) {
  return (
    <>
      {sections.starred.length > 0 ? (
        <Box key="starred" mb={4}>
          {sections.starred.map((item) => renderItem(item))}
        </Box>
      ) : null}
      {sections.folders.map((group) => (
        <NavLink
          key={group.id}
          className="intx-navlink"
          label={group.label}
          leftSection={<IconFolder size={18} stroke={1.5} />}
        >
          {group.items.map((item) => renderItem(item))}
        </NavLink>
      ))}
      {sections.groups.map((group) => {
        const links = group.items.map((item) => renderItem(item));
        if (!group.label) return <Box key={group.id || "flat"}>{links}</Box>;
        return (
          <NavLink key={group.id} className="intx-navlink" label={group.label} leftSection={groupIcon(group)}>
            {links}
          </NavLink>
        );
      })}
    </>
  );
}

function useSidebarOrder(section: SidebarOrderSection) {
  const [saved, setSaved] = useState<SidebarOrderEntry[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancel = false;
    api<{ entries: unknown }>(`/api/me/sidebar-order/${section}`)
      .then((body) => {
        if (cancel) return;
        const parsed = parseSidebarOrderEntries(body.entries);
        setSaved("error" in parsed ? [] : parsed);
      })
      .catch(() => {
        if (!cancel) setSaved([]);
      })
      .finally(() => {
        if (!cancel) setReady(true);
      });
    return () => {
      cancel = true;
    };
  }, [section]);

  async function save(entries: SidebarOrderEntry[]) {
    const body = await api<{ entries: unknown }>(`/api/me/sidebar-order/${section}`, {
      method: "PUT",
      body: JSON.stringify({ entries }),
    });
    const parsed = parseSidebarOrderEntries(body.entries);
    const next = "error" in parsed ? entries : parsed;
    setSaved(next);
    return next;
  }

  return { saved, ready, save };
}

export function SidebarOrderNav<T extends SidebarItem>({
  section,
  items,
  idOf,
  fallback,
  loading,
  empty,
  renderItem,
  groupIcon,
}: {
  section: SidebarOrderSection;
  items: readonly T[];
  idOf: (item: T) => string;
  fallback: readonly SidebarGroupDef<T>[];
  loading: boolean;
  empty: string;
  renderItem: (item: T) => ReactNode;
  groupIcon: (group: SidebarGroup<T>) => ReactNode;
}) {
  const { saved, ready, save } = useSidebarOrder(section);
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [draft, setDraft] = useState<SidebarOrderEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filtering = query.trim().length > 0;
  const navItems = sidebarNavItems(items, showArchived);
  const entries = arranging ? draft : saved;
  const view = applySidebarOrder(navItems, arranging ? "" : query, fallback, entries, idOf);
  const note = sidebarStatus(loading, navItems.length, countOrderedSidebar(view), empty);

  function start() {
    setDraft(retainedSidebarOrder(saved, navItems, idOf));
    setError(null);
    setArranging(true);
  }

  function cancel() {
    setError(null);
    setArranging(false);
  }

  async function done() {
    const next = retainedSidebarOrder(draft, navItems, idOf);
    setSaving(true);
    setError(null);
    try {
      await save(next);
      setArranging(false);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Group className="intx-nav-arrange" gap={4} wrap="nowrap" align="center">
        {arranging ? (
          <>
            <Button size="compact-xs" onClick={() => void done()} loading={saving}>
              Done
            </Button>
            <Button size="compact-xs" variant="subtle" color="gray" onClick={cancel} disabled={saving}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <TextInput
              className="intx-nav-filter"
              size="xs"
              placeholder="Filter"
              aria-label="Filter by name"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              disabled={!ready || loading || filtering || navItems.length === 0}
              title={filtering ? "Clear the filter to arrange." : undefined}
              onClick={start}
            >
              Arrange
            </Button>
          </>
        )}
      </Group>
      {items.some((item) => item.archived === true) ? (
        <Checkbox
          className="intx-nav-archived"
          size="xs"
          label="Show archived"
          checked={showArchived}
          disabled={arranging}
          onChange={(event) => setShowArchived(event.currentTarget.checked)}
          px="sm"
          pb={4}
        />
      ) : null}
      {error ? (
        <Text c="red" size="xs" px="sm">
          {error}
        </Text>
      ) : null}
      <ScrollArea flex={1} type="auto" offsetScrollbars>
        {loading ? (
          <Center py="md">
            <Loader size="sm" />
          </Center>
        ) : null}
        {note ? (
          <Text c="dimmed" size="sm" px="sm">
            {note}
          </Text>
        ) : null}
        {arranging ? (
          <ArrangeList
            view={view}
            draft={draft}
            items={navItems}
            idOf={idOf}
            onDraft={setDraft}
            renderItem={renderItem}
            groupIcon={groupIcon}
          />
        ) : (
          <>
            {view.pinned.map((node) =>
              node.t === "item" ? (
                renderItem(node.item)
              ) : (
                <NavLink
                  key={`folder:${node.name}`}
                  className="intx-navlink"
                  label={node.name}
                  leftSection={<IconFolder size={18} stroke={1.5} />}
                >
                  {node.items.map((item) => renderItem(item))}
                </NavLink>
              ),
            )}
            {renderSidebarSections(view.auto, renderItem, groupIcon)}
          </>
        )}
      </ScrollArea>
    </>
  );
}

function ArrangeList<T extends SidebarItem>({
  view,
  draft,
  items,
  idOf,
  onDraft,
  renderItem,
  groupIcon,
}: {
  view: OrderedSidebar<T>;
  draft: readonly SidebarOrderEntry[];
  items: readonly T[];
  idOf: (item: T) => string;
  onDraft: (entries: SidebarOrderEntry[]) => void;
  renderItem: (item: T) => ReactNode;
  groupIcon: (group: SidebarGroup<T>) => ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const pinnedIds = view.pinned.map((node) => (node.t === "item" ? `i:${node.id}` : `f:${node.name}`));
  const autoIds = autoSortableIds(view.auto, idOf);

  function current() {
    return retainedSidebarOrder(draft, items, idOf);
  }

  function onDragEnd(event: DragEndEvent) {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : "";
    if (!overId || activeId === overId) return;
    const entries = current();
    const fromPinned = pinnedIds.includes(activeId);
    const overPinned = overId === ZONE_PINNED || pinnedIds.includes(overId);
    if (fromPinned && overPinned) {
      const from = pinnedIds.indexOf(activeId);
      const to = overId === ZONE_PINNED ? entries.length - 1 : pinnedIds.indexOf(overId);
      if (from < 0 || to < 0) return;
      onDraft(arrayMove(entries, from, to));
      return;
    }
    if (fromPinned) {
      onDraft(entries.filter((entry) => sortableId(entry) !== activeId));
      return;
    }
    if (overPinned && autoIds.includes(activeId)) {
      const entry = entryFromId(activeId);
      if (!entry) return;
      const to = overId === ZONE_PINNED ? entries.length : pinnedIds.indexOf(overId);
      onDraft(insertEntry(entries, entry, to < 0 ? entries.length : to));
    }
  }

  function pin(id: string) {
    const entry = entryFromId(id);
    if (!entry) return;
    onDraft(insertEntry(current(), entry, current().length));
  }

  function unpin(id: string) {
    onDraft(current().filter((entry) => sortableId(entry) !== id));
  }

  return (
    <DndContext sensors={sensors} collisionDetection={preferRow} onDragEnd={onDragEnd}>
      <Text className="intx-nav-zone-label">Pinned</Text>
      <OrderZone id={ZONE_PINNED}>
        <SortableContext items={pinnedIds} strategy={verticalListSortingStrategy}>
          {view.pinned.length === 0 ? (
            <Text c="dimmed" size="xs" px="sm" py={6}>
              Drag a row here.
            </Text>
          ) : null}
          {view.pinned.map((node) =>
            node.t === "item" ? (
              <SortableRow key={`i:${node.id}`} id={`i:${node.id}`} action="unpin" onAction={() => unpin(`i:${node.id}`)}>
                {renderItem(node.item)}
              </SortableRow>
            ) : (
              <div key={`f:${node.name}`}>
                <SortableRow id={`f:${node.name}`} action="unpin" onAction={() => unpin(`f:${node.name}`)}>
                  <NavLink className="intx-navlink" label={node.name} leftSection={<IconFolder size={18} stroke={1.5} />} />
                </SortableRow>
                {node.items.map((item) => (
                  <div key={idOf(item)} className="intx-nav-indent">
                    {renderItem(item)}
                  </div>
                ))}
              </div>
            ),
          )}
        </SortableContext>
      </OrderZone>
      <Text className="intx-nav-zone-label">Automatic</Text>
      <OrderZone id={ZONE_AUTO}>
        <SortableContext items={autoIds} strategy={verticalListSortingStrategy}>
          {autoIds.length === 0 ? (
            <Text c="dimmed" size="xs" px="sm" py={6}>
              Drop a row here to return it.
            </Text>
          ) : (
            <AutomaticRows
              sections={view.auto}
              idOf={idOf}
              renderItem={renderItem}
              groupIcon={groupIcon}
              onPin={pin}
            />
          )}
        </SortableContext>
      </OrderZone>
    </DndContext>
  );
}

function autoSortableIds<T extends SidebarItem>(sections: SidebarSections<T>, idOf: (item: T) => string): string[] {
  const ids: string[] = [];
  for (const item of sections.starred) ids.push(`i:${idOf(item)}`);
  for (const folder of sections.folders) {
    ids.push(`f:${folder.label}`);
    for (const item of folder.items) ids.push(`i:${idOf(item)}`);
  }
  for (const group of sections.groups) {
    for (const item of group.items) ids.push(`i:${idOf(item)}`);
  }
  return ids;
}

function AutomaticRows<T extends SidebarItem>({
  sections,
  idOf,
  renderItem,
  groupIcon,
  onPin,
}: {
  sections: SidebarSections<T>;
  idOf: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  groupIcon: (group: SidebarGroup<T>) => ReactNode;
  onPin: (id: string) => void;
}) {
  return (
    <>
      {sections.starred.map((item) => {
        const id = `i:${idOf(item)}`;
        return (
          <SortableRow key={id} id={id} action="pin" onAction={() => onPin(id)}>
            {renderItem(item)}
          </SortableRow>
        );
      })}
      {sections.folders.map((folder) => (
        <div key={folder.id}>
          <SortableRow id={`f:${folder.label}`} action="pin" onAction={() => onPin(`f:${folder.label}`)}>
            <NavLink className="intx-navlink" label={folder.label} leftSection={<IconFolder size={18} stroke={1.5} />} />
          </SortableRow>
          {folder.items.map((item) => {
            const id = `i:${idOf(item)}`;
            return (
              <div key={id} className="intx-nav-indent">
                <SortableRow id={id} action="pin" onAction={() => onPin(id)}>
                  {renderItem(item)}
                </SortableRow>
              </div>
            );
          })}
        </div>
      ))}
      {sections.groups.map((group) => (
        <div key={group.id || "flat"}>
          {group.label ? (
            <NavLink className="intx-navlink" label={group.label} leftSection={groupIcon(group)} />
          ) : null}
          {group.items.map((item) => {
            const id = `i:${idOf(item)}`;
            return (
              <SortableRow key={id} id={id} action="pin" onAction={() => onPin(id)}>
                {renderItem(item)}
              </SortableRow>
            );
          })}
        </div>
      ))}
    </>
  );
}

function OrderZone({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div ref={setNodeRef} className={isOver ? "intx-nav-drop intx-nav-drop--over" : "intx-nav-drop"}>
      {children}
    </div>
  );
}

function SortableRow({
  id,
  action,
  onAction,
  children,
}: {
  id: string;
  action: "pin" | "unpin";
  onAction: () => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : undefined,
    position: "relative",
    zIndex: isDragging ? 1 : undefined,
  };
  const Icon = action === "pin" ? IconPin : IconPinnedOff;
  return (
    <div ref={setNodeRef} style={style} className="intx-nav-sort">
      <button type="button" className="intx-nav-grip" aria-label="Drag" {...attributes} {...(listeners ?? {})}>
        <IconGripVertical size={14} stroke={1.5} />
      </button>
      <div className="intx-nav-sort-body">{children}</div>
      <button
        type="button"
        className="intx-nav-pin"
        aria-label={action === "pin" ? "Pin" : "Remove from order"}
        onClick={onAction}
      >
        <Icon size={14} stroke={1.5} />
      </button>
    </div>
  );
}
