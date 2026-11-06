import assert from "node:assert/strict";
import test from "node:test";
import { workerLoader, workerLoadersEnabled } from "./worker-loader.ts";

test("worker loaders stay off without a LOADER binding", () => {
  const env = {} as Env;
  assert.equal(workerLoader(env), undefined);
  assert.equal(workerLoadersEnabled(env), false);
});

test("worker loaders are on when LOADER.load is present", () => {
  const env = {
    LOADER: {
      load() {
        return {
          getEntrypoint() {
            return { fetch: () => Promise.resolve(new Response()) };
          },
        };
      },
    },
  } as unknown as Env;
  assert.ok(workerLoader(env));
  assert.equal(workerLoadersEnabled(env), true);
});
