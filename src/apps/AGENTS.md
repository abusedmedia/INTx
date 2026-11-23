# AGENTS.md

Instructions for adding an app that ships with the deployment.

An app is one folder in this directory. INTx loads every `app.ts` here and lists it in **Apps** next to the apps a person generated. Copy `welcome/` when you add one.

A generated app is stored for its owner. The Build chat revises it. It is not a folder here.

## Add an app

1. Create `src/apps/<folder>/app.ts`. The file name must be `app.ts`. One folder, one app.
2. Default-export a `CodeApp` from `../read.ts`.
3. Use an `id` of lowercase letters, numbers, and underscores, starting with a letter, at most 64 characters. The id is what a reply stores and what a group grants. It must be unique across these folders.
4. Restart or reload the dev server. A new folder is discovered on the next build. There is no registry to edit.

The page is the same React source a generated app stores. The Worker compiles it, and the sandboxed frame runs it. `intx.input`, `intx.callTool`, `intx.callAgent`, `intx.callAgentDb`, `intx.activity`, `intx.Selection`, and `intx.Select` work the same way. `intx.activity(name)` records one named activity, such as a tab, in the same list as opening the page. `intx.callAgent` sends a string and waits for a model turn. `intx.callAgentDb` sends an agent id, a call name, and the input object for that call. It returns the output of the saved statement, with no model turn. A page that already calls `intx.callAgentDb(agentId, payload)` still runs when that agent has one enabled call. `intx.Selection` renders a checkbox list or a radio list from a model and reports the selection. `intx.Select` renders a dropdown when there are more than 5 options.

## Tools and agents

The folder does not name tools or agents. An admin opens the page and checks them in the right sidebar. That choice is saved for the deployment.

Until tools are saved, the page calls none of the instantiable tools. Until agents are saved, the page calls no agents. INTx Store stays available without a checkbox. A tool call is allowed when that key is saved and the tool is enabled, or when the key is INTx Store. An agent call is allowed when that id is saved and the signed-in person can open that agent. A group's recorded tools are not consulted.

## What stays closed

The page cannot be renamed, revised, or deleted from Apps. Build, History, and Settings stay hidden. Someone who is not an admin does not see the sidebar. An admin can open every app in this folder. A group grants who else can open it. Someone in no group can open every app in this folder.

## Check

From the repository root:

```bash
npm test
npm run build
```

Then open **Apps** and select the page. The frame shows it. An admin sees Tools and Agents in the right sidebar.
