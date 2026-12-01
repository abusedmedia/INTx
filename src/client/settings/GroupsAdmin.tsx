import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  Collapse,
  Group,
  Loader,
  Select,
  Stack,
  Switch,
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

import type { AppSection } from "../sections";

const GROUP_SECTIONS: { id: AppSection; label: string }[] = [
  { id: "apps", label: "Apps" },
  { id: "agents", label: "Agents" },
  { id: "tools", label: "Tools" },
  { id: "workflows", label: "Workflows" },
  { id: "activities", label: "Activities" },
  { id: "settings", label: "Settings" },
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
  tools: { key: string; name: string; granted: boolean }[];
  agents: { id: string; name: string; ownerEmail: string; granted: boolean }[];
  apps: { id: string; name: string; ownerEmail: string | null; granted: boolean }[];
  widgets: { type: string; label: string; granted: boolean; required: boolean }[];
};

type OwnedItem = { id: string; name: string; ownerEmail: string | null };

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

type Invitation = {
  id: string;
  email: string;
  kind: "member" | "guest";
  groupIds: string[];
  status: "pending" | "accepted" | "revoked";
  createdAt: string;
};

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
  const [toolKeys, setToolKeys] = useState<string[]>([]);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [appIds, setAppIds] = useState<string[]>([]);
  const [widgetTypes, setWidgetTypes] = useState<string[]>([]);
  const [appBuilderMcp, setAppBuilderMcp] = useState(false);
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
        setToolKeys(body.tools.filter((tool) => tool.granted).map((tool) => tool.key));
        setAgentIds(body.agents.filter((agent) => agent.granted).map((agent) => agent.id));
        setAppIds((body.apps ?? []).filter((app) => app.granted).map((app) => app.id));
        setWidgetTypes(
          (body.widgets ?? []).filter((widget) => widget.granted && !widget.required).map((widget) => widget.type),
        );
        setAppBuilderMcp(body.group.appBuilderMcp === true);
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
          toolKeys,
          agentIds,
          appIds,
          widgetTypes,
          appBuilderMcp,
        }),
      });
      setDetail(body);
      setName(body.group.name);
      const nextSections = body.sections ?? sections;
      setSections(nextSections);
      setEditing(normalizeGroupEditing(nextSections, body.editing ?? editing));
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
          <Text fw={600}>Sections</Text>
          <Text size="sm" c="dimmed">
            People in this group can open a checked section. Editing on Apps, Agents, and Tools lets
            them change an item there. Settings is editable when it is open; Activities is view only.
            Someone in more than one group can open a section, or edit it, when any of their groups
            allows it. An admin can open and edit every section.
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
            Recorded on the group. A run still uses the tools enabled for the deployment and selected
            on the agent.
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
          Add a Google account that has already signed in. Someone who has not signed in yet needs an
          invitation.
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

export function InvitationsPanel() {
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [guestAccess, setGuestAccess] = useState(false);
  const [email, setEmail] = useState("");
  const [kind, setKind] = useState<"member" | "guest">("member");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [acceptUrl, setAcceptUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api<{ groups: GroupRecord[] }>("/api/admin/groups"),
      api<{ invitations: Invitation[] }>("/api/admin/invitations"),
      api<{ guestAccess: boolean }>("/api/admin/settings"),
    ])
      .then(([groupBody, invitationBody, settingsBody]) => {
        setGroups(groupBody.groups);
        setInvitations(invitationBody.invitations);
        setGuestAccess(settingsBody.guestAccess);
      })
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoading(false));
  }, []);

  async function onGuestAccess(next: boolean) {
    setError(null);
    const previous = guestAccess;
    setGuestAccess(next);
    if (!next) setKind("member");
    try {
      const body = await api<{ guestAccess: boolean }>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ guestAccess: next }),
      });
      setGuestAccess(body.guestAccess);
    } catch (err) {
      setGuestAccess(previous);
      setError(messageOf(err));
    }
  }

  async function onInvite(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setAcceptUrl(null);
    try {
      const body = await api<{ invitation: Invitation; acceptUrl: string }>("/api/admin/invitations", {
        method: "POST",
        body: JSON.stringify({ email, kind, groupIds }),
      });
      setInvitations((current) => [body.invitation, ...current]);
      setAcceptUrl(body.acceptUrl);
      setEmail("");
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function onRevoke(invitationId: string) {
    setError(null);
    try {
      const body = await api<{ invitations: Invitation[] }>(`/api/admin/invitations/${invitationId}`, {
        method: "DELETE",
      });
      setInvitations(body.invitations);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  function groupLabel(ids: string[]): string {
    return ids.map((id) => groups.find((group) => group.id === id)?.name ?? "Removed group").join(", ");
  }

  if (loading) return <Loader size="sm" />;

  return (
    <Stack gap="md">
      <Text c="dimmed" size="sm">
        An invitation names a Google account, whether that person is a member or a guest, and the
        groups they join when they open the link. INTx does not send the email.
      </Text>
      <Switch
        label="Allow guest invitations"
        description="Off by default. A guest is a Google account outside the organization. While this is off, a guest invitation cannot be created or accepted."
        checked={guestAccess}
        onChange={(event) => void onGuestAccess(event.currentTarget.checked)}
      />
      <form onSubmit={(event) => void onInvite(event)}>
        <Stack gap="sm">
          <TextInput
            label="Google email"
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
          />
          <Select
            label="Kind"
            data={
              guestAccess
                ? [
                    { value: "member", label: "Member" },
                    { value: "guest", label: "Guest" },
                  ]
                : [{ value: "member", label: "Member" }]
            }
            value={kind}
            allowDeselect={false}
            onChange={(value) => {
              if (value === "member" || value === "guest") setKind(value);
            }}
          />
          <Stack gap="xs">
            <Text size="sm" fw={500}>
              Groups
            </Text>
            {groups.length === 0 ? (
              <Text size="sm" c="dimmed">
                Create a group first.
              </Text>
            ) : null}
            {groups.map((group) => (
              <Checkbox
                key={group.id}
                label={group.name}
                checked={groupIds.includes(group.id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setGroupIds((current) =>
                    checked ? [...current, group.id] : current.filter((id) => id !== group.id),
                  );
                }}
              />
            ))}
          </Stack>
          <Button type="submit" disabled={groups.length === 0}>
            Create invitation
          </Button>
        </Stack>
      </form>
      {acceptUrl ? (
        <Stack gap="xs">
          <TextInput label="Accept link" value={acceptUrl} readOnly />
          <Text size="sm" c="dimmed">
            This link is shown once. Copy it and give it to that person.
          </Text>
        </Stack>
      ) : null}
      {error ? (
        <Alert color="red" title="Could not update invitations">
          {error}
        </Alert>
      ) : null}
      <Stack gap="sm">
        {invitations.map((invitation) => (
          <Group key={invitation.id} justify="space-between" align="flex-start" wrap="nowrap">
            <Stack gap={2}>
              <Text size="sm" fw={600}>
                {invitation.email}
              </Text>
              <Text size="xs" c="dimmed">
                {invitation.kind} · {invitation.status}
                {invitation.groupIds.length > 0 ? ` · ${groupLabel(invitation.groupIds)}` : ""}
              </Text>
            </Stack>
            {invitation.status === "pending" ? (
              <Button variant="subtle" color="gray" onClick={() => void onRevoke(invitation.id)}>
                Revoke
              </Button>
            ) : null}
          </Group>
        ))}
      </Stack>
    </Stack>
  );
}
