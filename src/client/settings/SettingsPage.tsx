import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Center,
  ColorSwatch,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { IconCheck, IconPlus, IconTrash } from "@tabler/icons-react";
import { ACCENT_COLORS, type AccentColor } from "../../accent";
import {
  LLM_PROVIDERS,
  LLM_PROVIDER_IDS,
  llmProviderSecret,
  MAX_ALLOWED_MODELS,
  findOffer,
  isLlmProviderId,
  llmProvider,
  modelRefKey,
  offeredModels,
  parseModelRefKey,
  resolveAgentDefaultModel,
  resolveAppModel,
  type LlmAllowedModel,
  type LlmModelRef,
  type LlmProviderId,
} from "../../llm-providers";
import { DEFAULT_AGENT_INSTRUCTIONS, MAX_AGENT_INSTRUCTIONS } from "../../worker/agents/agents-defaults";
import { api, messageOf } from "../api";
import { isExtensionContext, readAppLocation } from "../extension-context";
import type { AppSection } from "../sections";
import { IntxShell, type SettingsNavId } from "../shell/IntxShell";
import { useAccent } from "../theme/AccentProvider";
import { TablesPanel } from "../tables/TablesPage";
import { GroupEditor, InvitationsPanel, type GroupRecord } from "./GroupsAdmin";
import { UsersPanel } from "./UsersAdmin";

type User = { id: string; email: string; name: string };
type ModelRow = {
  key: string;
  id: string;
  inputPerMillion: string;
  outputPerMillion: string;
};
type ModelDraft = { rows: ModelRow[] };

function emptyModelDrafts(): Record<LlmProviderId, ModelDraft> {
  return {
    cloudflare: { rows: [] },
    openai: { rows: [] },
    anthropic: { rows: [] },
  };
}

function rateField(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function draftFromModels(models: LlmAllowedModel[]): ModelDraft {
  return {
    rows: models.map((model) => ({
      key: crypto.randomUUID(),
      id: model.id,
      inputPerMillion: rateField(model.inputPerMillion),
      outputPerMillion: rateField(model.outputPerMillion),
    })),
  };
}

function payloadFromDraft(draft: ModelDraft): LlmAllowedModel[] {
  return draft.rows
    .map((row) => ({
      id: row.id.trim(),
      inputPerMillion: row.inputPerMillion.trim() === "" ? null : Number(row.inputPerMillion.trim()),
      outputPerMillion: row.outputPerMillion.trim() === "" ? null : Number(row.outputPerMillion.trim()),
    }))
    .filter((row) => row.id.length > 0);
}

function emptyModelRow(): ModelRow {
  return { key: crypto.randomUUID(), id: "", inputPerMillion: "", outputPerMillion: "" };
}

function ModelAllowList({
  draft,
  placeholder,
  description,
  disabled,
  onChange,
}: {
  draft: ModelDraft;
  placeholder: string;
  description: string;
  disabled: boolean;
  onChange: (next: ModelDraft) => void;
}) {
  function addModel() {
    onChange({ rows: [...draft.rows, emptyModelRow()] });
  }

  function removeModel(key: string) {
    onChange({ rows: draft.rows.filter((row) => row.key !== key) });
  }

  function patchRow(key: string, patch: Partial<Omit<ModelRow, "key">>) {
    onChange({
      rows: draft.rows.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    });
  }

  return (
    <Stack gap="xs">
      <div>
        <Text size="sm" fw={500}>
          Allowed models
        </Text>
        <Text size="xs" c="dimmed">
          {description}
        </Text>
      </div>
      {draft.rows.length > 0 ? (
        <Stack gap="sm">
          {draft.rows.map((row, index) => (
            <Stack key={row.key} gap="xs">
              <Group align="flex-end" wrap="nowrap" gap="xs">
                <TextInput
                  aria-label={`Model ${index + 1}`}
                  style={{ flex: 1 }}
                  value={row.id}
                  placeholder={placeholder}
                  disabled={disabled}
                  onChange={(event) => patchRow(row.key, { id: event.currentTarget.value })}
                />
                <ActionIcon
                  type="button"
                  variant="subtle"
                  color="gray"
                  aria-label={`Remove model ${index + 1}`}
                  disabled={disabled}
                  onClick={() => removeModel(row.key)}
                  mb={4}
                >
                  <IconTrash size={16} stroke={1.5} />
                </ActionIcon>
              </Group>
              <Group grow gap="xs" align="flex-start">
                <TextInput
                  label="Input $/1M"
                  aria-label={`Model ${index + 1} input USD per million tokens`}
                  value={row.inputPerMillion}
                  placeholder="optional"
                  disabled={disabled}
                  onChange={(event) => patchRow(row.key, { inputPerMillion: event.currentTarget.value })}
                />
                <TextInput
                  label="Output $/1M"
                  aria-label={`Model ${index + 1} output USD per million tokens`}
                  value={row.outputPerMillion}
                  placeholder="optional"
                  disabled={disabled}
                  onChange={(event) => patchRow(row.key, { outputPerMillion: event.currentTarget.value })}
                />
              </Group>
            </Stack>
          ))}
        </Stack>
      ) : null}
      <Button
        type="button"
        variant="default"
        leftSection={<IconPlus size={16} stroke={1.5} />}
        disabled={disabled || draft.rows.length >= MAX_ALLOWED_MODELS}
        onClick={addModel}
      >
        Add model
      </Button>
    </Stack>
  );
}

export function SettingsPage({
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
  const [admins, setAdmins] = useState<string[]>([]);
  const [llmProviderId, setLlmProviderId] = useState<LlmProviderId>("cloudflare");
  const [modelDrafts, setModelDrafts] = useState(emptyModelDrafts);
  const [llmReady, setLlmReady] = useState(false);
  const [apiKeys, setApiKeys] = useState({ openai: false, anthropic: false });
  const [cloudflareDefault, setCloudflareDefault] = useState("");
  const [savedAllowed, setSavedAllowed] = useState<Record<LlmProviderId, LlmAllowedModel[]>>({
    cloudflare: [],
    openai: [],
    anthropic: [],
  });
  const [appModel, setInterfaceModel] = useState<LlmModelRef | null>(null);
  const [savingInterfaceModel, setSavingInterfaceModel] = useState(false);
  const [agentPrompt, setAgentPrompt] = useState(DEFAULT_AGENT_INSTRUCTIONS);
  const [savedAgentModel, setSavedAgentModel] = useState<LlmModelRef | null>(null);
  const [agentModelValue, setAgentModelValue] = useState<string | null>(null);
  const [agentModelTouched, setAgentModelTouched] = useState(false);
  const [savingAgents, setSavingAgents] = useState(false);
  const [agentsSaved, setAgentsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [savingAccent, setSavingAccent] = useState(false);
  const [liveDictation, setLiveDictation] = useState(false);
  const [savingLiveDictation, setSavingLiveDictation] = useState(false);
  const [nav, setNav] = useState<SettingsNavId>(() => {
    const loc = readAppLocation();
    if (loc.pathname === "/tables") return "tables";
    if (new URLSearchParams(loc.search).get("tables") === "1") return "tables";
    return "theme";
  });
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const { accent, setAccent } = useAccent();

  useEffect(() => {
    api<{
      admins: string[];
      accent: AccentColor;
      liveDictation?: boolean;
      llm: {
        allowed: Record<LlmProviderId, LlmAllowedModel[]>;
        apiKeys: { openai: boolean; anthropic: boolean };
        cloudflareDefault: string;
      };
      appModel: LlmModelRef | null;
      agentPrompt: string;
      agentModel: LlmModelRef | null;
    }>("/api/admin/settings")
      .then((body) => {
        setAdmins(body.admins);
        setAccent(body.accent);
        setLiveDictation(body.liveDictation === true);
        setModelDrafts({
          cloudflare: draftFromModels(body.llm.allowed.cloudflare),
          openai: draftFromModels(body.llm.allowed.openai),
          anthropic: draftFromModels(body.llm.allowed.anthropic),
        });
        setSavedAllowed(body.llm.allowed);
        setInterfaceModel(body.appModel);
        setAgentPrompt(body.agentPrompt.trim() || DEFAULT_AGENT_INSTRUCTIONS);
        setSavedAgentModel(body.agentModel);
        setApiKeys(body.llm.apiKeys);
        setCloudflareDefault(body.llm.cloudflareDefault);
        setLlmReady(true);
      })
      .catch((err: unknown) => setSettingsError(messageOf(err)));
  }, []);

  function loadGroups() {
    return api<{ groups: GroupRecord[] }>("/api/admin/groups").then((body) => {
      setGroups(body.groups);
      return body.groups;
    });
  }

  useEffect(() => {
    if (nav !== "tables") return;
    const loc = readAppLocation();
    const params = new URLSearchParams(loc.search);
    if (params.get("tables") !== "1") return;
    params.delete("tables");
    const search = params.toString();
    const next = `${loc.pathname}${search ? `?${search}` : ""}`;
    const url = isExtensionContext()
      ? `${window.location.pathname}${window.location.search}#${next}`
      : next;
    window.history.replaceState({}, "", url);
  }, [nav]);

  useEffect(() => {
    loadGroups()
      .catch((err: unknown) => setSettingsError(messageOf(err)))
      .finally(() => setLoadingGroups(false));
  }, []);

  function selectNav(id: SettingsNavId) {
    setNav(id);
    if (id === "groups") setSelectedGroupId(null);
  }

  async function onNewGroup() {
    setSettingsError(null);
    try {
      const body = await api<{ group: GroupRecord }>("/api/admin/groups", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setGroups((current) => [...current, body.group].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedGroupId(body.group.id);
      setNav("groups");
    } catch (err) {
      setSettingsError(messageOf(err));
    }
  }

  async function onDeleteGroup(id: string, event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    setSettingsError(null);
    try {
      await api(`/api/admin/groups/${id}`, { method: "DELETE" });
      setGroups((current) => current.filter((group) => group.id !== id));
      if (selectedGroupId === id) setSelectedGroupId(null);
    } catch (err) {
      setSettingsError(messageOf(err));
    }
  }

  async function onPickAccent(next: AccentColor) {
    setSettingsError(null);
    setSavingAccent(true);
    const previous = accent;
    setAccent(next);
    try {
      await api("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ accent: next }),
      });
    } catch (err) {
      setAccent(previous);
      setSettingsError(messageOf(err));
    } finally {
      setSavingAccent(false);
    }
  }

  async function onLiveDictation(next: boolean) {
    setSettingsError(null);
    setSavingLiveDictation(true);
    const previous = liveDictation;
    setLiveDictation(next);
    try {
      const body = await api<{ liveDictation: boolean }>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ liveDictation: next }),
      });
      setLiveDictation(body.liveDictation);
    } catch (err) {
      setLiveDictation(previous);
      setSettingsError(messageOf(err));
    } finally {
      setSavingLiveDictation(false);
    }
  }

  function onLlmProviderChange(next: string | null) {
    if (!next || !isLlmProviderId(next)) return;
    setLlmProviderId(next);
    setSaved(false);
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSettingsError(null);
    setSaved(false);
    const listed = payloadFromDraft(modelDrafts[llmProviderId]);
    try {
      const body = await api<{
        llm: {
          allowed: Record<LlmProviderId, LlmAllowedModel[]>;
          apiKeys: { openai: boolean; anthropic: boolean };
          cloudflareDefault: string;
        };
        appModel: LlmModelRef | null;
      }>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          llm: {
            provider: llmProviderId,
            models: listed,
          },
        }),
      });
      setModelDrafts((current) => ({
        ...current,
        [llmProviderId]: draftFromModels(body.llm.allowed[llmProviderId]),
      }));
      setApiKeys(body.llm.apiKeys);
      setCloudflareDefault(body.llm.cloudflareDefault);
      setSavedAllowed(body.llm.allowed);
      setInterfaceModel(body.appModel);
      setSaved(true);
    } catch (err) {
      setSettingsError(messageOf(err));
    }
  }

  const interfaceOffers = offeredModels({
    allowed: savedAllowed,
    keys: apiKeys,
    cloudflareModel: cloudflareDefault,
  });
  const interfaceSelection = resolveAppModel(interfaceOffers, appModel, cloudflareDefault);
  const interfaceValue = interfaceOffers.some(
    (item) => item.provider === interfaceSelection.provider && item.model === interfaceSelection.model,
  )
    ? modelRefKey(interfaceSelection)
    : null;

  const agentResolved = resolveAgentDefaultModel(interfaceOffers, savedAgentModel, appModel, cloudflareDefault);
  const agentResolvedKey = interfaceOffers.some(
    (item) => item.provider === agentResolved.provider && item.model === agentResolved.model,
  )
    ? modelRefKey(agentResolved)
    : null;
  const agentSelectValue = agentModelTouched ? agentModelValue : agentResolvedKey;

  async function onSaveAgents() {
    setSettingsError(null);
    setAgentsSaved(false);
    const payload: { agentPrompt: string; agentModel?: LlmModelRef } = { agentPrompt };
    const parsed = agentSelectValue ? parseModelRefKey(agentSelectValue) : null;
    if (
      agentModelTouched &&
      parsed &&
      findOffer(interfaceOffers, parsed.provider, parsed.model) &&
      modelRefKey(parsed) !== agentResolvedKey
    ) {
      payload.agentModel = parsed;
    }
    setSavingAgents(true);
    try {
      const body = await api<{ agentPrompt: string; agentModel: LlmModelRef | null }>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setAgentPrompt(body.agentPrompt.trim() || DEFAULT_AGENT_INSTRUCTIONS);
      setSavedAgentModel(body.agentModel);
      setAgentModelTouched(false);
      setAgentModelValue(null);
      setAgentsSaved(true);
    } catch (err) {
      setSettingsError(messageOf(err));
    } finally {
      setSavingAgents(false);
    }
  }

  async function onInterfaceModel(value: string | null) {
    const parsed = value ? parseModelRefKey(value) : null;
    if (!parsed || !findOffer(interfaceOffers, parsed.provider, parsed.model)) return;
    setSettingsError(null);
    setSavingInterfaceModel(true);
    try {
      const body = await api<{ appModel: LlmModelRef | null }>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ appModel: parsed }),
      });
      setInterfaceModel(body.appModel);
    } catch (err) {
      setSettingsError(messageOf(err));
    } finally {
      setSavingInterfaceModel(false);
    }
  }

  return (
    <IntxShell
      user={user}
      admin={admin}
      sections={sections}
      section="settings"
      settingsNav={nav}
      onSelectSettingsNav={selectNav}
      groups={groups}
      loadingGroups={loadingGroups}
      selectedGroupId={selectedGroupId}
      onSelectGroup={(id) => {
        setNav("groups");
        setSelectedGroupId(id);
      }}
      onNewGroup={() => void onNewGroup()}
      onDeleteGroup={(id, event) => void onDeleteGroup(id, event)}
      editing={editing}
    >
      <Box
        className={nav === "groups" && !selectedGroupId ? "intx-page intx-page--empty" : "intx-page"}
        style={editing || nav === "tables" ? undefined : { pointerEvents: "none" }}
      >
          {settingsError ? (
            <Alert color="red" title="Something went wrong" m="sm">
              {settingsError}
            </Alert>
          ) : null}
          {!editing ? (
            <Alert color="gray" m="sm">
              Editing is closed for Settings.
            </Alert>
          ) : null}
          {nav === "groups" && !selectedGroupId ? (
            <Center className="intx-empty-body">
              <Text c="dimmed">{editing ? "Select a group, or create one." : "Select a group."}</Text>
            </Center>
          ) : (
          <Stack gap="lg">
          <Paper p={{ base: "md", sm: "xl" }} withBorder radius="md" shadow="xs" maw={720}>
            {nav === "tables" ? <TablesPanel editing={editing} /> : null}
            {nav === "theme" ? (
                  <Stack gap="md">
                    <Text c="dimmed" size="sm">
                      Accent color for this deployment. It applies to navigation, buttons, and chat.
                    </Text>
                    <SimpleGrid cols={{ base: 4, sm: 6 }} spacing="sm">
                      {ACCENT_COLORS.map((color) => {
                        const selected = color === accent;
                        return (
                          <UnstyledButton
                            key={color}
                            aria-label={color}
                            aria-pressed={selected}
                            disabled={savingAccent}
                            onClick={() => void onPickAccent(color)}
                            style={{ display: "flex", justifyContent: "center" }}
                          >
                            <ColorSwatch
                              color={`var(--mantine-color-${color}-6)`}
                              size={36}
                              withShadow={selected}
                            >
                              {selected ? <IconCheck size={16} color="white" /> : null}
                            </ColorSwatch>
                          </UnstyledButton>
                        );
                      })}
                    </SimpleGrid>
                    <Switch
                      label="Live dictation"
                      description="Off by default. When on, chat can stream speech to text with Deepgram Nova-3 while someone speaks. That path is billed per audio minute on Workers AI. Whisper dictation stays available either way."
                      checked={liveDictation}
                      disabled={savingLiveDictation}
                      onChange={(event) => void onLiveDictation(event.currentTarget.checked)}
                    />
                    {settingsError ? (
                      <Alert color="red" title="Could not save">
                        {settingsError}
                      </Alert>
                    ) : null}
                  </Stack>
            ) : null}
            {nav === "groups" && selectedGroupId ? (
              <GroupEditor
                key={selectedGroupId}
                groupId={selectedGroupId}
                onChanged={() => void loadGroups().catch((err: unknown) => setSettingsError(messageOf(err)))}
                onDeleted={() => {
                  setSelectedGroupId(null);
                  void loadGroups().catch((err: unknown) => setSettingsError(messageOf(err)));
                }}
              />
            ) : null}
            {nav === "invitations" ? <InvitationsPanel /> : null}
            {nav === "users" ? <UsersPanel selfId={user.id} /> : null}
            {nav === "agents" ? (
              <Stack gap="md">
                <Text c="dimmed" size="sm">
                  A new agent starts with this prompt and this model. That choice stays on the agent.
                  A fork keeps the instructions and the model it was copied from.
                </Text>
                <Textarea
                  label="Default prompt"
                  description="Instructions for every new agent."
                  value={agentPrompt}
                  onChange={(event) => {
                    setAgentPrompt(event.currentTarget.value);
                    setAgentsSaved(false);
                  }}
                  disabled={!llmReady || savingAgents}
                  maxLength={MAX_AGENT_INSTRUCTIONS}
                  minRows={6}
                  autosize
                />
                {interfaceOffers.length > 0 ? (
                  <Select
                    label="Default model"
                    description="Until you choose one, a new agent uses the app/tools model."
                    data={LLM_PROVIDER_IDS.flatMap((id) => {
                      const items = interfaceOffers
                        .filter((item) => item.provider === id)
                        .map((item) => ({ value: modelRefKey(item), label: item.model }));
                      return items.length > 0 ? [{ group: llmProvider(id).label, items }] : [];
                    })}
                    value={agentSelectValue}
                    allowDeselect={false}
                    disabled={!llmReady || savingAgents}
                    searchable={interfaceOffers.length > 8}
                    onChange={(value) => {
                      setAgentModelValue(value);
                      setAgentModelTouched(true);
                      setAgentsSaved(false);
                    }}
                  />
                ) : llmReady ? (
                  <Text size="sm" c="dimmed">
                    Add a model before choosing one for new agents.
                  </Text>
                ) : null}
                {savedAgentModel && !findOffer(interfaceOffers, savedAgentModel.provider, savedAgentModel.model) ? (
                  <Text size="xs" c="dimmed">
                    The saved model is no longer offered. A new agent uses {agentResolved.model} until you choose
                    another.
                  </Text>
                ) : null}
                {settingsError ? (
                  <Alert color="red" title="Could not save">
                    {settingsError}
                  </Alert>
                ) : null}
                {agentsSaved ? <Alert color="green">Saved.</Alert> : null}
                <Button disabled={!llmReady || savingAgents} loading={savingAgents} onClick={() => void onSaveAgents()}>
                  Save
                </Button>
              </Stack>
            ) : null}
            {nav === "model" ? (
                  <Stack gap="xl">
                  <form onSubmit={onSave}>
                    <Stack gap="md">
                      <Text c="dimmed" size="sm">
                        Add the models each provider offers. An agent chooses one model from every
                        provider that is ready, and that choice stays on the agent. Admins are the
                        Google accounts in <code>ADMIN_EMAILS</code>.
                      </Text>
                      <Stack gap={4}>
                        {admins.map((email) => (
                          <Text key={email} size="sm">
                            {email}
                          </Text>
                        ))}
                      </Stack>
                      <Select
                        label="Provider"
                        data={LLM_PROVIDERS.map((provider) => ({
                          value: provider.id,
                          label: provider.label,
                        }))}
                        value={llmProviderId}
                        allowDeselect={false}
                        disabled={!llmReady}
                        onChange={onLlmProviderChange}
                      />
                      <ModelAllowList
                        draft={modelDrafts[llmProviderId]}
                        placeholder={
                          llmProviderId === "cloudflare"
                            ? "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
                            : llmProvider(llmProviderId).exampleModel
                        }
                        description={
                          llmProviderId === "cloudflare"
                            ? `Leave this list empty to offer ${cloudflareDefault || "the deployment model"} to every agent. Optional input and output USD rates per 1M tokens price agent runs.`
                            : `These models are offered while ${llmProviderSecret(llmProviderId)} is set. Optional input and output USD rates per 1M tokens price agent runs.`
                        }
                        disabled={!llmReady}
                        onChange={(next) => {
                          setModelDrafts((current) => ({ ...current, [llmProviderId]: next }));
                          setSaved(false);
                        }}
                      />
                      {llmProvider(llmProviderId).needsApiKey ? (
                        <Text c="dimmed" size="sm">
                          {apiKeys[llmProviderId === "openai" ? "openai" : "anthropic"]
                            ? `${llmProvider(llmProviderId).label} is enabled. Its key is the ${llmProviderSecret(llmProviderId)} Worker secret.`
                            : `${llmProvider(llmProviderId).label} is off until ${llmProviderSecret(llmProviderId)} is set on this Worker.`}
                        </Text>
                      ) : (
                        <Text c="dimmed" size="sm">
                          Cloudflare uses the Workers AI binding on this account. No API key is stored.
                        </Text>
                      )}
                      {settingsError ? (
                        <Alert color="red" title="Could not save">
                          {settingsError}
                        </Alert>
                      ) : null}
                      {saved ? <Alert color="green">Saved.</Alert> : null}
                      <Button type="submit" disabled={!llmReady}>
                        Save
                      </Button>
                    </Stack>
                  </form>
                  {interfaceOffers.length > 0 ? (
                    <Select
                      label="App/tools model"
                      description="Writes every app and a tool created from Tools. A new agent uses this model until one is saved under Agents. The list is the models this deployment offers."
                      data={LLM_PROVIDER_IDS.flatMap((id) => {
                        const items = interfaceOffers
                          .filter((item) => item.provider === id)
                          .map((item) => ({ value: modelRefKey(item), label: item.model }));
                        return items.length > 0 ? [{ group: llmProvider(id).label, items }] : [];
                      })}
                      value={interfaceValue}
                      allowDeselect={false}
                      disabled={!llmReady || savingInterfaceModel}
                      searchable={interfaceOffers.length > 8}
                      onChange={(value) => void onInterfaceModel(value)}
                    />
                  ) : llmReady ? (
                    <Text size="sm" c="dimmed">
                      Add a model before choosing one for apps, tools, and new agents.
                    </Text>
                  ) : null}
                  {appModel &&
                  !findOffer(interfaceOffers, appModel.provider, appModel.model) ? (
                    <Text size="xs" c="dimmed">
                      The saved app/tools model is no longer offered. Apps and new tools use{" "}
                      {interfaceSelection.model} until you choose another.
                    </Text>
                  ) : null}
                  </Stack>
            ) : null}
          </Paper>
          </Stack>
          )}
      </Box>
    </IntxShell>
  );
}
