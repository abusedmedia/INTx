import {
  Alert,
  Button,
  Code,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useEffect, useState } from "react";
import {
  LLM_PROVIDER_IDS,
  findOffer,
  isLlmProviderId,
  llmProvider,
  modelRefKey,
  parseModelRefKey,
  type LlmModelRef,
} from "../../llm-providers";
import { MAX_RESPONSE_FIELDS, type ResponseField, type ResponseFieldType } from "../../response-model";

type Triggers = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  apiTokenPrefix: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  functionEnabled: boolean;
  functionName: string;
  functionDescription: string;
  functionParameters: string;
  mcpEnabled: boolean;
};

type AgentRecord = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  responseModel: ResponseField[];
};

export type AgentSettingsPatch = {
  name: string;
  instructions: string;
  provider?: string;
  model?: string;
  responseModel: ResponseField[];
};

type DraftField = ResponseField & { id: string };

type AgentSettingsProps = {
  agent: AgentRecord;
  onSave: (patch: AgentSettingsPatch) => Promise<void>;
  onDelete: () => Promise<void>;
};

const FIELD_TYPES: { value: ResponseFieldType; label: string }[] = [
  { value: "string", label: "Text" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Yes or no" },
];

function blankField(): DraftField {
  return { id: crypto.randomUUID(), name: "", type: "string", description: "" };
}

function draftsFrom(fields: ResponseField[]): DraftField[] {
  return fields.map((field) => ({ ...field, id: crypto.randomUUID() }));
}

function draftModel(fields: DraftField[]): ResponseField[] {
  return fields.map((field) => ({
    name: field.name.trim(),
    type: field.type,
    description: field.description.trim(),
  }));
}

const EMPTY_TRIGGERS: Triggers = {
  scheduleEnabled: false,
  scheduleCron: "",
  scheduleInput: "",
  apiEnabled: false,
  apiTokenPrefix: "",
  webhookEnabled: false,
  webhookUrl: "",
  functionEnabled: false,
  functionName: "",
  functionDescription: "",
  functionParameters: "",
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

export function AgentSettings({ agent, onSave, onDelete }: AgentSettingsProps) {
  const [name, setName] = useState(agent.name);
  const [instructions, setInstructions] = useState(agent.instructions);
  const [selection, setSelection] = useState(() => savedModelKey(agent));
  const [jsonReply, setJsonReply] = useState(() => agent.responseModel.length > 0);
  const [fields, setFields] = useState<DraftField[]>(() => draftsFrom(agent.responseModel));
  const [catalog, setCatalog] = useState<LlmModelRef[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = saving || deleting;
  const trimmedName = name.trim();
  const trimmedInstructions = instructions.trim();
  const currentKey = savedModelKey(agent);
  const savedReply = JSON.stringify(agent.responseModel);
  const nextReply = jsonReply ? draftModel(fields) : [];
  const dirty =
    trimmedName !== agent.name ||
    trimmedInstructions !== agent.instructions ||
    selection !== currentKey ||
    JSON.stringify(nextReply) !== savedReply;

  useEffect(() => {
    setName(agent.name);
    setInstructions(agent.instructions);
    setSelection(savedModelKey(agent));
    setJsonReply(agent.responseModel.length > 0);
    setFields(draftsFrom(agent.responseModel));
  }, [agent.name, agent.instructions, agent.provider, agent.model, savedReply]);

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

  function updateField(id: string, patch: Partial<ResponseField>) {
    setFields((current) => current.map((field) => (field.id === id ? { ...field, ...patch } : field)));
  }

  async function save() {
    if (busy) return;
    if (trimmedName.length < 1) {
      setError("Name the agent.");
      return;
    }
    if (trimmedInstructions.length < 1) {
      setError("Write instructions for the agent.");
      return;
    }
    if (jsonReply && fields.length < 1) {
      setError("Add a field for the JSON reply.");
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
        ...(offered ? { provider: offered.provider, model: offered.model } : {}),
        responseModel: nextReply,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save agent settings.");
    } finally {
      setSaving(false);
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

  return (
    <Stack gap={0} className="intx-aside-settings">
      <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
        <Stack gap="md" p="sm">
          <TextInput
            label="Name"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            disabled={busy}
            maxLength={80}
          />
          <Textarea
            label="Instructions"
            description="System prompt injected at the start of every model call for this agent."
            autosize
            minRows={6}
            maxRows={12}
            value={instructions}
            onChange={(event) => setInstructions(event.currentTarget.value)}
            placeholder="System prompt for this agent…"
            disabled={busy}
            styles={{ input: { backgroundColor: "var(--mantine-color-gray-0)" } }}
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

          <Switch
            label="JSON reply"
            description="The final reply is one JSON object. Chat, a schedule, the API, a function, a webhook, and an app all receive that object. The agent can still call tools first."
            checked={jsonReply}
            disabled={busy}
            onChange={(event) => {
              const on = event.currentTarget.checked;
              setJsonReply(on);
              if (on && fields.length === 0) setFields([blankField()]);
            }}
          />
          {jsonReply ? (
            <Stack gap="sm">
              <Text size="xs" c="dimmed">
                Name each field with letters, numbers, and underscores. A weather comparison might use city_one,
                temperature_one, city_two, temperature_two, and comment.
              </Text>
              {fields.map((field) => (
                <Stack key={field.id} gap="xs">
                  <Group grow align="flex-end">
                    <TextInput
                      label="Name"
                      placeholder="city_one"
                      value={field.name}
                      disabled={busy}
                      maxLength={64}
                      onChange={(event) => updateField(field.id, { name: event.currentTarget.value })}
                      styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                    />
                    <Select
                      label="Type"
                      data={FIELD_TYPES}
                      value={field.type}
                      allowDeselect={false}
                      disabled={busy}
                      onChange={(value) => {
                        if (value === "string" || value === "number" || value === "boolean") {
                          updateField(field.id, { type: value });
                        }
                      }}
                    />
                  </Group>
                  <TextInput
                    label="Description"
                    description="Tells the model what to put in this field."
                    placeholder="Temperature of the first city"
                    value={field.description}
                    disabled={busy}
                    maxLength={200}
                    onChange={(event) => updateField(field.id, { description: event.currentTarget.value })}
                  />
                  <Group justify="flex-end">
                    <Button
                      variant="subtle"
                      color="gray"
                      size="compact-sm"
                      disabled={busy}
                      onClick={() => setFields((current) => current.filter((item) => item.id !== field.id))}
                    >
                      Remove
                    </Button>
                  </Group>
                </Stack>
              ))}
              <Button
                variant="default"
                disabled={busy || fields.length >= MAX_RESPONSE_FIELDS}
                onClick={() => setFields((current) => [...current, blankField()])}
              >
                Add field
              </Button>
            </Stack>
          ) : null}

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
        </Stack>
      </ScrollArea>
      <div className="intx-aside-footer">
        <Button fullWidth color="red" variant="light" disabled={busy} onClick={() => setConfirming(true)}>
          Delete
        </Button>
      </div>
      <Modal
        opened={confirming}
        onClose={() => {
          if (!deleting) setConfirming(false);
        }}
        title="Delete agent"
      >
        <Stack>
          <Text size="sm">Delete {agent.name}? Its chat is removed.</Text>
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

export function AgentTriggers({ agentId }: { agentId: string }) {
  const [triggers, setTriggers] = useState<Triggers>(EMPTY_TRIGGERS);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [savedApi, setSavedApi] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/agents/${agentId}/triggers`)
      .then(async (response) => {
        const body = await readJson<{ triggers: Triggers }>(response);
        if (!response.ok) throw new Error(body.error ?? "Agent triggers could not be loaded.");
        if (cancelled) return;
        setTriggers(body.triggers);
        setSavedApi(body.triggers.apiEnabled);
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
    if (saving || !ready) return;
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
          webhookEnabled: triggers.webhookEnabled,
          webhookUrl: triggers.webhookUrl,
          functionEnabled: triggers.functionEnabled,
          functionName: triggers.functionName,
          functionDescription: triggers.functionDescription,
          functionParameters: triggers.functionParameters,
          mcpEnabled: triggers.mcpEnabled,
        }),
      });
      const body = await readJson<{ triggers: Triggers }>(response);
      if (body.triggers) {
        setTriggers(body.triggers);
        setSavedApi(body.triggers.apiEnabled);
      }
      if (body.apiToken) setIssuedToken(body.apiToken);
      if (!response.ok) throw new Error(body.error ?? "Could not save triggers.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save triggers.");
    } finally {
      setSaving(false);
    }
  }

  async function rotateToken() {
    if (rotating || saving) return;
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

  return (
    <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
      <Stack gap="sm" p="sm">
        <Text size="sm" c="dimmed">
          Chat stays available. Turn on more ways to run this agent.
        </Text>
        {!ready && !error ? <Loader size="sm" /> : null}
        {ready ? (
          <>
            <Switch
              label="Schedule"
              description="Runs on a UTC cron. The input and the reply are added to this chat."
              checked={triggers.scheduleEnabled}
              disabled={saving}
              onChange={(event) => patchTriggers({ scheduleEnabled: event.currentTarget.checked })}
            />
            {triggers.scheduleEnabled ? (
              <Stack gap="xs" pl="sm">
                <TextInput
                  label="Cron"
                  description="Five fields, UTC. For example, 0 8 * * 1-5."
                  placeholder="0 8 * * 1-5"
                  value={triggers.scheduleCron}
                  disabled={saving}
                  onChange={(event) => patchTriggers({ scheduleCron: event.currentTarget.value })}
                />
                <Textarea
                  label="Input"
                  description='Optional. An empty input is sent as "Scheduled run."'
                  autosize
                  minRows={2}
                  maxRows={6}
                  value={triggers.scheduleInput}
                  disabled={saving}
                  onChange={(event) => patchTriggers({ scheduleInput: event.currentTarget.value })}
                />
              </Stack>
            ) : null}

            <Switch
              label="API"
              description="A bearer token can start this agent and read the reply."
              checked={triggers.apiEnabled}
              disabled={saving}
              onChange={(event) => patchTriggers({ apiEnabled: event.currentTarget.checked })}
            />
            {triggers.apiEnabled ? (
              <Stack gap="xs" pl="sm">
                <Text size="sm">
                  <Code>POST /api/agents/{agentId}/run</Code>
                </Text>
                <Text size="xs" c="dimmed">
                  Header Authorization: Bearer &lt;token&gt;. Body {`{"input":"..."}`}. The response is the run id,
                  and the turn finishes if the caller disconnects. Read it with GET /api/agents/{agentId}/runs/&lt;runId&gt;
                  and the same token.
                </Text>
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

            <Switch
              label="Webhook"
              description="After chat, a schedule, an API call, or a function call finishes, INTx POSTs the input and output here."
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
                ml="sm"
              />
            ) : null}

            <Switch
              label="MCP"
              description="An external client can call this agent. Off until you turn it on."
              checked={triggers.mcpEnabled}
              disabled={saving}
              onChange={(event) => patchTriggers({ mcpEnabled: event.currentTarget.checked })}
            />

            <Switch
              label="Function"
              description="Other agents you own can call this one as a tool."
              checked={triggers.functionEnabled}
              disabled={saving}
              onChange={(event) => patchTriggers({ functionEnabled: event.currentTarget.checked })}
            />
            {triggers.functionEnabled ? (
              <Stack gap="xs" pl="sm">
                <TextInput
                  label="Name"
                  description="Lowercase letters, numbers, and underscores."
                  placeholder="lookup_notes"
                  value={triggers.functionName}
                  disabled={saving}
                  onChange={(event) => patchTriggers({ functionName: event.currentTarget.value })}
                />
                <Textarea
                  label="Description"
                  description="Tells the caller when to use this tool."
                  autosize
                  minRows={2}
                  maxRows={6}
                  value={triggers.functionDescription}
                  disabled={saving}
                  onChange={(event) => patchTriggers({ functionDescription: event.currentTarget.value })}
                />
                <Textarea
                  label="Parameters"
                  description="Optional JSON. Leave empty to accept one string field named input."
                  placeholder='{"properties":{"input":{"type":"string"}},"required":["input"]}'
                  autosize
                  minRows={3}
                  maxRows={8}
                  value={triggers.functionParameters}
                  disabled={saving}
                  onChange={(event) => patchTriggers({ functionParameters: event.currentTarget.value })}
                  styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                />
              </Stack>
            ) : null}
          </>
        ) : null}
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
        <Group justify="flex-end">
          <Button loading={saving} disabled={!ready} onClick={() => void save()}>
            Save
          </Button>
        </Group>
      </Stack>
    </ScrollArea>
  );
}
