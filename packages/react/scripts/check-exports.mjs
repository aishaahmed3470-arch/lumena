// Verifies every target in package.json "exports" exists on disk (run after build).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const targets = new Set();
const walk = (v) => {
  if (typeof v === "string") targets.add(v);
  else if (v && typeof v === "object") Object.values(v).forEach(walk);
};
walk(pkg.exports);
[pkg.main, pkg.module, pkg.types].forEach(walk);

const missing = [...targets].filter((t) => !existsSync(join(root, t)));
if (missing.length) {
  console.error(`Missing export targets:\n  ${missing.join("\n  ")}`);
  process.exit(1);
}
console.log(`All ${targets.size} export targets exist.`);
