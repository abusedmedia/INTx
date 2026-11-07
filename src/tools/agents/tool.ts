import type { ToolPlugin } from "../types.ts";

export const AGENTS_KEY = "intx_agents";

const tool: ToolPlugin = {
  key: AGENTS_KEY,
  private: true,
  name: "INTx Agents",
  description:
    "Creates, lists, and runs agents for the person who calls this tool. Checking this tool also offers every same-owner agent with Function on as a direct tool. Use action list to see the agents they can open. Use action create with a name to make one they own. Use action get with an agentId to read one. Use action run with an agentId and an input to start a turn; the turn finishes on its own. Use action read with a runId to load that turn.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: 'One of "list", "create", "get", "run", or "read".',
      },
      name: {
        type: "string",
        description: "Name for the new agent. Required when action is create.",
      },
      instructions: {
        type: "string",
        description:
          "Instructions for the new agent. Optional when action is create. When omitted, the deployment default is used.",
      },
      agentId: {
        type: "string",
        description: "Agent to read or run. Required when action is get or run.",
      },
      input: {
        type: "string",
        description: "Message to send. Required when action is run. It is added to that agent's chat.",
      },
      runId: {
        type: "string",
        description: "Turn to read. Required when action is read.",
      },
    },
    required: ["action"],
  },
  code: [
    'if (args.action === "list") return agentsThisPersonCanOpen;',
    'if (args.action === "create") return createAgent(args.name, args.instructions);',
    'if (args.action === "get") return agent(args.agentId);',
    'if (args.action === "run") return startTurn(args.agentId, args.input);',
    'if (args.action === "read") return turn(args.runId);',
    'throw new Error(\'Use action "list", "create", "get", "run", or "read".\');',
  ].join("\n"),
  run() {
    return JSON.stringify({ error: "INTx Agents needs the person who called it." });
  },
};

export default tool;
