import { Button, MultiSelect, Select, Stack } from "@mantine/core";
import { useRef, useState } from "react";
import { selectionLabels, selectionValues } from "../selection/model.ts";
import { readSelectModel } from "./model.ts";

export function SelectWidget({
  model,
  value,
  onChange,
  onSubmit,
  disabled = false,
}: {
  model: unknown;
  value?: readonly string[];
  onChange?: (selection: string[]) => void;
  /** When set, one choice sends its label, and a multiple choice sends after Continue. */
  onSubmit?: (labels: string) => void;
  disabled?: boolean;
}) {
  const parsed = readSelectModel(model);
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
  return (
    <Stack gap="xs" miw={240}>
      {parsed.multiple ? (
        <MultiSelect
          label={parsed.prompt}
          data={parsed.options}
          value={selected}
          onChange={report}
          disabled={disabled}
          searchable
          nothingFoundMessage="Nothing matches."
          comboboxProps={{ withinPortal: true }}
        />
      ) : (
        <Select
          label={parsed.prompt}
          data={parsed.options}
          value={selected[0] ?? null}
          disabled={disabled}
          searchable
          allowDeselect={false}
          nothingFoundMessage="Nothing matches."
          comboboxProps={{ withinPortal: true }}
          onChange={(next) => {
            if (!next) return;
            const kept = report([next]);
            submit(kept);
          }}
        />
      )}
      {parsed.multiple && onSubmit ? (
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
  );
}
