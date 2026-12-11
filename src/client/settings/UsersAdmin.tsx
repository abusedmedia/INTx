import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, messageOf } from "../api";

type PersonGroup = {
  id: string;
  name: string;
};

type Person = {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  signedIn: boolean;
  lastLoginAt: string;
  admin?: boolean;
  groups?: PersonGroup[];
};

type UserGroup = {
  id: string;
  name: string;
  member: boolean;
};

function signedInLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function UserEditor({
  person,
  onClose,
}: {
  person: Person;
  onClose: (groups?: PersonGroup[]) => void;
}) {
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ user: Person; groups: UserGroup[] }>(`/api/admin/users/${person.id}`)
      .then((body) => {
        if (cancelled) return;
        setGroups(body.groups);
        setGroupIds(body.groups.filter((group) => group.member).map((group) => group.id));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [person.id]);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const body = await api<{ groups: UserGroup[] }>(`/api/admin/users/${person.id}`, {
        method: "PATCH",
        body: JSON.stringify({ groupIds }),
      });
      setGroups(body.groups);
      setGroupIds(body.groups.filter((group) => group.member).map((group) => group.id));
      onClose(
        body.groups
          .filter((group) => group.member)
          .map((group) => ({ id: group.id, name: group.name })),
      );
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack gap="md">
      <Stack gap={2}>
        <Text size="sm" c="dimmed">
          Name
        </Text>
        <Text size="sm">{person.name.trim() || "—"}</Text>
      </Stack>
      <Stack gap={2}>
        <Text size="sm" c="dimmed">
          Email
        </Text>
        <Text size="sm">{person.email}</Text>
      </Stack>
      <Stack gap={2}>
        <Text size="sm" c="dimmed">
          Sign-in
        </Text>
        <Text size="sm">{person.signedIn ? signedInLabel(person.lastLoginAt || person.createdAt) : "Not signed in yet"}</Text>
      </Stack>
      <Stack gap="xs">
        <Text fw={600}>Groups</Text>
        {loading ? <Loader size="sm" /> : null}
        {!loading && groups.length === 0 ? (
          <Text size="sm" c="dimmed">
            No groups yet.
          </Text>
        ) : null}
        {groups.map((group) => (
          <Checkbox
            key={group.id}
            label={group.name}
            checked={groupIds.includes(group.id)}
            disabled={saving || loading}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setGroupIds((current) =>
                checked ? [...current, group.id] : current.filter((id) => id !== group.id),
              );
            }}
          />
        ))}
      </Stack>
      {error ? (
        <Alert color="red" title="Could not save">
          {error}
        </Alert>
      ) : null}
      <Group justify="flex-end">
        <Button variant="default" onClick={() => onClose()} disabled={saving}>
          Cancel
        </Button>
        <Button loading={saving} disabled={loading} onClick={() => void save()}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}

function AddUser({ onClose, onAdded }: { onClose: () => void; onAdded: (person: Person) => void }) {
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ groups: { id: string; name: string }[] }>("/api/admin/groups")
      .then((body) => {
        if (!cancelled) setGroups(body.groups.map((group) => ({ ...group, member: false })));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const body = await api<{ user: Person }>("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ name, email, groupIds }),
      });
      onAdded(body.user);
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)}>
      <Stack gap="md">
        <TextInput label="Name" value={name} onChange={(event) => setName(event.currentTarget.value)} />
        <TextInput label="Google email" value={email} onChange={(event) => setEmail(event.currentTarget.value)} />
        <Stack gap="xs">
          <Text fw={600}>Groups</Text>
          {loading ? <Loader size="sm" /> : null}
          {!loading && groups.length === 0 ? (
            <Text size="sm" c="dimmed">
              Create a group first.
            </Text>
          ) : null}
          {groups.map((group) => (
            <Checkbox
              key={group.id}
              label={group.name}
              checked={groupIds.includes(group.id)}
              disabled={saving || loading}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setGroupIds((current) =>
                  checked ? [...current, group.id] : current.filter((id) => id !== group.id),
                );
              }}
            />
          ))}
        </Stack>
        {error ? (
          <Alert color="red" title="Could not add">
            {error}
          </Alert>
        ) : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={loading || groups.length === 0}>
            Add user
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function UsersPanel({ selfId }: { selfId: string }) {
  const [users, setUsers] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);
  const [pending, setPending] = useState<Person | null>(null);
  const [editing, setEditing] = useState<Person | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ users: Person[] }>("/api/admin/users")
      .then((body) => setUsers(body.users))
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoading(false));
  }, []);

  async function onRemove(person: Person) {
    setError(null);
    setRemoving(person.id);
    try {
      await api(`/api/admin/users/${person.id}`, { method: "DELETE" });
      setUsers((current) => current.filter((item) => item.id !== person.id));
      setPending(null);
      if (editing?.id === person.id) setEditing(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Stack gap="md">
      <Text c="dimmed" size="sm">
        People who may sign in with Google. Add a name, email, and groups before they sign in. A Google
        account that is not on this list is refused. Removing one deletes that account and the agents,
        apps, and workflows they own. The signed-in account stays.
      </Text>
      <Group>
        <Button leftSection={<IconPlus size={16} stroke={1.5} />} onClick={() => setAdding(true)}>
          Add user
        </Button>
      </Group>
      {loading ? <Loader size="sm" /> : null}
      {!loading && users.length === 0 ? (
        <Text size="sm" c="dimmed">
          No one is on the list.
        </Text>
      ) : null}
      {users.map((person) => {
        const label = person.name.trim() || person.email;
        return (
          <Group key={person.id} justify="space-between" wrap="nowrap">
            <Stack gap={0}>
              <Group gap={6} wrap="nowrap">
                <Text size="sm">{label}</Text>
                {person.admin ? (
                  <Badge size="xs" variant="light">
                    Super admin
                  </Badge>
                ) : null}
              </Group>
              {person.name.trim() ? (
                <Text size="xs" c="dimmed">
                  {person.email}
                </Text>
              ) : null}
              {person.signedIn ? null : (
                <Text size="xs" c="dimmed">
                  Not signed in yet
                </Text>
              )}
              {person.groups && person.groups.length > 0 ? (
                <Group gap={4} mt={4}>
                  {person.groups.map((group) => (
                    <Badge key={group.id} size="xs" variant="outline" color="gray">
                      {group.name}
                    </Badge>
                  ))}
                </Group>
              ) : null}
            </Stack>
            <Group gap={2} wrap="nowrap">
              {person.admin && person.id !== selfId ? null : (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label={`Edit ${person.email}`}
                  disabled={removing !== null}
                  onClick={() => setEditing(person)}
                >
                  <IconPencil size={16} stroke={1.5} />
                </ActionIcon>
              )}
              {person.id === selfId || person.admin ? null : (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label={`Remove ${person.email}`}
                  loading={removing === person.id}
                  disabled={removing !== null}
                  onClick={() => {
                    setError(null);
                    setPending(person);
                  }}
                >
                  <IconTrash size={16} stroke={1.5} />
                </ActionIcon>
              )}
            </Group>
          </Group>
        );
      })}
      {error && !pending ? (
        <Alert color="red" title="Could not update users">
          {error}
        </Alert>
      ) : null}
      <Modal opened={adding} onClose={() => setAdding(false)} title="Add user" size="md">
        {adding ? (
          <AddUser
            onClose={() => setAdding(false)}
            onAdded={(person) => setUsers((current) => [...current, person].sort((a, b) => a.email.localeCompare(b.email)))}
          />
        ) : null}
      </Modal>
      <Modal opened={editing !== null} onClose={() => setEditing(null)} title="User" size="md">
        {editing ? (
          <UserEditor
            key={editing.id}
            person={editing}
            onClose={(groups) => {
              if (groups) {
                setUsers((current) =>
                  current.map((item) => (item.id === editing.id ? { ...item, groups } : item)),
                );
              }
              setEditing(null);
            }}
          />
        ) : null}
      </Modal>
      <Modal
        opened={pending !== null}
        onClose={() => {
          if (removing === null) setPending(null);
        }}
        title="Remove user"
        size="md"
      >
        {pending ? (
          <Stack gap="md">
            <Text size="sm">
              Remove {pending.name.trim() || pending.email}? This deletes their account and everything they
              own: agents, apps, workflows, chats, and private databases. A personal chat on someone else's
              agent is deleted too. Messages in a shared chat stay. Tools and activity history stay. Adding
              the email again creates a new account.
            </Text>
            {error ? (
              <Alert color="red" title="Could not update users">
                {error}
              </Alert>
            ) : null}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPending(null)} disabled={removing !== null}>
                Cancel
              </Button>
              <Button color="red" loading={removing === pending.id} onClick={() => void onRemove(pending)}>
                Remove
              </Button>
            </Group>
          </Stack>
        ) : null}
      </Modal>
    </Stack>
  );
}
