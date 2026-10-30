import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
  Group,
  Loader,
  Modal,
  ScrollArea,
  SegmentedControl,
  Stack,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { TextWidget } from "../../widgets/text/TextWidget";
import { api, messageOf } from "../api";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { IntxShell } from "../shell/IntxShell";
import { skillPreview, type SkillFrontmatterView } from "./frontmatter";
import { readZip } from "./zip";
import {
  decodeSkillText,
  draftFromFiles,
  isIgnoredSkillPath,
  isSkillTextPath,
  MAX_SKILL_BODY,
  MAX_SKILL_DESCRIPTION,
  MAX_SKILL_NAME,
  normalizeSkillPath,
} from "../../worker/skills/skills";

type User = { email: string; name: string };

type SkillGroup = {
  id: string;
  name: string;
  shared: boolean;
};

type SkillSummary = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  role: "owner" | "member";
  ownerEmail: string;
};

type SkillFile = {
  id: string;
  name: string;
  content: string;
};

type SkillRecord = SkillSummary & {
  body: string;
  files: SkillFile[];
  groups: SkillGroup[];
};

type SkillView = "source" | "preview";

export function SkillsPage({
  user,
  admin,
  sections,
  editing,
}: {
  user: User;
  admin: boolean;
  sections: AppSection[];
  editing: boolean;
}) {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillRecord | null>(null);
  const [body, setBody] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [asideOpen, setAsideOpen] = useState(true);
  const [view, setView] = useState<SkillView>("source");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const creating = useRef(false);
  const skipLoad = useRef<string | null>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);

  function remember(skill: SkillRecord) {
    const saved = { ...skill, groups: skill.groups ?? [] };
    setDetail(saved);
    setBody(saved.body);
    setSkills((current) => [
      {
        id: saved.id,
        name: saved.name,
        description: saved.description,
        createdAt: saved.createdAt,
        updatedAt: saved.updatedAt,
        role: saved.role,
        ownerEmail: saved.ownerEmail,
      },
      ...current.filter((item) => item.id !== saved.id),
    ]);
    setSelectedId(saved.id);
  }

  useEffect(() => {
    api<{ skills: SkillSummary[] }>("/api/skills")
      .then((result) => setSkills(result.skills))
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (!loaded) return;
    setSelectedId((current) => {
      if (current && skills.some((skill) => skill.id === current)) return current;
      return skills.length === 1 ? skills[0].id : null;
    });
  }, [loaded, skills]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setBody("");
      setLoadingDetail(false);
      return;
    }
    if (skipLoad.current === selectedId) {
      skipLoad.current = null;
      setLoadingDetail(false);
      return;
    }
    let cancel = false;
    setLoadingDetail(true);
    setError(null);
    api<{ skill: SkillRecord }>(`/api/skills/${selectedId}`)
      .then((result) => {
        if (cancel) return;
        setDetail(result.skill);
        setBody(result.skill.body);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancel) setLoadingDetail(false);
      });
    return () => {
      cancel = true;
    };
  }, [selectedId]);

  async function onNewSkill() {
    if (creating.current) return;
    creating.current = true;
    setError(null);
    setNotice(null);
    try {
      const result = await api<{ skill: SkillRecord }>("/api/skills", { method: "POST", body: JSON.stringify({}) });
      skipLoad.current = result.skill.id;
      remember(result.skill);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      creating.current = false;
    }
  }

  async function importEntries(root: string, entries: { path: string; text: string | null }[]) {
    const draft = draftFromFiles(root, entries);
    if ("error" in draft) {
      setError(draft.error);
      return;
    }
    setImporting(true);
    setError(null);
    try {
      const result = await api<{ skill: SkillRecord }>("/api/skills", {
        method: "POST",
        body: JSON.stringify({
          name: draft.name,
          description: draft.description,
          body: draft.body,
          files: draft.files,
        }),
      });
      skipLoad.current = result.skill.id;
      remember(result.skill);
      setImportOpen(false);
      setNotice(draft.skipped.length > 0 ? draft.skipped.join(" ") : null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setImporting(false);
    }
  }

  async function onFolder(event: ChangeEvent<HTMLInputElement>) {
    const list = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = "";
    if (list.length === 0) return;
    const relative = list.find((file) => file.webkitRelativePath.includes("/"))?.webkitRelativePath ?? "";
    const root = relative.split("/")[0] || "skill";
    const entries: { path: string; text: string | null }[] = [];
    for (const file of list) {
      const path = normalizeSkillPath((file.webkitRelativePath || file.name).replaceAll("\\", "/"));
      if (!path || isIgnoredSkillPath(path)) continue;
      if (file.size > 1_000_000) {
        entries.push({ path, text: null });
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      entries.push({ path, text: isSkillTextPath(path) ? decodeSkillText(bytes) : null });
    }
    await importEntries(root, entries);
  }

  async function onZip(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const unpacked = await readZip(new Uint8Array(await file.arrayBuffer()));
    if ("error" in unpacked) {
      setError(unpacked.error);
      return;
    }
    await importEntries(
      file.name.replace(/\.zip$/i, ""),
      unpacked.map((item) => ({
        path: item.path,
        text: isSkillTextPath(item.path) ? decodeSkillText(item.bytes) : null,
      })),
    );
  }

  async function onSaveBody() {
    if (!detail || body === detail.body) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api<{ skill: SkillRecord }>(`/api/skills/${detail.id}`, {
        method: "PATCH",
        body: JSON.stringify({ body }),
      });
      remember(result.skill);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  async function onSaveSettings(settings: { name: string; description: string }) {
    if (!detail) return;
    const result = await api<{ skill: SkillRecord }>(`/api/skills/${detail.id}`, {
      method: "PATCH",
      body: JSON.stringify(settings),
    });
    remember(result.skill);
  }

  async function onShare(groupIds: string[]) {
    if (!detail) return [];
    const result = await api<{ groups: SkillGroup[] }>(`/api/skills/${detail.id}/shares`, {
      method: "PUT",
      body: JSON.stringify({ groupIds }),
    });
    setDetail((current) =>
      current && current.id === detail.id ? { ...current, groups: result.groups } : current,
    );
    return result.groups;
  }

  async function onDelete() {
    if (!detail) return;
    await api(`/api/skills/${detail.id}`, { method: "DELETE" });
    setSkills((current) => current.filter((skill) => skill.id !== detail.id));
    setSelectedId(null);
    setDetail(null);
    setNotice(null);
  }

  async function onAddFile(file: File) {
    if (!detail) return;
    const content = await file.text();
    const result = await api<{ skill: SkillRecord }>(`/api/skills/${detail.id}/files`, {
      method: "POST",
      body: JSON.stringify({ name: file.name, content }),
    });
    remember(result.skill);
  }

  async function onSaveFile(file: SkillFile, content: string) {
    if (!detail) return;
    const result = await api<{ skill: SkillRecord }>(`/api/skills/${detail.id}/files/${file.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content }),
    });
    remember(result.skill);
  }

  async function onDeleteFile(file: SkillFile) {
    if (!detail) return;
    const result = await api<{ skill: SkillRecord }>(`/api/skills/${detail.id}/files/${file.id}`, {
      method: "DELETE",
    });
    remember(result.skill);
  }

  const selected = detail && detail.id === selectedId ? detail : null;
  const canEdit = Boolean(selected && editing && selected.role === "owner");

  return (
    <IntxShell
      user={user}
      admin={admin}
      sections={sections}
      section="skills"
      skills={skills}
      loadingSkills={!loaded}
      selectedSkillId={selectedId}
      onSelectSkill={setSelectedId}
      onNewSkill={() => void onNewSkill()}
      onImportSkill={() => setImportOpen(true)}
      editing={editing}
    >
      <Box className={selected ? "intx-page intx-page--interface" : "intx-page intx-page--empty"}>
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {notice ? (
          <Alert color="gray" m="sm" withCloseButton onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        ) : null}
        {!loaded || (selectedId && loadingDetail && !selected) ? (
          <Center className="intx-empty-body">
            <Loader size="sm" />
          </Center>
        ) : selected ? (
          <Box className="intx-interface-workspace">
            <Box className="intx-interface-stage intx-skill-stage">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Stack gap={2}>
                  <Group gap="xs">
                    <Text fw={600}>{selected.name}</Text>
                    {selected.role === "member" ? (
                      <Badge variant="light" color="gray" size="sm">
                        Shared
                      </Badge>
                    ) : null}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {selected.role === "member"
                      ? `Shared${selected.ownerEmail ? ` by ${selected.ownerEmail}` : ""}. Use /${selected.name} in chat. You can read this skill.`
                      : `Use /${selected.name} in an agent or app chat.`}
                  </Text>
                </Stack>
                <Group gap="sm" wrap="nowrap">
                  <SegmentedControl
                    size="xs"
                    value={view}
                    onChange={(next) => setView(next === "preview" ? "preview" : "source")}
                    aria-label="Skill markdown view"
                    data={[
                      { label: "Source", value: "source" },
                      { label: "Preview", value: "preview" },
                    ]}
                  />
                  {canEdit ? (
                    <Button loading={saving} disabled={body === selected.body} onClick={() => void onSaveBody()}>
                      Save
                    </Button>
                  ) : null}
                </Group>
              </Group>
              {view === "source" ? (
                <Textarea
                  className="intx-skill-editor"
                  aria-label="Skill markdown"
                  value={body}
                  readOnly={!canEdit}
                  onChange={(event) => setBody(event.currentTarget.value)}
                  maxLength={MAX_SKILL_BODY}
                  styles={{
                    root: { flex: 1, minHeight: 0, display: "flex", flexDirection: "column" },
                    wrapper: { flex: 1, minHeight: 0 },
                    input: {
                      height: "100%",
                      minHeight: 280,
                      fontFamily: "var(--mantine-font-family-monospace)",
                    },
                  }}
                />
              ) : (
                <ScrollArea className="intx-skill-preview" type="auto" offsetScrollbars>
                  <SkillPreview body={body} />
                </ScrollArea>
              )}
            </Box>
            {canEdit || selected.role === "member" ? (
            <Box className={`intx-interface-aside${asideOpen ? "" : " intx-interface-aside--collapsed"}`}>
              <Tabs defaultValue="files" keepMounted={false} className="intx-interface-tabs">
                <div className="intx-interface-aside-bar">
                  <Tabs.List>
                    <Tabs.Tab value="files">Files</Tabs.Tab>
                    {canEdit ? <Tabs.Tab value="settings">Settings</Tabs.Tab> : null}
                  </Tabs.List>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label={asideOpen ? "Close sidebar" : "Open sidebar"}
                    aria-expanded={asideOpen}
                    onClick={() => setAsideOpen((open) => !open)}
                  >
                    {asideOpen ? <IconChevronRight size={16} stroke={1.5} /> : <IconChevronLeft size={16} stroke={1.5} />}
                  </ActionIcon>
                </div>
                <Tabs.Panel value="files" className="intx-interface-tab">
                  <SkillFiles
                    files={selected.files}
                    empty={canEdit ? "No other files yet." : "No other files."}
                    readOnly={!canEdit}
                    onAdd={onAddFile}
                    onSave={onSaveFile}
                    onDelete={onDeleteFile}
                  />
                </Tabs.Panel>
                {canEdit ? (
                <Tabs.Panel value="settings" className="intx-interface-tab">
                  <SkillSettings
                    key={selected.id}
                    name={selected.name}
                    description={selected.description}
                    groups={selected.groups}
                    onSave={onSaveSettings}
                    onShare={onShare}
                    onDelete={onDelete}
                  />
                </Tabs.Panel>
                ) : null}
              </Tabs>
            </Box>
            ) : null}
          </Box>
        ) : (
          <EmptyBody
            picture="interface"
            sentence={
              skills.length === 0
                ? editing
                  ? "Create a skill, or import a folder or a zip. A skill is a collection of files."
                  : "No skills yet."
                : !editing || skills.every((skill) => skill.role === "member")
                  ? "Select a skill to read it."
                  : "Select a skill to edit it."
            }
          />
        )}
      </Box>
      <Modal opened={importOpen} onClose={() => setImportOpen(false)} title="Import a skill" closeOnClickOutside={!importing}>
        <Stack>
          <Text size="sm">
            Choose a folder or a zip. A skill is a collection of files. The markdown file is shown here. A file named
            SKILL.md is that page when the folder has more than one. The other text files stay with the skill.
          </Text>
          <Group>
            <Button loading={importing} onClick={() => folderRef.current?.click()}>
              Choose a folder
            </Button>
            <Button variant="default" loading={importing} onClick={() => zipRef.current?.click()}>
              Choose a zip
            </Button>
          </Group>
        </Stack>
      </Modal>
      <input
        ref={(node) => {
          folderRef.current = node;
          if (node) node.toggleAttribute("webkitdirectory", true);
        }}
        type="file"
        multiple
        hidden
        onChange={(event) => void onFolder(event)}
      />
      <input ref={zipRef} type="file" accept=".zip,application/zip" hidden onChange={(event) => void onZip(event)} />
    </IntxShell>
  );
}

function SkillPreview({ body }: { body: string }) {
  const preview = skillPreview(body);
  const markdown = preview.markdown.trim();
  if (!preview.frontmatter && !markdown) {
    return (
      <Text size="sm" c="dimmed">
        Nothing to preview.
      </Text>
    );
  }
  return (
    <Stack gap="md">
      {preview.frontmatter ? <SkillFrontmatter view={preview.frontmatter} /> : null}
      {markdown ? <TextWidget content={preview.markdown} /> : null}
    </Stack>
  );
}

function SkillFrontmatter({ view }: { view: SkillFrontmatterView }) {
  return (
    <Box className="intx-skill-frontmatter">
      <Text size="xs" c="dimmed" fw={600}>
        Frontmatter
      </Text>
      {"fields" in view ? (
        <Stack gap="xs" mt={6}>
          {view.fields.map((field, index) => (
            <div key={`${field.key}-${index}`}>
              <Text size="xs" c="dimmed">
                {field.key}
              </Text>
              <Text size="sm" className="intx-skill-frontmatter-value">
                {field.value}
              </Text>
            </div>
          ))}
        </Stack>
      ) : (
        <Text className="intx-skill-frontmatter-raw" component="pre" size="sm" mt={6}>
          {view.raw}
        </Text>
      )}
    </Box>
  );
}

function SkillFiles({
  files,
  empty,
  readOnly = false,
  onAdd,
  onSave,
  onDelete,
}: {
  files: SkillFile[];
  empty: string;
  readOnly?: boolean;
  onAdd: (file: File) => Promise<void>;
  onSave: (file: SkillFile, content: string) => Promise<void>;
  onDelete: (file: SkillFile) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<SkillFile | null>(null);
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(file);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(editing, content);
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the file.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(file: SkillFile) {
    setBusy(true);
    setError(null);
    try {
      await onDelete(file);
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the file.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="sm" p="sm" className="intx-interface-picks">
      {readOnly ? null : (
        <Button variant="default" loading={busy} onClick={() => inputRef.current?.click()}>
          Add a file
        </Button>
      )}
      <input ref={inputRef} type="file" hidden onChange={(event) => void add(event)} />
      {files.length === 0 ? (
        <Text size="sm" c="dimmed">
          {empty}
        </Text>
      ) : (
        files.map((file) => (
          <Button
            key={file.id}
            variant="subtle"
            color="gray"
            justify="flex-start"
            onClick={() => {
              setEditing(file);
              setContent(file.content);
              setError(null);
            }}
          >
            {file.name}
          </Button>
        ))
      )}
      {error ? (
        <Text size="sm" c="red">
          {error}
        </Text>
      ) : null}
      <Modal
        opened={editing !== null}
        onClose={() => {
          if (!busy) setEditing(null);
        }}
        title={editing?.name ?? "File"}
        size="lg"
      >
        <Stack>
          <Textarea
            aria-label="File text"
            value={content}
            readOnly={readOnly}
            onChange={(event) => setContent(event.currentTarget.value)}
            minRows={8}
            autosize
            maxRows={16}
            styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
          />
          {error ? (
            <Text size="sm" c="red">
              {error}
            </Text>
          ) : null}
          {readOnly ? null : (
          <Group justify="space-between">
            <Button color="red" variant="light" loading={busy} onClick={() => editing && void remove(editing)}>
              Delete
            </Button>
            <Button loading={busy} disabled={!editing || content === editing.content} onClick={() => void save()}>
              Save
            </Button>
          </Group>
          )}
        </Stack>
      </Modal>
    </Stack>
  );
}

function SkillSettings({
  name: savedName,
  description: savedDescription,
  groups: savedGroups,
  onSave,
  onShare,
  onDelete,
}: {
  name: string;
  description: string;
  groups: SkillGroup[];
  onSave: (settings: { name: string; description: string }) => Promise<void>;
  onShare: (groupIds: string[]) => Promise<SkillGroup[]>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(savedName);
  const [description, setDescription] = useState(savedDescription);
  const [groups, setGroups] = useState(savedGroups);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shareLock = useRef(false);
  const trimmed = name.trim();
  const trimmedDescription = description.trim();
  const dirty = trimmed !== savedName || trimmedDescription !== savedDescription;
  const locked = saving || deleting || sharing;

  async function save() {
    if (locked || !dirty) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ name: trimmed, description: trimmedDescription });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the skill.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleGroup(id: string, shared: boolean) {
    if (shareLock.current || locked) return;
    shareLock.current = true;
    setSharing(true);
    setError(null);
    const previous = groups;
    const next = groups.map((group) => (group.id === id ? { ...group, shared } : group));
    setGroups(next);
    try {
      setGroups(await onShare(next.filter((group) => group.shared).map((group) => group.id)));
    } catch (err) {
      setGroups(previous);
      setError(messageOf(err));
    } finally {
      shareLock.current = false;
      setSharing(false);
    }
  }

  async function remove() {
    if (locked) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the skill.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Stack gap={0} className="intx-aside-settings">
      <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
        <Stack gap="md" p="sm">
          <TextInput
            label="Name"
            description="The /name used in chat. Letters, numbers, and hyphens."
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            disabled={locked}
            maxLength={MAX_SKILL_NAME}
          />
          <Textarea
            label="Description"
            description="A short note shown in the skill list."
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
            disabled={locked}
            maxLength={MAX_SKILL_DESCRIPTION}
            minRows={3}
            autosize
          />
          <Group justify="flex-end">
            <Button loading={saving} disabled={locked || trimmed.length < 1 || !dirty} onClick={() => void save()}>
              Save
            </Button>
          </Group>
          <Divider />
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              Share
            </Text>
            <Text size="xs" c="dimmed">
              Members of a checked group can open this skill. They cannot change it.
            </Text>
            {groups.length === 0 ? (
              <Text size="sm" c="dimmed">
                No groups yet.
              </Text>
            ) : (
              groups.map((group) => (
                <Checkbox
                  key={group.id}
                  label={group.name}
                  checked={group.shared}
                  disabled={locked}
                  onChange={(event) => void toggleGroup(group.id, event.currentTarget.checked)}
                />
              ))
            )}
          </Stack>
          {error ? (
            <Text size="sm" c="red">
              {error}
            </Text>
          ) : null}
        </Stack>
      </ScrollArea>
      <div className="intx-aside-footer">
        <Button fullWidth color="red" variant="light" disabled={locked} onClick={() => setConfirming(true)}>
          Delete
        </Button>
      </div>
      <Modal opened={confirming} onClose={() => !deleting && setConfirming(false)} title="Delete skill">
        <Stack>
          <Text size="sm">Delete {savedName}? Chats will no longer be able to use /{savedName}.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirming(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button color="red" loading={deleting} onClick={() => void remove()}>
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
