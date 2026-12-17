import { Alert, Box, Button, Center, Paper, Select, Stack, Text, Textarea } from "@mantine/core";
import { useMemo, useState, useEffect } from "react";
import { DEFAULT_AGENT_INSTRUCTIONS, MAX_AGENT_INSTRUCTIONS } from "../../worker/agents/agents-defaults";
import {
  groupedModelOptions,
  modelRefKey,
  offeredModels,
  parseModelRefKey,
  type LlmAllowedModel,
  type LlmModelRef,
  type LlmProviderId,
} from "../../llm-providers";
import { api, messageOf } from "../api";
import type { AppSection } from "../sections";
import { readAppLocation } from "../extension-context";
import { IntxShell, type SettingsNavId } from "../shell/IntxShell";
import type { GrantableSettingsPageId, SettingsPageId } from "../../worker/access/settings-pages";
import { GroupEditor, type GroupRecord } from "./GroupsAdmin";
import { UsersPanel } from "./UsersAdmin";
import { CostAdmin } from "./CostAdmin";
import { PromotePanel } from "./PromotePanel";
import { ProfilePanel } from "./ProfilePanel";
import { readSettingsNavParam } from "./session-settings";

type User = { id: string; email: string; name: string };

function navCanEdit(
  nav: SettingsNavId,
  admin: boolean,
  settingsEditing: readonly GrantableSettingsPageId[],
): boolean {
  if (nav === "profile") return false;
  if (nav === "promote") return admin;
  return settingsEditing.includes(nav);
}

function firstNav(pages: readonly SettingsPageId[], admin: boolean): SettingsNavId {
  const fromUrl = readSettingsNavParam(readAppLocation().search);
  if (fromUrl === "profile") return "profile";
  if (fromUrl === "promote" && admin) return "promote";
  if (fromUrl && pages.includes(fromUrl)) return fromUrl;
  return "profile";
}

export function SettingsPage({
  user,
  admin,
  sections,
  settingsPages,
  settingsEditing,
}: {
  user: User;
  admin: boolean;
  sections: AppSection[];
  settingsPages: SettingsPageId[];
  settingsEditing: GrantableSettingsPageId[];
}) {
  const [agentPrompt, setAgentPrompt] = useState(DEFAULT_AGENT_INSTRUCTIONS);
  const [offers, setOffers] = useState<LlmModelRef[]>([]);
  const [providerNames, setProviderNames] = useState<Record<string, string>>({});
  const [appModelKey, setAppModelKey] = useState("");
  const [agentModelKey, setAgentModelKey] = useState("");
  const [promptReady, setPromptReady] = useState(false);
  const [savingAgents, setSavingAgents] = useState(false);
  const [agentsSaved, setAgentsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [nav, setNav] = useState<SettingsNavId>(() => firstNav(settingsPages, admin));
  const pageEditing = navCanEdit(nav, admin, settingsEditing);
  const displayName = user.name?.trim() || user.email;
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);

  useEffect(() => {
    if (nav !== "agents") return;
    api<{
      llm: {
        allowed: Record<LlmProviderId, LlmAllowedModel[]>;
        apiKeys: Record<LlmProviderId, boolean>;
        cloudflareDefault: string;
        custom?: { id: string; name: string; secretSet: boolean; models: LlmAllowedModel[] }[];
      };
      appModel: LlmModelRef | null;
      agentModel: LlmModelRef | null;
      agentPrompt: string;
    }>("/api/admin/settings")
      .then((body) => {
        setAgentPrompt(body.agentPrompt.trim() || DEFAULT_AGENT_INSTRUCTIONS);
        const custom = body.llm.custom ?? [];
        setProviderNames(Object.fromEntries(custom.map((item) => [item.id, item.name])));
        setOffers(
          offeredModels({
            allowed: body.llm.allowed,
            keys: body.llm.apiKeys,
            cloudflareModel: body.llm.cloudflareDefault,
            custom: custom.map((item) => ({ id: item.id, ready: item.secretSet, models: item.models })),
          }),
        );
        setAppModelKey(body.appModel ? modelRefKey(body.appModel) : "");
        setAgentModelKey(body.agentModel ? modelRefKey(body.agentModel) : "");
        setPromptReady(true);
      })
      .catch((err: unknown) => setSettingsError(messageOf(err)));
  }, [nav]);

  function loadGroups() {
    return api<{ groups: GroupRecord[] }>("/api/admin/groups").then((body) => {
      setGroups(body.groups);
      return body.groups;
    });
  }

  useEffect(() => {
    if (!settingsPages.includes("groups")) {
      setLoadingGroups(false);
      return;
    }
    loadGroups()
      .catch((err: unknown) => setSettingsError(messageOf(err)))
      .finally(() => setLoadingGroups(false));
  }, [settingsPages]);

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

  async function onSaveAgents() {
    setSettingsError(null);
    setAgentsSaved(false);
    setSavingAgents(true);
    try {
      const appModel = offeredRef(appModelKey, offers);
      const agentModel = offeredRef(agentModelKey, offers);
      const body = await api<{
        appModel: LlmModelRef | null;
        agentModel: LlmModelRef | null;
        agentPrompt: string;
      }>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          agentPrompt,
          ...(appModel ? { appModel } : {}),
          ...(agentModel ? { agentModel } : {}),
        }),
      });
      setAgentPrompt(body.agentPrompt.trim() || DEFAULT_AGENT_INSTRUCTIONS);
      setAppModelKey(body.appModel ? modelRefKey(body.appModel) : "");
      setAgentModelKey(body.agentModel ? modelRefKey(body.agentModel) : "");
      setAgentsSaved(true);
    } catch (err) {
      setSettingsError(messageOf(err));
    } finally {
      setSavingAgents(false);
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
      settingsPages={settingsPages}
      settingsEditing={settingsEditing}
    >
      <Box className={nav === "groups" && !selectedGroupId ? "intx-page intx-page--empty" : "intx-page"}>
          {settingsError ? (
            <Alert color="red" title="Something went wrong" m="sm">
              {settingsError}
            </Alert>
          ) : null}
          {nav !== "profile" && !pageEditing ? (
            <Alert color="gray" m="sm">
              Editing is closed for this settings page.
            </Alert>
          ) : null}
          {nav === "groups" && !selectedGroupId ? (
            <Center className="intx-empty-body">
              <Text c="dimmed">
                {pageEditing ? "Select a group, or create one." : "Select a group."}
              </Text>
            </Center>
          ) : (
          <Stack gap="lg">
          <Paper p={{ base: "md", sm: "xl" }} withBorder radius="md" maw={720}>
            {nav === "profile" ? <ProfilePanel displayName={displayName} /> : null}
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
            {nav === "users" ? <UsersPanel selfId={user.id} /> : null}
            {nav === "cost" ? <CostAdmin /> : null}
            {nav === "promote" && admin ? <PromotePanel /> : null}
            {nav === "agents" ? (
              <AgentsDefaults
                prompt={agentPrompt}
                appModelKey={appModelKey}
                agentModelKey={agentModelKey}
                offers={offers}
                providerNames={providerNames}
                ready={promptReady}
                editing={pageEditing}
                saving={savingAgents}
                onPrompt={(value) => {
                  setAgentPrompt(value);
                  setAgentsSaved(false);
                }}
                onAppModel={(value) => {
                  setAppModelKey(value);
                  setAgentsSaved(false);
                }}
                onAgentModel={(value) => {
                  setAgentModelKey(value);
                  setAgentsSaved(false);
                }}
                onSave={() => void onSaveAgents()}
                saved={agentsSaved}
              />
            ) : null}
          </Paper>
          </Stack>
          )}
      </Box>
    </IntxShell>
  );
}

function offeredRef(key: string, offers: readonly LlmModelRef[]): LlmModelRef | null {
  const parsed = parseModelRefKey(key);
  if (!parsed) return null;
  return offers.some((offer) => offer.provider === parsed.provider && offer.model === parsed.model) ? parsed : null;
}

function AgentsDefaults({
  prompt,
  appModelKey,
  agentModelKey,
  offers,
  providerNames,
  ready,
  editing,
  saving,
  onPrompt,
  onAppModel,
  onAgentModel,
  onSave,
  saved,
}: {
  prompt: string;
  appModelKey: string;
  agentModelKey: string;
  offers: LlmModelRef[];
  providerNames: Record<string, string>;
  ready: boolean;
  editing: boolean;
  saving: boolean;
  onPrompt: (value: string) => void;
  onAppModel: (value: string) => void;
  onAgentModel: (value: string) => void;
  onSave: () => void;
  saved: boolean;
}) {
  const data = useMemo(() => groupedModelOptions(offers, providerNames), [offers, providerNames]);
  const disabled = !editing || !ready || saving;
  const appOffered = Boolean(offeredRef(appModelKey, offers));
  const agentOffered = Boolean(offeredRef(agentModelKey, offers));

  return (
    <Stack gap="md">
      <Text c="dimmed" size="sm">
        A new agent starts with this prompt and model. That choice stays on the agent. Builders use
        the builder model. A fork keeps the instructions and the model it was copied from.
      </Text>
      <Select
        label="Builder model"
        description="Tools and follow-up code use this model."
        data={data}
        value={appOffered ? appModelKey : null}
        placeholder={offers.length > 0 ? "Choose a model" : "No models are available yet"}
        allowDeselect={false}
        searchable={offers.length > 8}
        disabled={disabled || offers.length === 0}
        onChange={(value) => {
          if (value) onAppModel(value);
        }}
      />
      {appModelKey && !appOffered ? (
        <Text size="xs" c="dimmed">
          The saved builder model is no longer available. Choose another one to replace it.
        </Text>
      ) : null}
      <Select
        label="New-agent model"
        description="A new agent starts on this model."
        data={data}
        value={agentOffered ? agentModelKey : null}
        placeholder={offers.length > 0 ? "Choose a model" : "No models are available yet"}
        allowDeselect={false}
        searchable={offers.length > 8}
        disabled={disabled || offers.length === 0}
        onChange={(value) => {
          if (value) onAgentModel(value);
        }}
      />
      {agentModelKey && !agentOffered ? (
        <Text size="xs" c="dimmed">
          The saved new-agent model is no longer available. Choose another one to replace it.
        </Text>
      ) : null}
      <Textarea
        label="Default prompt"
        description="Instructions for every new agent."
        value={prompt}
        onChange={(event) => onPrompt(event.currentTarget.value)}
        disabled={disabled}
        maxLength={MAX_AGENT_INSTRUCTIONS}
        minRows={6}
        autosize
      />
      {saved ? <Alert color="green">Saved.</Alert> : null}
      <Button disabled={disabled} loading={saving} onClick={onSave}>
        Save
      </Button>
    </Stack>
  );
}
