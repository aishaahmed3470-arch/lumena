// Copies non-TS assets (theme stylesheet) into dist/ after tsup runs.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = [["src/theme/theme.css", "dist/theme/theme.css"]];

for (const [from, to] of assets) {
  const src = join(root, from);
  if (!existsSync(src)) throw new Error(`copy-assets: missing ${from}`);
  mkdirSync(dirname(join(root, to)), { recursive: true });
  cpSync(src, join(root, to));
  console.log(`copy-assets: ${from} -> ${to}`);
}
