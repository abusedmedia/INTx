import { Avatar, Group, Loader, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import type { AppSection } from "../sections";
import type { GrantableSettingsPageId, SettingsPageId } from "../../worker/access/settings-pages";

type Profile = {
  id: string;
  email: string;
  name: string;
  pictureUrl: string;
  admin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  lastAccessAt: string | null;
  groups: { id: string; name: string }[];
  sections: AppSection[];
  settingsPages: SettingsPageId[];
  settingsEditing: GrantableSettingsPageId[];
};

function formatWhen(value: string | null): string {
  if (!value?.trim()) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function userInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]!}${parts[parts.length - 1]![0]!}`.toUpperCase();
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return "?";
}

export function ProfilePanel({ displayName }: { displayName: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Profile>("/api/me/profile")
      .then((body) => {
        setProfile(body);
        setError(null);
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, []);

  if (error) {
    return (
      <Text c="red" size="sm">
        {error}
      </Text>
    );
  }
  if (!profile) {
    return <Loader size="sm" />;
  }

  const pictureUrl = profile.pictureUrl.trim() || null;

  return (
    <Stack gap="lg">
      <Group wrap="nowrap" align="flex-start" gap="md">
        <Avatar src={pictureUrl} alt="" radius="xl" size={72}>
          {userInitials(displayName)}
        </Avatar>
        <Stack gap={4} style={{ minWidth: 0 }}>
          <Text fw={600} size="lg" truncate>
            {displayName}
          </Text>
          <Text size="sm" c="dimmed" truncate>
            {profile.email}
          </Text>
          {profile.admin ? (
            <Text size="xs" c="dimmed">
              Admin
            </Text>
          ) : null}
        </Stack>
      </Group>
      <Stack gap="xs">
        <Text size="sm">
          <Text span fw={500}>
            Signed up
          </Text>{" "}
          {formatWhen(profile.createdAt)}
        </Text>
        <Text size="sm">
          <Text span fw={500}>
            Last sign-in
          </Text>{" "}
          {formatWhen(profile.lastLoginAt)}
        </Text>
        <Text size="sm">
          <Text span fw={500}>
            Last access
          </Text>{" "}
          {formatWhen(profile.lastAccessAt)}
        </Text>
      </Stack>
      <Stack gap="xs">
        <Text fw={500} size="sm">
          Groups
        </Text>
        {profile.groups.length < 1 ? (
          <Text size="sm" c="dimmed">
            Not in any group.
          </Text>
        ) : (
          profile.groups.map((group) => (
            <Text key={group.id} size="sm">
              {group.name}
            </Text>
          ))
        )}
      </Stack>
    </Stack>
  );
}