import { Alert, Button, Group, Select, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";

type Budget = {
  scopeKind: "model" | "tool" | "deployment";
  scopeId: string;
  limitUsd: number | null;
  enforce: "block" | "notify_only";
  warnPct: number | null;
};

type Catalog = {
  budgets: Budget[];
  emails: string[];
  models: { id: string; label: string }[];
  tools: { key: string; name: string }[];
};

export function CostAdmin() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [emails, setEmails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [scopeKind, setScopeKind] = useState<"model" | "tool" | "deployment">("model");
  const [scopeId, setScopeId] = useState("");
  const [limitUsd, setLimitUsd] = useState("");
  const [enforce, setEnforce] = useState<"block" | "notify_only">("block");
  const [warnPct, setWarnPct] = useState("");

  useEffect(() => {
    api<Catalog>("/api/admin/cost")
      .then((body) => {
        setCatalog(body);
        setBudgets(body.budgets);
        setEmails(body.emails.join("\n"));
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, []);

  function addBudget() {
    const limit = limitUsd.trim() === "" ? null : Number(limitUsd.trim());
    if (limit === null || !Number.isFinite(limit) || limit < 0) {
      setError("Set a monthly USD limit.");
      return;
    }
    const id = scopeKind === "deployment" ? "" : scopeId.trim();
    if (scopeKind !== "deployment" && !id) {
      setError("Choose a model or a tool.");
      return;
    }
    const warn = warnPct.trim() === "" ? null : Number(warnPct.trim());
    setBudgets((current) => [
      ...current.filter((item) => !(item.scopeKind === scopeKind && item.scopeId === id)),
      { scopeKind, scopeId: id, limitUsd: limit, enforce, warnPct: warn },
    ]);
    setSaved(false);
    setError(null);
  }

  async function save() {
    setError(null);
    setSaved(false);
    const list = emails
      .split(/\n|,/)
      .map((item) => item.trim())
      .filter(Boolean);
    try {
      const body = await api<{ budgets: Budget[]; emails: string[] }>("/api/admin/cost", {
        method: "PUT",
        body: JSON.stringify({ budgets, emails: list }),
      });
      setBudgets(body.budgets);
      setEmails(body.emails.join("\n"));
      setSaved(true);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const choices =
    scopeKind === "model"
      ? (catalog?.models ?? []).map((item) => ({ value: item.id, label: item.label }))
      : scopeKind === "tool"
        ? (catalog?.tools ?? []).map((item) => ({ value: item.key, label: item.name }))
        : [];

  return (
    <Stack gap="md">
      <div>
        <Text fw={600}>Organization limits</Text>
        <Text size="sm" c="dimmed">
          A model or tool limit covers every agent, app, workflow, and Build call that uses it. Build is capped on the
          model only. Tool Test, Schedule, and API are capped on the tool only. Leave an address list empty to mail
          the admin addresses.
        </Text>
      </div>
      {error ? <Alert color="red">{error}</Alert> : null}
      {saved ? <Alert color="green">Saved.</Alert> : null}
      <Group align="flex-end">
        <Select
          label="Applies to"
          data={[
            { value: "model", label: "Model" },
            { value: "tool", label: "Tool" },
            { value: "deployment", label: "Whole deployment" },
          ]}
          value={scopeKind}
          onChange={(value) => {
            if (value === "model" || value === "tool" || value === "deployment") setScopeKind(value);
            setScopeId("");
          }}
          allowDeselect={false}
        />
        {scopeKind === "deployment" ? null : (
          <Select
            label={scopeKind === "model" ? "Model" : "Tool"}
            data={choices}
            value={scopeId || null}
            onChange={(value) => setScopeId(value ?? "")}
            searchable
            placeholder="Choose"
          />
        )}
        <TextInput label="USD / month" value={limitUsd} onChange={(event) => setLimitUsd(event.currentTarget.value)} />
        <Select
          label="When reached"
          data={[
            { value: "block", label: "Block" },
            { value: "notify_only", label: "Notify only" },
          ]}
          value={enforce}
          onChange={(value) => setEnforce(value === "notify_only" ? "notify_only" : "block")}
          allowDeselect={false}
        />
        <TextInput label="Warn %" value={warnPct} onChange={(event) => setWarnPct(event.currentTarget.value)} placeholder="80" />
        <Button variant="default" onClick={addBudget}>
          Add
        </Button>
      </Group>
      <Stack gap={4}>
        {budgets.length === 0 ? <Text size="sm" c="dimmed">No organization limits yet.</Text> : null}
        {budgets.map((item) => (
          <Group key={`${item.scopeKind}:${item.scopeId}`} justify="space-between">
            <Text size="sm">
              {item.scopeKind} {item.scopeId || "deployment"} · ${item.limitUsd} · {item.enforce}
              {item.warnPct ? ` · warn ${item.warnPct}%` : ""}
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              color="red"
              onClick={() => {
                setBudgets((current) => current.filter((row) => row !== item));
                setSaved(false);
              }}
            >
              Remove
            </Button>
          </Group>
        ))}
      </Stack>
      <Textarea
        label="Alert addresses"
        description="One email per line. Empty uses ADMIN_EMAILS."
        value={emails}
        onChange={(event) => {
          setEmails(event.currentTarget.value);
          setSaved(false);
        }}
        minRows={3}
        autosize
      />
      <Group justify="flex-end">
        <Button onClick={() => void save()}>Save</Button>
      </Group>
    </Stack>
  );
}
