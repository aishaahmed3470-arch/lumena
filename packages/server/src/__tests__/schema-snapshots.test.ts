import { describe, it, expect } from "vitest";
import { z } from "zod";
import { openApiSpec } from "../openapi.js";
import { PolicyRequestSchema } from "../validation.js";

/**
 * Snapshots of the public API contracts. A failing test here means the schema
 * changed; see docs/CI.md ("Schema Snapshots") for how to update them.
 */
describe("schema snapshots", () => {
  it("matches the OpenAPI spec snapshot", async () => {
    await expect(`${JSON.stringify(openApiSpec, null, 2)}\n`).toMatchFileSnapshot(
      "./__snapshots__/openapi.json",
    );
  });

  it("matches the policy JSON schema snapshot", async () => {
    const schema = z.toJSONSchema(PolicyRequestSchema);
    await expect(`${JSON.stringify(schema, null, 2)}\n`).toMatchFileSnapshot(
      "./__snapshots__/policy.schema.json",
    );
  });

  it("exposes optional activation/expiry window fields in the policy schema", () => {
    const schema = z.toJSONSchema(PolicyRequestSchema) as {
      properties?: Record<string, unknown>;
    };
    const properties = schema.properties ?? {};

    expect(properties).toHaveProperty("activationWindow");
    expect(properties).toHaveProperty("expiryWindow");
  });

  it("exposes optional inheritance and override precedence fields in the policy schema", () => {
    const schema = z.toJSONSchema(PolicyRequestSchema) as {
      properties?: Record<string, unknown>;
    };
    const properties = schema.properties ?? {};

    expect(properties).toHaveProperty("inherits");
    expect(properties).toHaveProperty("overrides");
  });

  it("exposes optional asset issuer allowlist fields in the policy schema", () => {
    const schema = z.toJSONSchema(PolicyRequestSchema) as {
      properties?: Record<string, unknown>;
    };
    const properties = schema.properties ?? {};

    expect(properties).toHaveProperty("assetIssuerAllowlist");
  });

  it("exposes optional destination memo requirement fields in the policy schema", () => {
    const schema = z.toJSONSchema(PolicyRequestSchema) as {
      properties?: Record<string, unknown>;
    };
    const properties = schema.properties ?? {};

    expect(properties).toHaveProperty("destinationMemo");
  });
});