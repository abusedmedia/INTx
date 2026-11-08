import { Button, Checkbox, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";
import { readTasksModel, tasksChecked, tasksDirty, tasksMessage } from "./model.ts";

export function TasksWidget({
  model,
  value,
  onChange,
  onSubmit,
  disabled = false,
}: {
  model: unknown;
  /** Checked flags in item order when the parent holds the list. */
  value?: readonly boolean[];
  onChange?: (checked: boolean[]) => void;
  /** When set, Update sends the markdown checklist after a change. */
  onSubmit?: (message: string) => void;
  disabled?: boolean;
}) {
  const parsed = readTasksModel(model);
  const [held, setHeld] = useState<boolean[] | null>(null);
  const sent = useRef(false);
  if (disabled) sent.current = false;
  if (!parsed || parsed.items.length === 0) return null;
  const checked = tasksChecked(parsed, value === undefined ? held ?? parsed.items.map((item) => item.checked) : value);
  const dirty = tasksDirty(parsed, checked);
  const report = (index: number, nextChecked: boolean) => {
    const next = checked.map((item, itemIndex) => (itemIndex === index ? nextChecked : item));
    if (value === undefined) setHeld(next);
    onChange?.(next);
    return next;
  };
  const submit = (next: boolean[]) => {
    if (!onSubmit || disabled || sent.current || !tasksDirty(parsed, next)) return;
    sent.current = true;
    onSubmit(tasksMessage(parsed, next));
  };
  return (
    <Stack gap="xs">
      {parsed.prompt ? (
        <Text size="sm" fw={500}>
          {parsed.prompt}
        </Text>
      ) : null}
      {parsed.items.map((item, index) => (
        <Checkbox
          key={item.id}
          label={item.label}
          checked={checked[index]}
          disabled={disabled}
          onChange={(event) => report(index, event.currentTarget.checked)}
        />
      ))}
      {onSubmit && dirty ? (
        <Button type="button" size="xs" variant="light" disabled={disabled} onClick={() => submit(checked)}>
          Update
        </Button>
      ) : null}
    </Stack>
  );
}
