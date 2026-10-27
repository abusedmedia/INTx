import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
} from "@mantine/core";
import { IconPencil, IconTrash } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";

type Person = {
  id: string;
  email: string;
  name: string;
  createdAt: string;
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

function UserEditor({ person, onClose }: { person: Person; onClose: () => void }) {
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
      onClose();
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
          First sign-in
        </Text>
        <Text size="sm">{signedInLabel(person.createdAt)}</Text>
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
        <Button variant="default" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button loading={saving} disabled={loading} onClick={() => void save()}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}

export function UsersPanel({ selfId }: { selfId: string }) {
  const [users, setUsers] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);
  const [editing, setEditing] = useState<Person | null>(null);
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
        Google accounts that have signed in. Removing one deletes that account, its agents, its
        apps, and its group memberships. The signed-in account stays.
      </Text>
      {loading ? <Loader size="sm" /> : null}
      {!loading && users.length === 0 ? (
        <Text size="sm" c="dimmed">
          No one has signed in.
        </Text>
      ) : null}
      {users.map((person) => {
        const label = person.name.trim() || person.email;
        return (
          <Group key={person.id} justify="space-between" wrap="nowrap">
            <Stack gap={0}>
              <Text size="sm">{label}</Text>
              {person.name.trim() ? (
                <Text size="xs" c="dimmed">
                  {person.email}
                </Text>
              ) : null}
            </Stack>
            <Group gap={2} wrap="nowrap">
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label={`Edit ${person.email}`}
                disabled={removing !== null}
                onClick={() => setEditing(person)}
              >
                <IconPencil size={16} stroke={1.5} />
              </ActionIcon>
              {person.id === selfId ? null : (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label={`Remove ${person.email}`}
                  loading={removing === person.id}
                  disabled={removing !== null}
                  onClick={() => void onRemove(person)}
                >
                  <IconTrash size={16} stroke={1.5} />
                </ActionIcon>
              )}
            </Group>
          </Group>
        );
      })}
      {error ? (
        <Alert color="red" title="Could not update users">
          {error}
        </Alert>
      ) : null}
      <Modal opened={editing !== null} onClose={() => setEditing(null)} title="User" size="md">
        {editing ? <UserEditor key={editing.id} person={editing} onClose={() => setEditing(null)} /> : null}
      </Modal>
    </Stack>
  );
}
