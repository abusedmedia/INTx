import { Group, NavLink } from "@mantine/core";
import { IconPlus, IconUpload } from "@tabler/icons-react";

type SidebarCreateImportRowProps = {
  newLabel: string;
  onNew: () => void;
  onImport: () => void;
};

export function SidebarCreateImportRow({ newLabel, onNew, onImport }: SidebarCreateImportRowProps) {
  return (
    <Group className="intx-nav-create-row" gap={4} wrap="nowrap" grow>
      <NavLink
        className="intx-navlink"
        label={newLabel}
        leftSection={<IconPlus size={18} stroke={1.5} />}
        onClick={onNew}
      />
      <NavLink
        className="intx-navlink"
        label="Import"
        leftSection={<IconUpload size={18} stroke={1.5} />}
        onClick={onImport}
      />
    </Group>
  );
}