import assert from "node:assert/strict";
import test from "node:test";
import { BRIDGE_SURFACES } from "../../tools/bridge/key.ts";
import bridge, { bridgeIdentity, bridgeNeedsActivities } from "../../tools/bridge/tool.ts";
import { sendBridgeEmail } from "./bridge-email.ts";

test("Send Email is a bridge surface that does not need Activities", () => {
  assert.equal(BRIDGE_SURFACES.includes("Send Email"), true);
  assert.equal(bridgeNeedsActivities("Send Email"), false);
  const params = bridge.parametersFor({ surface: "Send Email" });
  assert.deepEqual(params.required, ["to", "subject", "text"]);
  assert.match(bridgeIdentity("Send Email").description, /Workers Free plan/);
});

test("Send Email refuses a missing binding, then a free-plan recipient", async () => {
  const missing = JSON.parse(
    await sendBridgeEmail({ EMAIL_FROM: "from@example.com" } as Env, {
      to: "ada@example.com",
      subject: "Hello",
      text: "Hi",
    }),
  );
  assert.deepEqual(missing, { error: "Email sending is not configured on this deployment." });

  const sent: Record<string, unknown>[] = [];
  const refusedEnv = {
    EMAIL_FROM: "from@example.com",
    EMAIL: {
      async send(message: Record<string, unknown>) {
        sent.push(message);
        const error = new Error("plan");
        (error as Error & { code: string }).code = "E_RECIPIENT_PLAN_RESTRICTED";
        throw error;
      },
    },
  } as unknown as Env;
  const refused = JSON.parse(
    await sendBridgeEmail(refusedEnv, { to: "ada@example.com", subject: "Hello", text: "Hi" }),
  );
  assert.equal(sent[0]?.from, "from@example.com");
  assert.equal(sent[0]?.to, "ada@example.com");
  assert.match(refused.error, /verified destination/);
});

test("Send Email returns the message id", async () => {
  const env = {
    EMAIL_FROM: "from@example.com",
    EMAIL: {
      async send() {
        return { messageId: "msg-1" };
      },
    },
  } as unknown as Env;
  const result = JSON.parse(
    await sendBridgeEmail(env, { to: "ada@example.com", subject: "Hello", text: "Hi", html: "<p>Hi</p>" }),
  );
  assert.deepEqual(result, { messageId: "msg-1" });
});

test("Send Email asks for a recipient, a subject, and a body", async () => {
  const env = {
    EMAIL_FROM: "from@example.com",
    EMAIL: { async send() { return { messageId: "unused" }; } },
  } as unknown as Env;
  assert.match((JSON.parse(await sendBridgeEmail(env, { subject: "Hello", text: "Hi" })) as { error: string }).error, /recipient/);
  assert.match((JSON.parse(await sendBridgeEmail(env, { to: "ada@example.com", text: "Hi" })) as { error: string }).error, /subject/);
  assert.match((JSON.parse(await sendBridgeEmail(env, { to: "ada@example.com", subject: "Hello" })) as { error: string }).error, /message/);
  const unset = JSON.parse(
    await sendBridgeEmail({ EMAIL_FROM: "", EMAIL: { async send() { return { messageId: "no" }; } } } as unknown as Env, {
      to: "ada@example.com",
      subject: "Hello",
      text: "Hi",
    }),
  );
  assert.match(unset.error, /EMAIL_FROM/);
});
