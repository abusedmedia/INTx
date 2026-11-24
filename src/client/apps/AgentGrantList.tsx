import { Center, Checkbox, Loader, ScrollArea, Stack, Text } from "@mantine/core";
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
  selected: boolean;
  calls: AgentGrantCall[];
};

export type AgentGrantSave = {
  id: string;
  calls: string[];
};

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
    const payload: AgentGrantSave[] = next
      .filter((item) => item.selected)
      .map((item) => ({
        id: item.id,
        calls: item.calls.filter((call) => call.selected).map((call) => call.name),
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

  function toggleAgent(id: string, checked: boolean) {
    if (disabled) return;
    persist(
      rowsRef.current.map((item) =>
        item.id === id
          ? {
              ...item,
              selected: checked,
              calls: item.calls.map((call) => ({ ...call, selected: checked })),
            }
          : item,
      ),
    );
  }

  function toggleCall(agentId: string, callName: string, checked: boolean) {
    if (disabled) return;
    persist(
      rowsRef.current.map((item) => {
        if (item.id !== agentId) return item;
        const calls = item.calls.map((call) =>
          call.name === callName ? { ...call, selected: checked } : call,
        );
        return {
          ...item,
          selected: checked ? true : item.selected,
          calls,
        };
      }),
    );
  }

  if (rows === null) {
    return (
      <Center className="intx-interface-picks-loading">
        <Loader size="sm" />
      </Center>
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
        {rows.map((item) => (
          <Stack key={item.id} gap={6}>
            <Checkbox
              label={item.name}
              description={item.description || undefined}
              checked={item.selected}
              disabled={disabled}
              onChange={(event) => toggleAgent(item.id, event.currentTarget.checked)}
            />
            {item.calls.length > 0 ? (
              <Stack gap={4} pl="md">
                {item.calls.map((call) => (
                  <Checkbox
                    key={call.name || "__default"}
                    label={call.name || "Database call"}
                    description={call.name ? "Database call" : "Unnamed database call"}
                    checked={item.selected && call.selected}
                    disabled={disabled}
                    onChange={(event) => toggleCall(item.id, call.name, event.currentTarget.checked)}
                  />
                ))}
              </Stack>
            ) : null}
          </Stack>
        ))}
      </Stack>
    </ScrollArea>
  );
}
