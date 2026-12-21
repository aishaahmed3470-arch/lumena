import { readFileSync } from "node:fs";

const schema = readFileSync("packages/server/src/env.ts", "utf8");
const documentation = readFileSync("docs/env-reference.md", "utf8");
const schemaBlock = schema.match(/z\.object\(\{([\s\S]*?)\}\);/);

if (!schemaBlock) {
  throw new Error("Could not find envSchema object in packages/server/src/env.ts");
}

const schemaNames = [...schemaBlock[1].matchAll(/^\s{2}([A-Z][A-Z0-9_]+):/gm)]
  .map((match) => match[1])
  .sort();
const documentedNames = [...documentation.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|/gm)]
  .map((match) => match[1])
  .sort();

const missing = schemaNames.filter((name) => !documentedNames.includes(name));
const extra = documentedNames.filter((name) => !schemaNames.includes(name));

if (missing.length || extra.length) {
  throw new Error(
    [
      "Environment reference and envSchema differ.",
      ...(missing.length ? [`Undocumented: ${missing.join(", ")}`] : []),
      ...(extra.length ? [`Not in schema: ${extra.join(", ")}`] : []),
    ].join("\n"),
  );
}
