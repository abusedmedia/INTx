import type { ToolParameters, ToolPlugin, ToolSettingValue, ToolSettingsMode } from "../types.ts";
import { artifactOperations, runArtifacts } from "./api.ts";
import { ARTIFACTS_PLUGIN_KEY } from "./binding.ts";
import { readGitHttpsUrl } from "./paths.ts";
import { readArtifactsSettings } from "./provision.ts";

const parameters: ToolParameters = {
  type: "object",
  properties: {
    operation: {
      type: "string",
      enum: artifactOperations(false),
      description:
        "listTree lists one directory. readFile reads one file. log lists commits. writeFiles commits files and pushes. fork copies this repository. mergeBranch merges sourceRef into targetRef. importRemote copies the https URL saved in Settings when this repository has no commits.",
    },
    path: {
      type: "string",
      description: "Repository path. listTree starts at the root when path is omitted. readFile requires a file path.",
    },
    ref: {
      type: "string",
      description: "Branch name. Defaults to main.",
    },
    files: {
      type: "array",
      description: "For writeFiles: a list of { path, content } objects. At most 16 text files.",
    },
    message: {
      type: "string",
      description: "Commit message for writeFiles. At most 200 characters.",
    },
    limit: {
      type: "number",
      description: "For log: how many commits to return. Defaults to 20 and stops at 50.",
    },
    name: {
      type: "string",
      description: "For fork: a short lowercase name. INTx adds it to this repository's name.",
    },
    sourceRef: {
      type: "string",
      description: "For mergeBranch: the branch to merge in.",
    },
    targetRef: {
      type: "string",
      description: "For mergeBranch: the branch to update. Defaults to main.",
    },
  },
  required: ["operation"],
};

const tool: ToolPlugin = {
  key: ARTIFACTS_PLUGIN_KEY,
  name: "Artifacts",
  description:
    "Uses this repository when the person asks to list, read, or change files. Pass operation: listTree, readFile, log, writeFiles, fork, mergeBranch, or importRemote. A shared repository is one tree. A personal repository is one tree per person. Read only refuses writes. A conflict returns the file paths and does not push. Returns short JSON.",
  parameters,
  settings: [
    {
      type: "choice",
      key: "sharing",
      label: "Sharing",
      description:
        "Shared is one repository for every caller. Personal is one repository per person. A schedule or API call with no person cannot use Personal.",
      choices: ["shared", "personal"],
    },
    {
      type: "choice",
      key: "access",
      label: "Access",
      description: "Read only refuses writeFiles, fork, mergeBranch, and importRemote.",
      choices: ["read and write", "read only"],
    },
    {
      type: "string",
      key: "repoName",
      label: "Repository",
      description: "Assigned when this tool is created. Saving keeps this name.",
      maxLength: 100,
      optional: true,
    },
    {
      type: "url",
      key: "importUrl",
      label: "Import URL",
      description: "Optional https git remote. importRemote copies it when this repository has no commits.",
      optional: true,
    },
  ],
  acceptSettings(values, mode) {
    return acceptArtifactsSettings(values, mode);
  },
  parametersFor(values) {
    const readOnly = readArtifactsSettings(values).access === "read_only";
    return {
      ...parameters,
      properties: {
        ...parameters.properties,
        operation: {
          ...parameters.properties.operation,
          enum: artifactOperations(readOnly),
          description: readOnly
            ? "listTree lists one directory. readFile reads one file. log lists commits. Turn off read only for writes."
            : parameters.properties.operation?.description,
        },
      },
    };
  },
  code: `const file = await repo.readFile({ ref, path });
return file;`,
  run(args, env, values, context) {
    return runArtifacts(env, args, values, context);
  },
};

export function acceptArtifactsSettings(
  values: Record<string, ToolSettingValue>,
  mode: ToolSettingsMode,
): { values: Record<string, ToolSettingValue> } | { error: string } {
  const sharing = values.sharing === "personal" ? "personal" : "shared";
  const access = values.access === "read only" || values.access === "read_only" ? "read only" : "read and write";
  if (mode === "enable" && values.sharing !== "shared" && values.sharing !== "personal") {
    return { error: "Choose Sharing shared or personal." };
  }
  if (mode === "enable" && values.access !== "read and write" && values.access !== "read only" && values.access !== "read_write" && values.access !== "read_only") {
    return { error: "Choose Access read and write or read only." };
  }
  const repoName = typeof values.repoName === "string" ? values.repoName.trim() : "";
  const importUrl = typeof values.importUrl === "string" ? values.importUrl : "";
  const url = readGitHttpsUrl(importUrl);
  if ("error" in url) return url;
  return { values: { ...values, sharing, access, repoName, importUrl: url.url } };
}

export default tool;
