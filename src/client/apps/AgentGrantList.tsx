import { Center, Checkbox, Collapse, Divider, Group, Loader, ScrollArea, Stack, Text, UnstyledButton } from "@mantine/core";
import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { messageOf } from "../api";

export type AgentGrantCall = {
  name: string;
  selected: boolean;
};

export type AgentGrant = {
  id: string;
  name: string;
  description: string;
  plainLanguage: boolean;
  calls: AgentGrantCall[];
  fileCalls: AgentGrantCall[];
};

export type AgentGrantSave = {
  id: string;
  plainLanguage: boolean;
  calls: string[];
  fileCalls: string[];
};

function channelCount(item: AgentGrant): { selected: number; total: number } {
  const total = 1 + item.calls.length + item.fileCalls.length;
  const selected =
    (item.plainLanguage ? 1 : 0) +
    item.calls.filter((call) => call.selected).length +
    item.fileCalls.filter((call) => call.selected).length;
  return { selected, total };
}

function hasGrant(item: AgentGrant): boolean {
  return item.plainLanguage || item.calls.some((call) => call.selected) || item.fileCalls.some((call) => call.selected);
}

export function AgentGrantList({
  load,
  save,
  hint,
  empty,
  disabled = false,
  onError,
}: {
  load: () => Promise<AgentGrant[]>;
  save: (agents: AgentGrantSave[]) => Promise<AgentGrant[]>;
  hint: string;
  empty: string;
  disabled?: boolean;
  onError: (message: string) => void;
}) {
  const [rows, setRows] = useState<AgentGrant[] | null>(null);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const rowsRef = useRef<AgentGrant[]>([]);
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
        setOpened(Object.fromEntries(items.filter(hasGrant).map((item) => [item.id, true])));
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

  function persist(next: AgentGrant[]) {
    const rev = ++revision.current;
    rowsRef.current = next;
    setRows(next);
    const payload: AgentGrantSave[] = next.filter(hasGrant).map((item) => ({
      id: item.id,
      plainLanguage: item.plainLanguage,
      calls: item.calls.filter((call) => call.selected).map((call) => call.name),
      fileCalls: item.fileCalls.filter((call) => call.selected).map((call) => call.name),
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

  function togglePlainLanguage(id: string, checked: boolean) {
    if (disabled) return;
    persist(
      rowsRef.current.map((item) => (item.id === id ? { ...item, plainLanguage: checked } : item)),
    );
    if (checked) setOpened((current) => ({ ...current, [id]: true }));
  }

  function toggleCall(agentId: string, callName: string, checked: boolean) {
    if (disabled) return;
    persist(
      rowsRef.current.map((item) => {
        if (item.id !== agentId) return item;
        return {
          ...item,
          calls: item.calls.map((call) =>
            call.name === callName ? { ...call, selected: checked } : call,
          ),
        };
      }),
    );
    if (checked) setOpened((current) => ({ ...current, [agentId]: true }));
  }

  function toggleFileCall(agentId: string, callName: string, checked: boolean) {
    if (disabled) return;
    persist(
      rowsRef.current.map((item) => {
        if (item.id !== agentId) return item;
        return {
          ...item,
          fileCalls: item.fileCalls.map((call) =>
            call.name === callName ? { ...call, selected: checked } : call,
          ),
        };
      }),
    );
    if (checked) setOpened((current) => ({ ...current, [agentId]: true }));
  }

  if (rows === null) {
    return (
      <Center className="intx-interface-picks-loading">
        <Loader size="sm" />
      </Center>
    );
  }

  const enabled = rows.filter(hasGrant);
  const rest = rows.filter((item) => !hasGrant(item));

  function renderGrant(item: AgentGrant) {
    const open = opened[item.id] === true;
    const counts = channelCount(item);
    return (
      <Stack key={item.id} gap={6}>
        <UnstyledButton
          onClick={() => setOpened((current) => ({ ...current, [item.id]: !open }))}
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
        {item.description ? (
          <Text size="xs" c="dimmed" pl={2}>
            {item.description}
          </Text>
        ) : null}
        <Collapse expanded={open}>
          <Stack gap={4} pl="md">
            <Checkbox
              label="Plain language"
              description="Ask this agent in a model turn"
              checked={item.plainLanguage}
              disabled={disabled}
              onChange={(event) => togglePlainLanguage(item.id, event.currentTarget.checked)}
            />
            {item.calls.length > 0 ? (
              <Text size="xs" c="dimmed">
                Database calls
              </Text>
            ) : null}
            {item.calls.map((call) => (
              <Checkbox
                key={call.name || "__default"}
                label={call.name || "Database call"}
                description={call.name ? "Database call" : "Unnamed database call"}
                checked={call.selected}
                disabled={disabled}
                onChange={(event) => toggleCall(item.id, call.name, event.currentTarget.checked)}
              />
            ))}
            {item.fileCalls.length > 0 ? (
              <Text size="xs" c="dimmed">
                File calls
              </Text>
            ) : null}
            {item.fileCalls.map((call) => (
              <Checkbox
                key={`file:${call.name}`}
                label={call.name}
                description="File call"
                checked={call.selected}
                disabled={disabled}
                onChange={(event) => toggleFileCall(item.id, call.name, event.currentTarget.checked)}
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
        {enabled.map(renderGrant)}
        {enabled.length > 0 && rest.length > 0 ? <Divider /> : null}
        {rest.map(renderGrant)}
      </Stack>
    </ScrollArea>
  );
}
