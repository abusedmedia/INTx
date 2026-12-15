import { Alert, Box, Button, Group, ScrollArea, Stack, Switch, Text, TextInput } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import { catalogForProvider, findCatalogModel, type CatalogModel } from "../../llm-model-catalog";
import {
  LLM_PROVIDERS,
  isLlmProviderId,
  llmProvider,
  type LlmAllowedModel,
  type LlmProviderId,
} from "../../llm-providers";
import { api, messageOf } from "../api";
import type { AppSection } from "../sections";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell } from "../shell/IntxShell";

type User = { email: string; name: string };

type ModelsPayload = {
  catalog: CatalogModel[];
  llm: {
    allowed: Record<LlmProviderId, LlmAllowedModel[]>;
    apiKeys: Record<LlmProviderId, boolean>;
    cloudflareDefault: string;
  };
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
  const [providerId, setProviderId] = useState<LlmProviderId>("cloudflare");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [customId, setCustomId] = useState("");
  const [draft, setDraft] = useState<RateDraft>({ inputPerMillion: "", outputPerMillion: "", tokensPerCall: "" });
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  useEffect(() => {
    api<ModelsPayload>("/api/models")
      .then((body) => {
        setPayload(body);
        const first = body.llm.allowed.cloudflare[0]?.id ?? catalogForProvider("cloudflare")[0]?.id ?? null;
        setSelectedId(first);
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, []);

  const provider = llmProvider(providerId);
  const allowed = payload?.llm.allowed[providerId] ?? [];
  const suggestion = selectedId ? findCatalogModel(providerId, selectedId) : null;
  const savedRow = selectedId ? allowed.find((model) => model.id === selectedId) ?? null : null;

  useEffect(() => {
    setDraft(draftFromModel(savedRow, suggestion));
  }, [providerId, selectedId, savedRow, suggestion]);

  const rows = useMemo(() => {
    const catalog = payload?.catalog.filter((model) => model.provider === providerId) ?? catalogForProvider(providerId);
    const seen = new Set<string>();
    const list: { id: string; label: string }[] = [];
    for (const model of catalog) {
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
  }, [payload, providerId, allowed, query]);

  function selectProvider(id: string) {
    if (!isLlmProviderId(id)) return;
    setProviderId(id);
    setQuery("");
    setSavedNote(null);
    const next = payload?.llm.allowed[id][0]?.id ?? catalogForProvider(id)[0]?.id ?? null;
    setSelectedId(next);
  }

  async function saveProvider(models: LlmAllowedModel[], note: string) {
    setError(null);
    setSavedNote(null);
    setSaving(true);
    try {
      const body = await api<Pick<ModelsPayload, "llm">>("/api/models", {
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
    const fromCatalog = findCatalogModel(providerId, id);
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

  const keyReady = provider.needsApiKey ? Boolean(payload?.llm.apiKeys[providerId]) : true;
  const providers = LLM_PROVIDERS.map((item) => {
    const count = payload?.llm.allowed[item.id].length ?? 0;
    const ready = item.needsApiKey ? Boolean(payload?.llm.apiKeys[item.id]) : true;
    return {
      id: item.id,
      label: item.label,
      description: item.needsApiKey ? `${count} enabled · ${ready ? "key set" : "no key"}` : `${count} enabled`,
      ready,
    };
  });

  return (
    <IntxShell
      user={user}
      admin={admin}
      sections={sections}
      section="models"
      providers={providers}
      selectedProviderId={providerId}
      onSelectProvider={selectProvider}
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
              {selectedId ? (
                <Stack gap="md">
                  <div>
                    <Text fw={700}>{suggestion?.label ?? selectedId}</Text>
                    <Text size="sm" c="dimmed">{suggestion?.description ?? "Custom model id."}</Text>
                  </div>
                  <Stack gap={6}>
                    <DetailLine label="Model ID" value={selectedId} />
                    <DetailLine label="Provider" value={provider.label} />
                    {suggestion?.contextTokens ? (
                      <DetailLine label="Context length" value={contextLabel(suggestion.contextTokens) ?? ""} />
                    ) : null}
                    <DetailLine
                      label="API key"
                      value={
                        provider.secretEnv
                          ? keyReady
                            ? `${provider.secretEnv} is set`
                            : `${provider.secretEnv} is not set`
                          : "Workers AI binding"
                      }
                    />
                  </Stack>
                  {!keyReady ? (
                    <Text size="sm" c="dimmed">
                      This provider stays off until {provider.secretEnv} is set on the Worker.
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
                  {savedNote ? <Alert color="green">{savedNote}</Alert> : null}
                </Stack>
              ) : (
                <Text c="dimmed">Select a model.</Text>
              )}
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
                placeholder={provider.exampleModel || provider.modelHint}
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
    </IntxShell>
  );
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <Group justify="space-between" wrap="nowrap" gap="md">
      <Text size="sm" c="dimmed">{label}</Text>
      <Text size="sm" style={{ textAlign: "right" }}>{value}</Text>
    </Group>
  );
}
