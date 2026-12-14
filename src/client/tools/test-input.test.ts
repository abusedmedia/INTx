import assert from "node:assert/strict";
import test from "node:test";
import {
  argsFromRawJson,
  argsFromTestInput,
  defaultTestText,
  prettyTestOutput,
} from "./test-input.ts";

const parameters = {
  type: "object",
  properties: {
    sql: { type: "string", description: "One statement." },
    params: { type: "array" },
    days: { type: "number" },
    north: { type: "boolean" },
    value: { type: "object" },
  },
  required: ["sql"],
};

test("postgres test prefills a table listing statement", () => {
  const sql = defaultTestText("postgres", parameters).sql;
  assert.equal(typeof sql, "string");
  assert.match(sql ?? "", /information_schema\.tables/i);
  assert.deepEqual(defaultTestText("http_request", parameters), {});
  assert.deepEqual(defaultTestText("postgres", { type: "object", properties: {}, required: [] }), {});
});

test("a test input keeps the fields the tool declared", () => {
  const built = argsFromTestInput(
    parameters,
    { sql: " select 1 ", params: "[1]", days: "2", value: "{\"ok\":true}" },
    { north: true },
  );
  assert.deepEqual(built, { args: { sql: "select 1", params: [1], days: 2, north: true, value: { ok: true } } });
  const optional = argsFromTestInput(parameters, { sql: "select 1", params: "  " }, {});
  assert.deepEqual(optional, { args: { sql: "select 1", north: false } });
  assert.equal("error" in argsFromTestInput(parameters, { sql: " " }, {}), true);
  assert.equal(argsFromTestInput(parameters, { sql: "select 1", days: "n" }, {}).error, "Enter a number for days.");
  assert.equal(argsFromTestInput(parameters, { sql: "select 1", params: "{}" }, {}).error, "Enter a list for params.");
  assert.equal(argsFromTestInput(parameters, { sql: "select 1", value: "[]" }, {}).error, "Enter an object for value.");
  assert.equal(prettyTestOutput("{\"rows\":[]}"), "{\n  \"rows\": []\n}");
  assert.equal(prettyTestOutput("not json"), "not json");
});

test("raw JSON input stringifies nested values for string parameters", () => {
  const http = {
    type: "object",
    properties: {
      range: { type: "string" },
      rows: { type: "string" },
    },
    required: ["range", "rows"],
  };
  const built = argsFromRawJson(
    http,
    JSON.stringify({ range: "Sheet1!A1", rows: [{ a: 1 }] }),
  );
  assert.deepEqual(built, {
    args: { range: "Sheet1!A1", rows: '[{"a":1}]' },
  });
  assert.equal(argsFromRawJson(http, "{}").error, "Missing range.");
  assert.equal(argsFromRawJson(http, "{\"rows\":[],\"extra\":1}").error, "extra is not a parameter on this tool.");
});

test("a fixed list uses one of its values", () => {
  const operation = {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["list_folder", "list_continue"] },
      path: { type: "string" },
    },
    required: ["operation"],
  };
  assert.deepEqual(argsFromTestInput(operation, {}, {}), { args: { operation: "list_folder" } });
  assert.deepEqual(argsFromTestInput(operation, { operation: "list_continue", path: "/Roster" }, {}), {
    args: { operation: "list_continue", path: "/Roster" },
  });
  assert.deepEqual(argsFromTestInput(operation, { operation: "nope" }, {}), { args: { operation: "list_folder" } });
});
