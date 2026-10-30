import { Center, Checkbox, Loader, ScrollArea, Stack, Text } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { messageOf } from "../api";

export type InterfacePick = {
  id: string;
  name: string;
  description: string;
  selected: boolean;
  locked?: boolean;
};

export function InterfacePickList({
  load,
  save,
  hint,
  empty,
  onError,
}: {
  load: () => Promise<InterfacePick[]>;
  save: (ids: string[]) => Promise<InterfacePick[]>;
  hint: string;
  empty: string;
  onError: (message: string) => void;
}) {
  const [rows, setRows] = useState<InterfacePick[] | null>(null);
  const rowsRef = useRef<InterfacePick[]>([]);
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

  function toggle(id: string, checked: boolean) {
    if (rowsRef.current.some((item) => item.id === id && item.locked)) return;
    const rev = ++revision.current;
    const next = rowsRef.current.map((item) => (item.id === id ? { ...item, selected: checked } : item));
    rowsRef.current = next;
    setRows(next);
    const ids = next.filter((item) => item.selected && !item.locked).map((item) => item.id);
    chain.current = chain.current.then(async () => {
      try {
        const saved = await saveRef.current(ids);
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
          <Checkbox
            key={item.id}
            label={item.name}
            description={item.description || undefined}
            checked={item.selected}
            disabled={item.locked === true}
            onChange={(event) => toggle(item.id, event.currentTarget.checked)}
          />
        ))}
      </Stack>
    </ScrollArea>
  );
}
