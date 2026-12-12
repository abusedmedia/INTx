import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  Collapse,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronRight, IconTrash } from "@tabler/icons-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, messageOf } from "../api";
import {
  normalizeGroupEditing,
  SECTIONS_WITH_EDITING_OPTION,
} from "../../worker/access/sections";
import { normalizeGroupSettingsEditing, type GrantableSettingsPageId } from "../../worker/access/settings-pages";

import type { AppSection } from "../sections";

const GROUP_SECTIONS: { id: AppSection; label: string }[] = [
  { id: "apps", label: "Apps" },
  { id: "agents", label: "Agents" },
  { id: "workflows", label: "Workflows" },
  { id: "tools", label: "Tools" },
  { id: "models", label: "Models" },
  { id: "activities", label: "Activities" },
];

const SETTINGS_GROUP_PAGES: { id: GrantableSettingsPageId; label: string }[] = [
  { id: "users", label: "Users" },
  { id: "groups", label: "Groups" },
  { id: "agents", label: "Agents" },
  { id: "model", label: "Model" },
  { id: "cost", label: "Cost" },
];

const EDITING_OPTION = new Set<string>(SECTIONS_WITH_EDITING_OPTION);

export type GroupRecord = {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
  appBuilderMcp?: boolean;
};

type GroupMember = { id: string; email: string; name: string };

type GroupDetail = {
  group: GroupRecord;
  members: GroupMember[];
  sections: AppSection[];
  editing: AppSection[];
  settingsPages?: GrantableSettingsPageId[];
  settingsEditing?: GrantableSettingsPageId[];
  tools: { key: string; name: string; granted: boolean }[];
  agents: { id: string; name: string; ownerEmail: string; granted: boolean }[];
  apps: { id: string; name: string; ownerEmail: string | null; granted: boolean }[];
  widgets: { type: string; label: string; granted: boolean; required: boolean }[];
  costLimits?: { agent: number | null; app: number | null; workflow: number | null };
};

type OwnedItem = { id: string; name: string; ownerEmail: string | null };

function limitField(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function ownerLabel(email: string | null): string {
  return email?.trim() ? email : "No owner";
}

function groupByOwner<T extends OwnedItem>(items: T[]): { owner: string; items: T[] }[] {
  const groups: { owner: string; items: T[] }[] = [];
  const indexByOwner = new Map<string, number>();
  for (const item of items) {
    const owner = ownerLabel(item.ownerEmail);
    const existing = indexByOwner.get(owner);
    if (existing === undefined) {
      indexByOwner.set(owner, groups.length);
      groups.push({ owner, items: [item] });
      continue;
    }
    groups[existing].items.push(item);
  }
  return groups;
}

function OwnerGroupedChecks({
  items,
  selectedIds,
  onToggle,
}: {
  items: OwnedItem[];
  selectedIds: string[];
  onToggle: (id: string, checked: boolean) => void;
}) {
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const groups = groupByOwner(items);

  return (
    <Stack gap="xs">
      {groups.map((group) => {
        const open = opened[group.owner] === true;
        const selectedCount = group.items.filter((item) => selectedIds.includes(item.id)).length;
        return (
          <Stack key={group.owner} gap={6}>
            <UnstyledButton
              onClick={() =>
                setOpened((current) => ({ ...current, [group.owner]: !open }))
              }
              aria-expanded={open}
              w="100%"
            >
              <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
                <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                  <Text size="sm" fw={600} truncate style={{ minWidth: 0 }}>
                    {group.owner}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {selectedCount}/{group.items.length}
                  </Text>
                </Group>
                <IconChevronRight
                  size={14}
                  stroke={1.5}
                  aria-hidden
                  style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
                />
              </Group>
            </UnstyledButton>
            <Collapse expanded={open}>
              <Stack gap="xs" pl="md">
                {group.items.map((item) => (
                  <Checkbox
                    key={item.id}
                    label={item.name}
                    checked={selectedIds.includes(item.id)}
                    onChange={(event) => onToggle(item.id, event.currentTarget.checked)}
                  />
                ))}
              </Stack>
            </Collapse>
          </Stack>
        );
      })}
    </Stack>
  );
}

export function GroupEditor({
  groupId,
  onChanged,
  onDeleted,
}: {
  groupId: string;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [name, setName] = useState("");
  const [sections, setSections] = useState<AppSection[]>(["apps", "agents"]);
  const [editing, setEditing] = useState<AppSection[]>(["apps", "agents"]);
  const [settingsPages, setSettingsPages] = useState<GrantableSettingsPageId[]>([]);
  const [settingsPageEditing, setSettingsPageEditing] = useState<GrantableSettingsPageId[]>([]);
  const [toolKeys, setToolKeys] = useState<string[]>([]);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [appIds, setAppIds] = useState<string[]>([]);
  const [widgetTypes, setWidgetTypes] = useState<string[]>([]);
  const [appBuilderMcp, setAppBuilderMcp] = useState(false);
  const [agentLimit, setAgentLimit] = useState("");
  const [appLimit, setAppLimit] = useState("");
  const [workflowLimit, setWorkflowLimit] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api<GroupDetail>(`/api/admin/groups/${groupId}`)
      .then((body) => {
        setDetail(body);
        setName(body.group.name);
        const nextSections = body.sections ?? ["apps", "agents"];
        setSections(nextSections);
        setEditing(normalizeGroupEditing(nextSections, body.editing ?? body.sections ?? ["apps", "agents"]));
        const nextSettingsPages = body.settingsPages ?? [];
        setSettingsPages(nextSettingsPages);
        setSettingsPageEditing(
          normalizeGroupSettingsEditing(nextSettingsPages, body.settingsEditing ?? nextSettingsPages),
        );
        setToolKeys(body.tools.filter((tool) => tool.granted).map((tool) => tool.key));
        setAgentIds(body.agents.filter((agent) => agent.granted).map((agent) => agent.id));
        setAppIds((body.apps ?? []).filter((app) => app.granted).map((app) => app.id));
        setWidgetTypes(
          (body.widgets ?? []).filter((widget) => widget.granted && !widget.required).map((widget) => widget.type),
        );
        setAppBuilderMcp(body.group.appBuilderMcp === true);
        setAgentLimit(limitField(body.costLimits?.agent));
        setAppLimit(limitField(body.costLimits?.app));
        setWorkflowLimit(limitField(body.costLimits?.workflow));
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, [groupId]);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    try {
      const body = await api<GroupDetail>(`/api/admin/groups/${groupId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          sections,
          editing: normalizeGroupEditing(sections, editing),
          settingsPages,
          settingsEditing: normalizeGroupSettingsEditing(settingsPages, settingsPageEditing),
          toolKeys,
          agentIds,
          appIds,
          widgetTypes,
          appBuilderMcp,
          costLimits: {
            agent: agentLimit.trim() === "" ? null : Number(agentLimit.trim()),
            app: appLimit.trim() === "" ? null : Number(appLimit.trim()),
            workflow: workflowLimit.trim() === "" ? null : Number(workflowLimit.trim()),
          },
        }),
      });
      setDetail(body);
      setName(body.group.name);
      const nextSections = body.sections ?? sections;
      setSections(nextSections);
      setEditing(normalizeGroupEditing(nextSections, body.editing ?? editing));
      const nextSettingsPages = body.settingsPages ?? settingsPages;
      setSettingsPages(nextSettingsPages);
      setSettingsPageEditing(
        normalizeGroupSettingsEditing(nextSettingsPages, body.settingsEditing ?? settingsPageEditing),
      );
      setAppBuilderMcp(body.group.appBuilderMcp === true);
      setSaved(true);
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function onAddMember(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const body = await api<{ members: GroupMember[] }>(`/api/admin/groups/${groupId}/members`, {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setEmail("");
      setDetail((current) => (current ? { ...current, members: body.members } : current));
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function onRemoveMember(userId: string) {
    setError(null);
    try {
      const body = await api<{ members: GroupMember[] }>(
        `/api/admin/groups/${groupId}/members/${userId}`,
        { method: "DELETE" },
      );
      setDetail((current) => (current ? { ...current, members: body.members } : current));
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function onDelete() {
    setError(null);
    try {
      await api(`/api/admin/groups/${groupId}`, { method: "DELETE" });
      onDeleted();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  if (!detail) return error ? <Alert color="red">{error}</Alert> : <Loader size="sm" />;

  return (
    <>
    <form onSubmit={(event) => void onSave(event)}>
      <Stack gap="md">
        <TextInput label="Name" value={name} onChange={(event) => setName(event.currentTarget.value)} />
        <Stack gap="xs">
          <Text fw={600}>Monthly limits per member</Text>
          <Text size="sm" c="dimmed">
            Each person in this group can spend this much in a UTC month on every agent, every app, or every workflow,
            including ones they create. Empty means this group sets no limit for that category. Someone in more than
            one group gets the lowest limit that is set.
          </Text>
          <TextInput label="Agents (USD)" value={agentLimit} onChange={(event) => { setAgentLimit(event.currentTarget.value); setSaved(false); }} />
          <TextInput label="Apps (USD)" value={appLimit} onChange={(event) => { setAppLimit(event.currentTarget.value); setSaved(false); }} />
          <TextInput label="Workflows (USD)" value={workflowLimit} onChange={(event) => { setWorkflowLimit(event.currentTarget.value); setSaved(false); }} />
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Sections</Text>
          <Text size="sm" c="dimmed">
            People in this group can open a checked section. Editing on Apps, Agents, Tools, and
            Workflows lets them change an item there. Models and Activities are view only. Settings
            stays open to every signed-in person; Profile is always there. Choose which other
            settings pages this group may open or edit below.
            Someone in more than one group can open a section, or edit it, when any of their groups
            allows it. An admin can open and edit every section and every settings page.
          </Text>
          {GROUP_SECTIONS.map((section) => (
            <Group key={section.id} justify="space-between" wrap="nowrap">
              <Checkbox
                label={section.label}
                checked={sections.includes(section.id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  const nextSections = checked
                    ? [...sections, section.id]
                    : sections.filter((id) => id !== section.id);
                  setSections(nextSections);
                  setEditing((current) => {
                    if (EDITING_OPTION.has(section.id)) {
                      return checked
                        ? [...current, section.id]
                        : current.filter((id) => id !== section.id);
                    }
                    return normalizeGroupEditing(nextSections, current);
                  });
                  setSaved(false);
                }}
              />
              {EDITING_OPTION.has(section.id) ? (
                <Checkbox
                  label="Editing"
                  checked={editing.includes(section.id)}
                  disabled={!sections.includes(section.id)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setEditing((current) =>
                      checked ? [...current, section.id] : current.filter((id) => id !== section.id),
                    );
                    setSaved(false);
                  }}
                />
              ) : null}
            </Group>
          ))}
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Settings pages</Text>
          <Text size="sm" c="dimmed">
            Profile is not listed here; every signed-in person can open it. Promote stays with admins
            only.
          </Text>
          {SETTINGS_GROUP_PAGES.map((page) => (
            <Group key={page.id} justify="space-between" wrap="nowrap">
              <Checkbox
                label={page.label}
                checked={settingsPages.includes(page.id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  const nextPages = checked
                    ? [...settingsPages, page.id]
                    : settingsPages.filter((id) => id !== page.id);
                  setSettingsPages(nextPages);
                  setSettingsPageEditing((current) =>
                    normalizeGroupSettingsEditing(
                      nextPages,
                      checked ? current : current.filter((id) => id !== page.id),
                    ),
                  );
                  setSaved(false);
                }}
              />
              <Checkbox
                label="Editing"
                checked={settingsPageEditing.includes(page.id)}
                disabled={!settingsPages.includes(page.id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSettingsPageEditing((current) =>
                    checked ? [...current, page.id] : current.filter((id) => id !== page.id),
                  );
                  setSaved(false);
                }}
              />
            </Group>
          ))}
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Agents</Text>
          <Text size="sm" c="dimmed">
            Members can open these agents and use the same chat. The owner still changes settings and
            deletes the agent.
          </Text>
          {detail.agents.length === 0 ? (
            <Text size="sm" c="dimmed">
              No agents yet.
            </Text>
          ) : (
            <OwnerGroupedChecks
              items={detail.agents}
              selectedIds={agentIds}
              onToggle={(id, checked) => {
                setAgentIds((current) =>
                  checked ? [...current, id] : current.filter((agentId) => agentId !== id),
                );
                setSaved(false);
              }}
            />
          )}
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Tools</Text>
          <Text size="sm" c="dimmed">
            Members can add these tools on agents and apps they own. A run still uses the tools
            enabled for the deployment and selected on the agent.
          </Text>
          {detail.tools.length === 0 ? (
            <Text size="sm" c="dimmed">
              No tools are enabled.
            </Text>
          ) : null}
          {detail.tools.map((tool) => (
            <Checkbox
              key={tool.key}
              label={tool.name}
              checked={toolKeys.includes(tool.key)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setToolKeys((current) =>
                  checked ? [...current, tool.key] : current.filter((key) => key !== tool.key),
                );
                setSaved(false);
              }}
            />
          ))}
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Apps</Text>
          <Text size="sm" c="dimmed">
            Members can open a checked app and call the tools and agents checked on that app, even when
            those items are not granted here. The owner can still open it, and editing stays with that
            owner.
          </Text>
          {(detail.apps ?? []).length === 0 ? (
            <Text size="sm" c="dimmed">
              No apps yet.
            </Text>
          ) : (
            <OwnerGroupedChecks
              items={detail.apps ?? []}
              selectedIds={appIds}
              onToggle={(id, checked) => {
                setAppIds((current) =>
                  checked ? [...current, id] : current.filter((appId) => appId !== id),
                );
                setSaved(false);
              }}
            />
          )}
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Widgets</Text>
          <Text size="sm" c="dimmed">
            Members can receive a checked reply. Text is included for every person.
          </Text>
          {(detail.widgets ?? []).map((widget) => (
            <Checkbox
              key={widget.type}
              label={widget.label}
              checked={widget.required || widgetTypes.includes(widget.type)}
              disabled={widget.required}
              onChange={(event) => {
                if (widget.required) return;
                const checked = event.currentTarget.checked;
                setWidgetTypes((current) =>
                  checked ? [...current, widget.type] : current.filter((type) => type !== widget.type),
                );
                setSaved(false);
              }}
            />
          ))}
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>MCP</Text>
          <Text size="sm" c="dimmed">
            When on, people in this group see App Builder tools on the external MCP server. Those tools create and
            edit apps this person owns, and list, create, and edit workflows and agents they own, including an agent's
            database calls. Listing workflows needs Workflows open. Listing agents needs Agents open. Creating and
            editing need Editing on that section. An admin always has them.
          </Text>
          <Checkbox
            label="App Builder exposed in MCP"
            checked={appBuilderMcp}
            onChange={(event) => {
              setAppBuilderMcp(event.currentTarget.checked);
              setSaved(false);
            }}
          />
        </Stack>
        {error ? (
          <Alert color="red" title="Could not save">
            {error}
          </Alert>
        ) : null}
        {saved ? <Alert color="green">Saved.</Alert> : null}
        <Group>
          <Button type="submit">Save</Button>
          <Button type="button" variant="subtle" color="red" onClick={() => void onDelete()}>
            Delete group
          </Button>
        </Group>
      </Stack>
    </form>
    <form onSubmit={(event) => void onAddMember(event)}>
      <Stack gap="xs" mt="md">
        <Text fw={600}>People</Text>
        <Text size="sm" c="dimmed">
          Add someone who is already on the user list. Add a new person from Users.
        </Text>
        {detail.members.map((member) => (
          <Group key={member.id} justify="space-between">
            <Text size="sm">{member.email}</Text>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Remove ${member.email}`}
              onClick={() => void onRemoveMember(member.id)}
            >
              <IconTrash size={16} stroke={1.5} />
            </ActionIcon>
          </Group>
        ))}
        <Group align="flex-end">
          <TextInput
            label="Email"
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
            style={{ flex: 1 }}
          />
          <Button type="submit" variant="default">
            Add person
          </Button>
        </Group>
      </Stack>
    </form>
    </>
  );
}
