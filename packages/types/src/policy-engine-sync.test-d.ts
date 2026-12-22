import type { PolicyRule } from "./policy.js";

type EngineRule =
  | "spend_limit"
  | "velocity"
  | "allowlist"
  | "blocklist"
  | "asset_allowlist"
  | "session_key"
  | "timebounds"
  | "max_operations"
  | "fee_limit"
  | "contract_allowlist"
  | "asset_issuer_allowlist"
  | "memo_requirement";

type UnionRule = PolicyRule["type"];

type _EngineSubset = Extract<UnionRule, EngineRule>;
type _UnionCoversEngine = EngineRule extends UnionRule ? true : never;

declare const engineCovered: _UnionCoversEngine;
void engineCovered;

// Ensure every engine rule is a valid PolicyRule type.
type _EngineRulesValid = EngineRule extends UnionRule ? true : never;
declare const engineRulesValid: _EngineRulesValid;
void engineRulesValid;

// Activation / expiry window fields (#645).
type _HasActivationAt = "activationAt" extends keyof PolicyRule ? true : never;
type _HasExpiresAt = "expiresAt" extends keyof PolicyRule ? true : never;
declare const hasActivationAt: _HasActivationAt;
declare const hasExpiresAt: _HasExpiresAt;
void hasActivationAt;
void hasExpiresAt;

// Inheritance / override precedence fields (#646).
type _HasParentId = "parentId" extends keyof PolicyRule ? true : never;
type _HasOverrides = "overrides" extends keyof PolicyRule ? true : never;
declare const hasParentId: _HasParentId;
declare const hasOverrides: _HasOverrides;
void hasParentId;
void hasOverrides;

// Asset issuer allowlist field (#647).
type _HasIssuerAllowlist = "issuerAllowlist" extends keyof PolicyRule ? true : never;
declare const hasIssuerAllowlist: _HasIssuerAllowlist;
void hasIssuerAllowlist;

// Destination memo requirement field (#652).
type _HasMemoRequirement = "memoRequirement" extends keyof PolicyRule ? true : never;
declare const hasMemoRequirement: _HasMemoRequirement;
void hasMemoRequirement;