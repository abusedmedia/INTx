import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outputs = [
  "public/app-runtime/app-runtime.js",
  "public/app-runtime/app-runtime.css",
];
const inputs = [
  "src/app-runtime/main.ts",
  "src/app-runtime/messages.ts",
  "src/app-runtime/pick.ts",
  "src/app-runtime/jsx-span.ts",
  "src/widgets/selection/SelectionWidget.tsx",
  "src/widgets/selection/model.ts",
  "src/client/theme/theme.ts",
  "src/accent.ts",
  "vite.runtime.config.ts",
  "node_modules/@mantine/core/package.json",
  "node_modules/@mantine/dates/package.json",
  "node_modules/dayjs/package.json",
  "node_modules/echarts/package.json",
  "node_modules/echarts-for-react/package.json",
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
