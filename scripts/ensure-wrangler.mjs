import { copyFileSync, existsSync } from "node:fs";

if (!existsSync("wrangler.jsonc")) {
  copyFileSync("wrangler.jsonc.example", "wrangler.jsonc");
}
