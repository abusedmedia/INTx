import assert from "node:assert/strict";
import test from "node:test";
import { HUBSPOT_OPERATIONS, runHubSpot, type HubSpotSecrets } from "../../tools/hubspot/api.ts";
import tool from "../../tools/hubspot/tool.ts";
import { defaultSettingValues, normalizeInstanceSettings } from "../../tools/instance-settings.ts";

const secrets = {
  accessToken: "pat-na1-hubspot-access-token-value",
  clientToken: "hubspot-client-token-value",
} satisfies HubSpotSecrets;

const contactId = "123456";
const companyId = "654321";
const dealId = "789012";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function contactBody(extra?: Record<string, unknown>) {
  return {
    id: contactId,
    properties: {
      email: "ada@example.com",
      firstname: "Ada",
      lastname: "Lovelace",
      phone: "+15555550100",
      ...extra,
    },
    archived: false,
  };
}

test("a new HubSpot tool names the two Worker secrets", () => {
  const values = defaultSettingValues(tool.settings ?? []);
  assert.deepEqual(values, {
    accessToken: "HUBSPOT_ACCESS_TOKEN",
    clientToken: "HUBSPOT_CLIENT_TOKEN",
  });
  const enabled = normalizeInstanceSettings(tool, values, "enable");
  assert.equal("error" in enabled, false);
  assert.deepEqual(tool.parameters.properties.operation.enum, HUBSPOT_OPERATIONS);
  const rejected = normalizeInstanceSettings(tool, { ...values, clientToken: "TOOL_HUBSPOT" }, "save");
  assert.equal("error" in rejected, true);
});

test("list_contacts uses the access token and hides secrets", async () => {
  const calls: { url: string; method: string; authorization: string; redirect: RequestRedirect | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      authorization: headers.get("authorization") ?? "",
      redirect: init?.redirect,
    });
    return jsonResponse({
      results: [
        {
          ...contactBody({ notes: secrets.accessToken }),
        },
      ],
    });
  };
  const result = await runHubSpot({ operation: "list_contacts" }, secrets, fetchImpl);
  const url = new URL(calls[0]?.url ?? "");
  assert.equal(url.origin + url.pathname, "https://api.hubapi.com/crm/v3/objects/contacts");
  assert.equal(url.searchParams.get("limit"), "50");
  assert.match(url.searchParams.get("properties") ?? "", /email/);
  assert.equal(calls[0]?.authorization, `Bearer ${secrets.accessToken}`);
  assert.equal(calls[0]?.redirect, "manual");
  assert.equal(result.includes(secrets.accessToken), false);
  assert.equal(result.includes(secrets.clientToken), false);
  assert.deepEqual(JSON.parse(result), {
    contacts: [
      {
        id: contactId,
        object: "contacts",
        properties: {
          email: "ada@example.com",
          firstname: "Ada",
          lastname: "Lovelace",
          phone: "+15555550100",
          notes: "…",
        },
        archived: false,
      },
    ],
  });
});

test("list and search paginate with after", async () => {
  const listCalls: URL[] = [];
  const listFetch: typeof fetch = async (input) => {
    listCalls.push(new URL(String(input)));
    return jsonResponse({
      results: [contactBody()],
      paging: { next: { after: "33452", link: "https://api.hubapi.com/crm/v3/objects/contacts?after=33452" } },
    });
  };
  const first = JSON.parse(await runHubSpot({ operation: "list_contacts" }, secrets, listFetch));
  assert.equal(listCalls[0]?.searchParams.get("after"), null);
  assert.equal(first.after, "33452");
  const second = JSON.parse(
    await runHubSpot({ operation: "list_contacts", after: first.after }, secrets, listFetch),
  );
  assert.equal(listCalls[1]?.searchParams.get("after"), "33452");
  assert.equal(second.after, "33452");

  let searchBody: Record<string, unknown> | null = null;
  const searchFetch: typeof fetch = async (_input, init) => {
    searchBody = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
    return jsonResponse({
      results: [{ id: companyId, properties: { name: "Platform" }, archived: false }],
      paging: { next: { after: "10" } },
    });
  };
  const search = JSON.parse(
    await runHubSpot({ operation: "search_companies", query: "Platform", after: "5" }, secrets, searchFetch),
  );
  assert.equal(searchBody?.after, "5");
  assert.equal(search.after, "10");
  assert.equal(Array.isArray(search.companies), true);
});

test("reads use the HubSpot path for that operation", async () => {
  const cases: { args: Record<string, unknown>; method: string; pathname: string; query?: Record<string, string> }[] = [
    {
      args: { operation: "get_contact", id: contactId },
      method: "GET",
      pathname: `/crm/v3/objects/contacts/${contactId}`,
    },
    {
      args: { operation: "get_contact", email: "ada@example.com" },
      method: "GET",
      pathname: "/crm/v3/objects/contacts/ada%40example.com",
      query: { idProperty: "email" },
    },
    {
      args: { operation: "get_company", id: companyId },
      method: "GET",
      pathname: `/crm/v3/objects/companies/${companyId}`,
    },
    {
      args: { operation: "get_deal", id: dealId },
      method: "GET",
      pathname: `/crm/v3/objects/deals/${dealId}`,
    },
  ];
  for (const item of cases) {
    let seen: { method: string; url: URL } | null = null;
    const fetchImpl: typeof fetch = async (input, init) => {
      seen = { method: init?.method ?? "GET", url: new URL(String(input)) };
      if (item.pathname.includes("companies")) {
        return jsonResponse({ id: companyId, properties: { name: "Platform" }, archived: false });
      }
      if (item.pathname.includes("deals")) {
        return jsonResponse({ id: dealId, properties: { dealname: "Launch" }, archived: false });
      }
      return jsonResponse(contactBody());
    };
    const parsed = JSON.parse(await runHubSpot(item.args, secrets, fetchImpl));
    assert.equal(seen?.method, item.method);
    assert.equal(seen?.url.pathname, item.pathname);
    if (item.query) {
      for (const [key, value] of Object.entries(item.query)) {
        assert.equal(seen?.url.searchParams.get(key), value);
      }
    }
    assert.equal(typeof parsed.id, "string");
  }
});

test("search and writes use the HubSpot path for that operation", async () => {
  const cases: {
    args: Record<string, unknown>;
    method: string;
    pathname: string;
    body?: Record<string, unknown>;
  }[] = [
    {
      args: { operation: "search_contacts", query: "Ada" },
      method: "POST",
      pathname: "/crm/v3/objects/contacts/search",
      body: { query: "Ada" },
    },
    {
      args: { operation: "create_contact", email: "ada@example.com", firstname: "Ada" },
      method: "POST",
      pathname: "/crm/v3/objects/contacts",
      body: { properties: { email: "ada@example.com", firstname: "Ada" } },
    },
    {
      args: { operation: "update_contact", id: contactId, lastname: "Byron" },
      method: "PATCH",
      pathname: `/crm/v3/objects/contacts/${contactId}`,
      body: { properties: { lastname: "Byron" } },
    },
    {
      args: { operation: "create_company", name: "Analytical" },
      method: "POST",
      pathname: "/crm/v3/objects/companies",
      body: { properties: { name: "Analytical" } },
    },
    {
      args: { operation: "create_deal", dealname: "Engine" },
      method: "POST",
      pathname: "/crm/v3/objects/deals",
      body: { properties: { dealname: "Engine" } },
    },
    {
      args: { operation: "archive", object: "contacts", id: contactId },
      method: "DELETE",
      pathname: `/crm/v3/objects/contacts/${contactId}`,
    },
  ];
  for (const item of cases) {
    let seen: { method: string; url: URL; body: string } | null = null;
    const fetchImpl: typeof fetch = async (input, init) => {
      seen = {
        method: init?.method ?? "GET",
        url: new URL(String(input)),
        body: typeof init?.body === "string" ? init.body : "",
      };
      if (item.method === "DELETE") return new Response(null, { status: 204 });
      if (item.pathname.endsWith("/search")) {
        return jsonResponse({ results: [contactBody()] });
      }
      if (item.pathname.includes("companies")) {
        return jsonResponse({ id: companyId, properties: { name: "Analytical" }, archived: false });
      }
      if (item.pathname.includes("deals")) {
        return jsonResponse({ id: dealId, properties: { dealname: "Engine" }, archived: false });
      }
      return jsonResponse(contactBody({ lastname: "Byron" }));
    };
    const parsed = JSON.parse(await runHubSpot(item.args, secrets, fetchImpl));
    assert.equal(seen?.method, item.method);
    assert.equal(seen?.url.pathname, item.pathname);
    if (item.body) {
      const body = JSON.parse(seen?.body ?? "{}") as Record<string, unknown>;
      if (item.body.query) assert.equal(body.query, item.body.query);
      if (item.body.properties) assert.deepEqual(body.properties, item.body.properties);
    }
    if (item.method === "DELETE") {
      assert.deepEqual(parsed, { id: contactId, object: "contacts", archived: true });
    } else if (item.pathname.endsWith("/search")) {
      assert.equal(Array.isArray(parsed.contacts), true);
    } else {
      assert.equal(typeof parsed.id, "string");
    }
  }
});

test("a bad token shape is refused before fetch", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const result = JSON.parse(await runHubSpot({ operation: "list_contacts" }, { ...secrets, accessToken: 'token"injected' }, fetchImpl));
  assert.deepEqual(result, { error: "The access token is not usable." });
  assert.equal(calls, 0);
});

test("a redirect is not followed", async () => {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    urls.push(String(input));
    assert.equal(init?.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://evil.example/steal" } });
  };
  const result = JSON.parse(await runHubSpot({ operation: "list_contacts" }, secrets, fetchImpl));
  assert.deepEqual(result, { error: "HubSpot redirected the request." });
  assert.equal(urls.length, 1);
});

test("a missing Worker secret is named and not fetched", async () => {
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const output = await tool.run({ operation: "list_contacts" }, {} as Env, {
      accessToken: "HUBSPOT_ACCESS_TOKEN",
      clientToken: "HUBSPOT_CLIENT_TOKEN",
    });
    assert.deepEqual(JSON.parse(output), { error: "HUBSPOT_ACCESS_TOKEN is not set on the Worker." });
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});
