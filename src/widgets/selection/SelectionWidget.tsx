import { Button, Checkbox, Radio, Stack } from "@mantine/core";
import { useRef, useState } from "react";
import { readSelectionModel, selectionLabels, selectionValues } from "./model.ts";

export function SelectionWidget({
  model,
  value,
  onChange,
  onSubmit,
  disabled = false,
}: {
  model: unknown;
  value?: readonly string[];
  onChange?: (selection: string[]) => void;
  /** When set, a radio choice sends its label, and checkboxes send after Continue. */
  onSubmit?: (labels: string) => void;
  disabled?: boolean;
}) {
  const parsed = readSelectionModel(model);
  const [held, setHeld] = useState<string[]>([]);
  const sent = useRef(false);
  if (disabled) sent.current = false;
  if (!parsed || parsed.options.length === 0) return null;
  const selected = selectionValues(parsed, value === undefined ? held : value);
  const report = (next: string[]) => {
    const kept = selectionValues(parsed, next);
    if (value === undefined) setHeld(kept);
    onChange?.(kept);
    return kept;
  };
  const submit = (next: string[]) => {
    if (!onSubmit || disabled || sent.current) return;
    const labels = selectionLabels(parsed, next);
    if (!labels) return;
    sent.current = true;
    onSubmit(labels);
  };
  if (parsed.multiple) {
    return (
      <Checkbox.Group label={parsed.prompt} value={selected} onChange={report} disabled={disabled}>
        <Stack gap="xs" mt={parsed.prompt ? "xs" : 0}>
          {parsed.options.map((option) => (
            <Checkbox key={option.value} value={option.value} label={option.label} />
          ))}
          {onSubmit ? (
            <Button
              type="button"
              size="xs"
              variant="light"
              disabled={disabled || selected.length === 0}
              onClick={() => submit(selected)}
            >
              Continue
            </Button>
          ) : null}
        </Stack>
      </Checkbox.Group>
    );
  }
  return (
    <Radio.Group
      label={parsed.prompt}
      value={selected[0] ?? null}
      disabled={disabled}
      onChange={(next) => {
        const kept = report([next]);
        submit(kept);
      }}
    >
      <Stack gap="xs" mt={parsed.prompt ? "xs" : 0}>
        {parsed.options.map((option) => (
          <Radio key={option.value} value={option.value} label={option.label} />
        ))}
      </Stack>
    </Radio.Group>
  );
}
