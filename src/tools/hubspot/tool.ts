import { prefixedBinding } from "../instance-settings.ts";
import type { ToolPlugin, ToolSettingValue } from "../types.ts";
import { HUBSPOT_OBJECTS, HUBSPOT_OPERATIONS, runHubSpot, type HubSpotSecrets } from "./api.ts";

const HUBSPOT_PREFIX = "HUBSPOT_";

const tool: ToolPlugin = {
  key: "hubspot",
  name: "HubSpot",
  description:
    "Uses this HubSpot account when the person asks to list, find, read, or change a contact, company, or deal. Pass operation and the fields that operation needs. Returns a short JSON result.",
  parameters: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: HUBSPOT_OPERATIONS,
        description: "archive needs object and id. get_contact accepts id or email.",
      },
      object: {
        type: "string",
        enum: HUBSPOT_OBJECTS,
        description: "Object type for archive: contacts, companies, or deals.",
      },
      id: {
        type: "string",
        description: "Record id for get, update, and archive.",
      },
      email: {
        type: "string",
        description: "Contact email for get_contact when id is not set, and for create_contact or update_contact.",
      },
      query: {
        type: "string",
        description: "Text for search_contacts, search_companies, and search_deals.",
      },
      after: {
        type: "string",
        description:
          "Page cursor for list and search. Pass the after value from the previous result to load the next page.",
      },
      properties: {
        type: "string",
        description: "Comma-separated property names for list, get, and search. Defaults cover common fields.",
      },
      firstname: {
        type: "string",
        description: "First name for create_contact or update_contact.",
      },
      lastname: {
        type: "string",
        description: "Last name for create_contact or update_contact.",
      },
      phone: {
        type: "string",
        description: "Phone for create or update on a contact or company.",
      },
      company: {
        type: "string",
        description: "Company name property on a contact.",
      },
      jobtitle: {
        type: "string",
        description: "Job title for create_contact or update_contact.",
      },
      lifecyclestage: {
        type: "string",
        description: "Lifecycle stage for create_contact or update_contact.",
      },
      name: {
        type: "string",
        description: "Company name for create_company or update_company.",
      },
      domain: {
        type: "string",
        description: "Company domain for create_company or update_company.",
      },
      city: {
        type: "string",
        description: "City for create_company or update_company.",
      },
      industry: {
        type: "string",
        description: "Industry for create_company or update_company.",
      },
      website: {
        type: "string",
        description: "Website for create_company or update_company.",
      },
      dealname: {
        type: "string",
        description: "Deal name for create_deal or update_deal.",
      },
      amount: {
        type: "string",
        description: "Deal amount for create_deal or update_deal.",
      },
      dealstage: {
        type: "string",
        description: "Deal stage for create_deal or update_deal.",
      },
      pipeline: {
        type: "string",
        description: "Pipeline for create_deal or update_deal.",
      },
      closedate: {
        type: "string",
        description: "Close date for create_deal or update_deal.",
      },
    },
    required: ["operation"],
  },
  settings: [
    {
      type: "secret",
      key: "accessToken",
      label: "Access token",
      description:
        "Name of a Worker secret that holds the HubSpot private app access token. It starts with HUBSPOT_. The value stays on the Worker.",
      prefix: HUBSPOT_PREFIX,
      default: "HUBSPOT_ACCESS_TOKEN",
    },
    {
      type: "secret",
      key: "clientToken",
      label: "Client token",
      description:
        "Name of a Worker secret that holds the HubSpot client secret from that app's Auth tab. It starts with HUBSPOT_. The value stays on the Worker.",
      prefix: HUBSPOT_PREFIX,
      default: "HUBSPOT_CLIENT_TOKEN",
    },
  ],
  code: `return fetch("https://api.hubapi.com" + path, {
  method,
  headers: {
    Authorization: "Bearer " + accessToken,
    Accept: "application/json",
    "Content-Type": "application/json",
  },
  body: payload ? JSON.stringify(payload) : undefined,
});`,
  run(args, env, values) {
    const secrets = resolveHubSpotSecrets(env, values);
    if ("error" in secrets) return JSON.stringify({ error: secrets.error });
    return runHubSpot(args, secrets);
  },
};

function resolveHubSpotSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): HubSpotSecrets | { error: string } {
  const accessToken = secretValue(env, values, "accessToken", "Access token");
  if (typeof accessToken !== "string") return accessToken;
  const clientToken = secretValue(env, values, "clientToken", "Client token");
  if (typeof clientToken !== "string") return clientToken;
  return { accessToken, clientToken };
}

function secretValue(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
  key: string,
  label: string,
): string | { error: string } {
  const raw = values?.[key];
  const name = typeof raw === "string" ? raw : "";
  if (!name) return { error: `Name the ${label.toLowerCase()}.` };
  const value = prefixedBinding(env as object, name, HUBSPOT_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export default tool;
