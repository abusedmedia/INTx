import { Combobox, Checkbox, TextInput, useCombobox } from "@mantine/core";
import { useEffect, useState } from "react";
import { MAX_SIDEBAR_FOLDER } from "../../worker/shell/sidebar-placement";

export type SidebarPlacementValue = {
  folder: string;
  starred: boolean;
};

export function SidebarPlacementFields({
  value,
  folders,
  disabled,
  onChange,
}: {
  value: SidebarPlacementValue;
  folders: readonly string[];
  disabled?: boolean;
  onChange: (next: SidebarPlacementValue) => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = Boolean(disabled) || busy;

  async function save(next: SidebarPlacementValue) {
    if (locked) return;
    setBusy(true);
    setError(null);
    try {
      await onChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save preferred or folder.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Checkbox
        label="Preferred"
        description="Keeps this item at the top of the sidebar, outside every folder."
        checked={value.starred}
        disabled={locked}
        onChange={(event) => {
          const starred = event.currentTarget.checked;
          void save({ folder: starred ? "" : value.folder, starred });
        }}
      />
      <FolderCombobox
        value={value.folder}
        folders={folders}
        disabled={locked || value.starred}
        onChange={(folder) => void save({ folder, starred: folder ? false : value.starred })}
      />
      {error ? (
        <span style={{ color: "var(--mantine-color-red-6)", fontSize: "var(--mantine-font-size-sm)" }}>
          {error}
        </span>
      ) : null}
    </>
  );
}

function FolderCombobox({
  value,
  folders,
  disabled,
  onChange,
}: {
  value: string;
  folders: readonly string[];
  disabled?: boolean;
  onChange: (folder: string) => void;
}) {
  const combobox = useCombobox({
    onDropdownClose: () => {
      combobox.resetSelectedOption();
      setSearch(value);
    },
  });
  const [search, setSearch] = useState(value);
  useEffect(() => {
    setSearch(value);
  }, [value]);

  const trimmed = search.trim();
  const known = folders.filter((name) => name.toLowerCase().includes(trimmed.toLowerCase()));
  const canCreate =
    trimmed.length > 0 &&
    trimmed.length <= MAX_SIDEBAR_FOLDER &&
    !folders.some((name) => name.toLowerCase() === trimmed.toLowerCase());

  return (
    <Combobox
      store={combobox}
      onOptionSubmit={(option) => {
        if (option === "__clear__") {
          onChange("");
          setSearch("");
          combobox.closeDropdown();
          return;
        }
        if (option === "__create__") {
          onChange(trimmed);
          setSearch(trimmed);
          combobox.closeDropdown();
          return;
        }
        onChange(option);
        setSearch(option);
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target>
        <TextInput
          label="Folder"
          description="Groups this item under a named folder in the sidebar. Preferred items cannot use a folder."
          placeholder="Choose or create a folder"
          value={search}
          disabled={disabled}
          maxLength={MAX_SIDEBAR_FOLDER}
          onChange={(event) => {
            setSearch(event.currentTarget.value);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
          onClick={() => combobox.openDropdown()}
          onFocus={() => combobox.openDropdown()}
          onBlur={() => {
            combobox.closeDropdown();
            setSearch(value);
          }}
        />
      </Combobox.Target>
      <Combobox.Dropdown>
        <Combobox.Options>
          {value ? <Combobox.Option value="__clear__">No folder</Combobox.Option> : null}
          {known.map((name) => (
            <Combobox.Option value={name} key={name}>
              {name}
            </Combobox.Option>
          ))}
          {canCreate ? (
            <Combobox.Option value="__create__">Create “{trimmed}”</Combobox.Option>
          ) : null}
          {!value && known.length === 0 && !canCreate ? (
            <Combobox.Empty>Type a folder name.</Combobox.Empty>
          ) : null}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
