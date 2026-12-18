import { Alert, Box, Button, Group, Modal, ScrollArea, Stack, Switch, Text, TextInput } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import {
  builtInCloudflareCatalogModel,
  catalogForProvider,
  findCatalogModel,
  type CatalogModel,
} from "../../llm-model-catalog";
import {
  CUSTOM_MODEL_HINT,
  LLM_PROVIDERS,
  isLlmProviderId,
  llmProvider,
  type LlmAllowedModel,
  type LlmProviderId,
} from "../../llm-providers";
import { api, messageOf } from "../api";
import { readAppLocation, updateAppSearch } from "../extension-context";
import type { AppSection } from "../sections";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell } from "../shell/IntxShell";
import { downloadExport, exportFileName } from "../transfer/download";
import { ImportModal } from "../transfer/ImportModal";
import { NewProviderModal, type NewProviderInput } from "./NewProviderModal";

type User = { email: string; name: string };

type CustomProvider = {
  id: string;
  name: string;
  baseUrl: string;
  secretName: string;
  secretSet: boolean;
  models: LlmAllowedModel[];
};

type ModelsLlm = {
  allowed: Record<LlmProviderId, LlmAllowedModel[]>;
  apiKeys: Record<LlmProviderId, boolean>;
  cloudflareDefault: string;
  custom: CustomProvider[];
};

type ModelsPayload = {
  catalog: CatalogModel[];
  llm: ModelsLlm;
};

type RateDraft = {
  inputPerMillion: string;
  outputPerMillion: string;
  tokensPerCall: string;
};

function rateField(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function draftFromModel(model: LlmAllowedModel | null, suggestion: CatalogModel | null): RateDraft {
  return {
    inputPerMillion: rateField(model?.inputPerMillion ?? suggestion?.inputPerMillion ?? null),
    outputPerMillion: rateField(model?.outputPerMillion ?? suggestion?.outputPerMillion ?? null),
    tokensPerCall: rateField(model?.tokensPerCall ?? 0),
  };
}

function ratesFromDraft(id: string, draft: RateDraft): LlmAllowedModel {
  return {
    id,
    inputPerMillion: draft.inputPerMillion.trim() === "" ? null : Number(draft.inputPerMillion.trim()),
    outputPerMillion: draft.outputPerMillion.trim() === "" ? null : Number(draft.outputPerMillion.trim()),
    tokensPerCall: draft.tokensPerCall.trim() === "" ? 0 : Number(draft.tokensPerCall.trim()),
  };
}

function contextLabel(tokens: number | undefined): string | null {
  if (!tokens) return null;
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M context`;
  return `${Math.round(tokens / 1000)}K context`;
}

export function ModelsPage({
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
  const [payload, setPayload] = useState<ModelsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [providerId, setProviderId] = useState("cloudflare");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [customId, setCustomId] = useState("");
  const [draft, setDraft] = useState<RateDraft>({ inputPerMillion: "", outputPerMillion: "", tokensPerCall: "" });
  const [providerDraft, setProviderDraft] = useState({ name: "", baseUrl: "", secretName: "" });
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    api<ModelsPayload>("/api/models")
      .then((body) => {
        setPayload(body);
        const requested = new URLSearchParams(readAppLocation().search).get("p");
        const customHit = body.llm.custom.find((item) => item.id === requested);
        const initial = requested && isLlmProviderId(requested) ? requested : customHit ? customHit.id : "cloudflare";
        setProviderId(initial);
        setSelectedId(firstModelId(body.llm, initial, body.catalog));
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, []);

  const builtin = isLlmProviderId(providerId) ? llmProvider(providerId) : null;
  const customRow = payload?.llm.custom.find((item) => item.id === providerId) ?? null;
  const providerLabel = builtin?.label ?? customRow?.name ?? providerId;
  const secretEnv = builtin ? builtin.secretEnv : customRow?.secretName ?? null;
  const exampleModel = builtin?.exampleModel ?? "";
  const modelHint = builtin?.modelHint ?? CUSTOM_MODEL_HINT;
  const allowed = isLlmProviderId(providerId) ? (payload?.llm.allowed[providerId] ?? []) : (customRow?.models ?? []);
  const catalog = payload?.catalog ?? [];
  const suggestion = selectedId ? findCatalogModel(catalog, providerId, selectedId) : null;
  const savedRow = selectedId ? allowed.find((model) => model.id === selectedId) ?? null : null;

  useEffect(() => {
    setDraft(draftFromModel(savedRow, suggestion));
  }, [providerId, selectedId, savedRow, suggestion]);

  useEffect(() => {
    if (!customRow) return;
    setProviderDraft({ name: customRow.name, baseUrl: customRow.baseUrl, secretName: customRow.secretName });
  }, [customRow?.id, customRow?.name, customRow?.baseUrl, customRow?.secretName]);

  const rows = useMemo(() => {
    const providerCatalog = catalogForProvider(payload?.catalog ?? [], providerId);
    const seen = new Set<string>();
    const list: { id: string; label: string }[] = [];
    for (const model of providerCatalog) {
      seen.add(model.id);
      list.push({ id: model.id, label: model.label });
    }
    for (const model of allowed) {
      if (seen.has(model.id)) continue;
      list.push({ id: model.id, label: model.id });
    }
    const needle = query.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((row) => row.label.toLowerCase().includes(needle) || row.id.toLowerCase().includes(needle));
  }, [payload?.catalog, providerId, allowed, query]);

  function selectProvider(id: string, source: ModelsLlm | null = payload?.llm ?? null) {
    setProviderId(id);
    setQuery("");
    setSavedNote(null);
    setConfirmDelete(false);
    setSelectedId(source ? firstModelId(source, id, payload?.catalog ?? []) : null);
    updateAppSearch("/models", (url) => {
      url.searchParams.set("p", id);
    });
  }

  async function saveProvider(models: LlmAllowedModel[], note: string) {
    setError(null);
    setSavedNote(null);
    setSaving(true);
    try {
      const body = await api<{ llm: ModelsLlm }>("/api/models", {
        method: "PUT",
        body: JSON.stringify({ llm: { provider: providerId, models } }),
      });
      setPayload((current) => (current ? { ...current, llm: body.llm } : current));
      setSavedNote(note);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  function rowRates(id: string): LlmAllowedModel {
    if (id === selectedId) return ratesFromDraft(id, draft);
    const existing = allowed.find((model) => model.id === id);
    if (existing) return existing;
    const fromCatalog = findCatalogModel(catalog, providerId, id);
    return {
      id,
      inputPerMillion: fromCatalog?.inputPerMillion ?? null,
      outputPerMillion: fromCatalog?.outputPerMillion ?? null,
      tokensPerCall: 0,
    };
  }

  function toggleModel(id: string, on: boolean) {
    const next = on
      ? [...allowed.filter((model) => model.id !== id), rowRates(id)]
      : allowed.filter((model) => model.id !== id);
    void saveProvider(next, on ? "Model enabled." : "Model turned off.");
  }

  function saveRates() {
    if (!selectedId) return;
    const next = allowed.some((model) => model.id === selectedId)
      ? allowed.map((model) => (model.id === selectedId ? ratesFromDraft(selectedId, draft) : model))
      : [...allowed, ratesFromDraft(selectedId, draft)];
    void saveProvider(next, "Saved.");
  }

  function addCustom() {
    const id = customId.trim();
    if (!id || allowed.some((model) => model.id === id)) return;
    setSelectedId(id);
    setCustomId("");
    void saveProvider(
      [...allowed, { id, inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 }],
      "Model added.",
    );
  }

  const keyReady = builtin ? (builtin.needsApiKey ? Boolean(payload?.llm.apiKeys[builtin.id]) : true) : Boolean(customRow?.secretSet);
  const providers = [
    ...LLM_PROVIDERS.map((item) => {
      const count = payload?.llm.allowed[item.id].length ?? 0;
      const ready = item.needsApiKey ? Boolean(payload?.llm.apiKeys[item.id]) : true;
      return {
        id: item.id,
        label: item.label,
        description: item.needsApiKey ? `${count} enabled · ${ready ? "key set" : "no key"}` : `${count} enabled`,
        ready,
      };
    }),
    ...(payload?.llm.custom ?? []).map((item) => ({
      id: item.id,
      label: item.name,
      description: `${item.models.length} enabled · ${item.secretSet ? "key set" : "no key"}`,
      ready: item.secretSet,
    })),
  ];

  async function createProvider(input: NewProviderInput) {
    const body = await api<{ id: string; llm: ModelsLlm }>("/api/models/providers", {
      method: "POST",
      body: JSON.stringify(input),
    });
    setPayload((current) => (current ? { ...current, llm: body.llm } : current));
    selectProvider(body.id, body.llm);
  }

  async function saveProviderSettings() {
    if (!customRow) return;
    setError(null);
    setSavedNote(null);
    setSaving(true);
    try {
      const body = await api<{ llm: ModelsLlm }>(`/api/models/providers/${providerId}`, {
        method: "PATCH",
        body: JSON.stringify(providerDraft),
      });
      setPayload((current) => (current ? { ...current, llm: body.llm } : current));
      setSavedNote("Saved.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  async function removeProvider() {
    setError(null);
    setSaving(true);
    try {
      const body = await api<{ llm: ModelsLlm }>(`/api/models/providers/${providerId}`, { method: "DELETE" });
      setPayload((current) => (current ? { ...current, llm: body.llm } : current));
      selectProvider("cloudflare", body.llm);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  async function exportProvider() {
    setError(null);
    setExporting(true);
    try {
      await downloadExport(`/api/models/providers/${providerId}/export`, exportFileName(providerLabel));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <IntxShell
      user={user}
      admin={admin}
      sections={sections}
      section="models"
      editing={editing}
      providers={providers}
      selectedProviderId={providerId}
      onSelectProvider={selectProvider}
      onNewProvider={() => setNewOpen(true)}
      onImport={() => setImportOpen(true)}
    >
      <Box className="intx-page intx-page--interface">
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {!editing ? (
          <Alert color="gray" m="sm">
            Editing is closed for Models.
          </Alert>
        ) : null}
        <InterfaceWorkspace
          aside={
            <ScrollArea className="intx-interface-tab" type="auto" offsetScrollbars p="md">
              <Stack gap="md">
                {customRow ? (
                  <Stack gap="sm">
                    <TextInput
                      label="Name"
                      value={providerDraft.name}
                      disabled={!editing || saving || !payload}
                      maxLength={80}
                      onChange={(event) => setProviderDraft((current) => ({ ...current, name: event.currentTarget.value }))}
                    />
                    <TextInput
                      label="Base URL"
                      description="Calls are sent to /chat/completions on this URL."
                      value={providerDraft.baseUrl}
                      disabled={!editing || saving || !payload}
                      maxLength={200}
                      onChange={(event) => setProviderDraft((current) => ({ ...current, baseUrl: event.currentTarget.value }))}
                    />
                    <TextInput
                      label="Secret name"
                      description="Worker secret. The value stays on the Worker."
                      value={providerDraft.secretName}
                      disabled={!editing || saving || !payload}
                      autoComplete="off"
                      maxLength={52}
                      onChange={(event) =>
                        setProviderDraft((current) => ({ ...current, secretName: event.currentTarget.value }))
                      }
                    />
                    <Button disabled={!editing || saving || !payload} loading={saving} onClick={() => void saveProviderSettings()}>
                      Save provider
                    </Button>
                  </Stack>
                ) : null}
                {selectedId ? (
                  <Stack gap="md">
                    <div>
                      <Text fw={700}>{suggestion?.label ?? selectedId}</Text>
                      <Text size="sm" c="dimmed">{suggestion?.description ?? "Custom model id."}</Text>
                    </div>
                    <Stack gap={6}>
                      <DetailLine label="Model ID" value={selectedId} />
                      <DetailLine label="Provider" value={providerLabel} />
                      {suggestion?.contextTokens ? (
                        <DetailLine label="Context length" value={contextLabel(suggestion.contextTokens) ?? ""} />
                      ) : null}
                      <DetailLine
                        label="API key"
                        value={
                          secretEnv
                            ? keyReady
                              ? `${secretEnv} is set`
                              : `${secretEnv} is not set`
                            : "Workers AI binding"
                        }
                      />
                    </Stack>
                    {!keyReady && secretEnv ? (
                      <Text size="sm" c="dimmed">
                        This provider stays off until {secretEnv} is set on the Worker.
                      </Text>
                    ) : null}
                    <TextInput
                      label="Input USD / 1M tokens"
                      value={draft.inputPerMillion}
                      disabled={!editing || saving || !payload}
                      onChange={(event) => setDraft((current) => ({ ...current, inputPerMillion: event.currentTarget.value }))}
                    />
                    <TextInput
                      label="Output USD / 1M tokens"
                      value={draft.outputPerMillion}
                      disabled={!editing || saving || !payload}
                      onChange={(event) => setDraft((current) => ({ ...current, outputPerMillion: event.currentTarget.value }))}
                    />
                    <TextInput
                      label="Tokens per call"
                      description="Added to input tokens on every completion. Empty means 0."
                      value={draft.tokensPerCall}
                      disabled={!editing || saving || !payload}
                      onChange={(event) => setDraft((current) => ({ ...current, tokensPerCall: event.currentTarget.value }))}
                    />
                    <Button disabled={!editing || saving || !payload} loading={saving} onClick={saveRates}>
                      Save
                    </Button>
                  </Stack>
                ) : (
                  <Text c="dimmed">Select a model.</Text>
                )}
                {savedNote ? <Alert color="green">{savedNote}</Alert> : null}
                {editing ? (
                  <Button variant="default" loading={exporting} disabled={saving || !payload} onClick={() => void exportProvider()}>
                    Export
                  </Button>
                ) : null}
                {editing && customRow ? (
                  <Button color="red" variant="light" disabled={saving || exporting} onClick={() => setConfirmDelete(true)}>
                    Delete
                  </Button>
                ) : null}
              </Stack>
            </ScrollArea>
          }
        >
          <Box className="intx-interface-stage">
            <TextInput
              placeholder="Search..."
              aria-label="Search models"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <ScrollArea type="auto" offsetScrollbars>
              <Stack gap={4} pt="xs">
                {rows.map((row) => {
                  const on = allowed.some((model) => model.id === row.id);
                  return (
                    <Group
                      key={row.id}
                      className={row.id === selectedId ? "intx-models-row intx-models-row--active" : "intx-models-row"}
                      justify="space-between"
                      wrap="nowrap"
                      onClick={() => setSelectedId(row.id)}
                    >
                      <div>
                        <Text size="sm" fw={600}>{row.label}</Text>
                        <Text size="xs" c="dimmed">{row.id}</Text>
                      </div>
                      <Switch
                        checked={on}
                        disabled={!editing || saving || !payload}
                        aria-label={on ? `Turn off ${row.label}` : `Turn on ${row.label}`}
                        onChange={(event) => toggleModel(row.id, event.currentTarget.checked)}
                        onClick={(event) => event.stopPropagation()}
                      />
                    </Group>
                  );
                })}
              </Stack>
            </ScrollArea>
            <Group gap="xs" align="flex-end" pt="sm">
              <TextInput
                label="Custom model id"
                placeholder={exampleModel || modelHint}
                value={customId}
                disabled={!editing || saving || !payload}
                onChange={(event) => setCustomId(event.currentTarget.value)}
                style={{ flex: 1 }}
              />
              <Button
                variant="default"
                leftSection={<IconPlus size={16} stroke={1.5} />}
                disabled={!editing || saving || !payload || customId.trim().length === 0}
                onClick={addCustom}
              >
                Add
              </Button>
            </Group>
          </Box>
        </InterfaceWorkspace>
      </Box>
      <NewProviderModal opened={newOpen} onClose={() => setNewOpen(false)} onCreate={createProvider} />
      <ImportModal opened={importOpen} onClose={() => setImportOpen(false)} />
      <Modal opened={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete provider" centered>
        <Stack>
          <Text size="sm">
            Delete {providerLabel}? Agents that use it keep the saved model until you choose another.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmDelete(false)} disabled={saving}>
              Cancel
            </Button>
            <Button color="red" loading={saving} onClick={() => void removeProvider()}>
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </IntxShell>
  );
}

function firstModelId(llm: ModelsLlm, id: string, catalog: CatalogModel[]): string | null {
  if (isLlmProviderId(id)) {
    return (
      llm.allowed[id][0]?.id ??
      catalogForProvider(catalog, id)[0]?.id ??
      (id === "cloudflare" ? builtInCloudflareCatalogModel(llm.cloudflareDefault)?.id ?? null : null)
    );
  }
  return llm.custom.find((item) => item.id === id)?.models[0]?.id ?? null;
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <Group justify="space-between" wrap="nowrap" gap="md">
      <Text size="sm" c="dimmed">{label}</Text>
      <Text size="sm" style={{ textAlign: "right" }}>{value}</Text>
    </Group>
  );
}
