import { Badge, Group, Paper, Stack, Text } from "@mantine/core";

export function ActivityFeed({
  title,
  subtitle,
  totals,
  rows,
  empty,
}: {
  title: string;
  subtitle: string;
  totals: { label: string; value: string }[];
  rows: { id: string; primary: string; secondary: string }[];
  empty: string;
}) {
  return (
    <Stack gap="sm" p="md">
      <div>
        <Text fw={600}>{title}</Text>
        {subtitle ? (
          <Text size="sm" c="dimmed">
            {subtitle}
          </Text>
        ) : null}
      </div>
      <Group gap="xs">
        {totals.map((item) => (
          <Badge key={item.label} variant="light" color="gray">
            {item.label}: {item.value}
          </Badge>
        ))}
      </Group>
      {rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {empty}
        </Text>
      ) : (
        rows.map((row) => (
          <Paper key={row.id} withBorder p="sm" radius="md">
            <Text size="sm">{row.primary}</Text>
            <Text size="xs" c="dimmed">
              {row.secondary}
            </Text>
          </Paper>
        ))
      )}
    </Stack>
  );
}
