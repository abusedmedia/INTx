import { Center, Checkbox, Collapse, Divider, Group, Loader, ScrollArea, Stack, Text, UnstyledButton } from "@mantine/core";
import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { messageOf } from "../api";

export type ToolGrantPreset = {
  name: string;
  key: string;
  description: string;
  selected: boolean;
};

export type ToolGrant = {
  key: string;
  name: string;
  description: string;
  full: boolean;
  presets: ToolGrantPreset[];
};

export type ToolGrantSave = {
  key: string;
  full: boolean;
  presets: string[];
};

function channelCount(item: ToolGrant): { selected: number; total: number } {
  const total = 1 + item.presets.length;
  const selected = (item.full ? 1 : 0) + item.presets.filter((preset) => preset.selected).length;
  return { selected, total };
}

function hasGrant(item: ToolGrant): boolean {
  return item.full || item.presets.some((preset) => preset.selected);
}

export function ToolGrantList({
  load,
  save,
  hint,
  empty,
  disabled = false,
  onError,
}: {
  load: () => Promise<ToolGrant[]>;
  save: (tools: ToolGrantSave[]) => Promise<ToolGrant[]>;
  hint: string;
  empty: string;
  disabled?: boolean;
  onError: (message: string) => void;
}) {
  const [rows, setRows] = useState<ToolGrant[] | null>(null);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const rowsRef = useRef<ToolGrant[]>([]);
  const revision = useRef(0);
  const chain = useRef(Promise.resolve());
  const alive = useRef(true);
  const loadRef = useRef(load);
  const saveRef = useRef(save);
  const onErrorRef = useRef(onError);
  loadRef.current = load;
  saveRef.current = save;
  onErrorRef.current = onError;

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    loadRef
      .current()
      .then((items) => {
        if (cancelled) return;
        rowsRef.current = items;
        setRows(items);
        setOpened(Object.fromEntries(items.filter((item) => item.presets.length > 0 && hasGrant(item)).map((item) => [item.key, true])));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        onErrorRef.current(messageOf(err));
        setRows([]);
      });
    return () => {
      cancelled = true;
      alive.current = false;
    };
  }, []);

  function persist(next: ToolGrant[]) {
    const rev = ++revision.current;
    rowsRef.current = next;
    setRows(next);
    const payload: ToolGrantSave[] = next.filter(hasGrant).map((item) => ({
      key: item.key,
      full: item.full,
      presets: item.presets.filter((preset) => preset.selected).map((preset) => preset.name),
    }));
    chain.current = chain.current.then(async () => {
      try {
        const saved = await saveRef.current(payload);
        if (!alive.current || revision.current !== rev) return;
        rowsRef.current = saved;
        setRows(saved);
      } catch (err: unknown) {
        if (!alive.current || revision.current !== rev) return;
        onErrorRef.current(messageOf(err));
        try {
          const fresh = await loadRef.current();
          if (!alive.current || revision.current !== rev) return;
          rowsRef.current = fresh;
          setRows(fresh);
        } catch {
          // The error above is already shown.
        }
      }
    });
  }

  function toggleFull(key: string, checked: boolean) {
    if (disabled) return;
    persist(rowsRef.current.map((item) => (item.key === key ? { ...item, full: checked } : item)));
    if (checked) setOpened((current) => ({ ...current, [key]: true }));
  }

  function togglePreset(key: string, presetName: string, checked: boolean) {
    if (disabled) return;
    persist(
      rowsRef.current.map((item) => {
        if (item.key !== key) return item;
        return {
          ...item,
          presets: item.presets.map((preset) =>
            preset.name === presetName ? { ...preset, selected: checked } : preset,
          ),
        };
      }),
    );
    if (checked) setOpened((current) => ({ ...current, [key]: true }));
  }

  if (rows === null) {
    return (
      <Center className="intx-interface-picks-loading">
        <Loader size="sm" />
      </Center>
    );
  }

  const withCalls = rows.filter((item) => item.presets.length > 0);
  const plain = rows.filter((item) => item.presets.length === 0);

  function renderGrant(item: ToolGrant) {
    if (item.presets.length === 0) {
      return (
        <Checkbox
          key={item.key}
          label={item.name}
          checked={item.full}
          disabled={disabled}
          onChange={(event) => toggleFull(item.key, event.currentTarget.checked)}
        />
      );
    }
    const open = opened[item.key] === true;
    const counts = channelCount(item);
    return (
      <Stack key={item.key} gap={6}>
        <UnstyledButton
          onClick={() => setOpened((current) => ({ ...current, [item.key]: !open }))}
          aria-expanded={open}
          w="100%"
        >
          <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
              <Text size="sm" fw={600} truncate style={{ minWidth: 0 }}>
                {item.name}
              </Text>
              <Text size="xs" c="dimmed">
                {counts.selected}/{counts.total}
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
          <Stack gap={4} pl="md">
            <Checkbox
              label="Full tool"
              description="Call this tool with any parameter"
              checked={item.full}
              disabled={disabled}
              onChange={(event) => toggleFull(item.key, event.currentTarget.checked)}
            />
            {item.presets.map((preset) => (
              <Checkbox
                key={preset.name}
                label={preset.name}
                description={preset.description || "Preset"}
                checked={preset.selected}
                disabled={disabled}
                onChange={(event) => togglePreset(item.key, preset.name, event.currentTarget.checked)}
              />
            ))}
          </Stack>
        </Collapse>
      </Stack>
    );
  }

  return (
    <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
      <Stack gap="sm" p="sm">
        <Text size="sm" c="dimmed">
          {hint}
        </Text>
        {rows.length === 0 ? (
          <Text size="sm" c="dimmed">
            {empty}
          </Text>
        ) : null}
        {withCalls.map(renderGrant)}
        {withCalls.length > 0 && plain.length > 0 ? <Divider /> : null}
        {plain.map(renderGrant)}
      </Stack>
    </ScrollArea>
  );
}
