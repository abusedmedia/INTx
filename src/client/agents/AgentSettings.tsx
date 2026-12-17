import {
  Alert,
  Button,
  Code,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Select,
  SegmentedControl,
  Stack,
  Checkbox,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import {
  LLM_PROVIDER_IDS,
  findOffer,
  isLlmProviderId,
  llmProvider,
  modelRefKey,
  parseModelRefKey,
  type LlmModelRef,
} from "../../llm-providers";
import type { AgentTriggerFlags } from "../../agent-triggers";
import { activeTriggerLabels, archiveTriggersPrompt, hasActiveTriggers } from "../archive-triggers";
import { ArchiveTriggersModal } from "../shell/ArchiveTriggersModal";
import { readApiResponseSchemaText } from "../../response-model";
import { api } from "../api";
import { SidebarPlacementFields, type SidebarPlacementValue } from "../shell/SidebarPlacement";
import { downloadExport, exportFileName } from "../transfer/download";
import { CronField } from "../triggers/CronField";
import { TriggerSections } from "../triggers/TriggerSections";
import { AgentPromptComposer } from "./AgentPromptComposer";
import { AgentInterfaceStageControl, type AgentInterfaceStage } from "./AgentInterface";

type Triggers = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  apiResponseSchema: string;
  apiTokenPrefix: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  mcpEnabled: boolean;
};

type AgentSharing = "shared" | "personal";

type AgentRecord = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  folder?: string;
  starred?: boolean;
  archived?: boolean;
  sharing?: AgentSharing;
  triggers?: AgentTriggerFlags;
};

export type AgentSettingsPatch = {
  name?: string;
  instructions?: string;
  provider?: string;
  model?: string;
  sharing?: AgentSharing;
  archived?: boolean;
};

type AgentSettingsProps = {
  agent: AgentRecord;
  folders: readonly string[];
  onSave: (patch: AgentSettingsPatch) => Promise<void>;
  onPlacement: (placement: SidebarPlacementValue) => Promise<void>;
  onArchived: (archived: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
  hasInterface: boolean;
  interfaceStage: AgentInterfaceStage;
  interfaceReady: boolean;
  interfaceLocked: boolean;
  interfaceFailed: boolean;
  onInterfaceStage: (stage: AgentInterfaceStage) => void;
};

const SCHEMA_PLACEHOLDER = `{
  "type": "object",
  "properties": {
    "city_one": { "type": "string", "description": "First city" },
    "temperature_one": { "type": "number", "description": "Temperature of the first city" },
    "comment": { "type": "string", "description": "One comment" }
  },
  "required": ["city_one", "temperature_one", "comment"]
}`;

const EMPTY_TRIGGERS: Triggers = {
  scheduleEnabled: false,
  scheduleCron: "",
  scheduleInput: "",
  apiEnabled: false,
  apiResponseSchema: "",
  apiTokenPrefix: "",
  webhookEnabled: false,
  webhookUrl: "",
  mcpEnabled: false,
};

async function readJson<T>(response: Response): Promise<T & { error?: string; apiToken?: string; triggers?: Triggers }> {
  return (await response.json().catch(() => ({}))) as T & {
    error?: string;
    apiToken?: string;
    triggers?: Triggers;
  };
}

function savedModelKey(agent: { provider: string; model: string }): string {
  return isLlmProviderId(agent.provider) && agent.model
    ? modelRefKey({ provider: agent.provider, model: agent.model })
    : "";
}

function savedSharing(agent: { sharing?: AgentSharing }): AgentSharing {
  return agent.sharing === "personal" ? "personal" : "shared";
}

export function AgentSettings({
  agent,
  folders,
  onSave,
  onPlacement,
  onArchived,
  onDelete,
  hasInterface,
  interfaceStage,
  interfaceReady,
  interfaceLocked,
  interfaceFailed,
  onInterfaceStage,
}: AgentSettingsProps) {
  const [section, setSection] = useState<string | null>("general");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archivePrompt, setArchivePrompt] = useState("");
  const [name, setName] = useState(agent.name);
  const [instructions, setInstructions] = useState(agent.instructions);
  const [sharing, setSharing] = useState<AgentSharing>(() => savedSharing(agent));
  const [selection, setSelection] = useState(() => savedModelKey(agent));
  const [catalog, setCatalog] = useState<LlmModelRef[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = saving || deleting;
  const trimmedName = name.trim();
  const trimmedInstructions = instructions.trim();
  const currentKey = savedModelKey(agent);
  const currentSharing = savedSharing(agent);
  const dirty =
    trimmedName !== agent.name ||
    trimmedInstructions !== agent.instructions ||
    sharing !== currentSharing ||
    selection !== currentKey;

  useEffect(() => {
    setName(agent.name);
    setInstructions(agent.instructions);
    setSharing(savedSharing(agent));
    setSelection(savedModelKey(agent));
  }, [agent.name, agent.instructions, agent.provider, agent.model, agent.sharing]);

  useEffect(() => {
    setSection("general");
  }, [agent.id]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/llm")
      .then(async (response) => {
        const body = await readJson<{ models?: LlmModelRef[] }>(response);
        if (!response.ok || !body.models) throw new Error(body.error ?? "Models could not be loaded.");
        if (!cancelled) setCatalog(body.models);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCatalogError(err instanceof Error ? err.message : "Models could not be loaded.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [agent.id]);

  useEffect(() => {
    if (!catalog || selection || currentKey) return;
    const first = catalog[0];
    if (first) setSelection(modelRefKey(first));
  }, [catalog, selection, currentKey]);

  async function save() {
    if (busy) return;
    if (trimmedName.length < 1) {
      setError("Name the agent.");
      setSection("general");
      return;
    }
    if (trimmedInstructions.length < 1) {
      setError("Write instructions for the agent.");
      setSection("chat");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const chosen = parseModelRefKey(selection);
      const offered = chosen && catalog ? findOffer(catalog, chosen.provider, chosen.model) : null;
      await onSave({
        name: trimmedName,
        instructions: trimmedInstructions,
        sharing,
        ...(offered ? { provider: offered.provider, model: offered.model } : {}),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save agent settings.");
    } finally {
      setSaving(false);
    }
  }

  async function exportBundle() {
    setExporting(true);
    setError(null);
    try {
      await downloadExport(`/api/agents/${agent.id}/export`, exportFileName(agent.name));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export.");
    } finally {
      setExporting(false);
    }
  }

  async function confirmArchive() {
    if (archiving) return;
    setArchiving(true);
    setError(null);
    try {
      await onArchived(true);
      setArchiveOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not archive the agent.");
    } finally {
      setArchiving(false);
    }
  }

  async function loadTriggerFlags(agentId: string): Promise<AgentTriggerFlags> {
    const body = await api<{
      triggers?: {
        scheduleEnabled: boolean;
        apiEnabled: boolean;
        webhookEnabled: boolean;
        mcpEnabled: boolean;
      };
    }>(`/api/agents/${agentId}/triggers`);
    const triggers = body.triggers ?? {
      scheduleEnabled: false,
      apiEnabled: false,
      webhookEnabled: false,
      mcpEnabled: false,
    };
    return {
      scheduleEnabled: triggers.scheduleEnabled,
      apiEnabled: triggers.apiEnabled,
      webhookEnabled: triggers.webhookEnabled,
      mcpEnabled: triggers.mcpEnabled,
    };
  }

  async function requestArchive(next: boolean) {
    if (!next) {
      void onArchived(false);
      return;
    }
    setError(null);
    try {
      const flags = await loadTriggerFlags(agent.id);
      if (hasActiveTriggers(flags)) {
        setArchivePrompt(archiveTriggersPrompt(activeTriggerLabels(flags)));
        setArchiveOpen(true);
        return;
      }
      await onArchived(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read triggers.");
    }
  }

  async function remove() {
    if (busy) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the agent.");
    } finally {
      setDeleting(false);
    }
  }

  const allowSource = hasInterface && interfaceReady && !interfaceLocked;
  const saveFields = (
    <>
      {error ? (
        <Text size="sm" c="red">
          {error}
        </Text>
      ) : null}
      <Group justify="flex-end">
        <Button loading={saving} disabled={busy || !dirty || trimmedName.length < 1} onClick={() => void save()}>
          Save
        </Button>
      </Group>
    </>
  );
  return (
    <Stack gap={0} className="intx-aside-settings">
      <Tabs
        value={section}
        onChange={setSection}
        keepMounted
        keepMountedMode="display-none"
        className="intx-interface-subtabs"
      >
        <Tabs.List>
          <Tabs.Tab value="general">General</Tabs.Tab>
          <Tabs.Tab value="chat">Chat</Tabs.Tab>
          <Tabs.Tab value="interface">Interface</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="general" className="intx-interface-tab">
          <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
            <Stack gap="md" p="sm">
              <TextInput
                label="Name"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                disabled={busy}
                maxLength={80}
              />
              <SidebarPlacementFields
                value={{ folder: agent.folder ?? "", starred: agent.starred === true }}
                folders={folders}
                disabled={busy}
                onChange={onPlacement}
              />
              <Stack gap={6}>
                <Text size="sm" fw={500}>
                  Sharing
                </Text>
                <SegmentedControl
                  fullWidth
                  value={sharing}
                  disabled={busy}
                  onChange={(value) => setSharing(value === "personal" ? "personal" : "shared")}
                  data={[
                    { label: "Shared", value: "shared" },
                    { label: "Personal", value: "personal" },
                  ]}
                />
                <Text size="xs" c="dimmed">
                  {sharing === "personal"
                    ? "Each person who can open this agent has their own chat and database. Settings here still apply to all of them. A schedule and an API call use yours."
                    : "Everyone who can open this agent uses the same chat and database."}
                </Text>
              </Stack>
              <Checkbox
                label="Archived"
                description="Hides this agent in the sidebar until you choose Show archived."
                checked={agent.archived === true}
                disabled={busy || archiving}
                onChange={(event) => void requestArchive(event.currentTarget.checked)}
              />
              {saveFields}
            </Stack>
          </ScrollArea>
          <Stack gap="xs" className="intx-aside-footer">
            <Button fullWidth variant="default" loading={exporting} disabled={busy} onClick={() => void exportBundle()}>
              Export
            </Button>
            <Button fullWidth color="red" variant="light" disabled={busy || exporting} onClick={() => setConfirming(true)}>
              Delete
            </Button>
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="chat" className="intx-interface-tab">
          <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
            <Stack gap="md" p="sm">
              <AgentPromptComposer
                instructions={instructions}
                onInstructionsChange={setInstructions}
                disabled={busy}
              />
              {catalog ? (
                catalog.length > 0 ? (
                  <Select
                    label="Model"
                    description="Saved on this agent. The list includes every model from every ready provider."
                    data={LLM_PROVIDER_IDS.flatMap((id) => {
                      const items = catalog
                        .filter((item) => item.provider === id)
                        .map((item) => ({ value: modelRefKey(item), label: item.model }));
                      return items.length > 0 ? [{ group: llmProvider(id).label, items }] : [];
                    })}
                    value={catalog.some((item) => modelRefKey(item) === selection) ? selection : null}
                    allowDeselect={false}
                    disabled={busy}
                    searchable={catalog.length > 8}
                    onChange={(value) => setSelection(value ?? "")}
                  />
                ) : (
                  <Text size="sm" c="dimmed">
                    No models are available yet.
                  </Text>
                )
              ) : catalogError ? (
                <Text size="sm" c="dimmed">
                  The model list could not be loaded. Saving keeps the current model.
                </Text>
              ) : (
                <Loader size="sm" />
              )}
              {catalog && agent.model.trim() && !findOffer(catalog, agent.provider, agent.model) ? (
                <Text size="xs" c="dimmed">
                  The saved model is no longer available. Choose another one to replace it.
                </Text>
              ) : null}
              {saveFields}
            </Stack>
          </ScrollArea>
        </Tabs.Panel>
        <Tabs.Panel value="interface" className="intx-interface-tab">
          <Stack gap="sm" p="sm">
            {!hasInterface ? (
              <Text size="sm" c="dimmed">
                This agent has no interface.
              </Text>
            ) : interfaceFailed ? (
              <Text size="sm" c="dimmed">
                The interface could not be loaded.
              </Text>
            ) : (
              <AgentInterfaceStageControl
                fullWidth
                size="sm"
                stage={interfaceStage}
                allowSource={allowSource}
                onChange={onInterfaceStage}
              />
            )}
          </Stack>
        </Tabs.Panel>
      </Tabs>
      <ArchiveTriggersModal
        opened={archiveOpen}
        entityLabel={agent.name}
        message={archivePrompt}
        loading={archiving}
        onClose={() => setArchiveOpen(false)}
        onConfirm={() => void confirmArchive()}
      />
      <Modal
        opened={confirming}
        onClose={() => {
          if (!deleting) setConfirming(false);
        }}
        title="Delete agent"
      >
        <Stack>
          <Text size="sm">Delete {agent.name}? Its chats and databases are removed.</Text>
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

function triggerFlags(triggers: Triggers): AgentTriggerFlags {
  return {
    scheduleEnabled: triggers.scheduleEnabled,
    apiEnabled: triggers.apiEnabled,
    webhookEnabled: triggers.webhookEnabled,
    mcpEnabled: triggers.mcpEnabled,
  };
}

export function AgentTriggers({
  agentId,
  onSaved,
}: {
  agentId: string;
  onSaved?: (triggers: AgentTriggerFlags) => void;
}) {
  const [triggers, setTriggers] = useState<Triggers>(EMPTY_TRIGGERS);
  const [schemaDraft, setSchemaDraft] = useState("");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [savedApi, setSavedApi] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tested, setTested] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/agents/${agentId}/triggers`)
      .then(async (response) => {
        const body = await readJson<{ triggers: Triggers }>(response);
        if (!response.ok) throw new Error(body.error ?? "Agent triggers could not be loaded.");
        if (cancelled) return;
        const next = {
          ...EMPTY_TRIGGERS,
          ...body.triggers,
          apiResponseSchema: body.triggers.apiResponseSchema ?? "",
        };
        setTriggers(next);
        setSchemaDraft(next.apiResponseSchema);
        setSavedApi(next.apiEnabled);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Agent triggers could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  function patchTriggers(patch: Partial<Triggers>) {
    setTriggers((current) => ({ ...current, ...patch }));
  }

  async function save() {
    if (saving || testing || !ready) return;
    let apiResponseSchema = "";
    if (triggers.apiEnabled || schemaDraft.trim()) {
      const read = readApiResponseSchemaText(schemaDraft);
      if ("error" in read) {
        setError(read.error);
        return;
      }
      if (triggers.apiEnabled && "empty" in read) {
        setError("Paste a JSON schema for the API reply.");
        return;
      }
      apiResponseSchema = "schema" in read ? JSON.stringify(read.schema, null, 2) : "";
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/${agentId}/triggers`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduleEnabled: triggers.scheduleEnabled,
          scheduleCron: triggers.scheduleCron,
          scheduleInput: triggers.scheduleInput,
          apiEnabled: triggers.apiEnabled,
          apiResponseSchema,
          webhookEnabled: triggers.webhookEnabled,
          webhookUrl: triggers.webhookUrl,
          mcpEnabled: triggers.mcpEnabled,
        }),
      });
      const body = await readJson<{ triggers: Triggers }>(response);
      if (body.triggers) {
        const next = {
          ...EMPTY_TRIGGERS,
          ...body.triggers,
          apiResponseSchema: body.triggers.apiResponseSchema ?? "",
        };
        setTriggers(next);
        setSchemaDraft(next.apiResponseSchema);
        setSavedApi(next.apiEnabled);
      }
      if (body.apiToken) setIssuedToken(body.apiToken);
      if (!response.ok) throw new Error(body.error ?? "Could not save triggers.");
      onSaved?.(triggerFlags(body.triggers ?? triggers));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save triggers.");
    } finally {
      setSaving(false);
    }
  }

  async function testSchedule() {
    if (testing || saving || !ready) return;
    setTesting(true);
    setError(null);
    setTested(false);
    try {
      const response = await fetch(`/api/agents/${agentId}/schedule/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: triggers.scheduleInput }),
      });
      const body = await readJson<{ runId?: string }>(response);
      if (!response.ok) throw new Error(body.error ?? "The schedule could not start.");
      setTested(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The schedule could not start.");
    } finally {
      setTesting(false);
    }
  }

  async function rotateToken() {
    if (rotating || saving || testing) return;
    setRotating(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/${agentId}/api-token`, { method: "POST" });
      const body = await readJson<{ apiToken: string; apiTokenPrefix: string }>(response);
      if (!response.ok) throw new Error(body.error ?? "Could not create an API token.");
      setIssuedToken(body.apiToken);
      patchTriggers({ apiTokenPrefix: body.apiTokenPrefix });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create an API token.");
    } finally {
      setRotating(false);
    }
  }

  function shown(fields: ReactNode) {
    if (ready) return fields;
    return error ? null : <Loader size="sm" />;
  }
  return (
    <TriggerSections
      resetKey={agentId}
      hint="Chat stays available. Turn on more ways to run this agent."
      schedule={shown(
        <>
            <Checkbox
              label="Schedule"
              description="Runs on a UTC cron. The input and the reply are added to this chat."
              checked={triggers.scheduleEnabled}
              disabled={saving}
              onChange={(event) => patchTriggers({ scheduleEnabled: event.currentTarget.checked })}
            />
            {triggers.scheduleEnabled ? (
              <Stack gap="xs">
                <CronField
                  value={triggers.scheduleCron}
                  disabled={saving}
                  onChange={(scheduleCron) => patchTriggers({ scheduleCron })}
                />
                <Textarea
                  label="Input"
                  description='Optional. Test runs this input now, the same way a schedule does. An empty input is sent as "Scheduled run." Save stores it for the cron.'
                  autosize
                  minRows={2}
                  maxRows={6}
                  value={triggers.scheduleInput}
                  disabled={saving || testing}
                  onChange={(event) => {
                    setTested(false);
                    patchTriggers({ scheduleInput: event.currentTarget.value });
                  }}
                />
                <Group justify="flex-start">
                  <Button variant="default" loading={testing} disabled={saving} onClick={() => void testSchedule()}>
                    Test
                  </Button>
                </Group>
                {tested ? (
                  <Text size="sm" c="dimmed">
                    The run is in this chat.
                  </Text>
                ) : null}
              </Stack>
            ) : null}
          </>,
      )}
      api={shown(
        <>
            <Checkbox
              label="API"
              description="External callers use a bearer token. When this is on, an app that calls the agent also gets JSON matching the reply schema, without a token. With it off, a plain-language app call still runs and returns plain text."
              checked={triggers.apiEnabled}
              disabled={saving}
              onChange={(event) => {
                const on = event.currentTarget.checked;
                patchTriggers({ apiEnabled: on });
                if (on && !schemaDraft.trim()) setSchemaDraft(SCHEMA_PLACEHOLDER);
              }}
            />
            {triggers.apiEnabled ? (
              <Stack gap="xs">
                <Text size="sm">
                  <Code>POST /api/agents/{agentId}/run</Code>
                </Text>
                <Text size="xs" c="dimmed">
                  Header Authorization: Bearer &lt;token&gt;. Body {`{"input":"..."}`}. The response is the run id,
                  and the turn finishes if the caller disconnects. Read it with GET /api/agents/{agentId}/runs/&lt;runId&gt;
                  and the same token. An app with Plain language checked on this agent calls it without a token. With
                  API on, that run output is JSON matching this schema.
                </Text>
                <Textarea
                  label="JSON reply"
                  description="Required. Any JSON Schema object. The model reply is JSON that should match it."
                  placeholder={SCHEMA_PLACEHOLDER}
                  autosize
                  minRows={8}
                  maxRows={20}
                  value={schemaDraft}
                  disabled={saving}
                  onChange={(event) => setSchemaDraft(event.currentTarget.value)}
                  styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                />
                {triggers.apiTokenPrefix ? (
                  <Text size="sm" c="dimmed">
                    Current token starts with {triggers.apiTokenPrefix}.
                  </Text>
                ) : (
                  <Text size="sm" c="dimmed">
                    A token is created when you save.
                  </Text>
                )}
                {issuedToken ? (
                  <Alert color="yellow" title="Copy the API token">
                    <Stack gap="xs">
                      <Text size="sm">Shown once. Regenerate it if you lose it.</Text>
                      <TextInput readOnly value={issuedToken} aria-label="API token" />
                    </Stack>
                  </Alert>
                ) : null}
                {savedApi ? (
                  <Group justify="flex-start">
                    <Button variant="default" loading={rotating} disabled={saving} onClick={() => void rotateToken()}>
                      Regenerate token
                    </Button>
                  </Group>
                ) : null}
              </Stack>
            ) : null}
          </>,
      )}
      webhook={shown(
        <>
            <Checkbox
              label="Webhook"
              description="After chat, a schedule, an API call, an app call, or an MCP call finishes, INTx POSTs the input and output here."
              checked={triggers.webhookEnabled}
              disabled={saving}
              onChange={(event) => patchTriggers({ webhookEnabled: event.currentTarget.checked })}
            />
            {triggers.webhookEnabled ? (
              <TextInput
                label="URL"
                placeholder="https://example.com/hooks/agent"
                value={triggers.webhookUrl}
                disabled={saving}
                onChange={(event) => patchTriggers({ webhookUrl: event.currentTarget.value })}
              />
            ) : null}
          </>,
      )}
      mcp={shown(
        <Checkbox
            label="MCP"
            description="An external client can call this agent. The reply is plain text, not a chat widget. Off until you turn it on."
            checked={triggers.mcpEnabled}
            disabled={saving}
            onChange={(event) => patchTriggers({ mcpEnabled: event.currentTarget.checked })}
          />,
      )}
      footer={
        <>
          {error ? (
            <Text size="sm" c="red">
              {error}
            </Text>
          ) : null}
          <Group justify="flex-end">
            <Button loading={saving} disabled={!ready || testing} onClick={() => void save()}>
              Save
            </Button>
          </Group>
        </>
      }
    />
  );
}
