// #441 — every package.json "exports" target must exist after `pnpm build`.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const targets = new Set<string>();
const walk = (v: unknown): void => {
  if (typeof v === "string") targets.add(v);
  else if (v && typeof v === "object") Object.values(v).forEach(walk);
};
walk(pkg.exports);

describe.skipIf(!existsSync(join(root, "dist")))("package exports", () => {
  it.each([...targets])("%s exists", (target) => {
    expect(existsSync(join(root, target))).toBe(true);
  });
});
