import assert from "node:assert/strict";
import test from "node:test";
import { CostLimitError, assertToolSpend } from "./spend.ts";

test("a tool call is refused when the organization cap is already met", async () => {
  const env = fakeEnv({
    budgets: [{ id: "b1", scope_kind: "tool", scope_id: "hubspot", limit_usd: 1, enforce: "block", warn_pct: null }],
    spent: 1,
    pricing: { input: 1, output: 1, tokens: 1000 },
  });
  await assert.rejects(
    () =>
      assertToolSpend(
        env,
        { consumerKind: "tool", consumerId: "hubspot", personId: "", trigger: "test" },
        "hubspot",
      ),
    (error: unknown) => error instanceof CostLimitError,
  );
});

test("a tool with no tokens per call is refused when a category cap applies", async () => {
  const env = fakeEnv({
    budgets: [],
    spent: 0,
    pricing: { input: 1, output: 1, tokens: 0 },
    categoryLimit: 10,
  });
  await assert.rejects(
    () =>
      assertToolSpend(
        env,
        { consumerKind: "agent", consumerId: "agent-1", personId: "user-1", trigger: "agent" },
        "hubspot",
      ),
    /not priced/,
  );
});

function fakeEnv(input: {
  budgets: { id: string; scope_kind: string; scope_id: string; limit_usd: number; enforce: string; warn_pct: number | null }[];
  spent: number;
  pricing: { input: number | null; output: number | null; tokens: number };
  categoryLimit?: number;
}): Env {
  return {
    DB: {
      prepare(sql: string) {
        return {
          bind() {
            return {
              async first() {
                if (sql.includes("FROM tool_instances")) {
                  return {
                    input_per_million_usd: input.pricing.input,
                    output_per_million_usd: input.pricing.output,
                    tokens_per_call: input.pricing.tokens,
                  };
                }
                if (sql.includes("SUM(amount_usd)")) return { total: input.spent };
                return null;
              },
              async all() {
                if (sql.includes("group_cost_limits")) {
                  return { results: input.categoryLimit === undefined ? [] : [{ limit_usd: input.categoryLimit }] };
                }
                if (sql.includes("FROM cost_budgets")) return { results: input.budgets };
                return { results: [] };
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
}
