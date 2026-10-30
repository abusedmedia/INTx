import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outputs = [
  "public/interface-runtime/interface-runtime.js",
  "public/interface-runtime/interface-runtime.css",
];
const inputs = [
  "src/interface-runtime/main.ts",
  "src/interface-runtime/messages.ts",
  "src/widgets/selection/SelectionWidget.tsx",
  "src/widgets/selection/model.ts",
  "src/client/theme/theme.ts",
  "src/accent.ts",
  "vite.runtime.config.ts",
  "node_modules/@mantine/core/package.json",
  "node_modules/@mantine/dates/package.json",
  "node_modules/dayjs/package.json",
  "node_modules/react/package.json",
  "node_modules/react-dom/package.json",
];

function mtime(path) {
  try {
    return statSync(join(root, path)).mtimeMs;
  } catch {
    return 0;
  }
}

const built = Math.min(...outputs.map(mtime));
if (built > 0 && inputs.every((path) => mtime(path) <= built)) {
  process.exit(0);
}

const result = spawnSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--config", "vite.runtime.config.ts"], {
  cwd: root,
  stdio: "inherit",
});
process.exit(result.status ?? 1);
