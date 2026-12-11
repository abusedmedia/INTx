#!/usr/bin/env node
/**
 * Optional helper for extra Wrangler environments (env.* in wrangler.jsonc).
 *
 *   cp scripts/cloudflare-env.example.mjs scripts/cloudflare-env.local.mjs
 *   # edit installs, then:
 *   node scripts/cloudflare-env.local.mjs dev <name>
 *   node scripts/cloudflare-env.local.mjs build <name>
 *   node scripts/cloudflare-env.local.mjs deploy <name>
 *   node scripts/cloudflare-env.local.mjs db:local <name>
 *   node scripts/cloudflare-env.local.mjs db:remote <name>
 *
 * cloudflare-env.local.mjs is gitignored. Do not commit install names here.
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @type {Record<string, { port?: number; d1Database: string }>} */
export const installs = {
  // myinstall: { port: 5174, d1Database: "intx-myinstall" },
};

const DEFAULT_PORT = 5173;
const DEFAULT_D1 = "intx";

function usage() {
  const names = Object.keys(installs).join(", ") || "(none — edit installs)";
  console.error(`Usage: node scripts/cloudflare-env.local.mjs <command> <install>

Commands: dev, build, deploy, db:local, db:remote
Installs: ${names}`);
  process.exit(1);
}

function config(name) {
  const entry = installs[name];
  return {
    cfEnv: name,
    port: entry?.port ?? DEFAULT_PORT,
    d1Database: entry?.d1Database ?? DEFAULT_D1,
  };
}

function run(file, args, extraEnv = {}) {
  const result = spawnSync(file, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) {
    process.exit(result.status === null ? 1 : result.status);
  }
}

function withCfEnv(cfEnv, fn) {
  fn({ CLOUDFLARE_ENV: cfEnv });
}

function cmdDev({ cfEnv, port }) {
  withCfEnv(cfEnv, (env) => {
    run("node", ["scripts/build-app-runtime.mjs"], env);
    run("npx", ["vite", "--port", String(port), "--strictPort"], env);
  });
}

function cmdBuild({ cfEnv }) {
  withCfEnv(cfEnv, (env) => {
    run("node", ["scripts/build-app-runtime.mjs"], env);
    run("npx", ["tsc", "--noEmit"], env);
    run("npx", ["vite", "build"], env);
  });
}

function cmdDeploy({ cfEnv }) {
  cmdBuild({ cfEnv, port: DEFAULT_PORT });
  run("npx", ["wrangler", "deploy", "--env", cfEnv]);
}

function cmdDbLocal({ cfEnv, d1Database }) {
  run("npx", [
    "wrangler",
    "d1",
    "migrations",
    "apply",
    d1Database,
    "--local",
    "--env",
    cfEnv,
    "--persist-to",
    `.wrangler/${cfEnv}`,
  ]);
}

function cmdDbRemote({ cfEnv, d1Database }) {
  run("npx", [
    "wrangler",
    "d1",
    "migrations",
    "apply",
    d1Database,
    "--remote",
    "--env",
    cfEnv,
  ]);
}

const [command, install] = process.argv.slice(2);
if (!command || !install) {
  usage();
}
if (!(install in installs)) {
  console.error(`Unknown install: ${install}`);
  usage();
}

const cfg = config(install);

switch (command) {
  case "dev":
    cmdDev(cfg);
    break;
  case "build":
    cmdBuild(cfg);
    break;
  case "deploy":
    cmdDeploy(cfg);
    break;
  case "db:local":
    cmdDbLocal(cfg);
    break;
  case "db:remote":
    cmdDbRemote(cfg);
    break;
  default:
    console.error(`Unknown command: ${command}`);
    usage();
}