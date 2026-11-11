import { NativeSelect, TextInput } from "@mantine/core";
import { CRON_PRESETS, cronPresetValue } from "./cron-presets";

export function CronField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (cron: string) => void;
}) {
  return (
    <>
      <NativeSelect
        label="Common"
        description="Choosing one fills the cron. Times are UTC."
        value={cronPresetValue(value)}
        disabled={disabled}
        data={[{ value: "", label: "Custom" }, ...CRON_PRESETS]}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (next) onChange(next);
        }}
      />
      <TextInput
        label="Cron"
        description="Five fields, UTC. For example, 0 8 * * 1-5."
        placeholder="0 8 * * 1-5"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </>
  );
}
